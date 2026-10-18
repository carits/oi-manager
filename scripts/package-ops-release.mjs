import {readFile,writeFile,mkdir,cp,readdir,lstat,stat} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {copyHoistedDependencies,copyPackageGraph} from './lib/ops-package-dependencies.mjs'
import {hasForbiddenRuntimePath,isSafeRuntimePath,maximumRuntimeEntries,maximumRuntimeFileBytes} from './lib/ops-runtime-path-policy.mjs'

const root=process.cwd(),commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
if(process.platform!=='linux'||process.arch!=='x64'||process.versions.node!=='24.21.0'||!/^[a-f0-9]{40}$/.test(commit)||process.env.GITHUB_SHA!==commit||process.env.GITHUB_REPOSITORY!=='carits/oi-manager'||process.env.GITHUB_REF!=='refs/heads/main'||!['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME))throw new Error('只允许固定可信主分支 CI 构建 Linux x64 制品')
const runId=Number(process.env.GITHUB_RUN_ID),runAttempt=Number(process.env.GITHUB_RUN_ATTEMPT)
if(!Number.isSafeInteger(runId)||!Number.isSafeInteger(runAttempt)||runId<1||runAttempt<1)throw new Error('CI 运行身份缺失')
const output=resolve('.ops-release'),components=join(output,'components');await mkdir(output);await mkdir(components)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
async function fileSha(file){const h=createHash('sha256');for await(const chunk of createReadStream(file))h.update(chunk);return h.digest('hex')}
async function inventory(dir,prefix='',budget={entries:0,bytes:0}){
  const rows=[]
  for(const name of (await readdir(dir)).sort()){
    const file=join(dir,name),path=(prefix?prefix+'/':'')+name,st=await lstat(file)
    if(hasForbiddenRuntimePath(path))throw new Error('运行包意外包含秘密或业务数据')
    if(++budget.entries>maximumRuntimeEntries||!isSafeRuntimePath(path)||st.isSymbolicLink()||!st.isFile()&&!st.isDirectory())throw new Error('运行包包含不支持的路径、链接或超过条目限额')
    if(st.isDirectory())rows.push(...await inventory(file,path,budget))
    else {if(st.size>maximumRuntimeFileBytes(path)||(budget.bytes+=st.size)>512*1024*1024-4096)throw new Error('运行文件超过制品限额或缺少身份清单余量');if(!path.endsWith('/release-identity.json'))rows.push({path,mode:st.mode&0o111?0o555:0o444,sha256:await fileSha(file),bytes:st.size})}
  }
  return rows.sort((a,b)=>a.path.localeCompare(b.path,'en'))
}
const manifestComponents=[]
async function assertFrozenDependencies(app,deployment){
  const source=JSON.parse(await readFile(join('apps',app,'package.json'),'utf8'))
  for(const name of Object.keys(source.dependencies??{})){
    const location=join('node_modules',name,'package.json')
    const built=JSON.parse(await readFile(join('apps',app,location),'utf8'))
    const packaged=JSON.parse(await readFile(join(deployment,location),'utf8'))
    if(built.version!==packaged.version)throw new Error(`部署依赖偏离冻结安装: ${app}/${name}`)
  }
}
const migrationReview=JSON.parse(await readFile('deploy/ops-release-policy.json','utf8'))
if(migrationReview.migrationByteNormalization!==undefined
  ||migrationReview.compatibility?.schemaMin!=='20261018060000_judge_drain_generation'
  ||migrationReview.compatibility?.schemaMax!=='20261018060000_judge_drain_generation'
  ||migrationReview.migrations?.length!==1
  ||migrationReview.migrations[0]?.id!=='20261018060000_judge_drain_generation')
  throw new Error('仅接受已审查的 Judge 排空迁移与准确 Schema；仓库迁移字节不得二次转换')
const migrationBytes=async id=>readFile(join('apps/server/prisma/migrations',id,'migration.sql'))
const protocol=createRequire(resolve('packages/judge-protocol/package.json'))('./dist/index.js')
if(migrationReview.compatibility.protocol!==protocol.JUDGE_PROTOCOL_VERSION)throw new Error('制品审查协议与实际构建协议不符')
const schemaChecksums={}
for(const entry of await readdir('apps/server/prisma/migrations',{withFileTypes:true})){
  if(!entry.isDirectory())continue
  if(!/^(?:[0-9]{8}|[0-9]{14})_[a-zA-Z0-9_-]{1,112}$/.test(entry.name))throw new Error('存在未识别的迁移版本格式，需先审查版本协议')
  schemaChecksums[entry.name]=sha(await migrationBytes(entry.name))
}
if(Object.keys(schemaChecksums).length>1000)throw new Error('迁移版本清单超限')
migrationReview.compatibility.schemaChecksums=schemaChecksums
if(!Array.isArray(migrationReview.migrations)||migrationReview.migrations.length>100||new Set(migrationReview.migrations.map(m=>m.id)).size!==migrationReview.migrations.length)throw new Error('增量迁移清单不完整或重复')
for(const m of migrationReview.migrations){
  if(!/^[0-9]{14}_[a-zA-Z0-9_-]+$/.test(m.id)||!m.reviewed||schemaChecksums[m.id]!==m.sha256||!schemaChecksums[m.baselineVersion]||m.baselineVersion>=m.id||schemaChecksums[m.baselineVersion]!==m.baselineChecksum||!['low','medium','high'].includes(m.lockRisk)||!Array.isArray(m.affectedObjects)||!m.affectedObjects.length||typeof m.dataVolumeRisk!=='string'||!m.dataVolumeRisk.trim()||typeof m.requiresMaintenanceWindow!=='boolean')throw new Error('增量迁移缺少准确 SQL、基线或风险审查，或 Prisma 版本顺序冲突')
  if(sha(await readFile(join('deploy/ops-migration-baselines',m.id+'.sql')))!==m.baselineSqlDigest)throw new Error('隔离迁移基线 SQL 未匹配审查摘要')
}
const bootstrapSql=execFileSync('pnpm',['--filter','server','exec','prisma','migrate','diff','--from-empty','--to-schema-datamodel','prisma/schema.prisma','--script'],{encoding:'utf8',maxBuffer:8*1024*1024})
// Judge 已独立发布；主仓库只产出四个主服务组件，API 双槽分别安装同一准确包。
for(const name of ['api','web','scheduler','executor']){
  const app=name==='web'?'web':'server',pkg=app
  const deployment=join(output,`deploy-${name}`);execFileSync('pnpm',['--filter',pkg,'deploy','--prod','--frozen-lockfile','--config.inject-workspace-packages=true','--config.node-linker=hoisted',deployment],{stdio:'inherit'})
  await assertFrozenDependencies(app,deployment)
  const stage=join(output,`runtime-${name}`),appRoot=join(stage,'apps',app);await mkdir(appRoot,{recursive:true})
  await copyHoistedDependencies(join(deployment,'node_modules'),join(appRoot,'node_modules'),deployment)
  await cp(join(deployment,'package.json'),join(appRoot,'package.json'))
  // pnpm 的 files 默认可能包含源码与测试；运行包只依赖明确产物与依赖，不执行安装钩子。
  if(app==='web'){
    // 构建缓存与类型生成不属于运行包；保留实际服务端/静态产物，不重写编译配置。
    const omitted=new Set(['cache','types','trace'].map(p=>resolve('apps/web/.next',p)))
    await cp('apps/web/.next',join(appRoot,'.next'),{recursive:true,filter:source=>!omitted.has(resolve(source))})
    // The systemd Web unit bind-mounts a private writable cache here; keep only the empty mount point in the immutable archive.
    await mkdir(join(appRoot,'.next','cache'))
    if(await stat('apps/web/public').catch(()=>null))await cp('apps/web/public',join(appRoot,'public'),{recursive:true})
    await cp('apps/web/next.config.js',join(appRoot,'next.config.js'))
  }
  else await cp(`apps/${app}/dist`,join(appRoot,'dist'),{recursive:true})
  if(app==='server'){
    const appRequire=createRequire(resolve('apps/server/package.json')),clientRequire=createRequire(appRequire.resolve('@prisma/client'))
    const generated=dirname(clientRequire.resolve('.prisma/client/default'))
    if(!generated.startsWith(root+'/'))throw new Error('Prisma 生成客户端来自当前构建之外')
    await cp(generated,join(appRoot,'node_modules','.prisma','client'),{recursive:true})
    await mkdir(join(appRoot,'database'),{recursive:true});await writeFile(join(appRoot,'database','boe-bootstrap.sql'),bootstrapSql)
  }
  if(name==='api'){
    // Router is a separate systemd process, but its fixed entry must come from
    // the same immutable, audited API archive used for first installation.
    await mkdir(join(appRoot,'scripts'),{recursive:true})
    await cp('scripts/api-router.mjs',join(appRoot,'scripts','api-router.mjs'))
    await cp('apps/server/prisma/schema.prisma',join(appRoot,'database','schema.prisma'))
    await cp('apps/server/prisma/migrations',join(appRoot,'database','migrations'),{recursive:true})
    // 迁移 CLI 和引擎来自冻结锁的可信 CI，目标机不联网安装或执行 npm 钩子。
    await copyPackageGraph('prisma',resolve('apps/server'),join(appRoot,'database','prisma-tool','node_modules'),root)
    await mkdir(join(appRoot,'database','migration-baselines'),{recursive:true})
    for(const m of migrationReview.migrations)await cp(join('deploy/ops-migration-baselines',m.id+'.sql'),join(appRoot,'database','migration-baselines',m.id+'.sql'))
  }
  const rows=await inventory(stage)
  if(rows.length>maximumRuntimeEntries||rows.reduce((n,r)=>n+r.bytes,0)>512*1024*1024)throw new Error('运行包超过已审核文件或体积限额')
  const contentDigest=sha(JSON.stringify({component:name,files:rows}));await writeFile(join(appRoot,'release-identity.json'),JSON.stringify({schemaVersion:1,releaseId:contentDigest,commit,component:name}))
  const archive=join(components,`${name}.tar.gz`)
  execFileSync('tar',['--format=ustar','--sort=name','--mtime=UTC 1970-01-01','--owner=0','--group=0','--numeric-owner','-czf',archive,'-C',stage,'apps'],{stdio:'inherit'})
  const bytes=(await stat(archive)).size;if(bytes>256*1024*1024)throw new Error('运行包超过下载限额')
  manifestComponents.push({name,archive:`components/${name}.tar.gz`,sha256:await fileSha(archive),bytes,contentDigest,dependencies:[]})
}
// 历史 migration 不作为未审增量重新执行；新迁移必须先由独立审批清单声明。
// 宿主镜像更新不能沿用旧构建输入许可；只取运行报告的 glibc 字段，不保存报告/环境。
const glibcRuntime=process.report.getReport().header.glibcVersionRuntime,runnerImage=process.env.ImageOS,runnerImageVersion=process.env.ImageVersion
if(runnerImage!=='ubuntu24'||!/^\d{8}[.][0-9]+[.][0-9]+$/.test(runnerImageVersion??'')||!/^\d+[.]\d+$/.test(glibcRuntime??''))throw new Error('构建镜像或 glibc 版本证据缺失')
const packageManagerVersion=execFileSync('pnpm',['--version'],{encoding:'utf8'}).trim()
if(packageManagerVersion!=='10.33.0')throw new Error('构建包管理器版本不符')
const buildInputs={APP_ENV:process.env.APP_ENV,CSP_MODE:process.env.CSP_MODE,NEXT_PUBLIC_API_URL:process.env.NEXT_PUBLIC_API_URL??'',BACKEND_URL:process.env.BACKEND_URL??'http://127.0.0.1:3002',runtimeNodeVersion:process.versions.node,packageManagerVersion,runnerImage,runnerImageVersion,glibcRuntime,protocol:protocol.JUDGE_PROTOCOL_VERSION,lockDigest:await fileSha('pnpm-lock.yaml')}
if(buildInputs.APP_ENV!=='production'||buildInputs.NEXT_PUBLIC_API_URL!=='')throw new Error('制品必须使用明确生产构建与同源 API')
const manifest={schemaVersion:1,repository:'carits/oi-manager',commit,runId,runAttempt,workflowPath:'.github/workflows/ops-release.yml',sourceBranch:'main',platform:{os:'linux',arch:'x64',libc:'glibc',nodeVersion:'24.21.0'},builtAt:new Date().toISOString(),compatibility:migrationReview.compatibility,buildInputsDigest:sha(JSON.stringify(buildInputs)),components:manifestComponents,migrations:migrationReview.migrations}
await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2))
if((await stat(join(output,'manifest.json'))).size>65536||manifestComponents.reduce((bytes,c)=>bytes+c.bytes,0)>255*1024*1024)throw new Error('完整交付制品超过 Ops 的 ZIP/清单限额')
console.log('已生成与准确提交及运行身份绑定的制品；尚需 BOE 与生产前置检查')
