#!/usr/bin/env python3
"""Publish bounded, fixed-unit process/release facts for the local Ops Agent.

This root-owned collector accepts no unit, command, or path parameters. A failed
identity check yields null fields instead of falling back to a mutable slot.
"""

import datetime
import json
import os
from pathlib import Path
import pwd
import grp
import re
import stat
import subprocess


RELEASES = Path('/opt/oi-manager/releases')
OUTPUT = Path('/var/lib/oi-manager-node/verified/main-service-identities.json')
SERVICES = (
    ('router', 'oi-manager-api-router.service', 'api'),
    ('scheduler', 'oi-manager-worker.service', 'scheduler'),
    ('executor', 'oi-manager-executor@1.service', 'executor'),
)
RELEASE_PATTERN = re.compile(r'^/opt/oi-manager/releases/([0-9a-f]{64})/apps/server$')
DIGEST_PATTERN = re.compile(r'^[0-9a-f]{64}$')
COMMIT_PATTERN = re.compile(r'^[0-9a-f]{40}$')


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')


def systemd_state(unit):
    result = subprocess.run(
        ['systemctl', 'show', unit, '--property=ActiveState,MainPID', '--no-pager'],
        check=True, text=True, capture_output=True, timeout=3,
        env={'PATH': '/usr/bin:/bin', 'LANG': 'C'},
    )
    values = dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)
    return values['ActiveState'], int(values['MainPID'])


def process_start_ticks(pid):
    content = Path(f'/proc/{pid}/stat').read_text()
    assert content.startswith(f'{pid} (')
    tail = content[content.rfind(') ') + 2:].split()
    return int(tail[19])  # /proc stat field 22; tail begins at field 3.


def root_json(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        assert stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
        assert info.st_mode & 0o022 == 0 and info.st_size <= 4096
        content = os.read(fd, 4097)
        assert len(content) <= 4096
        return json.loads(content)
    finally:
        os.close(fd)


def one_service(name, unit, expected_component):
    observed = utc_now()
    unknown = {'service': name, 'unit': unit, 'state': 'unknown', 'component': expected_component,
               'releaseId': None, 'commit': None, 'archiveDigest': None, 'pid': None,
               'startTicks': None, 'kernelBootId': None, 'observedAt': observed}
    try:
        state, pid = systemd_state(unit)
        assert state == 'active' and pid > 0
        boot = Path('/proc/sys/kernel/random/boot_id').read_text().strip()
        assert re.fullmatch(r'[0-9a-f-]{36}', boot)
        ticks = process_start_ticks(pid)
        assert ticks > 0
        cwd = os.readlink(f'/proc/{pid}/cwd')
        match = RELEASE_PATTERN.fullmatch(cwd)
        assert match is not None
        archive = match.group(1)
        release_dir = RELEASES / archive
        identity = root_json(release_dir / 'apps/server/release-identity.json')
        installed = root_json(release_dir / 'installed.json')
        assert identity['schemaVersion'] == installed['schemaVersion'] == 1
        assert identity['component'] == installed['component'] == expected_component
        assert identity['commit'] == installed['commit'] and COMMIT_PATTERN.fullmatch(identity['commit'])
        assert identity['releaseId'] == installed['contentDigest'] and DIGEST_PATTERN.fullmatch(identity['releaseId'])
        assert installed['archiveDigest'] == archive
        assert systemd_state(unit) == (state, pid)
        assert process_start_ticks(pid) == ticks
        assert Path('/proc/sys/kernel/random/boot_id').read_text().strip() == boot
        assert os.readlink(f'/proc/{pid}/cwd') == cwd
        return {'service': name, 'unit': unit, 'state': 'loaded', 'component': expected_component,
                'releaseId': identity['releaseId'], 'commit': identity['commit'],
                'archiveDigest': archive, 'pid': pid, 'startTicks': str(ticks),
                'kernelBootId': boot, 'observedAt': observed}
    except (OSError, ValueError, KeyError, TypeError, AssertionError, subprocess.SubprocessError):
        return unknown


def main():
    assert os.geteuid() == 0
    parent = OUTPUT.parent
    base = parent.parent.lstat()
    assert stat.S_ISDIR(base.st_mode) and not parent.parent.is_symlink()
    assert base.st_uid == 0 and base.st_mode & 0o022 == 0
    info = parent.lstat()
    assert stat.S_ISDIR(info.st_mode) and not parent.is_symlink()
    assert info.st_uid == 0
    assert info.st_gid == grp.getgrnam('oi-manager-telemetry').gr_gid
    assert info.st_mode & 0o777 == 0o750
    services = [one_service(*spec) for spec in SERVICES]
    payload = {'schemaVersion': 1, 'generatedAt': utc_now(), 'quality':
               'available' if all(item['state'] == 'loaded' for item in services) else 'partial',
               'services': services}
    content = (json.dumps(payload, separators=(',', ':')) + '\n').encode()
    assert len(content) <= 4096
    temp = parent / f'.main-service-identities.{os.getpid()}.tmp'
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o640)
    try:
        os.fchown(fd, 0, info.st_gid)
        os.write(fd, content)
        os.fsync(fd)
    finally:
        os.close(fd)
    os.replace(temp, OUTPUT)


if __name__ == '__main__':
    main()
