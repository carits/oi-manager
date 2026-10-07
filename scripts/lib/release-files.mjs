import fs from 'node:fs/promises'
import path from 'node:path'

/** 修复 pnpm 的工作区自身别名；其余链接必须真实存在于制品内。 */
export async function normalizeReleaseLinks(directory, sourceDirectory, artifactRoot) {
  async function walk(folder) {
    for (const item of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, item.name)
      if (item.isDirectory()) await walk(file)
      else if (item.isSymbolicLink()) {
        const target = path.resolve(path.dirname(file), await fs.readlink(file))
        if (sourceDirectory && target === sourceDirectory) {
          await fs.unlink(file)
          await fs.symlink(path.relative(path.dirname(file), directory) || '.', file)
        }
        const resolved = await fs.realpath(file)
        if (resolved !== artifactRoot && !resolved.startsWith(artifactRoot + path.sep)) {
          throw new Error(`制品链接指向外部：${path.relative(artifactRoot, file)}`)
        }
      }
    }
  }
  await walk(directory)
}
