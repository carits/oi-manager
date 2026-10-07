#!/usr/bin/env python3
"""对隔离恢复库导出的引用清单与资源归档逐字节核对，不写活动存储。"""
import hashlib
import json
from pathlib import Path, PurePosixPath
import sys
import tarfile
import datetime as dt
import os

def verify_pair(pair):
    references=[json.loads(line) for line in (pair/'restored-references.jsonl').read_text().splitlines() if line.strip()]
    inventory={}; links=[]; seen=set()
    with tarfile.open(pair/'storage.tar.gz','r:gz') as tar:
        for item in tar:
            name=str(PurePosixPath(item.name))
            if PurePosixPath(name).is_absolute() or '..' in PurePosixPath(name).parts or name in seen: raise SystemExit('归档路径无效')
            seen.add(name)
            if item.isdir(): continue
            if item.islnk(): links.append((name,str(PurePosixPath(item.linkname)))); continue
            if not item.isfile(): raise SystemExit('归档包含未支持对象')
            h=hashlib.sha256()
            with tar.extractfile(item) as stream:
                for chunk in iter(lambda:stream.read(1024*1024),b''): h.update(chunk)
            inventory[name]={'size':item.size,'sha256':h.hexdigest()}
    for name,target in links:
        if target not in inventory: raise SystemExit('归档硬链接目标缺失')
        inventory[name]=inventory[target]
    missing_hash=0
    for item in references:
        name=item['path']
        if name not in inventory or inventory[name]['size']!=item['size']: raise SystemExit('备份引用文件缺失或大小不匹配')
        if item['sha256']:
            if inventory[name]['sha256']!=item['sha256']: raise SystemExit('备份对象哈希不匹配')
        else: missing_hash+=1
    manifest={}
    for name in ['database.dump','storage.tar.gz','config.tar.gz']:
        h=hashlib.sha256()
        with (pair/name).open('rb') as f:
            for chunk in iter(lambda:f.read(1024*1024),b''): h.update(chunk)
        manifest[name]={'size':(pair/name).stat().st_size,'sha256':h.hexdigest()}
    inventory_body=json.dumps(inventory,sort_keys=True,separators=(',',':'))
    (pair/'resource-inventory.json').write_text(inventory_body)
    proof={'schemaVersion':1,'id':pair.name,'createdAt':dt.datetime.now(dt.timezone.utc).isoformat(),'status':'verified','offHost':False,'shortWritePause':True,'archives':manifest,'restore':{'databaseCounts':json.loads((pair/'restored-counts.txt').read_text()),'migrationCount':int((pair/'restored-migrations.txt').read_text()),'trackedResourceReferences':len(references),'referencesVerified':True,'referencesWithoutRecordedHash':missing_hash,'archiveFileCount':len(inventory),'inventorySha256':hashlib.sha256(inventory_body.encode()).hexdigest()},'certificateRecovery':'separate-root-backup-or-reissue','coverage':['TestdataObject','BlobObject','local-active-File'],'unverifiedCoverage':['legacy-URL-only-attachments','full-application-disaster-recovery']}
    temp=pair/'ops-proof.json.next'
    with temp.open('w') as out: out.write(json.dumps(proof,indent=2)+'\n'); out.flush(); os.fsync(out.fileno())
    temp.replace(pair/'ops-proof.json')
    descriptor=os.open(pair,os.O_RDONLY)
    try: os.fsync(descriptor)
    finally: os.close(descriptor)
    return {'verified':True,'referenceCount':len(references),'fileCount':len(inventory)}

if __name__ == '__main__':
    if len(sys.argv) != 2: raise SystemExit('需要固定备份身份')
    pair=Path(sys.argv[1]).resolve()
    if pair.parent!=Path('/data/oi-manager/backups/automatic') or not pair.name.startswith('pair-'):
        raise SystemExit('备份目标不在已批准目录')
    print(json.dumps(verify_pair(pair)))
