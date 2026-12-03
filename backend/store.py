import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()
ROOT = Path(os.getenv('DATA_DIR', './data')).resolve()
ROOT.mkdir(parents=True, exist_ok=True)
for name in ('media', 'uploads', 'exports', 'cache'):
    (ROOT / name).mkdir(exist_ok=True)
LOCK = threading.RLock()


def db():
    con = sqlite3.connect(ROOT / 'editor.sqlite', timeout=30)
    con.row_factory = sqlite3.Row
    return con


def init():
    with db() as con:
        con.execute('PRAGMA journal_mode=WAL')
        con.executescript('''
        CREATE TABLE IF NOT EXISTS objects (kind TEXT, id TEXT, body TEXT, PRIMARY KEY(kind,id));
        CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, kind TEXT, project_id TEXT,
          status TEXT, progress REAL, message TEXT, payload TEXT, result TEXT, created REAL);
        CREATE TABLE IF NOT EXISTS exports (id TEXT PRIMARY KEY, project_id TEXT, short_id TEXT,
          media_id TEXT, intervals TEXT, files TEXT, created REAL);
        ''')
        con.execute("UPDATE jobs SET status='queued', message='Recovered after restart' WHERE status='running'")


def uid():
    return uuid.uuid4().hex


def put(kind, obj):
    with db() as con:
        con.execute('INSERT OR REPLACE INTO objects VALUES (?,?,?)', (kind, obj['id'], json.dumps(obj)))
    return obj


def get(kind, id):
    with db() as con:
        row = con.execute('SELECT body FROM objects WHERE kind=? AND id=?', (kind, id)).fetchone()
    if not row:
        raise KeyError(f'{kind} not found')
    return json.loads(row[0])


def all_objects(kind):
    with db() as con:
        rows = con.execute('SELECT body FROM objects WHERE kind=? ORDER BY rowid DESC', (kind,)).fetchall()
    return [json.loads(r[0]) for r in rows]


def enqueue(kind, project_id, payload):
    id = uid()
    with db() as con:
        con.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?,?)',
                    (id, kind, project_id, 'queued', 0, 'Queued', json.dumps(payload), None, time.time()))
    return job(id)


def job(id):
    with db() as con:
        row = con.execute('SELECT * FROM jobs WHERE id=?', (id,)).fetchone()
    if not row:
        raise KeyError('Job not found')
    item = dict(row)
    item['payload'] = json.loads(item['payload'])
    item['result'] = json.loads(item['result']) if item['result'] else None
    return item


def update_job(id, **fields):
    if 'result' in fields:
        fields['result'] = json.dumps(fields['result'])
    with db() as con:
        con.execute('UPDATE jobs SET ' + ','.join(f'{k}=?' for k in fields) + ' WHERE id=?', (*fields.values(), id))


def exports(project_id=None):
    with db() as con:
        rows = con.execute('SELECT * FROM exports' + (' WHERE project_id=?' if project_id else '') + ' ORDER BY created DESC',
                           (project_id,) if project_id else ()).fetchall()
    return [{**dict(r), 'files': json.loads(r['files']), 'intervals': json.loads(r['intervals'])} for r in rows]
