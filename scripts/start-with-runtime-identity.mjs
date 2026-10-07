import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { artifactPath, loadStartupIdentity, writeIdentity, COMPONENTS } from './lib/runtime-identity.mjs';

const [entry, ...args] = process.argv.slice(2);
const root = path.resolve(process.env.RUNTIME_ARTIFACT_ROOT || path.join(import.meta.dirname, '..'));
const component = process.env.RUNTIME_COMPONENT;
if (!COMPONENTS.includes(component)) throw new Error('INVALID_RUNTIME_COMPONENT');
const resolvedEntry = artifactPath(root, entry);
const output = process.env.RUNTIME_IDENTITY_FILE;
if (!output || !path.isAbsolute(output)) throw new Error('RUNTIME_IDENTITY_FILE_REQUIRED');
const identity = loadStartupIdentity({
  root, component, entry, manifestPath: process.env.RUNTIME_MANIFEST_PATH,
  expectedDigest: process.env.RUNTIME_MANIFEST_SHA256,
});
globalThis[Symbol.for('oi-manager.runtime-identity')] = identity;
writeIdentity(output, identity);
const timer = setInterval(() => writeIdentity(output, identity), 10_000);
timer.unref();
process.on('exit', () => clearInterval(timer));
process.argv = [process.execPath, resolvedEntry, ...args];
await import(pathToFileURL(resolvedEntry).href);
