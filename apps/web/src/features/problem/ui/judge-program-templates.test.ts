import { describe, expect, it } from 'vitest'
import { GENERATOR_BUNDLE_IDS, getJudgeProgramTemplate, JUDGE_PROGRAM_CAPABILITIES, JUDGE_PROGRAM_TEMPLATES, LOCAL_JUDGE_LANGUAGES, OJ_GENERATOR_CPP_HEADER, isJudgeProgramCombinationAllowed, parseGeneratorContext } from '@oi-manager/shared'
import { JudgeProgramTemplateSchema } from '@oi-manager/contracts'
import { generatorBundleFiles } from './testdataTemplate'

describe('judge program editor contract', () => {
  it('accepts every local submission language for the standard protocol', () => {
    expect(Object.keys(JUDGE_PROGRAM_CAPABILITIES.standard.languages)).toEqual([...LOCAL_JUDGE_LANGUAGES])
    for (const language of LOCAL_JUDGE_LANGUAGES) {
      expect(isJudgeProgramCombinationAllowed('standard', language, 'oj.standard/v1')).toBe(true)
    }
    expect(isJudgeProgramCombinationAllowed('standard', 'validator-dsl', 'oj.standard/v1')).toBe(false)
  })

  it('provides a complete teaching bundle for roles with examples in the editor', () => {
    for (const [kind, capability] of Object.entries(JUDGE_PROGRAM_CAPABILITIES)) {
      if (kind === 'standard') continue
      for (const language of Object.keys(capability.languages)) {
        const template = getJudgeProgramTemplate(language === 'validator-dsl' ? 'validator-dsl-v1' : `${kind}-${language}-v1`)
        expect(template?.source.trim(), `${kind}/${language}`).toBeTruthy()
        expect(template?.protocolHelp.length).toBeGreaterThan(0)
        expect(template?.examples.length).toBeGreaterThan(0)
        expect(template?.learningNotes.length).toBeGreaterThan(0)
        expect(template?.requiredChanges.length).toBeGreaterThan(0)
      }
    }
    expect(new Set(JUDGE_PROGRAM_TEMPLATES.map(template => template.id)).size).toBe(JUDGE_PROGRAM_TEMPLATES.length)
  })

  it('pairs both runnable template languages with the exact configurations and contexts in the download', () => {
    expect(GENERATOR_BUNDLE_IDS).toHaveLength(14)
    const templates = GENERATOR_BUNDLE_IDS.map(id => JudgeProgramTemplateSchema.parse(getJudgeProgramTemplate(id)))
    const files = new Map(generatorBundleFiles(templates).map(file => [file.name, file.content]))
    expect(files.get('oj_generator.hpp')).toBe(OJ_GENERATOR_CPP_HEADER)
    expect(files.get('README-使用说明.txt')).toContain('C++ 选 generator.cpp')
    expect(files.get('上传用/generator.cpp')).toContain('gen.array')
    for (const folder of ['arrays', 'strings', 'trees', 'graphs', 'grids', 'intervals']) {
      const cpp = templates.find(template => template.id === 'generator-cpp17-' + folder + '-v1')!
      const python = templates.find(template => template.id === 'generator-python3-' + folder + '-v1')!
      expect(files.get('示例/' + folder + '/generator.cpp')).toBe(cpp.source)
      expect(files.get('示例/' + folder + '/generator.py')).toBe(python.source)
      expect(files.get('示例/' + folder + '/参数说明.txt')).toContain(cpp.description)
      expect(JSON.parse(files.get('示例/' + folder + '/parameters.json')!)).toEqual(cpp.protocolConfig)
      expect(python.protocolConfig).toEqual(cpp.protocolConfig)
      expect(python.examples).toEqual(cpp.examples)
      for (const [index, item] of cpp.protocolConfig!.profiles.entries()) {
        const context = files.get('示例/' + folder + '/contexts/' + item.id + '.json')!
        expect(parseGeneratorContext(context)).toEqual(parseGeneratorContext(cpp.examples[index].stdin))
        expect(Object.keys(parseGeneratorContext(context).params)).toEqual(Object.keys(cpp.protocolConfig!.parameterSchema))
      }
    }
  })

  it('loads Generator source, schema, profiles and deterministic Context fixtures as one package', () => {
    for (const language of ['cpp17', 'python3']) {
      const template = getJudgeProgramTemplate(`generator-${language}-v1`)
      expect(template?.protocol).toBe('oj.generator/v1')
      expect(Object.keys(template?.protocolConfig?.parameterSchema || {})).toEqual(['nMin', 'nMax'])
      expect(template?.protocolConfig?.profiles.map(item => item.id)).toEqual(['random', 'max'])
      expect(template?.examples.map(item => parseGeneratorContext(item.stdin).profile)).toEqual(['random', 'max'])
    }
  })

  it('provides explicit positive and negative Validator fixtures and overlapping Classifier fixtures', () => {
    for (const language of ['validator-dsl', 'cpp17', 'python3']) {
      const fixtures = getJudgeProgramTemplate(language === 'validator-dsl' ? 'validator-dsl-v1' : `validator-${language}-v1`)?.examples || []
      expect(fixtures.some(item => item.expectedExitCode === 0)).toBe(true)
      expect(fixtures.filter(item => item.expectedExitCode !== 0).map(item => item.name)).toEqual(expect.arrayContaining(['越界 n', '少一个数组元素', '多余 Token']))
    }
    for (const language of ['cpp17', 'python3']) {
      const fixtures = getJudgeProgramTemplate(`classifier-${language}-v1`)?.examples || []
      expect(fixtures.some(item => item.expectedSubtasks?.length === 1)).toBe(true)
      expect(fixtures.some(item => (item.expectedSubtasks?.length || 0) > 1)).toBe(true)
    }
  })
})
