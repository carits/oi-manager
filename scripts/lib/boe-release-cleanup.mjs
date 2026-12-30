import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const releaseName = /^(?:develop|main|judge)-[a-f0-9]{12}-\d{14}$/;
const roots = ['/opt/oi-manager/releases', '/opt/oi-manager-judge/releases'];
const dataPaths = ['testdata', 'testdata-cache', 'uploads', 'storage', 'backups', 'data', '.env',
  'apps/server/testdata', 'apps/server/uploads', 'apps/server/storage', 'apps/server/data', 'apps/server/.env', 'apps/web/.env'];
const covers = (root, file) => file === root || file.startsWith(root + '/');
const command = (name, args) => execFileSync(name, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });

function ifPresent(read, target) {
  try { return read(target); }
  catch (error) {
    if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error;
    return undefined;
  }
}

function containsData(directory) {
  return dataPaths.some(relative => {
    const file = path.join(directory, relative);
    const info = ifPresent(lstatSync, file);
    return info && (!info.isDirectory() || readdirSync(file).length !== 0);
  });
}

export function cleanupDecisions(candidates, active, referenced, mounts) {
  return [...candidates].sort().map(file => ({ file, reason: active.includes(file) ? '当前发布'
    : referenced.has(file) ? '仍有运行或配置引用' : mounts.some(mount => covers(file, mount)) ? '包含挂载'
    : containsData(file) ? '包含业务或配置文件'
    : !existsSync(path.join(file, path.basename(file).startsWith('judge-') ? 'dist/index.js' : 'apps/server/dist/index.js')) ? '无法确认是程序制品' : '' }));
}

function references(candidates) {
  const protectedPaths = new Set();
  const record = file => {
    if (!file) return;
    const result = file.replaceAll(' (deleted)', '');
    for (const candidate of candidates) if (covers(candidate, result)) protectedPaths.add(candidate);
  };
  const recordText = text => {
    for (const candidate of candidates) {
      const offset = text.indexOf(candidate);
      if (offset >= 0 && !/[A-Za-z0-9._-]/.test(text[offset + candidate.length] ?? '')) protectedPaths.add(candidate);
    }
  };
  const configs = ['/etc/systemd/system', '/run/systemd/system', '/usr/lib/systemd/system', '/opt/oi-manager/slots'];
  function scan(directory) {
    for (const entry of ifPresent(readdirSync, directory) ?? []) {
      if (entry === '.git') continue;
      const file = path.join(directory, entry);
      const info = ifPresent(lstatSync, file);
      if (info?.isSymbolicLink()) {
        record(ifPresent(realpathSync, file));
        record(path.resolve(directory, ifPresent(readlinkSync, file) ?? ''));
      } else if (info?.isDirectory()) scan(file);
      else if (info?.isFile() && /\.(service|timer|socket|conf)$/.test(file)) recordText(ifPresent(file => readFileSync(file, 'utf8'), file) ?? '');
    }
  }
  for (const directory of configs) scan(directory);

  for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    const processRoot = `/proc/${pid}`;
    for (const name of ['cwd', 'exe', 'root']) record(ifPresent(readlinkSync, path.join(processRoot, name)));
    for (const fd of ifPresent(readdirSync, `${processRoot}/fd`) ?? []) record(ifPresent(readlinkSync, `${processRoot}/fd/${fd}`));
    for (const name of ['cmdline', 'maps']) recordText(ifPresent(file => readFileSync(file, 'utf8'), `${processRoot}/${name}`) ?? '');
  }
  return protectedPaths;
}

function plan(active) {
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8').split('\n').filter(Boolean)
    .map(line => line.split(' ')[4].replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8))));
  const candidates = roots.flatMap(root => {
    if (!existsSync(root)) return [];
    const info = lstatSync(root);
    if (!info.isDirectory() || info.uid !== 0 || (info.mode & 0o022) !== 0 || realpathSync(root) !== root) throw new Error(`发布根目录不可信：${root}`);
    return readdirSync(root).filter(name => releaseName.test(name)).map(name => path.join(root, name)).filter(file => {
      const item = lstatSync(file);
      return item.isDirectory() && item.uid === 0 && (item.mode & 0o022) === 0;
    });
  });
  const referenced = references(candidates);
  return cleanupDecisions(candidates, active, referenced, mounts);
}

function main([mode, ...active]) {
  if (!['plan', 'apply'].includes(mode) || (mode === 'apply' && (active.length !== 2 || active.some(file => !roots.includes(path.dirname(file)) || !releaseName.test(path.basename(file)) || realpathSync(file) !== file)))) {
    throw new Error('清理必须在同一发布锁内传入本次应用与 Judge 制品路径');
  }
  if (mode === 'apply') {
    const lock = '/run/lock/oi-manager-production-deploy.lock';
    const receipt = JSON.parse(readFileSync('/var/lib/oi-manager-runtime/deployments/boe-current.json', 'utf8'));
    if (readlinkSync('/proc/self/fd/9') !== lock || receipt.status !== 'succeeded' || receipt.app !== active[0] || receipt.judge !== active[1]) {
      throw new Error('清理只允许在发布进程内执行，且必须匹配当前成功回执');
    }
  }
  const candidates = plan(active);
  for (const { file, reason } of candidates) {
    if (reason || mode === 'plan') console.log(`${reason ? `保留（${reason}）` : '可清理'} ${file}`);
    else {
      const current = plan(active).find(item => item.file === file);
      if (!current || current.reason) continue;
      command('rm', ['-rf', '--one-file-system', '--', file]);
      if (existsSync(file)) throw new Error(`旧程序目录未完整清理：${file}`);
      console.log(`已清理 ${file}`);
    }
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`BOE 发布清理：${error.message}`); process.exitCode = 1; }
}
