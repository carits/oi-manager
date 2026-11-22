import type { GeneratorProtocolConfig, JudgeProgramTemplate } from '../programs'
import { CPP_GENERATOR_HELPERS } from './cpp'
import { PYTHON_GENERATOR_HELPERS } from './python'

type Parameter = GeneratorProtocolConfig['parameterSchema'][string]
type Params = Record<string, string | number | boolean>
type Example = {
  key: string
  title: string
  output: string
  parameters: Record<string, Parameter>
  profiles: GeneratorProtocolConfig['profiles']
  notes: string[]
  cpp: string
  python: string
}

const integer = (value: number, minimum: number, maximum: number): Parameter =>
  ({ type: 'integer', default: value, minimum, maximum })
const choice = (...values: string[]): Parameter =>
  ({ type: 'string', default: values[0], enum: values })
const toggle = (value: boolean): Parameter => ({ type: 'boolean', default: value })
const profile = (id: string, label: string, params: Params = {}) => ({ id, label, params })
const values = { low: integer(-100, -1_000_000_000, 1_000_000_000), high: integer(100, -1_000_000_000, 1_000_000_000) }
const edgeOptions = {
  weighted: toggle(false), weightMin: integer(1, -1_000_000, 1_000_000),
  weightMax: integer(100, -1_000_000, 1_000_000), shuffleEdges: toggle(true),
}
const weightNotes = 'weighted 决定是否输出边权。weightMin 和 weightMax 是闭区间，shuffleEdges 只改变输出顺序。'

const genericExample: Example = {
  key: 'generic',
  title: '通用数据生成器',
  output: '上传这个文件即可开始。默认生成第一行 n 和第二行 n 个整数，按题目修改 generate 函数。',
  parameters: {
    n: integer(10, 1, 70000),
    low: integer(-100, -1_000_000_000, 1_000_000_000),
    high: integer(100, -1_000_000_000, 1_000_000_000),
  },
  profiles: [profile('small', '小规模'), profile('max', '最大规模', { n: 70000 })],
  notes: ['这是上传入口对应的通用起步模板，文件名为 generator.cpp 或 generator.py。', '只需修改 generate 中的数据构造和输出格式，再上传修改后的单个源码文件。'],
  cpp: String.raw`    const auto data = gen.array(n, low, high, "random");
    std::cout << n << '\n';
    print_line(data);`,
  python: `    data = gen.array(n, low, high, "random")
    print(n)
    print(*data)`,
}

const examples: Example[] = [
  genericExample,
  {
    key: 'arrays', title: '数组与排列', output: '第一行输出 n，第二行输出 n 个整数。',
    parameters: {
      n: integer(10, 1, 70000), ...values,
      shape: choice('random', 'ascending', 'descending', 'constant', 'few_values', 'alternating', 'permutation', 'reverse_permutation'),
    },
    profiles: [
      profile('small', '小规模'), profile('boundary', '交替边界值', { shape: 'alternating' }),
      profile('few_values', '少量不同值', { shape: 'few_values' }),
      profile('permutation', '随机排列', { shape: 'permutation' }), profile('max', '最大规模', { n: 70000 }),
    ],
    notes: ['low 和 high 定义数组值域。两种排列直接使用 1 到 n。', 'few_values 从值域中最多选三个不同的值反复填充。'],
    cpp: String.raw`    const auto data = gen.array(n, low, high, shape);
    std::cout << n << '\n';
    print_line(data);`,
    python: `    data = gen.array(n, low, high, shape)
    print(n)
    print(*data)`,
  },
  {
    key: 'strings', title: '字符串', output: '第一行输出长度 n，第二行输出一个字符串。',
    parameters: {
      n: integer(12, 1, 200000), alphabet: { type: 'string', default: 'abc' },
      shape: choice('random', 'alternating', 'periodic', 'palindrome'), period: integer(3, 1, 200000),
    },
    profiles: [
      profile('small', '随机字符串'), profile('periodic', '周期串', { shape: 'periodic' }),
      profile('palindrome', '回文串', { shape: 'palindrome' }), profile('max', '最大长度', { n: 200000 }),
    ],
    notes: ['alphabet 填可见 ASCII 字符。交替串使用前两个字符。period 仅用于周期串，取 1 到 n。'],
    cpp: String.raw`    const auto data = gen.string(n, alphabet, shape, period);
    std::cout << n << '\n' << data << '\n';`,
    python: `    data = gen.string(n, alphabet, shape, period)
    print(n)
    print(data)`,
  },
  {
    key: 'trees', title: '树', output: '第一行输出点数 n，接下来输出 n−1 条边。',
    parameters: {
      n: integer(10, 1, 45000), shape: choice('random', 'chain', 'star', 'binary'),
      relabel: toggle(false), ...edgeOptions,
    },
    profiles: [
      profile('single', '单点', { n: 1 }), profile('random', '随机树'),
      profile('chain', '长链', { n: 45000, shape: 'chain', relabel: true }),
      profile('star', '带权星形树', { shape: 'star', weighted: true }), profile('binary', '平衡二叉树', { shape: 'binary' }),
    ],
    notes: ['random 用 Prüfer 序列生成均匀随机有标号树。relabel 打乱点编号。', weightNotes],
    cpp: String.raw`    auto edges = gen.tree(n, shape, relabel);
    std::cout << n << '\n';
    print_edges(gen, edges, weighted, weightMin, weightMax, shuffleEdges);`,
    python: `    edges = gen.tree(n, shape, relabel)
    print(n)
    print_edges(gen, edges, weighted, weightMin, weightMax, shuffleEdges)`,
  },
  {
    key: 'graphs', title: '图', output: '第一行输出 n 和 m，接下来输出 m 条边。',
    parameters: {
      n: integer(10, 1, 60000), m: integer(12, 0, 45000),
      shape: choice('simple', 'connected', 'dag', 'bipartite'), left: integer(5, 1, 59999), ...edgeOptions,
    },
    profiles: [
      profile('sparse', '稀疏简单图'), profile('dense', '接近满图', { n: 300, m: 44849, weighted: true }),
      profile('full', '满图', { n: 300, m: 44850 }), profile('connected', '连通图', { shape: 'connected' }),
      profile('dag', '有向无环图', { shape: 'dag' }), profile('bipartite', '二分图', { shape: 'bipartite' }),
    ],
    notes: ['simple、connected、dag 的边数上限为 n×(n−1)/2。connected 至少需要 n−1 条边。', 'left 仅用于二分图，左侧编号 1 到 left，右侧编号 left+1 到 n。', weightNotes],
    cpp: String.raw`    auto edges = gen.graph(n, m, shape, left);
    std::cout << n << ' ' << m << '\n';
    print_edges(gen, edges, weighted, weightMin, weightMax, shuffleEdges);`,
    python: `    edges = gen.graph(n, m, shape, left)
    print(n, m)
    print_edges(gen, edges, weighted, weightMin, weightMax, shuffleEdges)`,
  },
  {
    key: 'grids', title: '网格', output: '第一行输出行数和列数，随后每行输出一行网格。',
    parameters: { rows: integer(4, 1, 1000), cols: integer(5, 1, 1000), ...values, shape: choice('random', 'constant', 'checkerboard') },
    profiles: [
      profile('small', '小网格'), profile('constant', '全相同', { shape: 'constant' }),
      profile('checkerboard', '棋盘格', { shape: 'checkerboard' }), profile('max', '大网格', { rows: 250, cols: 320 }),
    ],
    notes: ['rows × cols 最多为 80000。constant 使用 low 填充，checkerboard 交替使用 low 和 high。'],
    cpp: String.raw`    const auto cells = gen.grid(rows, cols, low, high, shape);
    std::cout << rows << ' ' << cols << '\n';
    for (const auto &row : cells) print_line(row);`,
    python: `    cells = list(gen.grid(rows, cols, low, high, shape))
    print(rows, cols)
    for row in cells:
        print(*row)`,
  },
  {
    key: 'intervals', title: '区间', output: '第一行输出 n 和区间数 q，随后每行输出一对闭区间端点。',
    parameters: { n: integer(20, 1, 1_000_000_000), q: integer(10, 1, 40000), shape: choice('random', 'point', 'full', 'nested') },
    profiles: [
      profile('small', '随机区间'), profile('point', '单点区间', { shape: 'point' }),
      profile('full', '全覆盖区间', { shape: 'full' }), profile('nested', '嵌套区间', { shape: 'nested' }),
      profile('max', '大量区间', { n: 1_000_000_000, q: 40000 }),
    ],
    notes: ['每个端点都在 1 到 n 之间。nested 从外侧逐步收缩，缩到最小时可以重复该区间。'],
    cpp: String.raw`    const auto ranges = gen.intervals(n, q, shape);
    std::cout << n << ' ' << q << '\n';
    for (const auto &[l, r] : ranges) std::cout << l << ' ' << r << '\n';`,
    python: `    ranges = gen.intervals(n, q, shape)
    print(n, q)
    for l, r in ranges:
        print(l, r)`,
  },
]

const languages = ['cpp17', 'python3'] as const
const templateId = (key: string, language: typeof languages[number]) => 'generator-' + language + '-' + key + '-v1'
export const GENERATOR_BUNDLE_IDS = examples.flatMap(({ key }) => languages.map(language => templateId(key, language)))

function cppParameter(name: string, rule: Parameter): string {
  const key = JSON.stringify(name)
  const fallback = JSON.stringify(rule.default)
  if (rule.type === 'integer') {
    const numeric = name + '_number'
    return [
      '    const auto ' + numeric + ' = ctx.paramNumber(' + key + ', ' + fallback + ');',
      '    if (!(' + numeric + ' >= ' + rule.minimum + ' && ' + numeric + ' <= ' + rule.maximum + ') || std::floor(' + numeric + ') != ' + numeric + ')',
      '        throw std::invalid_argument("' + name + ' 必须是 ' + rule.minimum + ' 到 ' + rule.maximum + ' 之间的整数");',
      '    const int ' + name + ' = static_cast<int>(' + numeric + ');',
    ].join('\n')
  }
  if (rule.type === 'boolean') return '    const bool ' + name + ' = ctx.paramBool(' + key + ', ' + fallback + ');'
  const declaration = '    const auto ' + name + ' = ctx.paramString(' + key + ', ' + fallback + ');'
  if (!rule.enum) return declaration
  const invalid = rule.enum.map(value => name + ' != ' + JSON.stringify(value)).join(' && ')
  return declaration + '\n    if (' + invalid + ')\n        throw std::invalid_argument("' + name + ' 不在允许选项中");'
}

function pythonParameter(name: string, rule: Parameter): string {
  const fallback = typeof rule.default === 'boolean' ? (rule.default ? 'True' : 'False') : JSON.stringify(rule.default)
  const declaration = '    ' + name + ' = params.get(' + JSON.stringify(name) + ', ' + fallback + ')'
  let invalid = 'not isinstance(' + name + ', str)'
  let error = name + ' 必须是字符串'
  if (rule.type === 'integer') {
    invalid = 'type(' + name + ') is not int or not ' + rule.minimum + ' <= ' + name + ' <= ' + rule.maximum
    error = name + ' 必须是 ' + rule.minimum + ' 到 ' + rule.maximum + ' 之间的整数'
  } else if (rule.type === 'boolean') {
    invalid = 'type(' + name + ') is not bool'
    error = name + ' 必须是布尔值'
  } else if (rule.enum) {
    invalid = name + ' not in ' + JSON.stringify(rule.enum)
    error = name + ' 不在允许选项中'
  }
  return declaration + '\n    if ' + invalid + ':\n        raise ValueError("' + error + '")'
}

export function createGeneratorToolkitTemplates(protocolHelp: readonly string[]): JudgeProgramTemplate[] {
  return examples.flatMap(example => {
    const parameters = Object.entries(example.parameters)
    const defaults = Object.fromEntries(parameters.map(([key, rule]) => [key, rule.default]))
    const fixtures = example.profiles.map((item, index) => ({
      name: item.label,
      stdin: JSON.stringify({
        protocol: 'oj.generator/v1', seed: String(index + 1), caseId: index + 1, profile: item.id,
        params: { ...defaults, ...item.params },
      }),
    }))
    return languages.map(language => ({
      id: templateId(example.key, language),
      version: 1, kind: 'generator', language, protocol: 'oj.generator/v1',
      title: example.title + ' · ' + (language === 'cpp17' ? 'C++17' : 'Python 3'),
      description: example.output,
      recommended: example.key === 'generic',
      source: language === 'cpp17'
        ? [
          CPP_GENERATOR_HELPERS, '// 按题面修改此函数的构造和输出。',
          'void generate(const oj::GeneratorContext &ctx) {', '    Generator gen(ctx.seed());',
          ...parameters.map(([name, rule]) => cppParameter(name, rule)), example.cpp,
          '}', '', 'OJ_GENERATOR_MAIN(generate)', '',
        ].join('\n')
        : [
          PYTHON_GENERATOR_HELPERS, '', '# 按题面修改此函数的构造和输出。',
          'def generate(gen, params):', ...parameters.map(([name, rule]) => pythonParameter(name, rule)), example.python,
          '', '', 'if __name__ == "__main__":', '    sys.exit(main())', '',
        ].join('\n'),
      protocolHelp,
      examples: fixtures,
      protocolConfig: { parameterSchema: example.parameters, profiles: example.profiles },
      learningNotes: example.notes,
      requiredChanges: ['修改 generate 的构造和输出格式时，同时更新参数规则、预设和验证样例。'],
    }))
  })
}
