import { describe, expect, it } from 'vitest'
import {
  legacySubmissionIoSuggestion,
  normalizeSubmissionIo,
  resolveSubmissionIoSnapshot,
  SubmissionIoError,
  requireStandardSubmissionIo,
  resolveNewContestSubmissionIo,
  standardProgramFileIo,
} from '../src/modules/judge/domain/submission-io'

describe('submission IO domain', () => {
  it('新练习、训练及作业只允许标准 IO，不把旧配置作为默认值', () => {
    expect(requireStandardSubmissionIo({})).toEqual({ inputFilename: null, outputFilename: null, ioAdapterVersion: 1 })
    for (const input of [{ inputFilename: 'a.in' }, { outputFilename: 'a.out' }, { inputFilename: 'a.in', outputFilename: 'a.out' }]) {
      expect(() => requireStandardSubmissionIo(input)).toThrow('仅限 OI 比赛')
    }
  })
  it.each(['ioi', 'icpc'])('%s 比赛不能携带文件 IO', format => {
    expect(() => resolveNewContestSubmissionIo(format, { inputFilename: 'old.in', outputFilename: 'old.out' }, { inputFilename: 'a.in' })).toThrow(SubmissionIoError)
    expect(resolveNewContestSubmissionIo(format, { inputFilename: 'old.in', outputFilename: 'old.out' }, {})).toMatchObject({ inputFilename: null, outputFilename: null, ioAdapterVersion: 1 })
  })
  it.each([
    { inputFilename: null, outputFilename: null },
    { inputFilename: 'a.in', outputFilename: null },
    { inputFilename: null, outputFilename: 'a.out' },
    { inputFilename: 'a.in', outputFilename: 'a.out' },
  ])('OI 使用服务端配置而非客户端自选：%j', configured => {
    expect(resolveNewContestSubmissionIo('oi', configured, {})).toEqual({ ...configured, ioAdapterVersion: 1 })
    expect(resolveNewContestSubmissionIo('oi', configured, configured)).toEqual({ ...configured, ioAdapterVersion: 1 })
    expect(() => resolveNewContestSubmissionIo('oi', configured, { inputFilename: configured.inputFilename ? null : 'forged.in' })).toThrow('不一致')
  })
  it('OI 的非标准题型不能因比赛设置绕过已有沙箱限制', () => {
    expect(() => resolveNewContestSubmissionIo('oi', { inputFilename: 'a.in', outputFilename: null }, {}, 'interactive')).toThrow('不支持')
  })
  it('supports all independent stdin/stdout and file combinations', () => {
    expect(normalizeSubmissionIo({})).toEqual({ inputFilename: null, outputFilename: null, ioAdapterVersion: 1 })
    expect(normalizeSubmissionIo({ inputFilename: 'travel.in' })).toMatchObject({ inputFilename: 'travel.in', outputFilename: null })
    expect(normalizeSubmissionIo({ outputFilename: 'travel.out' })).toMatchObject({ inputFilename: null, outputFilename: 'travel.out' })
    expect(normalizeSubmissionIo({ inputFilename: 'travel.in', outputFilename: 'travel.out' })).toMatchObject({ inputFilename: 'travel.in', outputFilename: 'travel.out' })
  })

  it('reads standard program IO configuration with stdin/stdout defaults', () => {
    expect(standardProgramFileIo(undefined)).toBeUndefined()
    expect(standardProgramFileIo({ profiles: [], parameterSchema: {} })).toBeUndefined()
    expect(standardProgramFileIo({ io: { inputFile: 'input.in', outputFile: 'answer.out' } })).toEqual({ inputFile: 'input.in', outputFile: 'answer.out' })
    expect(standardProgramFileIo({ io: { inputFile: null, outputFile: 'answer.out' } })).toEqual({ inputFile: null, outputFile: 'answer.out' })
  })

  it.each(['../a.in', '/tmp/a', 'a/b.in', 'C:\\a.in', '..', 'main', 'main.cpp', 'stdout', 'a..in'])(
    'rejects unsafe or reserved filename %s', filename => {
      expect(() => normalizeSubmissionIo({ inputFilename: filename })).toThrow(SubmissionIoError)
    },
  )

  it('rejects equal filenames and unsupported problem types', () => {
    expect(() => normalizeSubmissionIo({ inputFilename: 'a.txt', outputFilename: 'a.txt' })).toThrow('不能相同')
    expect(() => normalizeSubmissionIo({ inputFilename: 'a.in', problemType: 'interactive' })).toThrow('不支持')
  })

  it('uses legacy prefix only for version zero snapshots', () => {
    expect(legacySubmissionIoSuggestion({ type: 'default', filename: 'travel' })).toMatchObject({ inputFilename: 'travel.in', outputFilename: 'travel.out' })
    expect(resolveSubmissionIoSnapshot({ ioAdapterVersion: 0 }, { filename: 'travel' })).toMatchObject({ inputFile: 'travel.in', outputFile: 'travel.out', ioAdapterVersion: 0 })
    expect(resolveSubmissionIoSnapshot({ ioAdapterVersion: 1 }, { filename: 'travel' })).toMatchObject({ inputFile: null, outputFile: null, ioAdapterVersion: 1 })
  })
})
