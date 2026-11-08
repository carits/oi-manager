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
    `已有输入补答案：下载 case-1.in 后替换为一组完整合法输入，再在“导入输入文件”中上传；系统会用标准答案程序生成对应答案。\n\n` +
    `使用生成程序：每个测试点填写名称，并按已启用生成程序的参数定义填写数据类型和参数；不需要手写 .out 文件。\n\n` +
    `创建任务后仍需检查通过并明确采用，生成结果不会自动覆盖正式评测数据。\n` },
  ])
}

export function downloadProgramSourceTemplate(template: { title: string; language: string; source: string }) {
  const extension = template.language.includes('python') ? 'py' : template.language.includes('java') ? 'java' : 'cpp'
  const safeTitle = template.title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-') || '数据生成程序模板'
  downloadText(`${safeTitle}.${extension}`, template.source)
}

export function downloadTestdataGuide() {
  downloadText('测试数据上传说明.txt', GUIDE)
}
