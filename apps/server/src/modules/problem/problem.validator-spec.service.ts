import crypto from 'node:crypto'
import { prisma } from '../../prisma'
import type { JwtPayload } from '@oi-manager/shared'
import { compileJudgeProgram, createJudgeProgram, createJudgeProgramVersion, requireProgramCapability } from './problem.judge-program.service'
import { EVALUATION_LIMITS } from './problem.evaluation-budget.service'

export class ValidatorSpecError extends Error { constructor(public statusCode: number, public code: string, message: string, public data?: unknown) { super(message) } }
function fail(status: number, code: string, message: string, data?: unknown): never { throw new ValidatorSpecError(status, code, message, data) }
const ident = (value: unknown) => { const name = String(value || ''); if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) fail(422, 'VALIDATOR_SPEC_INVALID', `变量名 ${name || '—'} 无效`); return name }
const number = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Number(value) : fallback
const signedLongLiteral = (value: unknown, fallback: number) => `${Math.trunc(number(value, fallback))}LL`
function ref(value: unknown, known: Set<string>) { if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return String(value); const name = ident(value); if (!known.has(name)) fail(422, 'VALIDATOR_SPEC_INVALID', `长度引用 ${name} 尚未定义`); return name }
function q(value: unknown) { return JSON.stringify(String(value)) }

export function validateAndCompileSpec(raw: any) {
  if (!raw || raw.version !== 1 || !Array.isArray(raw.input) || !raw.input.length || raw.input.length > 256) fail(422, 'VALIDATOR_SPEC_INVALID', 'Validator DSL 必须为 version 1，并包含 1～256 个输入节点')
  const known = new Set<string>(), vectors = new Set<string>(), graphs = new Map<string, { n: string; directed: boolean }>()
  const lines = ['#include "testlib.h"', '#include <bits/stdc++.h>', 'using namespace std;', 'int main(int argc,char** argv){', 'registerValidation(argc,argv);']
  for (const node of raw.input) {
    const type = String(node?.type || ''), name = ident(node?.name)
    if (known.has(name)) fail(422, 'VALIDATOR_SPEC_INVALID', `变量 ${name} 重复`)
    if (type === 'int') lines.push(`long long ${name}=inf.readLong(${signedLongLiteral(node.min, -9007199254740991)},${signedLongLiteral(node.max, 9007199254740991)},${q(name)});`)
    else if (type === 'float') lines.push(`double ${name}=inf.readDouble(${number(node.min, -1e100)},${number(node.max, 1e100)},${q(name)});`)
    else if (type === 'string') lines.push(`string ${name}=inf.readToken(${q(String(node.pattern || '[^\\s]+'))},${q(name)});`)
    else if (type === 'array') {
      const length = ref(node.length, known), min = signedLongLiteral(node.element?.min, -9007199254740991), max = signedLongLiteral(node.element?.max, 9007199254740991)
      lines.push(`vector<long long> ${name}; ${name}.reserve(${length}); for(long long i=0;i<${length};++i) ${name}.push_back(inf.readLong(${min},${max},${q(`${name}[i]`)}));`); vectors.add(name)
    } else if (type === 'matrix') {
      const rows = ref(node.rows, known), cols = ref(node.cols, known), min = signedLongLiteral(node.element?.min, -9007199254740991), max = signedLongLiteral(node.element?.max, 9007199254740991)
      lines.push(`vector<vector<long long>> ${name}(${rows},vector<long long>(${cols})); for(long long i=0;i<${rows};++i) for(long long j=0;j<${cols};++j) ${name}[i][j]=inf.readLong(${min},${max},${q(`${name}[i][j]`)});`)
    } else if (type === 'edgeList') {
      const count = ref(node.count, known), vertices = ref(node.vertices, known), directed = node.directed === true
      lines.push(`vector<pair<int,int>> ${name}; ${name}.reserve(${count}); for(long long i=0;i<${count};++i){int u=inf.readInt(1,${vertices},"u"),v=inf.readInt(1,${vertices},"v"); ${name}.push_back({u,v});}`); graphs.set(name, { n: vertices, directed })
    } else fail(422, 'VALIDATOR_SPEC_INVALID', `暂不支持输入节点 ${type}`)
    known.add(name)
  }
  for (const assertion of Array.isArray(raw.assertions) ? raw.assertions : []) {
    const builtin = String(assertion?.builtin || ''), args = Array.isArray(assertion?.args) ? assertion.args.map(String) : []
    if (['array.distinct', 'array.sorted', 'array.permutation', 'array.allEqual'].includes(builtin)) {
      const target = ident(args[0]); if (!vectors.has(target)) fail(422, 'VALIDATOR_SPEC_INVALID', `${builtin} 需要数组变量`)
      if (builtin === 'array.distinct') lines.push(`{auto t=${target};sort(t.begin(),t.end());ensuref(unique(t.begin(),t.end())==t.end(),"${target} must be distinct");}`)
      if (builtin === 'array.sorted') lines.push(`ensuref(is_sorted(${target}.begin(),${target}.end()),"${target} must be sorted");`)
      if (builtin === 'array.allEqual') lines.push(`ensuref(${target}.empty()||all_of(${target}.begin(),${target}.end(),[&](auto x){return x==${target}[0];}),"${target} must be all equal");`)
      if (builtin === 'array.permutation') lines.push(`{auto t=${target};sort(t.begin(),t.end());for(int i=0;i<(int)t.size();++i)ensuref(t[i]==i+1,"${target} must be a permutation");}`)
    } else if (builtin.startsWith('graph.')) {
      const target = ident(args[0]), graph = graphs.get(target); if (!graph) fail(422, 'VALIDATOR_SPEC_INVALID', `${builtin} 需要 edgeList 变量`)
      lines.push(`{int N=${graph.n};vector<vector<int>> g(N+1);for(auto [u,v]:${target}){g[u].push_back(v);${graph.directed ? '' : 'g[v].push_back(u);'}}`)
      if (builtin === 'graph.isConnected' || builtin === 'graph.isTree') lines.push(`vector<int> vis(N+1);queue<int>q;q.push(1);vis[1]=1;while(!q.empty()){int u=q.front();q.pop();for(int v:g[u])if(!vis[v])vis[v]=1,q.push(v);}ensuref(count(vis.begin()+1,vis.end(),1)==N,"graph must be connected");${builtin === 'graph.isTree' ? `ensuref((int)${target}.size()==N-1,"graph must be a tree");` : ''}}`)
      else if (builtin === 'graph.isBipartite') lines.push('vector<int> c(N+1,-1);for(int s=1;s<=N;++s)if(c[s]<0){queue<int>q;q.push(s);c[s]=0;while(!q.empty()){int u=q.front();q.pop();for(int v:g[u]){ensuref(c[v]<0||c[v]!=c[u],"graph must be bipartite");if(c[v]<0)c[v]=c[u]^1,q.push(v);}}}}')
      else if (builtin === 'graph.isDAG') lines.push('vector<int>d(N+1);for(int u=1;u<=N;++u)for(int v:g[u])++d[v];queue<int>q;for(int i=1;i<=N;++i)if(!d[i])q.push(i);int seen=0;while(!q.empty()){int u=q.front();q.pop();++seen;for(int v:g[u])if(!--d[v])q.push(v);}ensuref(seen==N,"graph must be a DAG");}')
      else fail(422, 'VALIDATOR_SPEC_INVALID', `不支持断言 ${builtin}`)
    } else fail(422, 'VALIDATOR_SPEC_INVALID', `不支持断言 ${builtin}`)
  }
  lines.push(raw.strictEof === false ? 'return 0;}' : 'inf.readEof();return 0;}')
  const source = lines.join('\n'), specHash = crypto.createHash('sha256').update(JSON.stringify(raw)).digest('hex')
  if (Buffer.byteLength(source) > 256 * 1024) fail(413, 'VALIDATOR_SPEC_TOO_LARGE', 'Validator DSL 编译结果超过上限')
  return { source, specHash }
}

export async function createValidatorSpec(input: { user: JwtPayload; problemId: string; spec: any; requestId?: string; origin?: string; aiRequestId?: string; verification?: any }) {
  await requireProgramCapability(input.user, input.problemId, 'program.draft.create')
  const compiled = validateAndCompileSpec(input.spec)
  const readOriginal = async () => {
    const row = input.requestId ? await prisma.validatorSpec.findUnique({ where: { id: input.requestId } }) : null
    if (row && (row.problemId !== input.problemId || row.createdBy !== String(input.user.userId) || row.specHash !== compiled.specHash)) fail(409, 'VALIDATOR_SPEC_REQUEST_CONFLICT', '原输入规则与当前内容不一致，请先核对原规则')
    return row
  }
  const previous = await readOriginal()
  if (previous) return previous
  await compileJudgeProgram(compiled.source, 'cpp17', 'Validator DSL')
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`validator-spec:${input.problemId}`}, 0)) IS NULL AS locked`
    if (input.requestId) {
      const original = await tx.validatorSpec.findUnique({ where: { id: input.requestId } })
      if (original) {
        if (original.problemId !== input.problemId || original.createdBy !== String(input.user.userId) || original.specHash !== compiled.specHash) fail(409, 'VALIDATOR_SPEC_REQUEST_CONFLICT', '原输入规则与当前内容不一致，请先核对原规则')
        return original
      }
    }
    if (await tx.validatorSpec.count({ where: { problemId: input.problemId } }) >= EVALUATION_LIMITS.maxFeatures) fail(409, 'VALIDATOR_SPEC_LIMIT', '输入规则版本数量达到上限')
    const max = await tx.validatorSpec.aggregate({ where: { problemId: input.problemId }, _max: { versionNumber: true } })
    return tx.validatorSpec.create({ data: { id: input.requestId || crypto.randomUUID(), problemId: input.problemId, versionNumber: (max._max.versionNumber || 0) + 1, spec: input.spec, specHash: compiled.specHash, generatedSource: compiled.source, templateVersion: 'validator-dsl-cpp-v1', compileStatus: 'passed', verification: input.verification || { status: 'compile_only' }, origin: input.origin || 'manual', aiRequestId: input.aiRequestId || null, createdBy: String(input.user.userId) } })
  })
}
export async function listValidatorSpecs(user: JwtPayload, problemId: string) {
  const context = await requireProgramCapability(user, problemId, 'program.review.read.mine')
  return prisma.validatorSpec.findMany({
    where: { problemId, ...(context.manager ? {} : { createdBy: String(user.userId) }) },
    orderBy: { versionNumber: 'desc' },
  })
}
export async function materializeValidatorSpec(input: { user: JwtPayload; problemId: string; specId: string }) {
  const context = await requireProgramCapability(input.user, input.problemId, 'program.version.create')
  const spec = await prisma.validatorSpec.findFirst({ where: { id: input.specId, problemId: input.problemId, compileStatus: 'passed' } }); if (!spec) fail(404, 'VALIDATOR_SPEC_NOT_FOUND', 'Validator Spec 不存在或未通过编译')
  if (!context.manager && spec.createdBy !== String(input.user.userId)) fail(403, 'VALIDATOR_SPEC_OWNER_REQUIRED', '只能发布自己创建的 Validator DSL')
  if (spec.programVersionId) {
    const existing = await prisma.problemJudgeProgramVersion.findUnique({ where: { id: Number(spec.programVersionId) },  })
    if (existing) { const existingProgram = await prisma.problemJudgeProgram.findUnique({ where: { id: existing.programId } }); return { spec, program: existingProgram, version: existing, requiresVerification: existing.lifecycleStatus !== 'active' } }
  }
  const program = await prisma.problemJudgeProgram.findUnique({ where: { problemId_kind_name: { problemId: Number(input.problemId), kind: 'validator', name: 'Validator DSL' } } })
  const fixtures = Array.isArray((spec.verification as any)?.fixtures) ? (spec.verification as any).fixtures : []
  const created = program
    ? { program, version: await createJudgeProgramVersion({ requestId: spec.id, user: input.user, problemId: input.problemId, programId: String(program.id), language: 'cpp17', protocol: 'oj.validator/v1', templateId: 'validator-dsl-v1', templateVersion: 1, source: spec.generatedSource, fixtures, origin: 'validator_dsl', aiRequestId: spec.aiRequestId || undefined }) }
    : await createJudgeProgram({ requestId: spec.id, user: input.user, problemId: input.problemId, kind: 'validator', name: 'Validator DSL', language: 'cpp17', protocol: 'oj.validator/v1', templateId: 'validator-dsl-v1', templateVersion: 1, source: spec.generatedSource, fixtures, origin: 'validator_dsl', aiRequestId: spec.aiRequestId || undefined })
  const updated = await prisma.validatorSpec.update({ where: { id: spec.id }, data: { status: 'materialized', programVersionId: String(created.version.id) } })
  return { spec: updated, ...created, requiresVerification: true }
}

/**
 * Compatibility wrapper for clients deployed before the materialize endpoint.
 * This does not activate the generated validator; the generated immutable
 * program version must still pass Judge preflight and be explicitly activated.
 */
export async function activateValidatorSpec(input: { user: JwtPayload; problemId: string; specId: string }) {
  return materializeValidatorSpec(input)
}
