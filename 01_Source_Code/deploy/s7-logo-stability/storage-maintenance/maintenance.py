#!/usr/bin/env python3
import argparse
import json
import re
import shutil
import subprocess
from datetime import datetime, timezone, timedelta
from pathlib import Path, PurePosixPath

ROOT = Path('/var/lib/s7-logo-archive')
STATE = [Path('/srv/frame/releases/state'), Path('/srv/heci-hr/deployment.json')]
IMAGE_TAG = re.compile(r'(frame-app:[a-f0-9]{40}|heci-hr:(?:(?:trial|hr[0-9]+)-)?[a-f0-9]{12,40})')

def select_images(images, containers, frame, hr, now):
    shas = frame.strip().splitlines()
    if len(shas) != 2 or not all(re.fullmatch('[a-f0-9]{40}', s) for s in shas):
        raise ValueError('Invalid FRAME release state')
    refs = ['frame-app:' + s for s in shas]
    for field in ['release', 'previous_release']:
        path = PurePosixPath(hr[field])
        if str(path.parent) != '/srv/heci-hr/releases' or not IMAGE_TAG.fullmatch('heci-hr:' + path.name):
            raise ValueError('Invalid HR release state')
        refs.append('heci-hr:' + path.name)
    if hr['image'] != refs[2]:
        raise ValueError('HR current image differs from release')
    by_tag = {tag: i['Id'] for i in images for tag in (i.get('RepoTags') or [])}
    if any(tag not in by_tag for tag in refs):
        raise ValueError('Current or rollback image missing')
    used = {c['Image'] for c in containers}
    if not {by_tag[refs[0]], by_tag[refs[2]]}.issubset(used):
        raise ValueError('Current releases are not referenced by containers')
    protected = used | {by_tag[tag] for tag in refs}
    return [i for i in images if i['Id'] not in protected and i.get('RepoTags')
            and all(IMAGE_TAG.fullmatch(t) for t in i['RepoTags'])
            and datetime.fromisoformat(i['Created'].replace('Z', '+00:00')) < now - timedelta(days=7)]

def select_stages(names, now):
    names = sorted((n for n in names if re.fullmatch(r'snapshot-\d{8}T\d{6}Z', n)), reverse=True)
    return sorted(n for n in names[2:] if datetime.strptime(n, 'snapshot-%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc) < now - timedelta(days=7))

def output(*args):
    return subprocess.check_output(args, text=True).strip()

def containers():
    ids = output('docker', 'ps', '-aq').split()
    if not ids:
        raise ValueError('No containers; refusing image cleanup')
    return [{'Id': c['Id'], 'Image': c['Image'], 'StartedAt': c['State']['StartedAt'],
             'Status': c['State']['Status'], 'Health': c['State'].get('Health', {}).get('Status')}
            for c in json.loads(output('docker', 'inspect', *ids))]

def main():
    import fcntl
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    with open('/run/lock/logo-storage-maintenance.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        now = datetime.now(timezone.utc)
        before = containers()
        if any(c['Status'] == 'running' and c['Health'] not in (None, 'healthy') for c in before):
            raise ValueError('Unhealthy container; maintenance deferred')
        state = [p.read_bytes() for p in STATE]
        recent_release = any(now.timestamp() - p.stat().st_mtime < 3600 for p in STATE)
        ids = sorted(set(output('docker', 'image', 'ls', '-aq', '--no-trunc').split()))
        images = json.loads(output('docker', 'image', 'inspect', *ids))
        selected = select_images(images, before, state[0].decode(), json.loads(state[1]), now)
        if recent_release:
            print('Image cleanup deferred: release changed within one hour', flush=True)
            selected = []
        print(json.dumps({'apply': args.apply, 'oldImages': [i['RepoTags'] for i in selected]}), flush=True)
        for image in selected:
            if [p.read_bytes() for p in STATE] != state or containers() != before:
                raise ValueError('Deployment changed; image cleanup stopped')
            live = json.loads(output('docker', 'image', 'inspect', image['Id']))[0]
            if sorted(live.get('RepoTags') or []) != sorted(image['RepoTags']):
                raise ValueError('Image tags changed; cleanup stopped')
            if args.apply:
                print(output('docker', 'image', 'rm', '--no-prune', *image['RepoTags']), flush=True)
        if args.apply:
            subprocess.run(['docker', 'builder', 'prune', '--all', '--force', '--filter', 'until=168h'], check=True)
        if ROOT.resolve() != ROOT or ROOT.stat().st_uid != 0 or ROOT.stat().st_mode & 0o077:
            raise ValueError('Unsafe snapshot root')
        with open(ROOT / 'backup.lock', 'a') as backup_lock:
            try:
                fcntl.flock(backup_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                print('Snapshot cleanup skipped: backup running', flush=True)
            else:
                stages = select_stages([p.name for p in ROOT.iterdir() if p.is_dir()], now)
                for name in stages:
                    path = ROOT / name
                    if path.is_symlink() or path.resolve() != path or path.stat().st_uid != 0:
                        raise ValueError('Unsafe snapshot staging path')
                    print('Expired temporary snapshot: ' + name, flush=True)
                    if args.apply:
                        shutil.rmtree(path)
        if args.apply:
            subprocess.run(['journalctl', '--vacuum-time=14d', '--vacuum-size=512M'], check=True)
        if containers() != before:
            raise ValueError('Container state changed during maintenance')
        print(json.dumps({'completed': True, 'apply': args.apply, 'containersUnchanged': True,
                          'freeGiB': round(shutil.disk_usage('/').free / 1024**3, 2)}), flush=True)

if __name__ == '__main__':
    main()
