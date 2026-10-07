import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { artifactPath, digest, releaseDigest, COMPONENTS } from './lib/runtime-identity.mjs';

const [component, entry, output, ...inputs] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
if (!COMPONENTS.includes(component) || !entry || !output || inputs.length === 0) {
  throw new Error('用法: component relative-entry output artifact-path...');
}
if (execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' }).trim()) {
  throw new Error('必须先提交源码；不允许为未提交工作树声明提交身份');
}
const files = new Map();
function collect(relative) {
  const candidate = path.join(root, relative);
  if (statSync(candidate).isDirectory()) {
    for (const name of readdirSync(candidate).sort()) {
      if (name === 'cache') continue;
      collect(relative + '/' + name);
    }
  } else {
    const resolved = artifactPath(root, relative);
    const bytes = readFileSync(resolved);
    files.set(relative, { path: relative, size: bytes.length, sha256: digest(bytes) });
  }
}
for (const input of [...inputs, entry, 'scripts/start-with-runtime-identity.mjs', 'scripts/lib/runtime-identity.mjs']) collect(input);
const manifest = {
  schemaVersion: 1, component, entry,
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  files: [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
};
manifest.releaseId = releaseDigest(manifest);
writeFileSync(output, JSON.stringify(manifest) + '\n', { mode: 0o600 });
console.log(JSON.stringify({ component, commit: manifest.commit, releaseId: manifest.releaseId, files: manifest.files.length }));
