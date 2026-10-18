import {createHash} from 'node:crypto'
import {writeFile,stat,chmod} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'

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

export async function finalizeUnsignedOfflineRelease(output, manifest, buildInputs) {
  const buildInputsBytes = Buffer.from(JSON.stringify(buildInputs), 'utf8')
  if (!buildInputsBytes.length || buildInputsBytes.length > 4096 || sha(buildInputsBytes) !== manifest.buildInputsDigest)
    throw new Error('OFFLINE_BUILD_INPUTS_INVALID')
  await writeFile(join(output, 'build-inputs.json'), buildInputsBytes, {flag:'wx',mode:0o400})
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
  const candidate = {schemaVersion:1,repository:manifest.repository,
    branch:manifest.branch,commit:manifest.commit,sourceBranchHead:manifest.sourceBranchHead,
    sourceTreeDigest:manifest.sourceTreeDigest,
    buildInputsDigest:manifest.buildInputsDigest,manifestSha256:sha(manifestBytes),
    zipSha256:await fileSha(zipPath),zipBytes,platform:manifest.platform,builtAt:manifest.builtAt}
  await chmod(zipPath,0o400)
  await writeFile(join(output, 'candidate.json'), JSON.stringify(candidate,null,2)+'\n', {flag:'wx',mode:0o400})
  return candidate
}
