import {readFile, readdir, lstat, stat, mkdtemp, mkdir, rm} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve, join, dirname, basename} from 'node:path'
import {hasForbiddenRuntimePath,isSafeRuntimePath,maximumRuntimeEntries,maximumRuntimeFileBytes} from './ops-runtime-path-policy.mjs'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
async function fileDigest(file) { const hash=createHash('sha256'); for await (const bytes of createReadStream(file)) hash.update(bytes); return hash.digest('hex') }

export async function runtimeFiles(root, prefix='', budget={entries:0,bytes:0}) {
  const rows=[]
  for (const name of (await readdir(root)).sort()) {
    const path=prefix?`${prefix}/${name}`:name, file=join(root,name), info=await lstat(file)
    if (++budget.entries>maximumRuntimeEntries || !isSafeRuntimePath(path) || info.isSymbolicLink() || !info.isFile()&&!info.isDirectory() || hasForbiddenRuntimePath(path)) throw new Error('制品展开后的路径或文件类型不安全')
    if (info.isDirectory()) rows.push(...await runtimeFiles(file,path,budget))
    else {
      if (info.size>maximumRuntimeFileBytes(path) || (budget.bytes+=info.size)>512*1024*1024) throw new Error('制品展开后超过运行限额')
      if (!path.endsWith('/release-identity.json')) rows.push({path,mode:info.mode&0o111?0o555:0o444,sha256:await fileDigest(file),bytes:info.size})
    }
  }
  return rows.sort((a,b)=>a.path.localeCompare(b.path,'en'))
}

/** CI 在另一全新目录读取实际归档，验证字节与运行解析闭包；不是 BOE/生产健康证明。 */
export async function verifyDelivery(repository, componentNames, runtimeCheck) {
  const output=resolve('.ops-release'), manifestFile=join(output,'manifest.json')
  if ((await stat(manifestFile)).size>65536) throw new Error('制品清单过大')
  const manifest=JSON.parse(await readFile(manifestFile,'utf8'))
  if (process.platform!=='linux'||process.arch!=='x64'||process.versions.node!=='24.21.0'||manifest.repository!==repository||manifest.commit!==process.env.GITHUB_SHA||manifest.runId!==Number(process.env.GITHUB_RUN_ID)||manifest.runAttempt!==Number(process.env.GITHUB_RUN_ATTEMPT)||manifest.workflowPath!=='.github/workflows/ops-release.yml'||manifest.sourceBranch!=='main'||manifest.platform?.nodeVersion!=='24.21.0'||manifest.platform?.arch!=='x64'||manifest.platform?.os!=='linux'||manifest.platform?.libc!=='glibc'||manifest.components?.length!==componentNames.length||new Set(manifest.components.map(c=>c.name)).size!==componentNames.length||componentNames.some(name=>!manifest.components.some(c=>c.name===name))) throw new Error('制品或构建身份不符')
  const temporary=await mkdtemp(join(output,'verify-'))
  try {
    for (const component of manifest.components) {
      if (!componentNames.includes(component.name)||component.archive!==`components/${component.name}.tar.gz`||!/^[a-f0-9]{64}$/.test(component.sha256)||!/^[a-f0-9]{64}$/.test(component.contentDigest)) throw new Error('组件归档身份不符')
      const archive=join(output,component.archive)
      if ((await stat(archive)).size!==component.bytes||await fileDigest(archive)!==component.sha256) throw new Error('待测试的归档字节不符')
      const extracted=join(temporary,component.name)
      // 只解包本 job 生成且已核对哈希的固定归档；目标是本次新建 CI 隔离目录。
      await mkdir(extracted)
      execFileSync('tar',['--extract','--gzip','--no-same-owner','--no-same-permissions','--file',archive,'--directory',extracted],{stdio:'pipe',maxBuffer:1024*1024})
      const rows=await runtimeFiles(extracted)
      if (digest(JSON.stringify({component:component.name,files:rows}))!==component.contentDigest) throw new Error('解包后的准确内容摘要不符')
      const app=component.name==='web'?'web':component.name==='judge'?'judge':'server', cwd=join(extracted,'apps',app)
      const identity=JSON.parse(await readFile(join(cwd,'release-identity.json'),'utf8'))
      if (Object.keys(identity).length!==4||identity.schemaVersion!==1||identity.component!==component.name||identity.releaseId!==component.contentDigest||identity.commit!==manifest.commit) throw new Error('运行包启动清单不符')
      await runtimeCheck({component,cwd,manifest})
      if (await fileDigest(archive)!==component.sha256) throw new Error('验证期间归档字节已变化')
    }
  } finally {
    if (dirname(temporary)!==output||!basename(temporary).startsWith('verify-')) throw new Error('隔离验证目录边界不符')
    await rm(temporary,{recursive:true,force:true})
  }
}
