import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { configureDomain, domainPaths, normalizeDomain, verifyDomain } from '../configure-domain.mjs'

function fixture() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-domain-test-'))
  const app = path.join(temp, 'application')
  const paths = domainPaths(app, path.join(temp, 'system'))
  fs.mkdirSync(path.join(app, '.run'), { recursive: true })
  fs.writeFileSync(path.join(app, '.run/api-active-upstream'), '3302\n')
  const calls = []
  const controls = { fail: '', unmanaged: false, challengeFail: false, verifyFail: false, wrongRoot: false, expectedDomain: 'school.example.com' }
  const run = (cmd, args) => {
    calls.push([cmd, ...args])
    if (controls.fail && args.includes(controls.fail)) throw new Error('模拟部署失败')
    if (cmd === 'systemctl' && args[0] === 'show') {
      if (controls.wrongRoot) return '/other/application'
      return args[1].includes('web') ? path.join(app, 'apps/web') : args[1].includes('router') ? app : path.join(app, 'apps/server')
    }
    if (cmd === 'systemctl' && args[0] === 'list-units') return 'oi-manager-executor@1.service loaded active running\noi-manager-executor@2.service loaded active running'
    if (cmd === 'nginx' && args[0] === '-T') return controls.unmanaged ? '# configuration file /etc/nginx/sites-enabled/other:\nserver_name school.example.com;\n' : ''
    if (cmd === 'bash' && args[0].endsWith('/render-tls-config.sh')) {
      fs.writeFileSync(args[args.indexOf('--output') + 1], 'server { server_name ' + args[args.indexOf('--domain') + 1] + '; }\n')
    }
    return ''
  }
  const overrides = { paths, run, resolve: async () => [{ address: '192.0.2.1' }, { address: '2001:db8::1' }],
    challenge: async (domain, addresses) => {
      assert.equal(domain, controls.expectedDomain); assert.equal(addresses.length, 2)
      if (controls.challengeFail) throw new Error('解析指向错误部署')
    },
    verify: async domain => { assert.equal(domain, controls.expectedDomain); if (controls.verifyFail) throw new Error('公网探针失败') },
  }
  return { paths, calls, controls, overrides, close: () => fs.rmSync(temp, { recursive: true, force: true }) }
}

test('域名正规化，拒绝协议、路径、端口、通配符、IP 与命令注入', () => {
  assert.equal(normalizeDomain('School.Example.COM'), 'school.example.com')
  assert.equal(normalizeDomain('学校.example.com'), 'xn--48s290a.example.com')
  for (const value of ['', 'http://example.com', 'example.com/a', 'example.com:443', '127.0.0.1', '*.example.com', 'example.com;reboot', 'a..com', 'a.com\nX=1', '-a.com', 'a'.repeat(64) + '.com']) assert.throws(() => normalizeDomain(value))
})
test('首次配置完成证书、应用安全环境、续期和公网验证，记录仅属于本机', async () => {
  const f = fixture()
  try {
    const result = await configureDomain({ domain: 'school.example.com' }, f.overrides)
    assert.equal(result.verified, true)
    const saved = JSON.parse(fs.readFileSync(f.paths.state))
    assert.equal(saved.domain, 'school.example.com')
    assert.equal(saved.appRoot, f.paths.appRoot)
    assert.match(fs.readFileSync(f.paths.env, 'utf8'), /COOKIE_SECURE=true\nCSRF_REQUIRE_ORIGIN=true/)
    assert.match(fs.readFileSync(f.paths.env, 'utf8'), /CORS_ORIGINS=https:\/\/school.example.com\n/)
    assert.match(fs.readFileSync(f.paths.env, 'utf8'), /NEXT_PUBLIC_API_URL=\n/)
    assert.equal(fs.statSync(f.paths.env).mode & 0o777, 0o600)
    assert.equal(fs.statSync(f.paths.state).mode & 0o777, 0o600)
    assert.ok(f.paths.dropins.every(file => fs.readFileSync(file, 'utf8').includes('EnvironmentFile=' + f.paths.env)))
    assert.ok(f.calls.some(call => call[0] === 'certbot' && call.includes('--webroot') && call.includes('--keep-until-expiring')))
    assert.ok(f.calls.some(call => call[0] === 'certbot' && call.includes('--dry-run')))
    assert.ok(f.calls.some(call => call[0] === 'systemctl' && call.includes('oi-manager-executor@2.service')))
    assert.equal(fs.existsSync(f.paths.lock), false)
    assert.ok(fs.existsSync(path.join(result.backup, 'manifest.json')))
  } finally { f.close() }
})
test('重复部署不再填写域名、不撤下 HTTPS、不重复重启服务', async () => {
  const f = fixture()
  try {
    await configureDomain({ domain: 'school.example.com' }, f.overrides)
    f.calls.length = 0
    await configureDomain({}, f.overrides)
    assert.equal(f.calls.some(call => call[0] === 'systemctl' && ['restart', 'daemon-reload', 'enable'].includes(call[1])), false)
    assert.equal(f.calls.some(call => call.includes('--dry-run')), false)
    assert.equal(f.calls.some(call => call[0] === 'certbot' && call.includes('--keep-until-expiring')), true)
  } finally { f.close() }
})
test('更换域名重新验证证书与公开来源，不保留旧站点别名', async () => {
  const f = fixture()
  try {
    await configureDomain({ domain: 'school.example.com' }, f.overrides)
    f.calls.length = 0
    f.controls.expectedDomain = 'new.example.com'
    await configureDomain({ domain: 'new.example.com' }, f.overrides)
    assert.equal(JSON.parse(fs.readFileSync(f.paths.state)).domain, 'new.example.com')
    assert.match(fs.readFileSync(f.paths.env, 'utf8'), /FRONTEND_URL=https:\/\/new.example.com/)
    assert.doesNotMatch(fs.readFileSync(f.paths.site, 'utf8'), /school.example.com/)
    assert.ok(f.calls.some(call => call[0] === 'certbot' && call.includes('new.example.com') && call.includes('--dry-run') === false))
    assert.ok(f.calls.some(call => call[0] === 'certbot' && call.includes('--dry-run') && call.includes('oi-manager-new.example.com')))
    f.calls.length = 0
    await configureDomain({}, f.overrides)
    assert.equal(f.calls.some(call => call.includes('--dry-run')), false)
  } finally { f.close() }
})
test('更换域名失败恢复原域名、来源配置及成功状态', async () => {
  const f = fixture()
  try {
    await configureDomain({ domain: 'school.example.com' }, f.overrides)
    const files = [f.paths.state, f.paths.env, f.paths.site]
    const before = files.map(file => fs.readFileSync(file, 'utf8'))
    f.controls.expectedDomain = 'new.example.com'
    f.controls.verifyFail = true
    await assert.rejects(configureDomain({ domain: 'new.example.com' }, f.overrides), /配置回退/)
    assert.deepEqual(files.map(file => fs.readFileSync(file, 'utf8')), before)
  } finally { f.close() }
})
test('只读预检不申请证书、不写文件、不改服务', async () => {
  const f = fixture()
  try {
    assert.equal((await configureDomain({ domain: 'school.example.com', check: true }, f.overrides)).checked, true)
    assert.equal(fs.existsSync(f.paths.state), false)
    assert.equal(fs.existsSync(f.paths.backup), false)
    assert.equal(f.calls.some(call => ['certbot', 'nginx', 'bash', 'apt-get', 'dnf'].includes(call[0])), false)
  } finally { f.close() }
})
for (const phase of ['challenge', 'certonly', 'install-tls-renewal.sh', 'verify']) test('阶段失败恢复配置：' + phase, async () => {
  const f = fixture()
  try {
    await configureDomain({ domain: 'school.example.com' }, f.overrides)
    const before = fs.readFileSync(f.paths.site, 'utf8')
    if (phase === 'challenge') f.controls.challengeFail = true
    else if (phase === 'verify') f.controls.verifyFail = true
    else f.controls.fail = phase === 'certonly' ? 'certonly' : path.join(f.paths.appRoot, 'scripts/install-tls-renewal.sh')
    await assert.rejects(configureDomain({}, f.overrides), /部署未完成/)
    assert.equal(fs.readFileSync(f.paths.site, 'utf8'), before)
    assert.equal(JSON.parse(fs.readFileSync(f.paths.state)).domain, 'school.example.com')
    assert.equal(fs.existsSync(f.paths.lock), false)
  } finally { f.close() }
})
test('首次申请失败移除仅本次创建的配置，不写成功状态，不触碰业务数据', async () => {
  const f = fixture()
  try {
    f.controls.fail = 'certonly'
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /部署未完成/)
    for (const file of [f.paths.site, f.paths.env, f.paths.state, ...f.paths.dropins]) assert.equal(fs.existsSync(file), false)
    assert.equal(f.calls.some(call => call.some(arg => /prisma|psql|docker|stop/.test(arg))), false)
  } finally { f.close() }
})
test('公网失败发生在新环境加载后，回退旧环境并再次走已有蓝绿入口', async () => {
  const f = fixture()
  try {
    f.controls.verifyFail = true
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /公网探针失败/)
    const promotions = f.calls.filter(call => call[0] === 'bash' && call[1].endsWith('/promote-api.sh'))
    assert.equal(promotions.length, 2)
    assert.equal(fs.existsSync(f.paths.env), false)
    assert.equal(fs.existsSync(f.paths.state), false)
  } finally { f.close() }
})
test('拒绝接管其他站点、非本工具文件和符号链接', async () => {
  const f = fixture()
  try {
    f.controls.unmanaged = true
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /其他 Nginx 站点/)
    assert.equal(fs.existsSync(f.paths.site), false)
    fs.mkdirSync(path.dirname(f.paths.site), { recursive: true })
    fs.writeFileSync(f.paths.site, '# 其他站点，不可覆盖')
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /非本工具/)
    assert.equal(fs.readFileSync(f.paths.site, 'utf8'), '# 其他站点，不可覆盖')
    fs.unlinkSync(f.paths.site)
    fs.symlinkSync('/tmp/not-owned-domain-file', f.paths.site)
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /非普通文件/)
  } finally { f.close() }
})
test('错误运行目录、空 DNS 和占用锁在配置前安全拒绝', async () => {
  const f = fixture()
  try {
    f.controls.wrongRoot = true
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /运行目录/)
    f.controls.wrongRoot = false
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, { ...f.overrides, resolve: async () => [] }), /DNS/)
    fs.mkdirSync(f.paths.lock, { recursive: true })
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, f.overrides), /部署正在运行/)
    assert.equal(fs.existsSync(f.paths.site), false)
    fs.rmdirSync(f.paths.lock)
    fs.unlinkSync(path.join(f.paths.appRoot, '.run/api-active-upstream'))
    await assert.rejects(configureDomain({ domain: 'school.example.com', check: true }, f.overrides), /缺少 API 活动槽/)
  } finally { f.close() }
})
test('已保存配置属于其他应用时拒绝，不跨实例复用', async () => {
  const f = fixture()
  try {
    fs.mkdirSync(path.dirname(f.paths.state), { recursive: true })
    fs.writeFileSync(f.paths.state, JSON.stringify({ schemaVersion: 1, domain: 'school.example.com', appRoot: '/other' }))
    await assert.rejects(configureDomain({}, f.overrides), /其他部署目录/)
  } finally { f.close() }
})

function probeFetch(change = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, 'manual')
    if (url.startsWith('http:')) return new Response(null, { status: 308, headers: { location: change.redirect || 'https://school.example.com/login' } })
    if (url.endsWith('/login')) return new Response('', { status: change.login || 200 })
    if (url.endsWith('/api/health')) return Response.json({ status: change.health || 'ok' })
    assert.deepEqual(JSON.parse(options.body), { purpose: 'login' })
    assert.equal(options.headers.Origin, 'https://school.example.com')
    return Response.json({ success: true }, { headers: { 'set-cookie': change.cookie || 'oi_auth_context=test; Path=/; HttpOnly; Secure; SameSite=Lax' } })
  }
}
test('公网探针检查精确域名跳转、登录页、API、认证接口和安全 Cookie', async () => {
  await verifyDomain('school.example.com', probeFetch())
  for (const change of [{ redirect: 'https://192.0.2.1/login' }, { login: 302 }, { health: 'error' }, { cookie: 'oi_auth_context=test; HttpOnly' }]) await assert.rejects(verifyDomain('school.example.com', probeFetch(change)))
})

test('缺少证书工具时仅通过发行版安装必需包，不升级系统', async () => {
  const f = fixture()
  try {
    const fakeRun = f.overrides.run
    await configureDomain({ domain: 'school.example.com', email: 'ops@example.com' }, { ...f.overrides, run: (cmd, args, options) => {
      if (cmd === 'certbot' && args[0] === '--version') throw Object.assign(new Error('缺少工具'), { code: 'ENOENT' })
      return fakeRun(cmd, args, options)
    } })
    assert.ok(f.calls.some(call => ['apt-get', 'dnf'].includes(call[0]) && call.includes('install') && call.includes('certbot')))
    assert.equal(f.calls.some(call => call.includes('upgrade')), false)
    assert.ok(f.calls.some(call => call[0] === 'certbot' && call.includes('--email') && call.includes('ops@example.com')))
  } finally { f.close() }
})
test('新 Nginx 配置语法失败时恢复本次文件，不重启 API', async () => {
  const f = fixture()
  try {
    const fakeRun = f.overrides.run
    let syntaxChecks = 0
    await assert.rejects(configureDomain({ domain: 'school.example.com' }, { ...f.overrides, run: (cmd, args, options) => {
      if (cmd === 'nginx' && args[0] === '-t' && ++syntaxChecks === 2) throw new Error('模拟证书配置失败')
      return fakeRun(cmd, args, options)
    } }), /配置回退/)
    assert.equal(fs.existsSync(f.paths.site), false)
    assert.equal(f.calls.some(call => call[0] === 'bash' && call[1].endsWith('promote-api.sh')), false)
  } finally { f.close() }
})
test('模板只生成本域跳转，Web 提升公网失败仍在既有回退分支内', () => {
  const repo = new URL('../../', import.meta.url)
  const nginx = fs.readFileSync(new URL('deploy/nginx/oi-manager-https.conf.template', repo), 'utf8')
  assert.match(nginx, /return 308 https:\/\/__DOMAIN__\$request_uri;/)
  assert.doesNotMatch(nginx, /includeSubDomains|preload/)
  const promote = fs.readFileSync(new URL('scripts/promote-preview.sh', repo), 'utf8')
  assert.match(promote, /! verify_public_domain; then/)
  assert.match(promote, /configure-domain.mjs" --verify/)
  assert.match(fs.readFileSync(new URL('scripts/build-preview.sh', repo), 'utf8'), /NEXT_PUBLIC_API_URL= APP_ENV=/)
  const installer = fs.readFileSync(new URL('scripts/install-systemd-services.sh', repo), 'utf8')
  assert.match(installer, /configure-domain.mjs" --domain/)
  assert.match(installer, /sed "s\|\/data\/oi-manager-response-refactor\|\$ROOT_DIR\|g"/)
})
