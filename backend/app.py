from __future__ import annotations

import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import Field
from . import store, worker, analysis
from .models import Model, Project, Short, Cut, Segment, Interval, kept_intervals, short_intervals, timeline_slice, validate_intervals

upload_locks: dict[str, asyncio.Lock] = {}


@asynccontextmanager
async def lifespan(app):
    store.init()
    stop, thread = worker.start()
    yield
    stop.set()
    thread.join(timeout=2)


app = FastAPI(title="Let's Play Editor",lifespan=lifespan)


@app.middleware('http')
async def local_only(request, call_next):
    # Prevent third-party pages from driving a local media server.
    host = request.headers.get('host','').split(':')[0]
    origin = request.headers.get('origin')
    if host not in ('localhost','127.0.0.1','testserver') or (origin and origin not in ('http://localhost:3000','http://127.0.0.1:3000','http://localhost:8000','http://127.0.0.1:8000')):
        return JSONResponse({'detail':'Only local application requests are allowed'},status_code=403)
    try:
        return await call_next(request)
    except KeyError as error:
        return JSONResponse({'detail':str(error)},status_code=404)
    except ValueError as error:
        return JSONResponse({'detail':str(error)},status_code=422)


@app.get('/api/health')
def health():
    return {'status':'ok','capabilities':analysis.capabilities()}


@app.get('/api/library')
def library():
    return {'media':store.all_objects('media'),'projects':store.all_objects('project')}


class UploadStart(Model):
    name: str = Field(min_length=1,max_length=250)
    size: int = Field(gt=0,le=2*1024**4)


@app.post('/api/uploads')
def upload_start(body: UploadStart):
    suffix = Path(body.name).suffix.lower()
    if suffix not in ('.mp4','.mov','.mkv'):
        raise HTTPException(422,'Upload an MP4, MOV or MKV file')
    id = store.uid()
    return store.put('upload',{'id':id,'name':Path(body.name).name,'size':body.size,'offset':0,'suffix':suffix,'status':'uploading'})


@app.get('/api/uploads/{id}')
def upload_status(id: str):
    upload = store.get('upload',id)
    path = store.ROOT/'uploads'/(upload['id']+'.part')
    if upload['status']=='uploading':
        upload['offset'] = path.stat().st_size if path.exists() else 0
    return upload


@app.put('/api/uploads/{id}')
async def upload_chunk(id: str, request: Request, offset: int):
    if offset < 0:
        raise HTTPException(422,'Invalid upload offset')
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > 8*1024**2:
            raise HTTPException(413,'Chunks must be 8 MiB or less')
    async with upload_locks.setdefault(id,asyncio.Lock()):
        upload = store.get('upload',id)
        if upload['status'] != 'uploading':
            raise HTTPException(409,'Upload is already finalized')
        path = store.ROOT/'uploads'/(upload['id']+'.part')
        actual = path.stat().st_size if path.exists() else 0
        if offset != actual:
            raise HTTPException(409,f'Resume from byte {actual}')
        if actual+len(data) > upload['size']:
            raise HTTPException(422,'Chunk exceeds declared file size')
        with path.open('ab') as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        upload['offset'] = actual+len(data)
        return store.put('upload',upload)


@app.post('/api/uploads/{id}/complete')
async def upload_complete(id: str):
    async with upload_locks.setdefault(id,asyncio.Lock()):
        upload = upload_status(id)
        if upload.get('job_id'):
            return store.job(upload['job_id'])
        if upload['offset'] != upload['size']:
            raise HTTPException(409,'Upload is incomplete')
        filename = upload['id'] + upload['suffix']
        (store.ROOT/'uploads'/(upload['id']+'.part')).replace(store.ROOT/'media'/filename)
        store.put('media',{'id':id,'name':upload['name'],'file':filename,'status':'inspecting','created':time.time()})
        job = store.enqueue('ingest','',{'media_id':id})
        upload.update(status='complete',job_id=job['id'])
        store.put('upload',upload)
        return job


class RecordingSequence(Model):
    media_ids: list[str] = Field(min_length=2)
    name: str = Field(min_length=1,max_length=200)


@app.post('/api/sequences')
def sequence(body: RecordingSequence):
    for key in body.media_ids:
        if store.get('media',key)['status'] != 'ready':
            raise HTTPException(409,'Finish importing each recording first')
    return store.enqueue('combine','',body.model_dump())


class NewProject(Model):
    media_id: str
    name: str = Field(min_length=1,max_length=200)


@app.post('/api/projects')
def new_project(body: NewProject):
    media = store.get('media',body.media_id)
    if media['status'] != 'ready':
        raise HTTPException(409,'Media inspection is not complete')
    return store.put('project',Project(id=store.uid(),name=body.name,media_id=body.media_id).model_dump())


@app.get('/api/projects/{id}')
def get_project(id: str):
    project = store.get('project',id)
    media = store.get('media',project['media_id'])
    return {'project':project,'media':media,'transcript':analysis.get_transcript(media['id']),
            'exports':store.exports(id),'duplicates':duplicate_warnings(project,media)}


def duplicate_warnings(project,media):
    warnings = []
    for short in project['shorts']:
        spans = short.get('intervals') or [{'start':short['start'],'end':short['end']}]
        length = sum(i['end']-i['start'] for i in spans)
        for export in store.exports():
            if export['media_id'] != media['id'] or not export['short_id']:
                continue
            overlap = sum(max(0,min(a['end'],b['end'])-max(a['start'],b['start'])) for a in spans for b in export['intervals'])
            if overlap/max(.001,length) >= .5:
                warnings.append({'short_id':short['id'],'export_id':export['id'],'overlap':round(overlap/length,2)})
    return warnings


def validate_project(project,media):
    duration = media['metadata']['duration']
    validate_intervals(project.cuts,duration)
    kept_intervals(project.cuts,duration)
    if len({s.id for s in project.shorts}) != len(project.shorts):
        raise ValueError('Short IDs must be unique')
    for short in project.shorts:
        intervals = short_intervals(short,duration)
        length = sum(i.end-i.start for i in intervals)
        times = [k.time for k in short.keyframes]
        if len(set(times)) != len(times) or any(t > length for t in times):
            raise ValueError('Crop keyframes need unique times within the Short')
        validate_intervals(short.captions,duration,False)
        for segment in short.captions:
            validate_intervals(segment.words,duration)
            if any(w.start < segment.start-.01 or w.end > segment.end+.01 for w in segment.words):
                raise ValueError('Word timestamps must be within their caption segment')
        if short.facecam_id:
            face = store.get('media',short.facecam_id)
            for interval in intervals:
                if interval.start+short.facecam_offset < 0 or interval.end+short.facecam_offset > face['metadata']['duration']+.01:
                    raise ValueError('Facecam offset does not cover the whole Short')


@app.put('/api/projects/{id}')
def save_project(id: str, project: Project):
    with store.LOCK:
        old = store.get('project',id)
        if project.id != id or project.media_id != old['media_id']:
            raise HTTPException(422,'Project identity cannot be changed')
        if project.revision != old['revision']:
            raise HTTPException(409,'Project changed elsewhere; reload before saving')
        validate_project(project,store.get('media',project.media_id))
        project.revision += 1
        return store.put('project',project.model_dump())


class TranscriptImport(Model):
    segments: list[Segment]
    audio_track: int = Field(default=0,ge=0,le=32)


@app.put('/api/media/{id}/transcript')
def import_transcript(id: str, body: TranscriptImport):
    media = store.get('media',id)
    duration = media['metadata']['duration']
    validate_intervals(body.segments,duration,False)
    for segment in body.segments:
        validate_intervals(segment.words,duration)
        if any(w.start < segment.start or w.end > segment.end for w in segment.words):
            raise HTTPException(422,'Word timestamps must be inside their segment')
    return store.put('transcript',{'id':f'{id}-track-{body.audio_track}','media_id':id,'audio_track':body.audio_track,
                                  'segments':[s.model_dump() for s in body.segments],'origin':'imported'})


class Selection(Model):
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    source: Literal['manual','raw','episode'] = 'manual'


@app.post('/api/projects/{id}/shorts')
def create_short(id: str, body: Selection):
    with store.LOCK:
        project = Project.model_validate(store.get('project',id))
        media = store.get('media',project.media_id)
        duration = media['metadata']['duration']
        if body.end <= body.start:
            raise HTTPException(422,'End must follow start')
        intervals = timeline_slice(kept_intervals(project.cuts,duration),body.start,body.end) if body.source=='episode' else [Interval(start=body.start,end=body.end)]
        validate_intervals(intervals,duration)
        short = Short(id=store.uid(),start=intervals[0].start,end=intervals[-1].end,source=body.source,
                      intervals=intervals if body.source=='episode' else [],
                      title=f'Short {len(project.shorts)+1}',
                      captions=analysis.short_captions(analysis.get_transcript(media['id'])['segments'],intervals[0].start,intervals[-1].end))
        project.shorts.append(short)
        project.revision += 1
        store.put('project',project.model_dump())
        return short


class JobRequest(Model):
    kind: Literal['proxy','transcribe','shorts','episode','framing','preview','export']
    short_id: str | None = None
    duration: str = Field(default='30–60 seconds',max_length=100)
    source: Literal['raw','episode'] = 'raw'
    revision: str = Field(default='',max_length=2000)
    audio_track: int = Field(default=0,ge=0,le=32)


@app.post('/api/projects/{id}/jobs')
def new_job(id: str, body: JobRequest):
    project = Project.model_validate(store.get('project',id))
    validate_project(project,store.get('media',project.media_id))
    payload = body.model_dump()
    payload['project'] = project.model_dump()
    if body.kind=='framing' and not body.short_id:
        raise HTTPException(422,'Choose a Short for AI framing')
    if body.short_id:
        short = next((s for s in project.shorts if s.id==body.short_id),None)
        if not short:
            raise HTTPException(404,'Short not found')
        payload['short'] = short.model_dump()
    return store.enqueue(body.kind,id,payload)


@app.post('/api/projects/{id}/batch')
def batch_export(id: str):
    project = Project.model_validate(store.get('project',id))
    validate_project(project,store.get('media',project.media_id))
    approved = [s for s in project.shorts if s.approved]
    if not approved:
        raise HTTPException(422,'Approve at least one Short first')
    return [store.enqueue('export',id,{'project':project.model_dump(),'short':s.model_dump()}) for s in approved]


@app.get('/api/jobs')
def jobs(compact: bool=False):
    with store.db() as con:
        if compact:
            rows = con.execute("""
                SELECT id, kind, project_id, status, progress, message, created,
                       json_extract(payload, '$.short.title') AS title,
                       CASE WHEN kind IN ('shorts','episode','framing','export','preview')
                            THEN result END AS result
                FROM jobs ORDER BY created DESC LIMIT 100
            """).fetchall()
            return [{**dict(row), 'payload': {'short': {'title': row['title']}},
                     'result': json.loads(row['result']) if row['result'] else None} for row in rows]
        rows = con.execute('SELECT id FROM jobs ORDER BY created DESC LIMIT 100').fetchall()
    return [store.job(row['id']) for row in rows]


@app.get('/api/jobs/{id}')
def get_job(id: str):
    return store.job(id)


@app.post('/api/jobs/{id}/cancel')
def cancel(id: str):
    job = store.job(id)
    if job['status'] in ('queued','running'):
        store.update_job(id,status='cancelled',message='Cancellation requested')
    return store.job(id)


@app.post('/api/jobs/{id}/retry')
def retry(id: str):
    job = store.job(id)
    if job['status'] not in ('failed','cancelled'):
        raise HTTPException(409,'Only failed or cancelled jobs can be retried')
    return store.enqueue(job['kind'],job['project_id'],job['payload'])


class ApplyResult(Model):
    expected_revision: int


@app.post('/api/jobs/{id}/apply')
def apply_result(id: str,body: ApplyResult):
    with store.LOCK:
        job = store.job(id)
        if job['status']!='complete' or job['kind'] not in ('shorts','episode','framing'):
            raise HTTPException(409,'No completed analysis to apply')
        project = Project.model_validate(store.get('project',job['project_id']))
        if project.revision != body.expected_revision or project.revision != job['result']['base_revision']:
            raise HTTPException(409,'Edits changed since analysis started. Review the saved suggestions and run analysis again to preserve your changes.')
        result = job['result'].get('proposals',[])
        if job['kind']=='framing':
            short = next((s for s in project.shorts if s.id==job['result']['short_id']),None)
            if short is None:
                raise HTTPException(409,'The Short was removed after analysis')
            from .models import Keyframe
            short.keyframes = [Keyframe.model_validate(k) for k in job['result']['framing']['keyframes']]
            short.caption_style.y = job['result']['framing']['caption_y']
        elif job['kind']=='shorts':
            project.shorts.extend(Short.model_validate(s) for s in result)
        else:
            project.cuts = [Cut.model_validate(c) for c in result]
        validate_project(project,store.get('media',project.media_id))
        project.revision += 1
        return store.put('project',project.model_dump())


@app.get('/api/media/{id}/video')
def media_video(id: str, original: bool=False):
    media = store.get('media',id)
    path = store.ROOT/'media'/(media['file'] if original else media.get('proxy',media['file']))
    return FileResponse(path,media_type='video/mp4' if path.suffix=='.mp4' else None)


@app.get('/api/exports/{id}/{filename}')
def download(id: str,filename: str):
    job = store.job(id)
    if job['status'] != 'complete' or filename not in (job.get('result') or {}).get('files',[]):
        raise HTTPException(404,'Export is not available')
    path = store.ROOT/'exports'/job['id']/filename
    if not path.is_file():
        raise HTTPException(404,'Export file was removed')
    return FileResponse(path,filename=filename)
