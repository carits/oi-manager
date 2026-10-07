import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, statSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';

export const COMPONENTS = ['api', 'web', 'worker', 'executor', 'judge'];
const hex = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;
export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
export function artifactPath(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) ||
      relative.split('/').some(part => !part || part === '.' || part === '..') || relative.includes('\\')) {
    throw new Error('INVALID_ARTIFACT_PATH');
  }
  const file = path.join(root, relative);
  const real = realpathSync(file);
  const boundary = realpathSync(root) + path.sep;
  if (!real.startsWith(boundary) || !statSync(real).isFile()) throw new Error('ARTIFACT_OUTSIDE_ROOT');
  return real;
}
export function releaseDigest(manifest) {
  return digest(JSON.stringify({
    schemaVersion: 1, component: manifest.component, entry: manifest.entry, files: manifest.files,
  }));
}
export function validateManifest(manifest, root, component, entry) {
  if (manifest.schemaVersion !== 1 || manifest.component !== component ||
      !COMPONENTS.includes(component) || manifest.entry !== entry ||
      !commitPattern.test(manifest.commit) || !hex.test(manifest.releaseId) ||
      !Array.isArray(manifest.files) || manifest.files.length === 0) throw new Error('INVALID_MANIFEST');
  const seen = new Set();
  let previous = '';
  for (const file of manifest.files) {
    if (!file || typeof file.path !== 'string' || seen.has(file.path) || file.path <= previous ||
        !Number.isSafeInteger(file.size) || file.size < 0 || !hex.test(file.sha256)) throw new Error('INVALID_MANIFEST');
    previous = file.path;
    seen.add(file.path);
    const actual = artifactPath(root, file.path);
    if (statSync(actual).size !== file.size || digest(readFileSync(actual)) !== file.sha256) throw new Error('ARTIFACT_MISMATCH');
  }
  if (!seen.has(entry) || releaseDigest(manifest) !== manifest.releaseId) throw new Error('INVALID_MANIFEST');
  return manifest;
}
export function loadStartupIdentity({ root, component, entry, manifestPath, expectedDigest, trustedUid = 0 }) {
  const identity = {
    schemaVersion: 1, component, commit: null, releaseId: null,
    processBootId: randomUUID(), pid: process.pid, supported: false, reason: 'IDENTITY_UNAVAILABLE',
  };
  try {
    if (!COMPONENTS.includes(component) || !manifestPath || !hex.test(expectedDigest || '')) return Object.freeze(identity);
    // 清单及全部父目录必须归可信所有者，且不能被其他用户替换。
    const canonical = realpathSync(manifestPath);
    if (canonical !== path.resolve(manifestPath)) throw new Error('UNTRUSTED_MANIFEST');
    let current = canonical;
    for (;;) {
      const info = statSync(current);
      if ((info.uid !== trustedUid && (current === canonical || info.uid !== 0)) || (info.mode & 0o022) !== 0) throw new Error('UNTRUSTED_MANIFEST');
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    const bytes = readFileSync(canonical);
    if (digest(bytes) !== expectedDigest) throw new Error('MANIFEST_DIGEST_MISMATCH');
    const manifest = validateManifest(JSON.parse(bytes), root, component, entry);
    return Object.freeze({ ...identity, supported: true, reason: null, commit: manifest.commit, releaseId: manifest.releaseId });
  } catch {
    return Object.freeze(identity);
  }
}
export function writeIdentity(file, identity) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.' + process.pid + '.next';
  writeFileSync(temporary, JSON.stringify({ ...identity, observedAt: new Date().toISOString() }) + '\n', { mode: 0o600 });
  renameSync(temporary, file);
}
