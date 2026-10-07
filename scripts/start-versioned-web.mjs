import { spawn } from 'node:child_process'
import path from 'node:path'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)
const { captureRuntimeIdentity, publishRuntimeIdentity }=require('./runtime-identity.cjs')
const identity=captureRuntimeIdentity('web')
publishRuntimeIdentity(identity)
const child=spawn(process.execPath,[path.resolve('apps/web/server.js')],{env:{...process.env,HOSTNAME:'127.0.0.1',PORT:'3000'},stdio:'inherit'})
for (const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>child.kill(signal))
child.once('exit',(code)=>process.exit(code ?? 1))
