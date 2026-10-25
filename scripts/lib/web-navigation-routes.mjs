import path from 'node:path'

/** 页面文件的动态段与捕获段必须保持不同的匹配语义。 */
export function routeFromPage(file, appRoot) {
  const segments = path.relative(appRoot, path.dirname(file)).split(path.sep)
    .filter(segment => segment && !segment.startsWith('(') && !segment.startsWith('@'))
  const route = segments.map(segment => {
    if (/^\[\[\.\.\..+\]\]$/.test(segment)) return ':optionalCatchAll'
    if (/^\[\.\.\..+\]$/.test(segment)) return ':catchAll'
    return segment.startsWith('[') ? ':dynamic' : segment
  })
  return route.length ? '/' + route.join('/') : '/'
}

export function matchesPage(pathname, routes) {
  return routes.some(route => {
    if (route === '/') return pathname === '/'
    const pattern = route.split('/').slice(1).map(segment => {
      if (segment === ':dynamic') return '/[^/]+'
      if (segment === ':catchAll') return '(?:/[^/]+)+'
      if (segment === ':optionalCatchAll') return '(?:/[^/]+)*'
      return '/' + segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }).join('')
    return new RegExp('^' + pattern + '$').test(pathname)
  })
}
