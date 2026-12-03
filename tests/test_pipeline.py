import json
import subprocess
import time
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from backend.app import app
from backend import store
from backend.media import executable, probe, mapped_captions
from backend.models import Cut, Interval, Segment, Short, Project, kept_intervals, timeline_slice, validate_intervals


def wait(client,job):
    deadline=time.monotonic()+120
    while time.monotonic()<deadline:
        job=client.get('/api/jobs/'+job['id']).json()
        if job['status'] in ('failed','cancelled'):
            pytest.fail(job['message'])
        if job['status']=='complete':
            return job
        time.sleep(.1)
    pytest.fail('Job timed out')


@pytest.fixture(scope='module')
def client():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope='module')
def source():
    folder=store.ROOT/'fixtures'
    folder.mkdir(exist_ok=True)
    path=folder/'recording.mp4'
    subprocess.run([executable('ffmpeg'),'-v','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=30',
                    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-f','lavfi','-i','sine=frequency=880:sample_rate=48000',
                    '-map','0:v','-map','1:a','-map','2:a','-t','5','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',str(path)],check=True)
    return path


@pytest.fixture(scope='module')
def project(client,source):
    data=source.read_bytes()
    upload=client.post('/api/uploads',json={'name':'recording.mp4','size':len(data)}).json()
    id=upload['id']
    assert client.put(f'/api/uploads/{id}?offset=0',content=data[:1000]).status_code==200
    assert client.get(f'/api/uploads/{id}').json()['offset']==1000
    assert client.put(f'/api/uploads/{id}?offset=0',content=data[:1000]).status_code==409
    assert client.post(f'/api/uploads/{id}/complete').status_code==409
    assert client.put(f'/api/uploads/{id}?offset=1000',content=data[1000:]).status_code==200
    job=wait(client,client.post(f'/api/uploads/{id}/complete').json())
    assert client.post(f'/api/uploads/{id}/complete').json()['id']==job['id']
    p=client.post('/api/projects',json={'name':'Synthetic gameplay','media_id':id}).json()
    return p


def get_project(client,project):
    return client.get('/api/projects/'+project['id']).json()['project']


def test_timestamp_validation_and_restore():
    with pytest.raises(ValidationError): Interval(start=3,end=2)
    with pytest.raises(ValidationError): Interval(start=float('nan'),end=2)
    with pytest.raises(ValueError): validate_intervals([Interval(start=0,end=9)],5)
    with pytest.raises(ValueError): validate_intervals([Interval(start=0,end=3),Interval(start=2,end=4)],5)
    cut=Cut(id='c',start=1,end=3)
    assert kept_intervals([cut],5)==[Interval(start=0,end=1),Interval(start=3,end=5)]
    cut.removed=False
    assert kept_intervals([cut],5)==[Interval(start=0,end=5)]
    cut.removed=True;cut.locked=True
    assert kept_intervals([cut],5)==[Interval(start=0,end=5)]


def test_episode_timeline_mapping_and_caption_sync():
    intervals=timeline_slice([Interval(start=0,end=1),Interval(start=3,end=5)],.5,2)
    assert intervals==[Interval(start=.5,end=1),Interval(start=3,end=4)]
    captions=mapped_captions([Segment(start=3,end=4,text='A real word',words=[{'start':3.1,'end':3.5,'text':'win'}])],intervals)
    assert captions[0]['start']==.5
    assert captions[0]['words'][0]['start']==pytest.approx(.6)
    assert captions[0]['words'][0]['end']==1


def test_local_request_protection(client):
    assert client.post('/api/uploads',json={'name':'file.mp4','size':10},headers={'Origin':'https://evil.example'}).status_code==403
    assert client.get('/api/health',headers={'host':'evil.example'}).status_code==403


def test_reject_bad_project_and_stale_save(client,project):
    p=get_project(client,project)
    p['cuts']=[Cut(id='bad',start=1,end=20).model_dump()]
    assert client.put('/api/projects/'+p['id'],json=p).status_code==422
    p=get_project(client,project)
    assert client.put('/api/projects/'+p['id'],json=p).status_code==200
    assert client.put('/api/projects/'+p['id'],json=p).status_code==409


def test_transcript_import_rejects_invalid_words(client,project):
    url=f'/api/media/{project["media_id"]}/transcript'
    assert client.put(url,json={'segments':[{'start':0,'end':1,'text':'oops','words':[{'start':0,'end':3,'text':'oops'}]}]}).status_code==422
    assert client.put(url,json={'segments':[{'start':0,'end':2,'text':'A close call!','words':[{'start':.1,'end':.5,'text':'A'},{'start':.6,'end':1,'text':'close'},{'start':1.1,'end':1.8,'text':'call!'}]}]}).status_code==200


def test_actual_episode_render_and_restore(client,project):
    p=get_project(client,project)
    p['cuts']=[Cut(id='remove',start=1,end=3,reason='Test removal').model_dump()]
    p=client.put('/api/projects/'+p['id'],json=p).json()
    j=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'export'}).json())
    path=store.ROOT/'exports'/j['id']/'video.mp4'
    meta=probe(path)
    assert meta['duration']==pytest.approx(3,abs=.15)
    assert meta['width']==640 and meta['height']==360
    assert meta['fps']=='30/1'
    assert client.get(f'/api/exports/{j["id"]}/video.mp4').content[:4]==path.read_bytes()[:4]
    assert client.get(f'/api/exports/{j["id"]}/not-real.mp4').status_code==404
    check_av_sync(path,3)
    p['cuts'][0]['removed']=False
    p=client.put('/api/projects/'+p['id'],json=p).json()
    restored=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'export'}).json())
    assert restored['result']['metadata']['duration']==pytest.approx(5,abs=.15)


def check_av_sync(path,expected):
    data=json.loads(subprocess.run([executable('ffprobe'),'-v','error','-show_streams','-of','json',str(path)],capture_output=True,text=True,check=True).stdout)
    streams=[s for s in data['streams'] if s['codec_type'] in ('video','audio')]
    assert len(streams)==2
    starts=[float(s.get('start_time',0)) for s in streams]
    ends=[float(s['duration']) for s in streams]
    assert abs(starts[0]-starts[1])<.08
    assert abs(ends[0]-ends[1])<.16
    assert abs(ends[0]-expected)<.16


@pytest.mark.parametrize('layout',['crop','fit','facecam','split'])
def test_real_vertical_exports(client,project,layout):
    p=get_project(client,project)
    s=Short(id='short-'+layout,start=.2,end=1.4,title='Actual test moment',layout=layout,approved=True,audio_track=1,
            keyframes=[{'time':0,'x':.1,'y':.5},{'time':1,'x':.9,'y':.5}],hook='A real test',
            captions=[{'start':.2,'end':1.3,'text':'Real words.','words':[{'start':.2,'end':.7,'text':'Real'},{'start':.8,'end':1.3,'text':'words.'}]}],
            caption_style={'active_word':True}).model_dump()
    p['shorts'].append(s)
    res=client.put('/api/projects/'+p['id'],json=p)
    assert res.status_code==200,res.text
    j=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'export','short_id':s['id']}).json())
    meta=j['result']['metadata']
    assert (meta['width'],meta['height'])==(1080,1920)
    assert meta['duration']==pytest.approx(1.2,abs=.1)
    check_av_sync(store.ROOT/'exports'/j['id']/'video.mp4',1.2)
    srt=client.get(f'/api/exports/{j["id"]}/captions.srt').text
    assert '00:00:00,000 --> 00:00:01,100' in srt
    assert 'Real words.' in srt
    detail=client.get('/api/projects/'+p['id']).json()
    assert any(d['short_id']==s['id'] for d in detail['duplicates'])


def test_edited_episode_short_retains_source_intervals(client,project):
    p=get_project(client,project)
    p['cuts']=[Cut(id='cut',start=1,end=3).model_dump()]
    p=client.put('/api/projects/'+p['id'],json=p).json()
    res=client.post(f'/api/projects/{p["id"]}/shorts',json={'source':'episode','start':.5,'end':2})
    assert res.status_code==200,res.text
    short=res.json()
    assert short['intervals']==[{'start':.5,'end':1},{'start':3,'end':4}]
    j=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'preview','short_id':short['id']}).json())
    meta=j['result']['metadata']
    assert (meta['width'],meta['height'])==(360,640)
    assert meta['duration']==pytest.approx(1.5,abs=.15)


def test_batch_cancel_retry_and_job_recovery(client,project):
    jobs=client.post(f'/api/projects/{project["id"]}/batch').json()
    assert len(jobs)==4
    # Queue jobs before cancelling; the worker cannot finish all four immediately.
    last=jobs[-1]
    assert client.post('/api/jobs/'+last['id']+'/cancel').json()['status']=='cancelled'
    retried=client.post('/api/jobs/'+last['id']+'/retry').json()
    assert retried['id']!=last['id']
    for j in jobs[:-1]:
        wait(client,j)
    wait(client,retried)
    store.update_job(last['id'],status='running')
    store.init()
    assert store.job(last['id'])['status'] in ('queued','running')
    # Prevent recovery from doing a second unnecessary render.
    client.post('/api/jobs/'+last['id']+'/cancel')


def test_missing_ai_never_returns_fake_proposals(client,project,monkeypatch):
    monkeypatch.delenv('AI_MODEL',raising=False)
    j=client.post(f'/api/projects/{project["id"]}/jobs',json={'kind':'shorts'}).json()
    deadline=time.monotonic()+10
    while time.monotonic()<deadline:
        j=client.get('/api/jobs/'+j['id']).json()
        if j['status']=='failed':break
        time.sleep(.1)
    assert j['status']=='failed'
    assert j['result'] is None
    assert 'provider' in j['message'].lower()


def test_provider_proposals_and_framing_are_validated_and_reviewed(client,project,monkeypatch):
    from backend import analysis
    monkeypatch.setenv('AI_MODEL','simulated-contract-test')
    monkeypatch.setenv('AI_API_KEY','test-not-a-real-key')
    monkeypatch.setenv('AI_SEND_FRAMES','true')
    # Exercise the entire worker/apply path without sending any private data.
    monkeypatch.setattr(analysis,'provider',lambda prompt,content: {
        'shorts':[{'start':.1,'end':1.8,'title':'A close call','reason':'Transcript says close call; reaction preserved',
                   'confidence':.75,'hook':'That was close!','description':'An actual source reaction.'}]})
    p=get_project(client,project)
    job=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'shorts'}).json())
    result=job['result']['proposals']
    assert len(result)==1 and result[0]['start']==0
    assert result[0]['end']==3
    # Proposals do not modify a project until explicitly applied.
    assert len(get_project(client,p)['shorts'])==len(p['shorts'])
    applied=client.post(f'/api/jobs/{job["id"]}/apply',json={'expected_revision':p['revision']})
    assert applied.status_code==200,applied.text
    updated=applied.json()
    assert len(updated['shorts'])==len(p['shorts'])+1
    # Applying again is rejected, preventing duplicate proposal insertion.
    assert client.post(f'/api/jobs/{job["id"]}/apply',json={'expected_revision':updated['revision']}).status_code==409
    short=updated['shorts'][-1]
    monkeypatch.setattr(analysis,'provider',lambda prompt,content: {
        'keyframes':[{'time':0,'x':.4,'y':.5},{'time':2,'x':.6,'y':.5}],
        'caption_y':.65,'warnings':['Check the HUD between sampled frames'],
        'explanation':'Center the action and leave the lower HUD clear.','confidence':.7})
    framing=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'framing','short_id':short['id']}).json())
    assert framing['result']['framing']['confidence']==.7
    applied=client.post(f'/api/jobs/{framing["id"]}/apply',json={'expected_revision':updated['revision']})
    assert applied.status_code==200,applied.text
    assert applied.json()['shorts'][-1]['caption_style']['y']==.65
    assert len(applied.json()['shorts'][-1]['keyframes'])==2
    monkeypatch.setattr(analysis,'provider',lambda prompt,content: {'shorts':[{'start':0,'end':999,'title':'Invalid'}]})
    invalid=client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'shorts'}).json()
    deadline=time.monotonic()+15
    while time.monotonic()<deadline:
        invalid=client.get('/api/jobs/'+invalid['id']).json()
        if invalid['status']=='failed':break
        time.sleep(.1)
    assert invalid['status']=='failed'
    assert 'Invalid interval' in invalid['message']


def test_separate_facecam_and_silent_video_export(client,project):
    p=get_project(client,project)
    short=Short(id='separate-facecam',start=.2,end=1,title='Separate camera',layout='facecam',
                facecam_id=p['media_id'],facecam_offset=.5)
    p['shorts'].append(short.model_dump())
    saved=client.put('/api/projects/'+p['id'],json=p)
    assert saved.status_code==200,saved.text
    job=wait(client,client.post(f'/api/projects/{p["id"]}/jobs',json={'kind':'export','short_id':short.id}).json())
    check_av_sync(store.ROOT/'exports'/job['id']/'video.mp4',.8)
    p=saved.json();p['shorts'][-1]['facecam_offset']=-1
    assert client.put('/api/projects/'+p['id'],json=p).status_code==422
    # Also verify recordings with no audio get a synchronized silent AAC track.
    path=store.ROOT/'fixtures'/'silent.mp4'
    subprocess.run([executable('ffmpeg'),'-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30',
                    '-t','1','-c:v','libx264','-an',str(path)],check=True)
    id=store.uid()
    target=store.ROOT/'media'/(id+'.mp4')
    target.write_bytes(path.read_bytes())
    media=store.put('media',{'id':id,'name':'silent.mp4','file':target.name,'status':'ready','metadata':probe(target)})
    silent_project=client.post('/api/projects',json={'media_id':id,'name':'Silent test'}).json()
    short=client.post(f'/api/projects/{silent_project["id"]}/shorts',json={'start':0,'end':.8,'source':'manual'}).json()
    job=wait(client,client.post(f'/api/projects/{silent_project["id"]}/jobs',json={'kind':'export','short_id':short['id']}).json())
    check_av_sync(store.ROOT/'exports'/job['id']/'video.mp4',.8)


def test_long_captions_are_grouped_without_changing_word_times():
    from backend.analysis import short_captions
    words=[{'start':i*.4,'end':i*.4+.3,'text':f'word{i}'} for i in range(14)]
    captions=short_captions([{'start':0,'end':6,'text':'source words','words':words}],0,6)
    assert [len(c.words) for c in captions]==[6,6,2]
    assert captions[1].words[0].start==words[6]['start']
    assert [w.text for c in captions for w in c.words]==[w['text'] for w in words]


def test_ai_never_bisects_speech_or_pads_into_next_utterance(monkeypatch):
    from backend import analysis
    monkeypatch.setenv('AI_MODEL','simulated-contract-test')
    monkeypatch.setenv('AI_API_KEY','test-not-a-real-key')
    monkeypatch.setenv('AI_SEND_FRAMES','false')
    monkeypatch.setattr(analysis,'check_cancel',lambda id:None)
    monkeypatch.setattr(analysis,'analyze_audio',lambda media,id:{'silence':[]})
    monkeypatch.setattr(analysis,'get_transcript',lambda *args:{'segments':[
        {'start':0,'end':2,'text':'A complete reaction.','words':[]},
        {'start':2.5,'end':4.5,'text':'The next thought.','words':[]}]})
    monkeypatch.setattr(analysis,'provider',lambda prompt,content:{'cuts':[{'start':.5,'end':1.5,'reason':'Invalid mid-speech cut','confidence':.8}]})
    project=Project(id='contract',media_id='source',name='Speech boundary contract')
    media={'id':'source','metadata':{'duration':5}}
    with pytest.raises(ValueError,match='split a transcript utterance'):
        analysis.suggest(project,media,'no-job','episode',{})
    monkeypatch.setattr(analysis,'provider',lambda prompt,content:{'shorts':[{'start':0,'end':2.1,'title':'The full reaction','confidence':.8}]})
    result=analysis.suggest(project,media,'no-job','shorts',{})
    assert result[0]['end']==pytest.approx(2.46)
