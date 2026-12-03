from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from . import store
from .models import Short, Interval


class Cancelled(Exception):
    pass


def executable(name):
    configured = os.getenv(name.upper() + '_PATH')
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which(name)
    if found:
        return found
    bundled = list((Path(__file__).resolve().parent.parent / 'tools' / 'ffmpeg').rglob(name + '.exe'))
    if bundled:
        return str(bundled[0])
    if name == 'ffmpeg':
        try:
            import imageio_ffmpeg
            return imageio_ffmpeg.get_ffmpeg_exe()
        except ImportError:
            pass
    raise RuntimeError(f'{name} is unavailable. Run tools/install-ffmpeg.ps1 or set {name.upper()}_PATH.')


def probe(path):
    result = subprocess.run([executable('ffprobe'), '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)],
                            capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)
    video = next((s for s in data['streams'] if s['codec_type'] == 'video' and not s.get('disposition', {}).get('attached_pic')), None)
    if not video:
        raise ValueError('The file has no video stream')
    duration = float(data['format'].get('duration') or video.get('duration') or 0)
    if duration <= 0:
        raise ValueError('Could not determine video duration')
    return {'duration': duration, 'width': video['width'], 'height': video['height'],
            'fps': video.get('avg_frame_rate', '30/1'),
            'audio_tracks': [{'index': s['index'], 'codec': s['codec_name'], 'channels': s.get('channels'),
                              'title': s.get('tags', {}).get('title', f'Audio {i + 1}')}
                             for i, s in enumerate(s for s in data['streams'] if s['codec_type'] == 'audio')]}


def check_cancel(id):
    if store.job(id)['status'] == 'cancelled':
        raise Cancelled()


def run_ffmpeg(args, job_id, duration, base=0, span=1, cwd=None):
    check_cancel(job_id)
    log = store.ROOT / 'cache' / (job_id + '.log')
    with log.open('w', encoding='utf-8') as stderr:
        process = subprocess.Popen([executable('ffmpeg'), '-hide_banner', '-y', '-nostdin', '-progress', 'pipe:1',
                                    '-nostats', *map(str, args)], stdout=subprocess.PIPE, stderr=stderr,
                                   text=True, cwd=cwd)
        try:
            for line in process.stdout:
                check_cancel(job_id)
                if line.startswith('out_time_us='):
                    try:
                        current = int(line.split('=')[1]) / 1e6
                        store.update_job(job_id, progress=min(.995, base + span * current / max(duration, .01)))
                    except ValueError:
                        pass
            if process.wait() != 0:
                raise RuntimeError(log.read_text(encoding='utf-8', errors='replace')[-3500:])
            check_cancel(job_id)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def ass_text(text):
    return re.sub(r'[{}\\\r\n]', ' ', text).strip()


def clean_text(text, filter_profanity):
    if filter_profanity:
        return re.sub(r'\b(fuck\w*|shit\w*|bitch\w*|asshole\w*)\b', lambda m: m[0][0] + '*' * (len(m[0])-1), text, flags=re.I)
    return text


def mapped_captions(segments, intervals):
    result, offset = [], 0.0
    for interval in intervals:
        for seg in segments:
            a, b = max(seg.start, interval.start), min(seg.end, interval.end)
            if b <= a:
                continue
            words = [{'start': max(w.start, a) - interval.start + offset,
                      'end': min(w.end, b) - interval.start + offset, 'text': w.text}
                     for w in seg.words if min(w.end, b) > max(w.start, a)]
            result.append({'start': a - interval.start + offset, 'end': b - interval.start + offset,
                           'text': ' '.join(w['text'].strip() for w in words) if words else seg.text, 'words': words})
        offset += interval.end - interval.start
    return result


def stamp(seconds, ass=False):
    units = round(seconds * (100 if ass else 1000))
    factor = 100 if ass else 1000
    h, rest = divmod(units, factor * 3600)
    m, rest = divmod(rest, factor * 60)
    s, sub = divmod(rest, factor)
    return f'{h}:{m:02}:{s:02}.{sub:02}' if ass else f'{h:02}:{m:02}:{s:02},{sub:03}'


def write_captions(directory, short, intervals):
    captions = mapped_captions(short.captions, intervals)
    style = short.caption_style
    color = lambda c: '&H00' + c[5:7] + c[3:5] + c[1:3]
    lines = ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1080', 'PlayResY: 1920', 'WrapStyle: 0',
             '[V4+ Styles]', 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
             f'Style: Default,{style.font},{style.size},{color(style.color)},{color(style.color)},&H00101010,&HAA101010,-1,0,0,0,100,100,0,0,{3 if style.preset == "boxed" else 1},3,0,2,100,100,{int(1920*(1-style.y))},1',
             '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text']
    srt = []
    for i, seg in enumerate(captions):
        text = clean_text(seg['text'], style.profanity_filter)
        srt.append(f'{i+1}\n{stamp(seg["start"])} --> {stamp(seg["end"])}\n{text}\n')
        if not style.enabled:
            continue
        if style.active_word and seg['words']:
            boundaries = sorted({seg['start'],seg['end'],*[w['start'] for w in seg['words']],*[w['end'] for w in seg['words']]})
            for a,b in zip(boundaries,boundaries[1:]):
                if b-a < .005:
                    continue
                pieces = []
                for word in seg['words']:
                    active = word['start'] <= (a+b)/2 < word['end']
                    selected_color = color(style.accent if active else style.color)[4:]
                    pieces.append('{\\c&H'+selected_color+'&}'+ass_text(clean_text(word['text'],style.profanity_filter))+' ')
                lines.append(f'Dialogue: 0,{stamp(a,True)},{stamp(b,True)},Default,,0,0,0,,{"".join(pieces)}')
            continue
        else:
            display = ass_text(text)
        lines.append(f'Dialogue: 0,{stamp(seg["start"],True)},{stamp(seg["end"],True)},Default,,0,0,0,,{display}')
    if short.hook:
        lines.append(f'Dialogue: 1,0:00:00.00,{stamp(min(3,sum(i.end-i.start for i in intervals)),True)},Default,,0,0,0,,{{\\an8\\pos(540,220)}}{ass_text(short.hook)}')
    (directory / 'captions.ass').write_text('\n'.join(lines), encoding='utf-8')
    (directory / 'captions.srt').write_text('\n'.join(srt), encoding='utf-8')


def position_expression(keyframes, axis, start, offset):
    # Positions interpolate on the Short's edited timeline, not on raw timestamps.
    points = sorted(keyframes, key=lambda k: k.time)
    if not points:
        return '.5'
    expr = str(getattr(points[-1], axis))
    for a, b in reversed(list(zip(points, points[1:]))):
        av, bv = getattr(a, axis), getattr(b, axis)
        lerp = f'{av}+({bv}-{av})*(t+{offset}-{a.time})/{b.time-a.time}'
        expr = f'if(lt(t+{offset},{b.time}),{lerp},{expr})'
    return f'if(lt(t+{offset},{points[0].time}),{getattr(points[0],axis)},{expr})'


def source_crop(region):
    return f'crop=trunc(iw*{region.w}/2)*2:trunc(ih*{region.h}/2)*2:iw*{region.x}:ih*{region.y}'


def fit(w, h):
    return f'scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1'


def short_filter(short, separate_face=False, offset=0):
    graph = []
    if short.layout == 'fit':
        graph += ['[0:v]split=2[bg][fg]', '[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=30:5[back]',
                  f'[fg]{source_crop(short.game)},scale=1080:1920:force_original_aspect_ratio=decrease,setsar=1[front]',
                  '[back][front]overlay=(W-w)/2:(H-h)/2[v]']
    elif short.layout == 'crop':
        x = position_expression(short.keyframes, 'x', short.start, offset)
        y = position_expression(short.keyframes, 'y', short.start, offset)
        graph += [f"[0:v]{source_crop(short.game)},scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:x='(iw-ow)*({x})':y='(ih-oh)*({y})',setsar=1[v]"]
    else:
        game_dest = short.game_dest if short.layout == 'split' else type(short.game_dest)(x=0,y=.34,w=1,h=.66)
        face_dest = short.face_dest if short.layout == 'split' else type(short.face_dest)(x=0,y=0,w=1,h=.34)
        if separate_face:
            graph += ['[0:v]null[gsrc]', '[1:v]setpts=PTS-STARTPTS[fsrc]']
        else:
            graph += ['[0:v]split=2[gsrc][fsrc]']
        gw, gh = max(2,int(1080*game_dest.w)//2*2), max(2,int(1920*game_dest.h)//2*2)
        fw, fh = max(2,int(1080*face_dest.w)//2*2), max(2,int(1920*face_dest.h)//2*2)
        graph += [f'[gsrc]{source_crop(short.game)},{fit(gw,gh)}[game]',
                  f'[fsrc]{"null" if separate_face else source_crop(short.face)},{fit(fw,fh)}[face]',
                  '[game]pad=1080:1920:0:0:color=black[canvas]',
                  f'[canvas]drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill[empty]',
                  # Reuse game via split, because a filter output can be consumed once.
                  ]
        graph = [g for g in graph if not g.startswith('[game]pad') and not g.startswith('[canvas]drawbox')]
        graph += [f'[game]pad=1080:1920:{int(1080*game_dest.x)}:{int(1920*game_dest.y)}:color=black[canvas]',
                  f'[canvas][face]overlay={int(1080*face_dest.x)}:{int(1920*face_dest.y)}:eof_action=pass[v]']
    if short.zoom > 1:
        graph += [f'[v]scale=trunc(iw*{short.zoom}/2)*2:trunc(ih*{short.zoom}/2)*2,crop=1080:1920[vzoom]']
        label = 'vzoom'
    else:
        label = 'v'
    return graph, label


def render(source, intervals, output, job_id, short=None, preview=False):
    directory = output.parent
    directory.mkdir(parents=True, exist_ok=True)
    total = sum(i.end-i.start for i in intervals)
    if short:
        write_captions(directory, short, intervals)
    pieces, elapsed = [], 0.0
    source_path = store.ROOT / 'media' / source['file']
    source_meta = source['metadata']
    for n, item in enumerate(intervals):
        length = item.end-item.start
        args = ['-ss', item.start, '-t', length, '-i', source_path]
        if short and short.facecam_id and short.layout in ('facecam','split'):
            face = store.get('media', short.facecam_id)
            face_start = item.start + short.facecam_offset
            if face_start < 0 or face_start + length > face['metadata']['duration'] + .01:
                raise ValueError('Facecam offset does not cover this source interval')
            args += ['-ss', face_start, '-t', length, '-i', store.ROOT / 'media' / face['file']]
        if not source_meta['audio_tracks']:
            args += ['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']
        if short:
            graph, label = short_filter(short, bool(short.facecam_id), elapsed)
            graph += [f'[{label}]setpts=PTS-STARTPTS[out]']
            args += ['-filter_complex', ';'.join(graph), '-map', '[out]']
        else:
            args += ['-map', '0:v:0', '-vf', 'setpts=PTS-STARTPTS,setsar=1']
        track = short.audio_track if short else 0
        if source_meta['audio_tracks']:
            if track >= len(source_meta['audio_tracks']):
                raise ValueError('Selected audio track is unavailable')
            fade = min(.015, length/4)
            args += ['-map', f'0:a:{track}', '-af', f'asetpts=PTS-STARTPTS,aresample=48000,volume={short.volume if short else 1},afade=t=in:d={fade},afade=t=out:st={max(0,length-fade)}:d={fade}']
        else:
            args += ['-map',f'{2 if short and short.facecam_id and short.layout in ("facecam","split") else 1}:a:0']
        part = directory / f'part-{n:04}.mp4'
        args += ['-t',length,'-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-ac','2',part]
        store.update_job(job_id, message=f'Rendering section {n+1} of {len(intervals)}')
        run_ffmpeg(args, job_id, length, elapsed/total*.8, length/total*.8)
        pieces.append(part)
        elapsed += length
    # All entries are generated filenames, never user input or AI text.
    (directory / 'concat.txt').write_text('\n'.join(f"file '{p.name}'" for p in pieces), encoding='utf-8')
    args = ['-f','concat','-safe','1','-i','concat.txt']
    if short:
        filters = ['ass=captions.ass']
        if preview:
            filters += ['scale=360:640']
        args += ['-vf',','.join(filters),'-c:v','libx264','-preset','veryfast','-crf','23' if preview else '19']
    else:
        args += ['-c:v','copy']
    args += ['-c:a','aac','-movflags','+faststart',output.name]
    store.update_job(job_id, message='Finalizing MP4 and captions')
    run_ffmpeg(args, job_id, total, .8, .2, cwd=directory)
    result = probe(output)
    if abs(result['duration'] - total) > max(.25, len(intervals)*.06):
        raise RuntimeError('Rendered duration differs from the edit plan; export was not published')
    for part in pieces:
        part.unlink(missing_ok=True)
    return result
