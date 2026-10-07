import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const mainRoot = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const judgeRoot = process.env.JUDGE_ROOT && fs.realpathSync(process.env.JUDGE_ROOT)
if (!judgeRoot || judgeRoot === mainRoot || judgeRoot.startsWith(`${mainRoot}${path.sep}`)) {
  throw new Error('Set JUDGE_ROOT to an independent Judge checkout; Main has no local sandbox smoke')
}
const script = path.join(judgeRoot, 'scripts/smoke-go-judge.mjs')
if (!fs.existsSync(script)) throw new Error('Independent Judge smoke script is missing')
const result = spawnSync(process.execPath, [script], { cwd: judgeRoot, env: process.env, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
