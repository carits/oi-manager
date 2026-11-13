import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { prisma } from '../src/prisma'
import {
  loadTestSetSlotSpec,
  replaceTestSetSlot,
  type SlotCaseSpec,
  type TestSetSlotSpec,
} from '../src/modules/problem/problem.testset-slot.service'

/**
 * 从题面补齐样例测试点。
 *
 * 样例和正式数据共用 TestdataFile/TestdataObject，但 testcase.source 固定为
 * sample。Judge 会执行 sample，结果保留在 cases 中展示，计分和最终判定会排除它。
 * 该脚本可重复执行：内容按 SHA-256 去重，文件名只追加新的数字编号，所有文件
 * 写入都使用 wx，绝不覆盖已有内容。
 */

type SamplePair = { input: string; output: string; ordinal: number }
type FileRow = { id: number; filename: string; size: number; sha256: string | null }
type SamplePlan = SamplePair & {
  inputSha256: string
  outputSha256: string
  inputFile?: FileRow
  outputFile?: FileRow
}

const skippedSlots = new Set<string>()

const TESTDATA_ROOT = path.resolve(process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata'))
const SAMPLE_HEADING = /sample|example|样例|示例/i
const INPUT_LABEL = /(?:sample|example|样例|示例)[^\n]{0,24}(?:input|in|输入)|(?:input|输入)[^\n]{0,24}(?:sample|example|样例|示例)/i
const OUTPUT_LABEL = /(?:sample|example|样例|示例)[^\n]{0,24}(?:output|out|输出)|(?:output|输出)[^\n]{0,24}(?:sample|example|样例|示例)/i
const FENCE = /^\s*(```+|~~~+)/
const NUMERIC_FILE = /^(\d+)\.(in|out|ans)$/i

function sha256(value: Buffer | string) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function sampleBytes(value: string) {
  const normalized = value.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '')
  return Buffer.from(normalized ? normalized + '\n' : '', 'utf8')
}

function labelKind(label: string): 'input' | 'output' | null {
  const input = INPUT_LABEL.test(label)
  const output = OUTPUT_LABEL.test(label)
  if (input && !output) return 'input'
  if (output && !input) return 'output'
  return null
}

function nearbyLabel(lines: string[], fenceIndex: number) {
  const start = Math.max(0, fenceIndex - 40)
  const window = lines.slice(start, fenceIndex)
  // 题面经常在“输入格式”之后才放样例，不能只看紧邻的几行；取最近的
  // 明确样例标签，并把上下文保留给 SAMPLE_HEADING 判断。
  const inputIndex = window.findLastIndex(line => INPUT_LABEL.test(line))
  const outputIndex = window.findLastIndex(line => OUTPUT_LABEL.test(line))
  const labelIndex = Math.max(inputIndex, outputIndex)
  return labelIndex >= 0 ? window[labelIndex] : ''
}

function parseMarkdownSamples(text: string): SamplePair[] {
  const lines = String(text || '').replace(/\r/g, '').split('\n')
  const blocks: Array<{ kind: 'input' | 'output'; body: string; label: string; ordinal: number }> = []
  for (let i = 0; i < lines.length; i++) {
    const opening = lines[i].match(FENCE)
    if (!opening) continue
    const close = opening[1][0]
    const body: string[] = []
    let j = i + 1
    while (j < lines.length && !(lines[j].trim().startsWith(close.repeat(3)))) body.push(lines[j++])
    if (j >= lines.length) continue
    const label = nearbyLabel(lines, i)
    const kind = labelKind(label)
    if (!kind || !SAMPLE_HEADING.test(label)) { i = j; continue }
    const number = label.match(/(?:sample|example|样例|示例)[^\d]{0,12}(\d+)/i)
    blocks.push({ kind, body: sampleBytes(body.join('\n')).toString('utf8'), label, ordinal: number ? Number(number[1]) : blocks.length + 1 })
    i = j
  }
  const inputs = blocks.filter(item => item.kind === 'input')
  const outputs = blocks.filter(item => item.kind === 'output')
  const outputByOrdinal = new Map<number, typeof outputs[number][]>()
  for (const output of outputs) outputByOrdinal.set(output.ordinal, [...(outputByOrdinal.get(output.ordinal) || []), output])
  const used = new Set<typeof outputs[number]>()
  const result: SamplePair[] = []
  for (const input of inputs) {
    const candidates = outputByOrdinal.get(input.ordinal) || outputs
    const output = candidates.find(item => !used.has(item))
    if (!output) continue
    used.add(output)
    result.push({ input: input.body, output: output.body, ordinal: input.ordinal })
  }
  return result
}

function decodeHtml(value: string) {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
    .replace(/&#39;/g, "'").replace(/&quot;/gi, '"')
}

function parseHtmlSamples(text: string): SamplePair[] {
  const result: SamplePair[] = []
  const source = String(text || '')
  const pairPattern = /(?:sample|example|样例|示例)[^<]{0,120}<(?:div|section|table)[^>]*>[\s\S]*?<\/\s*(?:div|section|table)>/gi
  for (const section of source.match(pairPattern) || []) {
    const pres = [...section.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)].map(match => sampleBytes(decodeHtml(match[1].replace(/<[^>]+>/g, ''))).toString('utf8'))
    if (pres.length < 2) continue
    const input = pres.find((_, index) => INPUT_LABEL.test(section.slice(0, Math.max(0, section.indexOf('<pre')))) && index === 0) || pres[0]
    result.push({ input, output: pres[1], ordinal: result.length + 1 })
  }
  return result
}

function parseSamples(text: string): SamplePair[] {
  const markdown = parseMarkdownSamples(text)
  const html = markdown.length ? [] : parseHtmlSamples(text)
  const seen = new Set<string>()
  return [...markdown, ...html].filter(pair => {
    const key = `${pair.input}\0${pair.output}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function problemFile(problemId: number, filename: string) {
  const base = path.resolve(TESTDATA_ROOT, String(problemId))
  const target = path.resolve(base, filename)
  if (!target.startsWith(base + path.sep)) throw new Error(`非法样例文件名：${filename}`)
  return target
}

function writeIfAbsent(target: string, content: Buffer) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  try {
    fs.writeFileSync(target, content, { flag: 'wx', mode: 0o600 })
  } catch (error: any) {
    if (error?.code !== 'EEXIST') throw error
    const current = fs.readFileSync(target)
    if (!current.equals(content)) throw new Error(`样例文件目标已被不同内容占用：${target}`)
  }
}

async function ensureObjectStorage(problemId: number) {
  // The production database can contain legacy official objects whose physical
  // files have already been moved to the judge replica.  A sample backfill must
  // not fail on those unrelated objects; only sample testcase objects are
  // needed to materialize the sample cases below.
  const sampleRows = await prisma.problemTestcase.findMany({
    where: { problemId, source: 'sample', enabled: true },
    select: { inputSha256: true, outputSha256: true },
  })
  const sampleHashes = new Set(sampleRows.flatMap(row => [row.inputSha256, row.outputSha256]).filter((value): value is string => Boolean(value)))
  const [files, objects] = await Promise.all([
    prisma.testdataFile.findMany({ where: { problemId } }),
    prisma.testdataObject.findMany({ where: { problemId } }),
  ])
  const byHash = new Map<string, string>()
  for (const file of files) {
    if (file.sha256 && fileRole(file.filename)) byHash.set(file.sha256, problemFile(problemId, file.filename))
  }
  for (const object of objects) {
    if (!sampleHashes.has(object.sha256)) continue
    const target = problemFile(problemId, object.storageKey)
    if (fs.existsSync(target)) continue
    let content: Buffer | null = null
    const logical = byHash.get(object.sha256)
    if (logical && fs.existsSync(logical)) content = fs.readFileSync(logical)
    const legacy = problemFile(problemId, `objects/${object.sha256}`)
    if (!content && fs.existsSync(legacy)) content = fs.readFileSync(legacy)
    if (!content || sha256(content) !== object.sha256) throw new Error(`测试数据对象缺失或哈希不匹配：${problemId}/${object.storageKey}`)
    writeIfAbsent(target, content)
  }
}

function nextNumericIndex(files: FileRow[]) {
  return Math.max(0, ...files.map(file => Number(file.filename.match(NUMERIC_FILE)?.[1] || 0))) + 1
}

function fileRole(filename: string) {
  const ext = path.extname(filename).toLowerCase()
  return ext === '.in' ? 'input' : ext === '.out' || ext === '.ans' ? 'output' : null
}

function statementTexts(problem: { description: string | null; ProblemStatement: Array<{ content: string | null; isVisible: boolean }> }) {
  return [problem.description, ...problem.ProblemStatement.filter(item => item.isVisible).map(item => item.content)].filter((value): value is string => Boolean(value && value.trim()))
}

async function parsedProblems() {
  const problems = await prisma.problem.findMany({
    select: { id: true, description: true, ProblemStatement: { select: { content: true, isVisible: true } } },
    orderBy: { id: 'asc' },
  })
  const result = new Map<number, SamplePair[]>()
  for (const problem of problems) {
    const seen = new Set<string>()
    const pairs: SamplePair[] = []
    for (const text of statementTexts(problem)) for (const pair of parseSamples(text)) {
      const key = `${pair.input}\0${pair.output}`
      if (!seen.has(key)) { seen.add(key); pairs.push({ ...pair, ordinal: pairs.length + 1 }) }
    }
    if (pairs.length) result.set(problem.id, pairs)
  }
  return result
}

async function planProblem(problemId: number, pairs: SamplePair[], repair: boolean): Promise<{ added: number; existing: number; conflicts: string[] }> {
  const conflicts: string[] = []
  let added = 0
  let existing = 0
  const inputByHash = new Map<string, FileRow>()
  const outputByHash = new Map<string, FileRow>()
  const existingRows = await prisma.testdataFile.findMany({ where: { problemId }, orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }] })
  for (const row of existingRows) {
    if (!row.sha256) continue
    if (fileRole(row.filename) === 'input') inputByHash.set(row.sha256, row)
    if (fileRole(row.filename) === 'output') outputByHash.set(row.sha256, row)
  }
  let next = nextNumericIndex(existingRows)
  const reservedNames = new Set(existingRows.map(row => row.filename))
  const allocate = (extension: 'in' | 'out', preferredStem?: string) => {
    if (preferredStem && /^\d+$/.test(preferredStem)) {
      const preferred = `${preferredStem}.${extension}`
      if (!reservedNames.has(preferred)) { reservedNames.add(preferred); return preferred }
    }
    while (reservedNames.has(`${next}.${extension}`)) next++
    const filename = `${next}.${extension}`
    reservedNames.add(filename)
    next++
    return filename
  }
  for (const pair of pairs) {
    const input = sampleBytes(pair.input), output = sampleBytes(pair.output)
    const inputSha256 = sha256(input), outputSha256 = sha256(output)
    let inputFile = inputByHash.get(inputSha256)
    let outputFile = outputByHash.get(outputSha256)
    if (!inputFile && !outputFile) {
      const stem = String(next++)
      const inputName = allocate('in', stem), outputName = allocate('out', stem)
      inputFile = { id: 0, problemId, filename: inputName, size: input.length, sha256: inputSha256 }
      outputFile = { id: 0, problemId, filename: outputName, size: output.length, sha256: outputSha256 }
      inputByHash.set(inputSha256, inputFile); outputByHash.set(outputSha256, outputFile)
    } else {
      if (!inputFile) {
        inputFile = { id: 0, problemId, filename: allocate('in'), size: input.length, sha256: inputSha256 }
        inputByHash.set(inputSha256, inputFile)
      }
      if (!outputFile) {
        const stem = inputFile.filename.match(/^(\d+)\.in$/i)?.[1]
        outputFile = { id: 0, problemId, filename: allocate('out', stem), size: output.length, sha256: outputSha256 }
        outputByHash.set(outputSha256, outputFile)
      }
    }
    if (repair) {
      let clonedOfficial = false
      let before = inputFile.id && outputFile.id
        ? await prisma.problemTestcase.findUnique({ where: { problemId_inputFileId_outputFileId: { problemId, inputFileId: inputFile.id, outputFileId: outputFile.id } } })
        : null
      // An identical pair may already be an official or hack testcase.  Keep
      // that testcase's scoring semantics intact by cloning the two logical
      // files (same content/hash, fresh filenames) for the non-scoring sample.
      if (before && before.source !== 'sample') {
        clonedOfficial = true
        const inputName = allocate('in')
        const outputName = allocate('out', inputName.match(/^(\d+)\.in$/i)?.[1])
        inputFile = { id: 0, problemId, filename: inputName, size: input.length, sha256: inputSha256 }
        outputFile = { id: 0, problemId, filename: outputName, size: output.length, sha256: outputSha256 }
        before = null
      }
      writeIfAbsent(problemFile(problemId, inputFile.filename), input)
      writeIfAbsent(problemFile(problemId, outputFile.filename), output)
      writeIfAbsent(problemFile(problemId, `objects/${inputSha256}`), input)
      writeIfAbsent(problemFile(problemId, `objects/${outputSha256}`), output)
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${String(problemId)} AS text), 0)) IS NULL AS locked`
        const fresh = await tx.testdataFile.findMany({ where: { problemId } })
        const currentByHash = new Map(fresh.filter(row => row.sha256).map(row => [`${fileRole(row.filename)}\0${row.sha256}`, row]))
        const ensure = async (file: FileRow, content: Buffer, role: 'input' | 'output') => {
          const current = file.id
            ? await tx.testdataFile.findUnique({ where: { id: file.id } })
            : clonedOfficial
              ? fresh.find(row => row.filename === file.filename) || null
              : currentByHash.get(`${role}\0${file.sha256}`)
          if (current) return current
          const created = await tx.testdataFile.create({ data: { problemId, filename: file.filename, size: content.length, sha256: file.sha256 } })
          currentByHash.set(`${role}\0${file.sha256}`, created)
          return created
        }
        const inRow = await ensure(inputFile!, input, 'input')
        const outRow = await ensure(outputFile!, output, 'output')
        await tx.testdataObject.upsert({
          where: { problemId_sha256: { problemId, sha256: inputSha256 } },
          update: { size: input.length, storageKey: `objects/${inputSha256}` },
          create: { problemId, sha256: inputSha256, size: input.length, storageKey: `objects/${inputSha256}` },
        })
        await tx.testdataObject.upsert({
          where: { problemId_sha256: { problemId, sha256: outputSha256 } },
          update: { size: output.length, storageKey: `objects/${outputSha256}` },
          create: { problemId, sha256: outputSha256, size: output.length, storageKey: `objects/${outputSha256}` },
        })
        const current = await tx.problemTestcase.findUnique({ where: { problemId_inputFileId_outputFileId: { problemId, inputFileId: inRow.id, outputFileId: outRow.id } } })
        if (current?.source === 'official' || current?.source === 'hack') conflicts.push(`样例已为 ${current.source} 测试点复制独立文件：${problemId}/${inRow.filename}`)
        await tx.problemTestcase.upsert({
          where: { problemId_inputFileId_outputFileId: { problemId, inputFileId: inRow.id, outputFileId: outRow.id } },
          update: { source: 'sample', enabled: true, inputSha256: inputSha256, outputSha256: outputSha256, orderIndex: pair.ordinal },
          create: { problemId, inputFileId: inRow.id, outputFileId: outRow.id, source: 'sample', enabled: true, inputSha256, outputSha256, orderIndex: pair.ordinal },
        })
      }, { timeout: 120_000 })
      inputFile = (await prisma.testdataFile.findFirst({ where: { problemId, filename: inputFile.filename } })) || inputFile
      outputFile = (await prisma.testdataFile.findFirst({ where: { problemId, filename: outputFile.filename } })) || outputFile
      if (before?.source === 'sample') existing++
      else added++
    } else {
      const testcase = await prisma.problemTestcase.findFirst({ where: { problemId, inputSha256, outputSha256, source: 'sample' } })
      testcase ? existing++ : added++
    }
  }
  return { added, existing, conflicts }
}

async function updateSlots(problemId: number, repair: boolean) {
  if (repair) await ensureObjectStorage(problemId)
  const samples = await prisma.problemTestcase.findMany({ where: { problemId, source: 'sample', enabled: true }, include: { InputFile: true, OutputFile: true }, orderBy: { orderIndex: 'asc' } })
  if (!samples.length) return 0
  const objects = await prisma.testdataObject.findMany({ where: { problemId, sha256: { in: samples.flatMap(item => [item.inputSha256, item.outputSha256]).filter((value): value is string => Boolean(value)) } } })
  const objectByHash = new Map(objects.map(item => [item.sha256, item]))
  const slots = await prisma.problemTestSetSlot.findMany({ where: { problemId }, select: { slot: true, judgeConfig: true, fencingToken: true } })
  let changed = 0
  for (const slot of slots) {
    const spec = await loadTestSetSlotSpec(problemId, slot.slot as 'STABLE' | 'EVOLVING')
    if (!spec) continue
    const sampleSpecs: SlotCaseSpec[] = []
    for (const item of samples) {
      const inputObject = item.inputSha256 ? objectByHash.get(item.inputSha256) : null
      const outputObject = item.outputSha256 ? objectByHash.get(item.outputSha256) : null
      if (!inputObject || !outputObject) continue
      sampleSpecs.push({ testcaseId: item.id, inputName: item.InputFile.filename, outputName: item.OutputFile.filename, inputObjectId: inputObject.id, outputObjectId: outputObject.id, source: 'sample', score: null, time: null, memory: null })
    }
    const key = (item: SlotCaseSpec) => `${item.inputName}\0${item.outputName}`
    const sampleByKey = new Map(sampleSpecs.map(item => [key(item), item]))
    const normalize = (item: SlotCaseSpec): SlotCaseSpec => {
      const sample = sampleByKey.get(key(item))
      return sample ? { ...item, testcaseId: sample.testcaseId, inputObjectId: sample.inputObjectId, outputObjectId: sample.outputObjectId, source: 'sample', score: null, time: null, memory: null } : item
    }
    if (spec.mode === 'acm') {
      const currentCases = (spec.cases || []).map(normalize)
      const has = new Set(currentCases.map(key))
      // ACM slots are limited to 100 unique cases.  Keep every sample in the
      // testcase pool, but materialize only the first available samples when
      // the slot is already at capacity; the remainder remains available for
      // display and can be selected later.
      const capacity = Math.max(0, 100 - currentCases.length)
      const additions = sampleSpecs.filter(item => !has.has(key(item))).slice(0, capacity)
      const changedExisting = currentCases.some((item, index) => JSON.stringify(item) !== JSON.stringify((spec.cases || [])[index]))
      if (!additions.length && !changedExisting) continue
      const nextSpec: TestSetSlotSpec = { mode: 'acm', cases: [...currentCases, ...additions] }
      if (repair) {
        try {
          await replaceTestSetSlot({ problemId, slot: slot.slot as 'STABLE' | 'EVOLVING', source: 'migration', requestedBy: 'sample-repair', baseConfigText: slot.judgeConfig, spec: nextSpec, expectedFencingToken: slot.fencingToken })
        } catch (error) {
          skippedSlots.add(`${problemId}/${slot.slot}`)
          console.warn(JSON.stringify({ problemId, slot: slot.slot, warning: 'slot-skip', message: error instanceof Error ? error.message : String(error) }))
          continue
        }
      }
      changed++
    } else {
      const nextSpec: TestSetSlotSpec = { mode: 'oi', subtasks: (spec.subtasks || []).map(item => ({ ...item, groups: item.groups.map(group => ({ ...group, cases: [...group.cases] })) })) }
      const target = nextSpec.subtasks?.[0]?.groups.find(group => group.kind === 'official')
      if (!target) continue
      target.cases = target.cases.map(normalize)
      const has = new Set(target.cases.map(key))
      const additions = sampleSpecs.filter(item => !has.has(key(item)))
      const changedExisting = target.cases.some((item, index) => JSON.stringify(item) !== JSON.stringify((spec.subtasks || [])[0]?.groups.find(group => group.kind === 'official')?.cases[index]))
      if (!additions.length && !changedExisting) continue
      target.cases.push(...additions)
      if (repair) {
        try {
          await replaceTestSetSlot({ problemId, slot: slot.slot as 'STABLE' | 'EVOLVING', source: 'migration', requestedBy: 'sample-repair', baseConfigText: slot.judgeConfig, spec: nextSpec, expectedFencingToken: slot.fencingToken })
        } catch (error) {
          skippedSlots.add(`${problemId}/${slot.slot}`)
          console.warn(JSON.stringify({ problemId, slot: slot.slot, warning: 'slot-skip', message: error instanceof Error ? error.message : String(error) }))
          continue
        }
      }
      changed++
    }
  }
  return changed
}

async function checkAll(parsed: Map<number, SamplePair[]>) {
  const issues: string[] = []
  let expected = 0, registered = 0, slotMissing = 0
  for (const [problemId, pairs] of parsed) {
    expected += pairs.length
    const files = await prisma.testdataFile.findMany({ where: { problemId } })
    const byHash = new Map(files.filter(item => item.sha256).map(item => [`${fileRole(item.filename)}\0${item.sha256}`, item]))
    const samples = await prisma.problemTestcase.findMany({ where: { problemId, source: 'sample', enabled: true }, include: { InputFile: true, OutputFile: true } })
    const objects = await prisma.testdataObject.findMany({ where: { problemId } })
    const sampleHashes = new Set(samples.flatMap(item => [item.inputSha256, item.outputSha256]).filter((value): value is string => Boolean(value)))
    for (const object of objects) {
      if (!sampleHashes.has(object.sha256)) continue
      const target = problemFile(problemId, object.storageKey)
      if (!fs.existsSync(target)) issues.push(`缺少对象存储文件：${problemId}/${object.storageKey}`)
      else if (sha256(fs.readFileSync(target)) !== object.sha256) issues.push(`对象存储哈希不匹配：${problemId}/${object.storageKey}`)
    }
    const sampleKeys = new Set(samples.map(item => `${item.inputSha256}\0${item.outputSha256}`))
    for (const pair of pairs) {
      const inputSha256 = sha256(sampleBytes(pair.input)), outputSha256 = sha256(sampleBytes(pair.output))
      if (!sampleKeys.has(`${inputSha256}\0${outputSha256}`)) issues.push(`缺少样例测试点：${problemId}#${pair.ordinal}`)
      if (!byHash.has(`input\0${inputSha256}`)) issues.push(`缺少样例输入文件：${problemId}#${pair.ordinal}`)
      if (!byHash.has(`output\0${outputSha256}`)) issues.push(`缺少样例输出文件：${problemId}#${pair.ordinal}`)
    }
    registered += samples.filter(item => pairs.some(pair => sha256(sampleBytes(pair.input)) === item.inputSha256 && sha256(sampleBytes(pair.output)) === item.outputSha256)).length
    const slots = await prisma.problemTestSetSlot.findMany({ where: { problemId }, include: { Cases: true, GroupCases: true } })
    for (const slot of slots) {
      if (skippedSlots.has(`${problemId}/${slot.slot}`)) continue
      const active = [...slot.Cases, ...slot.GroupCases]
      const activeSamples = active.filter(item => item.source === 'sample')
      const activeSampleIds = new Set(activeSamples.map(item => item.testcaseId).filter((value): value is number => value !== null))
      const expectedSampleIds = new Set(samples.map(item => item.id))
      const acmLimited = slot.mode === 'acm' && expectedSampleIds.size > 100
      const sameSamples = acmLimited
        ? activeSampleIds.size === 100 && [...activeSampleIds].every(id => expectedSampleIds.has(id))
        : activeSampleIds.size === expectedSampleIds.size && [...expectedSampleIds].every(id => activeSampleIds.has(id))
      if (!sameSamples) { slotMissing++; issues.push(`评测槽缺少样例：${problemId}/${slot.slot}`) }
      for (const item of activeSamples) if (item.score !== null) issues.push(`样例不应带分值：${problemId}/${slot.slot}/${item.inputName}`)
    }
  }
  const result = { problems: parsed.size, expected, registered, slotMissing, issues: issues.length }
  console.log(JSON.stringify({ ...result, details: issues.slice(0, 50), status: issues.length ? 'failed' : 'ok' }))
  if (issues.length) throw new Error(`样例完整性检查失败：${issues.length} 项`)
  return result
}

async function main() {
  const repair = process.argv.includes('--repair')
  const check = process.argv.includes('--check')
  const parsed = await parsedProblems()
  let added = 0, existing = 0, slotUpdates = 0
  if (repair) {
    for (const [problemId, pairs] of parsed) {
      const result = await planProblem(problemId, pairs, true)
      added += result.added; existing += result.existing
      if (result.conflicts.length) console.warn(JSON.stringify({ problemId, conflicts: result.conflicts }))
      slotUpdates += await updateSlots(problemId, true)
    }
    console.log(JSON.stringify({ status: 'repaired', problems: parsed.size, added, existing, slotUpdates }))
  }
  if (check || repair) await checkAll(parsed)
  if (!repair && !check) console.log(JSON.stringify({ status: 'dry-run', problems: parsed.size, pairs: [...parsed.values()].reduce((sum, pairs) => sum + pairs.length, 0) }))
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 }).finally(() => prisma.$disconnect())
