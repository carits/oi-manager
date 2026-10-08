const knownCodeDirectories = [
  /^apps\/server\/node_modules\/openai\/(?:src\/)?resources\/uploads(?:\/|$)/i,
  /^apps\/server\/dist\/modules\/testdata(?:\/|$)/i,
]

export function hasForbiddenRuntimePath(path) {
  const segments = path.toLowerCase().split('/')
  if (segments.some(segment => segment === '.git' || segment === 'secrets' || segment === '.env' || segment.startsWith('.env.'))) return true
  if (/\.(?:sqlite|db|pem|key)$/i.test(path)) return true
  if (segments.some(segment => segment === 'uploads' || segment === 'testdata')) {
    return !knownCodeDirectories.some(pattern => pattern.test(path))
  }
  return false
}
