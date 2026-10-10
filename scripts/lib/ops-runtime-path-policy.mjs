const knownCodeDirectories = [
  /^apps\/server\/node_modules\/openai\/(?:src\/)?resources\/uploads(?:\/|$)/i,
  /^apps\/server\/dist\/modules\/testdata(?:\/|$)/i,
]

export const maximumRuntimeEntries = 50000

export function maximumRuntimeFileBytes(path) {
  return path === 'apps/web/node_modules/@next/swc-linux-x64-gnu/next-swc.linux-x64-gnu.node'
    ? 160 * 1024 * 1024
    : 128 * 1024 * 1024
}

export function isSafeRuntimePath(path) {
  return path.length > 0 && path.length <= 240 &&
    /^[-a-zA-Z0-9_./@+()[\]]+$/.test(path) &&
    !path.startsWith('/') &&
    path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')
}

export function hasForbiddenRuntimePath(path) {
  const segments = path.toLowerCase().split('/')
  if (segments.some(segment => segment === '.git' || segment === 'secrets' || segment === '.env' || segment.startsWith('.env.'))) return true
  if (/\.(?:sqlite|db|pem|key)$/i.test(path)) return true
  if (segments.some(segment => segment === 'uploads' || segment === 'testdata')) {
    return !knownCodeDirectories.some(pattern => pattern.test(path))
  }
  return false
}
