import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, rm, symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {runtimeFiles} from './ops-package-verification.mjs'
import {copyHoistedDependencies} from './ops-package-dependencies.mjs'

async function fixture(run) {
  const root=await mkdtemp(join(tmpdir(),'oi-runtime-archive-'))
  try {await run(root)} finally {await rm(root,{recursive:true,force:true})}
}

test('运行清单记录真实字节、规范化权限与稳定路径顺序',()=>fixture(async root=>{
  await mkdir(join(root,'apps','judge'),{recursive:true})
  await writeFile(join(root,'apps','judge','z.js'),'z',{mode:0o644})
  await writeFile(join(root,'apps','judge','a.js'),'a',{mode:0o644})
  const rows=await runtimeFiles(root)
  assert.deepEqual(rows.map(row=>row.path),['apps/judge/a.js','apps/judge/z.js'])
  assert.equal(rows[0].sha256,createHash('sha256').update('a').digest('hex'))
  assert.equal(rows[0].mode,0o444)
  assert.equal(rows[0].bytes,1)
}))

test('身份清单不自哈希，但仍计入实际展开字节限额',()=>fixture(async root=>{
  await mkdir(join(root,'apps','judge'),{recursive:true})
  await writeFile(join(root,'apps','judge','release-identity.json'),'fixture')
  await writeFile(join(root,'apps','judge','index.js'),'code')
  const budget={entries:0,bytes:0},rows=await runtimeFiles(root,'',budget)
  assert.deepEqual(rows.map(row=>row.path),['apps/judge/index.js'])
  assert.equal(budget.bytes,11)
}))

test('拒绝秘密文件、业务数据目录和不受支持的文件名',()=>fixture(async root=>{
  for(const name of ['.env','id.pem','cache.sqlite','secret key.json']){
    await writeFile(join(root,name),'isolated-fixture')
    await assert.rejects(runtimeFiles(root),/不安全/)
    await rm(join(root,name))
  }
  await mkdir(join(root,'testdata'))
  await assert.rejects(runtimeFiles(root),/不安全/)
}))

test('条目和总字节限额在哈希读取前阻断',()=>fixture(async root=>{
  await writeFile(join(root,'index.js'),'fixture')
  await assert.rejects(runtimeFiles(root,'',{entries:20000,bytes:0}),/不安全/)
  await assert.rejects(runtimeFiles(root,'',{entries:0,bytes:512*1024*1024}),/限额/)
}))

test('不会丢弃隔离 pnpm 虚拟库冒充完整生产依赖',()=>fixture(async root=>{
  const source=join(root,'source'),target=join(root,'target')
  await mkdir(join(source,'.pnpm'),{recursive:true})
  await assert.rejects(copyHoistedDependencies(source,target),/虚拟依赖库/)
}))

test('拒绝跨目录链接，不依赖实际业务队列或沙箱',{skip:process.platform==='win32'},()=>fixture(async root=>{
  const source=join(root,'source'),outside=join(root,'outside'),target=join(root,'target')
  await mkdir(source);await mkdir(outside)
  await writeFile(join(outside,'secret.json'),'isolated-fixture')
  await symlink(outside,join(source,'linked'))
  await assert.rejects(runtimeFiles(source),/不安全/)
  await assert.rejects(copyHoistedDependencies(source,target),/越界/)
}))
