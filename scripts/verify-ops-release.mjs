import {verifyDelivery} from './lib/ops-package-verification.mjs'
import {execFileSync} from 'node:child_process'

await verifyDelivery('carits/oi-manager',['api','web','scheduler','executor'], async ({component,cwd,manifest}) => {
  // Web 完整启动与反代由 BOE/真实进程覆盖；此处只核对归档依赖与编译入口。
  if(component.name==='api')execFileSync(process.execPath,['--check','scripts/api-router.mjs'],{cwd,timeout:10000,stdio:'pipe',maxBuffer:8192})
  const code=component.name==='web'
    ? "const fs=require('node:fs');require('next');const routes=JSON.parse(fs.readFileSync('.next/server/app-paths-manifest.json','utf8'));if(!routes['/ops-version/route'])throw Error('missing');console.log(JSON.stringify({packageLoaded:true}))"
    : `if(require('@carits/oi-manager-judge-protocol').JUDGE_PROTOCOL_VERSION!==${JSON.stringify(manifest.compatibility.protocol)})throw Error('protocol');require('@oi-manager/contracts');require('@oi-manager/shared');const {PrismaClient}=require('@prisma/client');const prisma=new PrismaClient();console.log(JSON.stringify(require('./dist/modules/system/release-identity.js').processIdentitySnapshot(require('./dist/modules/system/release-identity.js').captureProcessIdentity(${JSON.stringify(component.name)}))));void prisma.$disconnect()`
  let result
  try {
    const stdout=execFileSync(process.execPath,['-e',code],{cwd,env:{PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C',TZ:'UTC',NODE_ENV:'production',DATABASE_URL:'postgresql://unused:unused@127.0.0.1:1/unused?schema=test',NEXT_TELEMETRY_DISABLED:'1'},encoding:'utf8',timeout:30000,maxBuffer:16384})
    result=JSON.parse(stdout.trim())
  } catch { throw new Error('主服务归档运行依赖或启动身份加载失败') }
  if(component.name==='web'?result.packageLoaded!==true:result.identityStatus!=='loaded'||result.releaseId!==component.contentDigest||result.commit!==manifest.commit||result.component!==component.name||!result.kernelBootId||!result.processStartTicks||!result.pid||!result.processBootId)throw new Error('主服务归档运行加载身份缺项')
})
console.log('准确归档依赖与启动身份检查完成；BOE、迁移兼容与生产门禁仍独立执行')
