#!/usr/bin/env python3
"""Copy bounded, registered API route snapshots into the Ops Agent allowlist.

Run locally as root from a systemd timer. This script neither queries application
data nor accepts paths from a remote request.
"""

import datetime
import hashlib
import json
import os
from pathlib import Path
import pwd
import grp
import stat
import subprocess
import time
import urllib.request

RAW = Path('/var/lib/oi-manager-runtime/metrics')
OUTPUT = Path('/var/lib/oi-manager-node/telemetry')
LIMIT = 98_304
SLOTS = {'3302': 'apiA', '3303': 'apiB'}


def safe_read(path):
    info = path.lstat()
    assert stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    assert info.st_uid == pwd.getpwnam('oi-manager').pw_uid
    assert not info.st_mode & 0o022 and info.st_size <= LIMIT
    return json.loads(path.read_text())


def atomic_source(name, value):
    content = (json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n').encode()
    assert len(content) <= LIMIT
    target = OUTPUT / (name + '.json')
    temp = OUTPUT / ('.' + name + f'.{os.getpid()}.tmp')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o640)
    try:
        with os.fdopen(fd, 'wb', closefd=False) as output:
            output.write(content)
            output.flush()
        os.fchown(fd, pwd.getpwnam('oi-manager-read').pw_uid,
                  grp.getgrnam('oi-manager-telemetry').gr_gid)
        os.fsync(fd)
    finally:
        os.close(fd)
    os.replace(temp, target)


def missing(name):
    return {'source': name, 'generatedAt': None, 'quality': 'missing', 'data': None}


def active(port):
    result = subprocess.run(['systemctl', 'is-active', '--quiet',
                             f'oi-manager-server@{port}.service'], check=False)
    return result.returncode == 0


def runtime_process(port):
    unit = f'oi-manager-server@{port}.service'
    pid = int(subprocess.check_output(['systemctl', 'show', unit,
                                       '-p', 'MainPID', '--value'], text=True, timeout=3).strip())
    assert pid > 0
    with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/readiness', timeout=3) as response:
        assert response.status == 200
        content = response.read(16_385)
        assert len(content) <= 16_384
        body = json.loads(content)
    assert body['status'] == 'ready'
    identity = body['runtime']
    assert identity['identityStatus'] == 'loaded' and identity['state'] == 'running'
    assert identity['pid'] == pid
    assert int(subprocess.check_output(['systemctl', 'show', unit,
                                        '-p', 'MainPID', '--value'], text=True, timeout=3).strip()) == pid
    return identity


def read_slot(port):
    catalog = safe_read(RAW / f'api-{port}-route-catalog.json')
    assert len(catalog['routes']) <= 1024
    if catalog['complete']:
        assert catalog['totalRoutes'] == len(catalog['routes'])
    else:
        assert catalog['totalRoutes'] > len(catalog['routes'])
    canonical = ''.join(f"{item['method']}\t{item['template']}\t{int(item['instrumented'])}\n"
                        for item in sorted(catalog['routes'], key=lambda value: value['method'] + ' ' + value['template']))
    assert hashlib.sha256(canonical.encode()).hexdigest() == catalog['registryDigest']
    window = safe_read(RAW / f'api-{port}-route-window.json')
    assert window['source'] == 'api-routes' and window['quality'] == 'available'
    assert window['data']['registryDigest'] == catalog['registryDigest']
    assert window['data']['windowComplete'] is True
    assert len(window['data']['instances']) == 1
    instance = window['data']['instances'][0]
    assert instance['slot'] == SLOTS[port]
    identity = runtime_process(port)
    assert instance['bootId'] == identity['processBootId']
    assert instance['releaseId'] == identity['releaseId']
    start = datetime.datetime.fromisoformat(window['windowStart'].replace('Z', '+00:00'))
    end = datetime.datetime.fromisoformat(window['windowEnd'].replace('Z', '+00:00'))
    assert (end - start).total_seconds() == 300
    assert window['windowId'] == 'api-routes:' + window['windowStart']
    assert 0 <= time.time() - end.timestamp() <= 600
    return catalog, window


def main():
    assert RAW.is_dir() and OUTPUT.is_dir()
    assert not RAW.is_symlink() and not OUTPUT.is_symlink()
    ports = [port for port in SLOTS if active(port)]
    if not ports:
        atomic_source('api-catalog', missing('api-catalog'))
        atomic_source('api-routes', missing('api-routes'))
        return
    try:
        snapshots = [read_slot(port) for port in ports]
        catalog = snapshots[0][0]
        assert all(item[0]['registryDigest'] == catalog['registryDigest'] for item in snapshots)
        assert all(item[1]['windowId'] == snapshots[0][1]['windowId'] for item in snapshots)
        now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
        catalog_source = {'source': 'api-catalog', 'generatedAt': now, 'quality': 'available', 'data': catalog}
        window = snapshots[0][1]
        instances = [item[1]['data']['instances'][0] for item in snapshots]
        total = sum(item[1]['data']['totalSeries'] for item in snapshots)
        truncated = any(item[1]['data']['truncated'] for item in snapshots)
        window['data']['instances'] = instances
        window['data']['totalSeries'] = total
        window['data']['truncated'] = truncated
        window['generatedAt'] = now
        while len((json.dumps(window, separators=(',', ':')) + '\n').encode()) > LIMIT:
            largest = max(instances, key=lambda item: len(item['routes']))
            assert largest['routes']
            largest['routes'].pop()
            window['data']['truncated'] = True
        atomic_source('api-catalog', catalog_source)
        atomic_source('api-routes', window)
    except (AssertionError, OSError, ValueError, KeyError, TypeError, json.JSONDecodeError):
        atomic_source('api-catalog', missing('api-catalog'))
        atomic_source('api-routes', missing('api-routes'))


if __name__ == '__main__':
    main()
