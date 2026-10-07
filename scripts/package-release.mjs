#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { createReadStream } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { normalizeReleaseLinks } from './lib/release-files.mjs'

const root = process.cwd()
if (execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()) throw new Error('发布源码必须是已提交的干净工作树')
const output = path.resolve(process.env.RELEASE_OUTPUT_DIR || '.release-package')
if (output === root || !output.startsWith(root + path.sep)) throw new Error('发布输出必须位于独立工作目录')
await fs.mkdir(output, { recursive: false })
const commitSha = execFileSync('git', ['rev-parse','HEAD'], { encoding:'utf8' }).trim()
const releaseId = `release-${commitSha.slice(0,12)}-${process.env.GITHUB_RUN_ID || 'local'}`
for (const [component,filter] of [['server','server'],['judge','@oi-manager/judge']]) {
  execFileSync('pnpm', ['--filter',filter,'deploy','--prod','--legacy',path.join(output,component)], { cwd:root,stdio:'inherit' })
}
// pnpm deploy 不会携带工作区生成的 .prisma/client；在制品依赖目录重新生成。
execFileSync('pnpm',['--filter','server','exec','prisma','generate','--schema',path.join(output,'server/prisma/schema.prisma')],{cwd:root,stdio:'inherit'})
await fs.cp(path.join(root,'apps/web/.next/standalone'),path.join(output,'web'),{recursive:true,verbatimSymlinks:true})
await fs.cp(path.join(root,'apps/web/.next/static'),path.join(output,'web/apps/web/.next/static'),{recursive:true})
await fs.cp(path.join(root,'apps/web/public'),path.join(output,'web/apps/web/public'),{recursive:true})
await fs.mkdir(path.join(output,'router'))
await fs.copyFile('scripts/api-router.mjs',path.join(output,'router/api-router.mjs'))
await fs.copyFile('packages/shared/dist/runtime-identity.js',path.join(output,'router/runtime-identity.cjs'))
await fs.copyFile('scripts/start-versioned-web.mjs',path.join(output,'web/start-versioned-web.mjs'))
await fs.copyFile('packages/shared/dist/runtime-identity.js',path.join(output,'web/runtime-identity.cjs'))
// 单独打包审核模板；不把 .env/源码/上传资源放入制品。
await fs.cp('deploy/ops/templates',path.join(output,'readonly-templates'),{recursive:true})
for (const component of ['server','judge','web']) {
  await normalizeReleaseLinks(path.join(output,component),component==='web' ? null : path.join(root,'apps',component),output)
}
async function inspect(directory) {
  for (const item of await fs.readdir(directory,{withFileTypes:true})) {
    if (/^\.env($|\.)|\.(pem|key|dump|sqlite|db)$/.test(item.name)) throw new Error('制品包含秘密或业务数据')
    if (item.isDirectory()) await inspect(path.join(directory,item.name))
  }
}
await inspect(output)
execFileSync(process.execPath,[path.join(root,'scripts/verify-release-runtime.mjs'),output],{cwd:root,stdio:'inherit'})
async function digestTree(directory) {
  const entries=[]
  async function walk(dir) {
    for (const name of (await fs.readdir(dir)).sort()) {
      const file=path.join(dir,name); const s=await fs.lstat(file); const relative=path.relative(directory,file).replaceAll('\\','/')
      if (s.isSymbolicLink()) entries.push(`${relative}:link:${await fs.readlink(file)}\n`)
      else if (s.isDirectory()) await walk(file)
      else entries.push(`${relative}:file:${crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex')}\n`)
    }
  }
  await walk(directory)
  return crypto.createHash('sha256').update(entries.join('')).digest('hex')
}
const components={}
for (const component of ['server','judge','web','router']) components[component]=await digestTree(path.join(output,component))
components.worker=components.server; components.executor=components.server
const manifest={schemaVersion:1,repository:'carits/oi-manager',commitSha,releaseId,workflowPath:'.github/workflows/delivery.yml',runId:process.env.GITHUB_RUN_ID || null,target:{os:'linux',arch:'x64',libc:'glibc',nodeMajor:22},toolchain:{nodeVersion:process.version,pnpmVersion:execFileSync('pnpm',['--version'],{encoding:'utf8'}).trim(),judgeCompilerIdentity:'target-preflight-required',goJudgeVersion:null},components,webBuildId:(await fs.readFile('apps/web/.next/BUILD_ID','utf8')).trim(),migrations:[],runtimeConfigSchema:1,judgeProtocol:{minimum:1,maximum:1},buildInputs:{APP_ENV:'production',CSP_MODE:'enforce',NEXT_PUBLIC_API_URL:'',BACKEND_URL:'http://127.0.0.1:3002'},migrationInventory:[]}
for (const name of (await fs.readdir('apps/server/prisma/migrations')).sort()) {
  const file=path.join('apps/server/prisma/migrations',name,'migration.sql')
  try { manifest.migrationInventory.push({id:name,sha256:crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex')}) } catch (e) { if (e.code!=='ENOENT') throw e }
}
// migrations 由发布计划与目标现状比较生成；未知差异必须阻断，不能解释为空迁移。
await fs.writeFile(path.join(output,'release-manifest.json'),JSON.stringify(manifest,null,2)+'\n')
execFileSync('tar',['-czf',`${output}.tar.gz`,'-C',output,...(await fs.readdir(output)).sort()],{stdio:'inherit'})
const archiveHash=crypto.createHash('sha256')
for await (const chunk of createReadStream(`${output}.tar.gz`)) archiveHash.update(chunk)
const sha256=archiveHash.digest('hex')
await fs.writeFile(`${output}.sha256`,`${sha256}  ${path.basename(output)}.tar.gz\n`)
await fs.copyFile(path.join(output,'release-manifest.json'),`${output}.manifest.json`)
console.log(JSON.stringify({releaseId,commitSha,archiveSha256:sha256}))
