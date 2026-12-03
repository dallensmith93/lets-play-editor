import json
import threading
import time
import tempfile
from pathlib import Path
from . import store, analysis
from .models import Project, Short, Interval, kept_intervals, short_intervals, Segment
from .media import Cancelled, check_cancel, probe, render, run_ffmpeg, write_captions


def combine_recordings(job):
    sources = [store.get('media', key) for key in job['payload']['media_ids']]
    first = sources[0]['metadata']
    width, height = (max(2, first[key] // 2 * 2) for key in ('width', 'height'))
    rate = first['fps'] if first['fps'] not in ('0/0', '0/1') else '30'
    tracks = max(1, *(len(s['metadata']['audio_tracks']) for s in sources))
    total = sum(s['metadata']['duration'] for s in sources)
    target = store.ROOT / 'media' / (job['id'] + '.mp4')
    elapsed = 0
    with tempfile.TemporaryDirectory(dir=store.ROOT/'cache') as attempt:
        directory = Path(attempt)
        parts = []
        for index, source in enumerate(sources):
            meta = source['metadata']
            duration = meta['duration']
            count = len(meta['audio_tracks'])
            args = ['-i', store.ROOT/'media'/source['file']]
            if count < tracks:
                args += ['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']
            args += ['-map','0:v:0']
            for track in range(tracks):
                args += ['-map', f'0:a:{track}' if track < count else '1:a:0']
            name = f'part-{index}.mp4'
            args += ['-vf',f'scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={rate}',
                     '-af','apad','-t',duration,'-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-ac','2',directory/name]
            store.update_job(job['id'],message=f'Preparing recording {index+1} of {len(sources)}')
            run_ffmpeg(args,job['id'],duration,.95*elapsed/total,.95*duration/total)
            elapsed += duration
            parts.append(f"file '{name}'")
        (directory/'list.txt').write_text('\n'.join(parts),encoding='ascii')
        run_ffmpeg(['-f','concat','-safe','1','-i','list.txt','-map','0','-c','copy','-movflags','+faststart','sequence.mp4'],job['id'],total,.95,.05,cwd=directory)
        metadata = probe(directory/'sequence.mp4')
        (directory/'sequence.mp4').replace(target)
    store.put('media',{'id':job['id'],'file':target.name,'name':job['payload']['name'],'status':'ready','metadata':metadata,'sources':job['payload']['media_ids'],'created':time.time()})
    return {'media_id':job['id']}


def process(job):
    id, kind, payload = job['id'], job['kind'], job['payload']
    if kind == 'combine':
        return combine_recordings(job)
    if kind == 'ingest':
        media = store.get('media',payload['media_id'])
        path = store.ROOT/'media'/media['file']
        store.update_job(id,message='Inspecting source media')
        media['metadata'] = probe(path)
        media['status'] = 'ready'
        store.put('media',media)
        return {'media_id':media['id']}
    project = Project.model_validate(payload['project'])
    media = store.get('media',project.media_id)
    duration = media['metadata']['duration']
    if kind == 'proxy':
        path = store.ROOT/'media'/f'{media["id"]}-proxy.mp4'
        temporary = store.ROOT/'cache'/f'{id}-{store.uid()}-proxy.mp4'
        run_ffmpeg(['-i',store.ROOT/'media'/media['file'],'-map','0:v:0','-map','0:a:0?',
                    '-vf','scale=960:-2','-c:v','libx264','-preset','veryfast','-crf','28','-c:a','aac','-movflags','+faststart',temporary], id,duration)
        check_cancel(id)
        temporary.replace(path)
        media['proxy'] = path.name
        store.put('media',media)
        return {'media_id':media['id']}
    if kind == 'transcribe':
        return analysis.transcribe(media,id,payload.get('audio_track',0))
    if kind in ('shorts','episode'):
        proposals = analysis.suggest(project,media,id,kind,payload)
        # Result is reviewable and applied explicitly; concurrent edits are never overwritten.
        return {'proposals':proposals,'base_revision':project.revision,'kind':kind}
    if kind == 'framing':
        short = Short.model_validate(payload['short'])
        return {'framing':analysis.suggest_framing(short,media,id),'short_id':short.id,'base_revision':project.revision,'kind':kind}
    if kind in ('preview','export'):
        short = Short.model_validate(payload['short']) if payload.get('short') else None
        intervals = short_intervals(short,duration) if short else kept_intervals(project.cuts,duration)
        # Each attempt is isolated, including after an abrupt parent-process crash.
        # A surviving old FFmpeg child can only write its abandoned attempt folder.
        published = store.ROOT/'exports'/id
        directory = published/store.uid()
        output = directory/('preview.mp4' if kind=='preview' else 'video.mp4')
        metadata = render(media,intervals,output,id,short,kind=='preview')
        files = [output.name]
        if short:
            files += ['captions.srt']
            notes = {'title':short.title,'description':short.description,'hook':short.hook}
        else:
            transcript = analysis.get_transcript(media['id'])
            caption_short = Short(id='episode',start=0,end=duration,captions=[Segment.model_validate(s) for s in transcript['segments']])
            write_captions(directory,caption_short,intervals)
            files += ['captions.srt']
            notes = {'title':project.name,'goal':project.settings.goal,
                     'removed_sections':[c.model_dump() for c in project.cuts if c.removed and not c.locked],
                     'chapters': [{'time':0,'title':project.settings.goal or project.name}]}
        (directory/'edit-plan.json').write_text(json.dumps({'project':project.model_dump(),'short':short.model_dump() if short else None,
                                                          'source_intervals':[i.model_dump() for i in intervals]},indent=2),encoding='utf-8')
        (directory/'metadata.json').write_text(json.dumps(notes,indent=2),encoding='utf-8')
        files += ['edit-plan.json','metadata.json']
        check_cancel(id)
        for filename in files:
            (directory/filename).replace(published/filename)
        check_cancel(id)
        if kind=='export':
            with store.db() as con:
                con.execute('INSERT INTO exports VALUES (?,?,?,?,?,?,?)',
                            (id,project.id,short.id if short else None,media['id'],json.dumps([i.model_dump() for i in intervals]),json.dumps(files),time.time()))
        return {'export_id':id,'files':files,'metadata':metadata,'short_id':short.id if short else None}
    raise ValueError('Unknown job type')


def loop(stop):
    while not stop.is_set():
        with store.db() as con:
            row = con.execute("SELECT id FROM jobs WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
            if row:
                con.execute("UPDATE jobs SET status='running', message='Starting' WHERE id=? AND status='queued'",(row['id'],))
        if not row:
            stop.wait(.3)
            continue
        id = row['id']
        try:
            result = process(store.job(id))
            check_cancel(id)
            store.update_job(id,status='complete',progress=1,message='Complete',result=result)
        except Cancelled:
            store.update_job(id,status='cancelled',message='Cancelled; source and edits preserved')
        except Exception as error:
            if store.job(id)['status'] != 'cancelled':
                store.update_job(id,status='failed',message=str(error)[:4000])


def start():
    stop = threading.Event()
    thread = threading.Thread(target=loop,args=(stop,),daemon=True,name='media-worker')
    thread.start()
    return stop, thread
