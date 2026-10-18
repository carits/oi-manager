"""Checks that a changed process or release never yields a loaded version."""

import importlib.util
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch


SOURCE = Path(__file__).resolve().parents[1] / 'ops-collect-main-service-identities.py'
if os.name == 'nt':
    sys.modules['pwd'] = types.ModuleType('pwd')
    sys.modules['grp'] = types.ModuleType('grp')
SPEC = importlib.util.spec_from_file_location('main_service_identities', SOURCE)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
ARCHIVE = 'a' * 64
RELEASE = 'b' * 64
COMMIT = 'c' * 40
CWD = f'/opt/oi-manager/releases/{ARCHIVE}/apps/server'
BOOT = 'f1435d28-fdd2-418b-9af8-99857853eb27'
IDENTITY = {'schemaVersion': 1, 'component': 'scheduler', 'releaseId': RELEASE, 'commit': COMMIT}
INSTALLED = {'schemaVersion': 1, 'component': 'scheduler', 'contentDigest': RELEASE,
             'archiveDigest': ARCHIVE, 'commit': COMMIT}


class MainServiceFactsTest(unittest.TestCase):
    def collect(self, state=None, identity=None, installed=None, cwd=CWD):
        with patch.object(MODULE, 'systemd_state', side_effect=state or [('active', 42), ('active', 42)]), \
             patch.object(MODULE, 'process_start_ticks', side_effect=[123, 123]), \
             patch.object(MODULE.os, 'readlink', side_effect=[cwd, cwd]), \
             patch.object(MODULE, 'root_json', side_effect=[identity or IDENTITY, installed or INSTALLED]), \
             patch.object(MODULE.Path, 'read_text', return_value=BOOT):
            return MODULE.one_service('scheduler', 'oi-manager-worker.service', 'scheduler')

    def test_matching_process_and_release_is_loaded(self):
        item = self.collect()
        self.assertEqual(item['state'], 'loaded')
        self.assertEqual(item['releaseId'], RELEASE)
        self.assertEqual(item['archiveDigest'], ARCHIVE)
        self.assertEqual(item['startTicks'], '123')

    def test_restarted_process_is_unknown(self):
        item = self.collect(state=[('active', 42), ('active', 43)])
        self.assertEqual(item['state'], 'unknown')
        self.assertIsNone(item['releaseId'])

    def test_wrong_release_or_unexpected_cwd_is_unknown(self):
        self.assertEqual(self.collect(installed={**INSTALLED, 'contentDigest': 'd' * 64})['state'], 'unknown')
        self.assertEqual(self.collect(cwd='/tmp/other/apps/server')['state'], 'unknown')


if __name__ == '__main__':
    unittest.main()
