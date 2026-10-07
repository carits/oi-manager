"""隔离归档核验：测试目录不进入正式备份根。"""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('backup_proof', Path(__file__).with_name('verify-backup-proof.py'))
proof = importlib.util.module_from_spec(spec)
spec.loader.exec_module(proof)

@unittest.skipIf(os.name == 'nt', '目录 fsync 需 Linux 验证')
class BackupProofTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.pair = Path(self.temp.name)
        self.payload = b'isolated-fixture-only\n'
        self.archive('testdata/object')
        (self.pair / 'database.dump').write_bytes(b'isolated-dump-fixture')
        (self.pair / 'config.tar.gz').write_bytes(b'isolated-config-fixture')
        (self.pair / 'restored-counts.txt').write_text('{"Submission":0}')
        (self.pair / 'restored-migrations.txt').write_text('1')
        self.references(hashlib.sha256(self.payload).hexdigest())

    def archive(self, name):
        with tarfile.open(self.pair / 'storage.tar.gz', 'w:gz') as tar:
            item = tarfile.TarInfo(name)
            item.size = len(self.payload)
            tar.addfile(item, io.BytesIO(self.payload))

    def references(self, sha):
        (self.pair / 'restored-references.jsonl').write_text(json.dumps({
            'path': 'testdata/object', 'size': len(self.payload), 'sha256': sha,
        }) + '\n')

    def test_verified_proof_keeps_missing_coverage_explicit(self):
        self.references(None)
        result = proof.verify_pair(self.pair)
        self.assertTrue(result['verified'])
        record = json.loads((self.pair / 'ops-proof.json').read_text())
        self.assertFalse(record['offHost'])
        self.assertEqual(record['restore']['referencesWithoutRecordedHash'], 1)
        self.assertIn('full-application-disaster-recovery', record['unverifiedCoverage'])

    def test_wrong_hash_never_publishes_proof(self):
        self.references('0' * 64)
        with self.assertRaisesRegex(SystemExit, '哈希不匹配'):
            proof.verify_pair(self.pair)
        self.assertFalse((self.pair / 'ops-proof.json').exists())

    def test_archive_escape_never_publishes_proof(self):
        self.archive('../testdata/object')
        with self.assertRaisesRegex(SystemExit, '路径无效'):
            proof.verify_pair(self.pair)
        self.assertFalse((self.pair / 'ops-proof.json').exists())

if __name__ == '__main__':
    unittest.main()
