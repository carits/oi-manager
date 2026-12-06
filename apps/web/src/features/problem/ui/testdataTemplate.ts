import type { JudgeProgramTemplate } from '@oi-manager/contracts'
import { GENERATOR_BUNDLE_IDS, OJ_GENERATOR_CPP_HEADER } from '@oi-manager/shared'

const SAMPLE_INPUT = `# 样例输入模板\n# 请删除本行说明，并替换为题目要求的真实输入。\n`
const SAMPLE_OUTPUT = `# 样例输出模板\n# 请删除本行说明，并替换为该输入对应的标准输出。\n`
const IMPORT_INPUT = `# 输入数据模板\n# 请删除本行说明，并替换为一组完整、合法的题目输入。\n`
const GUIDE = `测试数据上传说明\n\n` +
  `一、文件配对\n` +
  `每个测试点必须包含一个输入文件和一个答案文件，文件名前缀必须相同：\n` +
  `  sample-1.in + sample-1.out\n` +
  `  sample-2.in + sample-2.ans\n` +
  `普通评测数据也使用相同规则，例如：1.in + 1.out。\n\n` +
  `二、样例数据\n` +
  `上传到“样例数据”入口的文件会参与评测，用于展示运行结果，但不会计入正式成绩。\n\n` +
  `三、上传前检查\n` +
  `1. 删除模板中的说明文字；\n` +
  `2. 输入和答案必须来自同一组数据；\n` +
  `3. 不要上传只有输入或只有答案的半组文件；\n` +
  `4. .out 和 .ans 都可以作为答案文件。\n`

function downloadText(filename: string, content: string) {
  if (typeof document === 'undefined') return
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function word(value: number) { return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]) }
function dword(value: number) { return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]) }
function concat(chunks: Uint8Array[]) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length }
  return output
}

function downloadZip(filename: string, files: Array<{ name: string; content: string }>) {
  if (typeof document === 'undefined') return
  const encoder = new TextEncoder()
  const now = new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const locals: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const data = encoder.encode(file.content)
    const checksum = crc32(data)
    const local = concat([new Uint8Array([0x50, 0x4b, 0x03, 0x04]), word(20), word(0x800), word(0), word(dosTime), word(dosDate), dword(checksum), dword(data.length), dword(data.length), word(name.length), word(0), name, data])
    locals.push(local)
    central.push(concat([new Uint8Array([0x50, 0x4b, 0x01, 0x02]), word(20), word(20), word(0x800), word(0), word(dosTime), word(dosDate), dword(checksum), dword(data.length), dword(data.length), word(name.length), word(0), word(0), word(0), word(0), dword(0), dword(offset), name]))
    offset += local.length
  }
  const centralData = concat(central)
  const archive = concat([...locals, centralData, new Uint8Array([0x50, 0x4b, 0x05, 0x06]), word(0), word(0), word(files.length), word(files.length), dword(centralData.length), dword(offset), word(0)])
  const url = URL.createObjectURL(new Blob([archive], { type: 'application/zip' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function downloadTestdataTemplate(kind: 'sample' | 'official') {
  const prefix = kind === 'sample' ? 'sample-1' : 'test-1'
  downloadZip(`${kind === 'sample' ? '样例' : '评测'}数据模板.zip`, [
    { name: `${prefix}.in`, content: kind === 'sample' ? SAMPLE_INPUT : IMPORT_INPUT },
    { name: `${prefix}.${kind === 'sample' ? 'out' : 'out'}`, content: SAMPLE_OUTPUT },
    { name: 'README-请先阅读.txt', content: GUIDE },
  ])
}

export function downloadInputDataTemplate() {
  downloadZip('生成测试数据模板.zip', [
    { name: 'case-1.in', content: IMPORT_INPUT },
    { name: '数据生成任务填写说明.txt', content: `生成测试数据填写说明\n\n` +
    `使用已有输入文件：下载 case-1.in 后替换为一组完整合法输入，再在“导入输入文件”中上传；系统会用标准答案程序生成对应答案。\n\n` +
    `使用生成器生成输入：每个测试点填写名称，并按已启用生成程序的参数定义填写数据类型和参数；生成器先生成输入，系统再运行输入检查和标准答案程序，不需要手写 .out 文件。\n\n` +
    `创建任务后仍需检查通过并明确采用，生成结果不会自动覆盖正式评测数据。\n` },
  ])
}

export function downloadProgramSourceTemplate(template: { title: string; language: string; source: string }) {
  const extension = template.language.includes('python') ? 'py' : template.language.includes('java') ? 'java' : 'cpp'
  const safeTitle = template.title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-') || '数据生成程序模板'
  downloadText(`${safeTitle}.${extension}`, template.source)
}

export function generatorBundleFiles(templates: JudgeProgramTemplate[]) {
  const byId = new Map(templates.map(template => [template.id, template]))
  const genericCpp = byId.get('generator-cpp17-generic-v1')
  const genericPython = byId.get('generator-python3-generic-v1')
  if (!genericCpp || !genericPython) throw new Error('通用生成器模板缺失')
  const files = [
    { name: '上传用/generator.cpp', content: genericCpp.source },
    { name: '上传用/generator.py', content: genericPython.source },
    { name: '上传用/parameters.json', content: JSON.stringify(genericCpp.protocolConfig, null, 2) + '\n' },
    { name: '上传用/context.json', content: genericCpp.examples[0].stdin + '\n' },
    { name: '上传用/请上传这里.txt', content: '选择一种语言，只上传 generator.cpp 或 generator.py 到题目的“数据生成程序”。\n不要上传 parameters.json、context.json 或此说明文件。\n' },
    { name: 'oj_generator.hpp', content: OJ_GENERATOR_CPP_HEADER },
  ]
  const readme = [
    'OI Manager 数据生成程序模板（C++17 / Python 3）',
    '',
    '最简单的用法',
    '1. 打开“上传用”目录。',
    '2. 只选择一个文件上传：C++ 选 generator.cpp，Python 选 generator.py。',
    '3. 上传到“测试数据 → 生成与检查 → 数据生成程序”。',
    '4. parameters.json、context.json 和说明文件仅用于查看和本地运行，不要上传。',
    '5. 上传后保存、编译、检查并启用，再到“生成测试数据”选择它。',
    '',
    '上传用目录是唯一需要上传的目录。其他目录都是分类参考示例。',
    '',
    '在解压目录中运行。以示例/arrays 为例，其他目录的命令只需替换目录名。',
    'C++17：g++ -std=c++17 -O2 -I. arrays/generator.cpp -o generator',
    'Linux/macOS：./generator < arrays/context.json',
    'Windows CMD：generator.exe < arrays\\context.json',
    'Python 3：python3 arrays/generator.py < arrays/context.json（Windows 可用 python）',
    '',
    '在平台上，从「测试数据 → 生成与检查 → 数据生成程序」按语言载入同名示例。',
    '然后可修改 generate 或上传改好的单个源码。平台编译 C++ 时会提供 oj_generator.hpp。',
    '保存、编译、检查并启用生成程序后，在「生成测试数据」中选择参数方案。',
    '',
    'oj.generator/v1 从 stdin 读取 JSON。seed 是十进制字符串，平台为每个测试点分配并保存。',
    'caseId 是测试点编号，profile 是方案，params 是平台按默认值、方案和测试点覆盖值合并后的参数。',
    'stdout 只输出一份测试输入。出错时返回非零退出码并在 stderr 说明原因。',
    '同一运行环境中用同一 Context 重跑同一源码，输出应完全一致。',
    '每个目录同时提供参数规则、各方案的完整 Context 和参数说明。',
  ]
  for (const cppId of GENERATOR_BUNDLE_IDS.filter(id => id.startsWith('generator-cpp17-'))) {
    const cpp = byId.get(cppId)
    const python = byId.get(cppId.replace('generator-cpp17-', 'generator-python3-'))
    if (!cpp?.protocolConfig || !cpp.examples.length || !python) throw new Error('生成程序模板不完整')

    const folder = cppId.slice('generator-cpp17-'.length, -'-v1'.length)
    const { parameterSchema, profiles } = cpp.protocolConfig
    const params = [
      cpp.title + ' / ' + python.title,
      '模板版本：' + cpp.version + ' / ' + python.version,
      cpp.description, '', ...cpp.learningNotes, '', '参数',
      ...Object.entries(parameterSchema).map(([key, rule]) => {
        const detail = [rule.type, '默认 ' + JSON.stringify(rule.default)]
        if (rule.minimum !== undefined) detail.push('最小 ' + rule.minimum)
        if (rule.maximum !== undefined) detail.push('最大 ' + rule.maximum)
        if (rule.enum?.length) detail.push('可选 ' + rule.enum.join('、'))
        return key + '  ' + detail.join(' · ')
      }),
      '', '预设', ...profiles.map(item => item.id + '  ' + item.label + '  ' + JSON.stringify(item.params)), '',
    ]
    readme.push('', folder + '  ' + cpp.title + ' / ' + python.title)
    files.push(
      { name: '示例/' + folder + '/generator.cpp', content: cpp.source },
      { name: '示例/' + folder + '/generator.py', content: python.source },
      { name: '示例/' + folder + '/parameters.json', content: JSON.stringify(cpp.protocolConfig, null, 2) + '\n' },
      { name: '示例/' + folder + '/参数说明.txt', content: params.join('\n') },
      { name: '示例/' + folder + '/context.json', content: cpp.examples[0].stdin + '\n' },
      ...profiles.map((item, index) => ({
        name: '示例/' + folder + '/contexts/' + item.id + '.json',
        content: cpp.examples[index].stdin + '\n',
      })),
    )
  }
  files.push({ name: 'README-使用说明.txt', content: readme.join('\n') + '\n' })
  return files
}

export function downloadProgramTemplatesBundle(templates: JudgeProgramTemplate[]) {
  downloadZip('数据生成程序模板-C++17-Python3.zip', generatorBundleFiles(templates))
}

export function downloadTestdataGuide() {
  downloadText('测试数据上传说明.txt', GUIDE)
}
