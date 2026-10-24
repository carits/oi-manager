export function organizationShareUrl(origin: string, slug: string): string {
  const source = new URL(origin)
  if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) {
    throw new Error('分享来源无效')
  }
  if (slug.length < 3 || slug.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('组织地址无效')
  }
  return new URL('/' + slug, source.origin).href
}
