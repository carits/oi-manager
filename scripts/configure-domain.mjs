#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, domainToASCII } from 'node:url'
import { spawnSync } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import http from 'node:http'
import { randomUUID } from 'node:crypto'

const marker = '# 由 OI Manager 域名部署管理'
const services = ['oi-manager-server@.service', 'oi-manager-worker.service', 'oi-manager-executor@.service', 'oi-manager-web.service']
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function normalizeDomain(value) {
  if (typeof value !== 'string' || /[\s/:\\?#@*]/.test(value)) throw new Error('请输入纯域名，不包含协议、端口或路径')
  const domain = domainToASCII(value.toLowerCase())
  if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/.test(domain)) throw new Error('域名格式无效，不接受 IP 地址')
  return domain
}

function command(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180_000,
    env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' }, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(cmd + ' 执行失败，请检查该服务日志')
  return result.stdout?.trim() || ''
}

export function domainPaths(appRoot, systemRoot = '/') {
  const at = p => path.join(systemRoot, p)
  return {
    appRoot, state: at('etc/oi-manager/domain.json'), env: at('etc/oi-manager/public-domain.env'),
    site: at('etc/nginx/conf.d/oi-manager-domain.conf'), acme: at('var/www/letsencrypt'),
    backup: at('var/backups/oi-manager-domain'), lock: at('run/lock/oi-manager-domain'),
    hook: at('etc/letsencrypt/renewal-hooks/deploy/oi-manager-nginx-reload.sh'),
    certificate: domain => at('etc/letsencrypt/live/oi-manager-' + domain),
    dropins: services.map(unit => at('etc/systemd/system/' + unit + '.d/zz-oi-public-domain.conf')),
  }
}

function regular(file) {
  try { if (!fs.lstatSync(file).isFile()) throw new Error('拒绝覆盖非普通文件：' + file) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}
function atomic(file, content, mode) {
  regular(file)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  fs.writeFileSync(temp, content, { mode, flag: 'wx' })
  fs.renameSync(temp, file)
}
function saved(paths) {
  regular(paths.state)
  if (!fs.existsSync(paths.state)) return null
  const value = JSON.parse(fs.readFileSync(paths.state, 'utf8'))
  normalizeDomain(value.domain)
  if (value.schemaVersion !== 1 || value.appRoot !== paths.appRoot) throw new Error('域名配置属于其他部署目录或格式不受支持')
  return value
}

export async function verifyDomain(domain, fetcher = fetch) {
  const origin = 'https://' + normalizeDomain(domain)
  const request = (url, options = {}) => fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...options })
  const redirect = await request('http://' + domain + '/login')
  if (redirect.status !== 308 || redirect.headers.get('location') !== origin + '/login') throw new Error('HTTP 未正确跳转到当前 HTTPS 域名')
  const login = await request(origin + '/login')
  if (login.status !== 200) throw new Error('域名登录页不可用，或仍在跳转到其他地址')
  const health = await request(origin + '/api/health')
  if (health.status !== 200 || (await health.json()).status !== 'ok') throw new Error('域名 API 健康检查未通过')
  const captcha = await request(origin + '/api/auth/captcha', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ purpose: 'login' }) })
  if (captcha.status !== 200 || !(await captcha.json()).success) throw new Error('域名认证验证接口未通过')
  const cookies = captcha.headers.getSetCookie()
  if (!cookies.some(cookie => /;\s*Secure(?:;|$)/i.test(cookie) && /;\s*HttpOnly(?:;|$)/i.test(cookie))) throw new Error('认证 Cookie 未启用安全属性')
}

async function challenge(domain, addresses, pathname, token) {
  // 每个公开 A/AAAA 地址均须返回本次随机内容，避免错误 DNS 或负载节点蒙混通过。
  for (const { address } of addresses) await new Promise((resolve, reject) => {
    const req = http.get({ hostname: address, port: 80, path: pathname, headers: { Host: domain }, timeout: 10_000 }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { body += chunk; if (body.length > 1024) req.destroy(new Error('域名验证响应过大')) })
      res.on('end', () => res.statusCode === 200 && body === token ? resolve() : reject(new Error('DNS 或 80 端口未指向本次部署，域名验证失败')))
    })
    req.on('timeout', () => req.destroy(new Error('域名 80 端口超时，请检查 DNS 和入口端口')))
    req.on('error', reject)
  })
}

function ensureTools(run) {
  const missing = []
  for (const tool of ['nginx', 'certbot']) {
    try { run(tool, [tool === 'nginx' ? '-v' : '--version']) }
    catch (error) { if (error.code !== 'ENOENT') throw error; missing.push(tool) }
  }
  if (!missing.length) return
  // 只安装部署必需的发行版软件包，不升级系统，也不安装全局 Node 包。
  if (fs.existsSync('/usr/bin/apt-get')) {
    run('apt-get', ['update'])
    run('apt-get', ['install', '-y', ...missing])
  } else if (fs.existsSync('/usr/bin/dnf')) run('dnf', ['install', '-y', ...missing])
  else throw new Error('当前发行版不支持自动安装 nginx/certbot')
}

function checkSites(text, domain, target) {
  let file = ''
  for (const line of text.split('\n')) {
    const header = line.match(/^# configuration file (.+):$/)
    if (header) file = header[1]
    for (const names of line.split('#')[0].matchAll(/\bserver_name\s+([^;]+);/g)) {
      if (names[1].split(/\s+/).includes(domain) && file !== target) throw new Error('域名已由其他 Nginx 站点管理，拒绝覆盖：' + file)
    }
  }
}

export async function configureDomain(options, overrides = {}) {
  const paths = overrides.paths || domainPaths(root)
  const run = overrides.run || command
  const previous = saved(paths)
  if (!options.domain && !previous) throw new Error('首次部署请使用 --domain 提供域名')
  const domain = normalizeDomain(options.domain || previous.domain)
  const resolve = overrides.resolve || (host => lookup(host, { all: true }))
  const verify = overrides.verify || verifyDomain
  if (options.verify) {
    await verify(domain)
    return { domain, verified: true }
  }
  const addresses = await resolve(domain)
  if (!addresses.length) throw new Error('域名尚未配置有效 DNS 解析')
  const activeFile = path.join(paths.appRoot, '.run/api-active-upstream')
  if (!fs.existsSync(activeFile)) throw new Error('当前目录缺少 API 活动槽；请先确认实际部署目录并安装同目录服务，不要手工复制活动指针')
  const active = fs.readFileSync(activeFile, 'utf8').trim()
  if (!['3302', '3303'].includes(active)) throw new Error('API 活动槽无效，不能配置域名')
  for (const [unit, cwd] of [['oi-manager-web.service', 'apps/web'], ['oi-manager-server@' + active + '.service', 'apps/server'], ['oi-manager-api-router.service', '']]) {
    if (run('systemctl', ['show', unit, '--property=WorkingDirectory', '--value']) !== path.join(paths.appRoot, cwd)) throw new Error('服务运行目录与当前仓库不一致：' + unit)
    run('systemctl', ['is-active', '--quiet', unit])
  }
  const executors = run('systemctl', ['list-units', '--state=active', '--plain', '--no-legend', 'oi-manager-executor@*.service'])
    .split('\n').map(line => line.trim().split(/\s+/)[0]).filter(unit => /^oi-manager-executor@\d+\.service$/.test(unit))
  const targets = [paths.site, paths.env, ...paths.dropins]
  for (const file of targets) {
    regular(file)
    if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').startsWith(marker)) throw new Error('发现非本工具管理的配置，拒绝覆盖：' + file)
  }
  if (options.check) return { domain, addresses: addresses.map(item => item.address), checked: true }
  fs.mkdirSync(path.dirname(paths.lock), { recursive: true })
  try { fs.mkdirSync(paths.lock) } catch { throw new Error('已有域名部署正在运行；确认进程结束后再处理锁目录：' + paths.lock) }
  fs.writeFileSync(path.join(paths.lock, 'pid'), String(process.pid), { mode: 0o600 })
  const originals = new Map()
  let backup, servicesChanged = false, tlsChanged = false
  const snapshot = file => {
    regular(file)
    const value = fs.existsSync(file) ? { content: fs.readFileSync(file), mode: fs.statSync(file).mode & 0o777 } : null
    originals.set(file, value)
    if (value) fs.writeFileSync(path.join(backup, String(originals.size) + '.bak'), value.content, { mode: 0o600 })
  }
  const promote = () => run('bash', [path.join(paths.appRoot, 'scripts/promote-api.sh')], { env: { ...process.env, OI_MANAGER_ROOT: paths.appRoot } })
  try {
    ensureTools(run)
    checkSites(run('nginx', ['-T']), domain, paths.site)
    fs.mkdirSync(paths.backup, { recursive: true, mode: 0o700 })
    backup = fs.mkdtempSync(path.join(paths.backup, new Date().toISOString().replace(/[:.]/g, '-') + '-'))
    for (const file of [...targets, paths.state, paths.hook]) snapshot(file)
    atomic(path.join(backup, 'manifest.json'), JSON.stringify({ files: [...originals].map(([file, value], index) => ({ file, backup: value ? String(index + 1) + '.bak' : null, mode: value?.mode })) }, null, 2) + '\n', 0o600)
    fs.mkdirSync(path.join(paths.acme, '.well-known/acme-challenge'), { recursive: true, mode: 0o755 })
    // 已配置的同域名直接沿用 HTTPS，重复部署不会临时撤下证书。
    if (previous?.domain !== domain || !fs.existsSync(paths.site)) {
      atomic(paths.site, marker + '\nserver {\n listen 80;\n listen [::]:80;\n server_name ' + domain + ';\n location ^~ /.well-known/acme-challenge/ { root ' + paths.acme + '; default_type text/plain; try_files $uri =404; }\n location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto http; }\n}\n', 0o644)
      tlsChanged = true
      run('nginx', ['-t'])
      run('systemctl', ['enable', '--now', 'nginx'])
      run('systemctl', ['reload', 'nginx'])
    }
    const token = randomUUID(), tokenFile = path.join(paths.acme, '.well-known/acme-challenge', token)
    atomic(tokenFile, token, 0o644)
    try { await (overrides.challenge || challenge)(domain, addresses, '/.well-known/acme-challenge/' + token, token) }
    finally { fs.unlinkSync(tokenFile) }
    const certArgs = ['certonly', '--webroot', '--webroot-path', paths.acme, '--cert-name', 'oi-manager-' + domain, '-d', domain, '--non-interactive', '--agree-tos', '--keep-until-expiring']
    if (options.email) certArgs.push('--email', options.email)
    else certArgs.push('--register-unsafely-without-email')
    run('certbot', certArgs, { timeout: 300_000 })
    const certificate = paths.certificate(domain)
    run('bash', [path.join(paths.appRoot, 'scripts/render-tls-config.sh'), '--domain', domain, '--certificate', path.join(certificate, 'fullchain.pem'), '--private-key', path.join(certificate, 'privkey.pem'), '--output', paths.site + '.candidate', '--hsts-max-age', '300', '--min-valid-seconds', '86400', '--acme-root', paths.acme])
    atomic(paths.site, marker + '\n' + fs.readFileSync(paths.site + '.candidate', 'utf8'), 0o644)
    fs.unlinkSync(paths.site + '.candidate')
    tlsChanged = true
    run('nginx', ['-t'])
    const environment = marker + '\nCORS_ORIGINS=https://' + domain + '\nCSRF_TRUSTED_ORIGINS=https://' + domain + '\nFRONTEND_URL=https://' + domain + '\nCOOKIE_SECURE=true\nCSRF_REQUIRE_ORIGIN=true\nNEXT_PUBLIC_API_URL=\nBACKEND_URL=http://127.0.0.1:3002\n'
    const desired = new Map([[paths.env, environment], ...paths.dropins.map(file => [file, marker + '\n[Service]\nEnvironmentFile=' + paths.env + '\n'])])
    for (const [file, value] of desired) {
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === value) continue
      servicesChanged = true
      atomic(file, value, file === paths.env ? 0o600 : 0o644)
    }
    if (servicesChanged) {
      run('systemctl', ['daemon-reload'])
      promote()
      if (executors.length) run('systemctl', ['restart', ...executors])
      run('systemctl', ['restart', 'oi-manager-web.service'])
      run('curl', ['--fail', '--silent', '--retry', '15', '--retry-delay', '1', '--retry-connrefused', '--max-time', '3', 'http://127.0.0.1:3000/login'])
    }
    run('systemctl', ['reload', 'nginx'])
    run('bash', [path.join(paths.appRoot, 'scripts/install-tls-renewal.sh')], { env: { ...process.env, ACME_ROOT: paths.acme } })
    if (!previous || previous.domain !== domain) run('certbot', ['renew', '--dry-run', '--cert-name', 'oi-manager-' + domain], { timeout: 300_000 })
    await verify(domain)
    atomic(paths.state, JSON.stringify({ schemaVersion: 1, domain, appRoot: paths.appRoot, verifiedAt: new Date().toISOString() }, null, 2) + '\n', 0o600)
    return { domain, backup, verified: true }
  } catch (error) {
    const failures = []
    // 只恢复本轮配置；不删除证书、账户、业务数据，也不停止其他站点。
    for (const [file, original] of originals) {
      try {
        if (original) atomic(file, original.content, original.mode)
        else if (fs.existsSync(file)) fs.unlinkSync(file)
      } catch { failures.push('文件恢复失败：' + file) }
    }
    if (servicesChanged) {
      try {
        run('systemctl', ['daemon-reload']); promote()
        if (executors.length) run('systemctl', ['restart', ...executors])
        run('systemctl', ['restart', 'oi-manager-web.service'])
      } catch { failures.push('应用恢复未完成，请按备份核对运行服务') }
    }
    if (tlsChanged) {
      try { run('nginx', ['-t']); run('systemctl', ['reload', 'nginx']) }
      catch { failures.push('Nginx 恢复未完成，请按备份核对入口') }
    }
    throw new Error(error.message + '；部署未完成，配置回退已执行。备份：' + (backup || '尚未写入') + (failures.length ? '；' + failures.join('；') : ''))
  } finally {
    fs.unlinkSync(path.join(paths.lock, 'pid'))
    fs.rmdirSync(paths.lock)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {}
  try {
    for (let i = 2; i < process.argv.length; i++) {
      const arg = process.argv[i]
      if (arg === '--domain' || arg === '--email') {
        if (!process.argv[i + 1] || process.argv[i + 1].startsWith('--')) throw new Error('缺少参数值：' + arg)
        options[arg.slice(2)] = process.argv[++i]
      } else if (arg === '--check' || arg === '--verify') options[arg.slice(2)] = true
      else if (arg === '--help') {
        console.log('用法：sudo node scripts/configure-domain.mjs --domain carits.space [--email 运维邮箱]\n后续不传域名即可复用；--check 只检查配置与解析，--verify 验证已部署公网入口。首次申请将接受证书服务条款；默认不登记邮箱。')
        process.exit(0)
      } else throw new Error('未知参数：' + arg)
    }
    if (options.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(options.email)) throw new Error('运维邮箱格式无效')
    if (options.check && options.verify) throw new Error('--check 与 --verify 不能同时使用')
    if (!options.check && !options.verify && process.getuid?.() !== 0) throw new Error('请使用 root 或 sudo 执行部署')
    console.log(JSON.stringify(await configureDomain(options), null, 2))
  } catch (error) { console.error('域名部署失败：' + error.message); process.exitCode = 1 }
}
