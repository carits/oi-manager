import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto'
import {readFile,writeFile,stat,lstat,realpath} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {isAbsolute,resolve,join} from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
async function fileSha(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export function sourceIdentity(repository) {
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.versions.node !== '24.21.0')
    throw new Error('OFFLINE_BUILD_PLATFORM_INVALID')
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim()
  const branch = execFileSync('git', ['branch', '--show-current'], {encoding:'utf8'}).trim()
  const sourceBranchHead = branch && execFileSync('git', ['rev-parse', `refs/heads/${branch}`], {encoding:'utf8'}).trim()
  if (!/^[a-f0-9]{40}$/.test(commit) || execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {encoding:'utf8'}).trim())
    throw new Error('OFFLINE_SOURCE_NOT_CLEAN')
  if (!/^[a-zA-Z0-9_./-]{1,128}$/.test(branch) || sourceBranchHead !== commit)
    throw new Error('OFFLINE_BRANCH_HEAD_MISMATCH')
  const origin = execFileSync('git', ['config', '--get', 'remote.origin.url'], {encoding:'utf8'}).trim()
  if (!['/', ':'].some(separator => origin.endsWith(separator + repository + '.git') || origin.endsWith(separator + repository)))
    throw new Error('OFFLINE_REPOSITORY_MISMATCH')
  const tree = execFileSync('git', ['ls-tree', '-r', '-z', 'HEAD'], {maxBuffer:16*1024*1024})
  return {branch,commit,sourceBranchHead,sourceTreeDigest:sha(tree)}
}

function signingBytes(payload) {
  // The order is the exact OfflineReleasePayload order in the Ops contract.
  return Buffer.from(JSON.stringify({schemaVersion:payload.schemaVersion,source:payload.source,
    repository:payload.repository,branch:payload.branch,commit:payload.commit,
    sourceBranchHead:payload.sourceBranchHead,sourceTreeDigest:payload.sourceTreeDigest,
    buildInputsDigest:payload.buildInputsDigest,manifestSha256:payload.manifestSha256,
    zipSha256:payload.zipSha256,zipBytes:payload.zipBytes,platform:{os:payload.platform.os,
      arch:payload.platform.arch,libc:payload.platform.libc,nodeVersion:payload.platform.nodeVersion},
    builtAt:payload.builtAt,signingKeyId:payload.signingKeyId}), 'utf8')
}

export async function finalizeOfflineRelease(output, manifest) {
  const keyPath = process.env.OPS_OFFLINE_SIGNING_KEY_FILE
  if (!keyPath || !isAbsolute(keyPath))
    throw new Error('OFFLINE_SIGNING_KEY_PATH_INVALID')
  const keyRealPath = await realpath(keyPath)
  if (keyRealPath !== resolve(keyPath) || keyRealPath.startsWith(resolve('.') + '/'))
    throw new Error('OFFLINE_SIGNING_KEY_PATH_INVALID')
  const keyStat = await lstat(keyPath)
  if (!keyStat.isFile() || keyStat.uid !== process.getuid() || (keyStat.mode & 0o077) !== 0)
    throw new Error('OFFLINE_SIGNING_KEY_PERMISSION_INVALID')
  const key = createPrivateKey(await readFile(keyPath))
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('OFFLINE_SIGNING_KEY_INVALID')
  const signingKeyId = sha(createPublicKey(key).export({type:'spki',format:'der'}))
  const manifestPath = join(output, 'manifest.json')
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n')
  if (manifestBytes.length > 65536) throw new Error('OFFLINE_MANIFEST_TOO_LARGE')
  await writeFile(manifestPath, manifestBytes, {flag:'wx',mode:0o600})
  const componentPaths = manifest.components.map(component => component.archive)
  const zipPath = join(output, 'delivery.zip')
  const python = `import pathlib,sys,zipfile\nroot=pathlib.Path(sys.argv[1]); files=['manifest.json',*sys.argv[2:]]\nwith zipfile.ZipFile(root/'delivery.zip','w',compression=zipfile.ZIP_STORED,allowZip64=False) as z:\n for name in files:\n  p=root/name\n  if not p.is_file() or p.is_symlink(): raise SystemExit('OFFLINE_FILE_INVALID')\n  z.write(p,name)\n`
  execFileSync('python3', ['-c', python, output, ...componentPaths], {stdio:'pipe'})
  const zipBytes = (await stat(zipPath)).size
  if (zipBytes > 256 * 1024 * 1024) throw new Error(`OFFLINE_ZIP_TOO_LARGE:${zipBytes}`)
  const payload = {schemaVersion:1,source:'offline-signed-release',repository:manifest.repository,
    branch:manifest.branch,commit:manifest.commit,sourceBranchHead:manifest.sourceBranchHead,
    sourceTreeDigest:manifest.sourceTreeDigest,
    buildInputsDigest:manifest.buildInputsDigest,manifestSha256:sha(manifestBytes),
    zipSha256:await fileSha(zipPath),zipBytes,platform:manifest.platform,builtAt:manifest.builtAt,signingKeyId}
  const proof = {payload,signatureAlgorithm:'ed25519',signature:sign(null,signingBytes(payload),key).toString('base64')}
  await writeFile(join(output, 'proof.json'), JSON.stringify(proof, null, 2) + '\n', {flag:'wx',mode:0o600})
  return {zipSha256:payload.zipSha256,zipBytes,signingKeyId}
}
