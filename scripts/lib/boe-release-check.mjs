import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, validateManifest } from './runtime-identity.mjs';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const inside = (root, file) => file === root || file.startsWith(root + '/');
const require = createRequire(import.meta.url);
const assert = (condition, message) => { if (!condition) throw new Error(message); };

function judgeManifest(root) {
  const file = path.join(root, 'release-identity.json');
  const local = lstatSync(root);
  const info = lstatSync(file);
  assert(local.isDirectory() && local.uid === 0 && (local.mode & 0o022) === 0 && info.isFile() && info.uid === 0 && (info.mode & 0o022) === 0, 'Judge 制品目录或清单不可信');
  const manifest = validateManifest(json(file), root, 'judge', 'dist/index.js');
  assert(path.basename(root).startsWith(`judge-${manifest.commit.slice(0, 12)}-`), 'Judge 目录与提交不一致');
  const protocol = 'node_modules/@carits/oi-manager-judge-protocol/';
  const signed = new Set(manifest.files.map(item => item.path));
  for (const file of [`${protocol}package.json`, ...protocolFiles(path.join(root, protocol, 'dist')).map(file => `${protocol}dist/${file}`)]) {
    assert(signed.has(file), `Judge 清单缺少协议制品 ${file}`);
  }
  return manifest;
}

function protocolFiles(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = prefix + entry.name;
    return entry.isDirectory() ? protocolFiles(path.join(directory, entry.name), `${file}/`) : file.endsWith('.js') ? [file] : [];
  }).sort();
}

function protocolIdentity(directory) {
  const version = json(path.join(directory, 'package.json')).version;
  const dist = path.join(directory, 'dist');
  const wire = require(path.join(dist, 'index.js')).JUDGE_PROTOCOL_VERSION;
  const files = protocolFiles(dist).map(file => [file, digest(readFileSync(path.join(dist, file)))]);
  assert(typeof version === 'string' && Number.isInteger(wire) && files.length > 0, '无法读取实际 Judge 协议版本');
  return { version, wire, hash: digest(JSON.stringify(files)) };
}

export function verifyProtocolPair(app, judge) {
  const left = protocolIdentity(path.join(app, 'packages/judge-protocol'));
  const right = protocolIdentity(path.join(judge, 'node_modules/@carits/oi-manager-judge-protocol'));
  assert(left.version === right.version && left.wire === right.wire && left.hash === right.hash,
    `主平台与 Judge 的协议制品不一致（${left.version}/${right.version}）`);
  return left;
}

function judgeSnapshot(file, pid) {
  const metrics = json(file);
  const age = Date.now() - Date.parse(metrics.generatedAt);
  assert(metrics.runtimeIdentity?.pid === Number(pid) && metrics.connection?.authenticated === true && metrics.connection?.connected === true
    && typeof metrics.judgeId === 'string' && metrics.judgeId && metrics.judgeId !== 'unknown' && age >= -5000 && age <= 90000,
  '没有当前 BOE Judge 的认证快照');
  return metrics;
}

function judgeStorage(pid) {
  assert(/^[1-9][0-9]*$/.test(pid), '缺少 BOE Judge 进程');
  const environment = new Map(readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')
    .map(value => [value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)]));
  return ['TESTDATA_DIR', 'JUDGE_LOCAL_DATA_ROOT'].map(key => {
    const directory = environment.get(key);
    assert(typeof directory === 'string' && inside('/data', directory), `Judge ${key} 未固定在数据目录`);
    const canonical = realpathSync(directory);
    assert(lstatSync(canonical).isDirectory() && !inside('/opt/oi-manager/releases', canonical) && !inside('/opt/oi-manager-judge/releases', canonical), `Judge ${key} 指向程序制品`);
    return canonical;
  });
}

function running(root, pid, entry) {
  assert(/^[1-9][0-9]*$/.test(pid) && inside(root, readlinkSync(`/proc/${pid}/cwd`)), `进程 ${pid} 的程序目录未对齐`);
  if (entry) assert(readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes(path.join(root, entry)), `进程 ${pid} 未从本次程序入口启动`);
}

function runtime(root, pid, component, instance, manifest) {
  running(root, pid);
  const loaded = json(path.join(root, '.run/runtime-identities', `${component}-${instance}.json`));
  assert(loaded.supported === true && loaded.pid === Number(pid) && loaded.commit === manifest.commit && loaded.releaseId === manifest.releaseId
    && typeof loaded.processBootId === 'string' && Math.abs(Date.now() - Date.parse(loaded.observedAt)) <= 90000, `${component} 运行身份不一致`);
  return { commit: loaded.commit, releaseId: loaded.releaseId, pid: loaded.pid, processBootId: loaded.processBootId };
}

function main([mode, ...args]) {
  if (mode === 'judge-current' || mode === 'judge-idle') {
    if (mode === 'judge-current') judgeManifest(args.shift());
    const [file, pid] = args;
    const current = judgeSnapshot(file, pid);
    assert(current.tasks?.inFlight === 0 && current.tasks?.resultPersistence?.localAwaitingAck === 0, 'Judge 仍有执行中任务或待确认结果');
    console.log(current.judgeId);
  } else if (mode === 'pair') {
    console.log(JSON.stringify(verifyProtocolPair(...args)));
  } else if (mode === 'judge-storage') {
    console.log(JSON.stringify(judgeStorage(args[0])));
  } else if (mode === 'cohort') {
    const [app, judge, metrics, judgeId, api, web, stamp, apiPid, webPid, workerPid, executorPid, routerPid, relayPid, judgePid] = args;
    const appManifest = component => json(path.join(app, component === 'web' ? 'apps/web' : 'apps/server', `release-identity-${component}.json`));
    running(app, routerPid, 'scripts/api-router.mjs');
    running(app, relayPid, 'deploy/judge-data-relay.mjs');
    const components = {
      api: runtime(app, apiPid, 'api', api, appManifest('api')),
      web: runtime(app, webPid, 'web', web, appManifest('web')),
      worker: runtime(app, workerPid, 'worker', 'singleton', appManifest('worker')),
      executor: runtime(app, executorPid, 'executor', '1', appManifest('executor')),
      router: { pid: Number(routerPid), commit: appManifest('api').commit, sha256: digest(readFileSync(path.join(app, 'scripts/api-router.mjs'))) },
      relay: { pid: Number(relayPid), commit: appManifest('api').commit, sha256: digest(readFileSync(path.join(app, 'deploy/judge-data-relay.mjs'))) },
      judge: runtime(judge, judgePid, 'judge', 'local', json(path.join(judge, 'release-identity.json'))),
    };
    const registered = judgeSnapshot(metrics, judgePid);
    assert(registered.judgeId === judgeId && registered.runtimeIdentity.processBootId === components.judge.processBootId, 'Judge 本次启动尚未认证');
    const commit = components.api.commit;
    assert(['web', 'worker', 'executor', 'router', 'relay'].every(name => components[name].commit === commit), '主应用运行提交不一致');
    console.log(JSON.stringify({ schemaVersion: 1, status: 'succeeded', id: `${stamp}-${commit.slice(0, 12)}-${components.judge.commit.slice(0, 12)}`, app, judge, protocol: verifyProtocolPair(app, judge), components }));
  } else {
    throw new Error('未知的 BOE 发布验收操作');
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`BOE 发布验收：${error.message}`); process.exitCode = 1; }
}
