import { afterEach, describe, expect, it, vi } from 'vitest'
import { YbtAdapter } from '../src/oj-adapters/ybt'
import { getAdapter, getSupportedPlatforms } from '../src/oj-adapters'

const fixture = (description = '求两个整数的和。') => `<table><tr><td>
<h3>1000：入门测试题目</h3>时间限制: 1000 ms 内存限制: 32768 KB
<h3>【题目描述】</h3><script>pshow(${JSON.stringify(description)});</script>
<h3>【输入】</h3><script>pshow("两个整数");</script>
<h3>【输出】</h3><script>pshow("整数和");</script>
<h3>【输入样例】</h3><font><pre>2 3\r\r\n4 5</pre></font>
<h3>【输出样例】</h3><pre>5\n9</pre>
<h3>【提示】</h3><script>pshow(${JSON.stringify('【数据范围】\n$N\\le 400000$')});</script>
<p>提交 统计信息</p><script>throw new Error("禁止执行");</script>
</td></tr></table><footer>无关页脚</footer>`

afterEach(() => vi.unstubAllGlobals())
const respond = (html: string, status = 200) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status })))

describe('信奥一本通平台', () => {
  it('注册统一名称、别名、能力及题号链接', () => {
    expect(getAdapter('一本通')).toBeInstanceOf(YbtAdapter)
    expect(getAdapter('信息学奥赛一本通').platform).toBe('ybt')
    expect(getSupportedPlatforms().find(item => item.platform === 'ybt')).toEqual({ platform: 'ybt', name: '信奥一本通', supported: true })
  })

  it('完整获取中文题面、限制、样例和数据范围，不混入页脚或脚本', async () => {
    respond(fixture())
    const problem = await new YbtAdapter().fetch('1000')
    expect(problem).toMatchObject({ title: '入门测试题目', timeLimit: 1000, memoryLimit: 32, source: { platform: 'ybt', problemId: '1000' } })
    expect(problem.description).toContain('求两个整数的和')
    expect(problem.description).toContain('2 3\n4 5')
    expect(problem.description).toContain('$N\\le 400000$')
    expect(problem.description).not.toMatch(/页脚|统计信息|禁止执行|\r/)
    expect(problem.statements?.[0].content).toBe(problem.description)
  })

  it('保留公式、转义文本和图片的绝对地址', async () => {
    respond(fixture('范围 $a &lt; b$\n<img src="images/1000.png"><br>字符 "引号"'))
    const problem = await new YbtAdapter().fetch('1000')
    expect(problem.description).toContain('$a < b$')
    expect(problem.description).toContain('https://ybt.ssoier.cn/images/1000.png')
    expect(problem.description).toContain('"引号"')
  })

  it.each(['', 'P1000', '01000', '1000&pid=1', '../1000', '1000 ', '0'])('拒绝非法题号 %s 且不联网', async id => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(new YbtAdapter().fetch(id)).rejects.toMatchObject({ code: 'INVALID_PROBLEM_ID' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([403, 404, 429, 500])('明确处理源站 HTTP %s', async status => {
    respond('', status)
    await expect(new YbtAdapter().fetch('1000')).rejects.toMatchObject({
      code: status === 429 ? 'RATE_LIMITED' : status === 500 ? 'SERVER_ERROR' : 'PROBLEM_NOT_FOUND',
    })
  })

  it('拒绝错误题号、登录页和不完整页面', async () => {
    for (const html of ['请先登录', fixture().replace('1000：', '1001：'), fixture().replace('【输入】', '其他')]) {
      respond(html)
      await expect(new YbtAdapter().fetch('1000')).rejects.toThrow()
    }
  })

  it('拒绝脚本表达式，不执行源站代码', async () => {
    respond(fixture().replace('pshow("求两个整数的和。");', 'pshow((globalThis.ybtExecuted = true, "恶意内容"));'))
    await expect(new YbtAdapter().fetch('1000')).rejects.toMatchObject({ code: 'PARSE_ERROR' })
    expect(Reflect.get(globalThis, 'ybtExecuted')).toBeUndefined()
  })

  it('拒绝损坏字符串和异常大小，网络失败返回明确错误', async () => {
    respond(fixture().replace('pshow("求两个整数的和。");', 'pshow("\\xZZ");'))
    await expect(new YbtAdapter().fetch('1000')).rejects.toMatchObject({ code: 'PARSE_ERROR' })
    respond('a'.repeat(2 * 1024 * 1024 + 1))
    await expect(new YbtAdapter().fetch('1000')).rejects.toMatchObject({ code: 'PARSE_ERROR' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('连接失败')))
    await expect(new YbtAdapter().fetch('1000')).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  })
})
