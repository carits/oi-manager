import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const script = path.resolve(import.meta.dirname, 'ui-layout-audit.mjs')
for (const [name, body, valid] of [
  ['旧 Flex 管理筛选不能通过', '<ManagementToolbar total={0} noun="教师"><Input /><Select /></ManagementToolbar>', false],
  ['网格中缺少可见标签不能通过', '<ManagementToolbar filters><div className={styles.filterGrid}><Input /><Select /></div></ManagementToolbar>', false],
  ['只给部分控件标签不能通过', '<ManagementToolbar filters><div className={styles.filterGrid}><FormField label="搜索"><Input /></FormField><Select /></div></ManagementToolbar>', false],
  ['显式网格及逐字段标签通过', '<ManagementToolbar filters><div className={styles.filterGrid}><FormField label="搜索"><Input /></FormField><FormField label="状态"><Select /></FormField></div></ManagementToolbar>', true],
]) {
  test(name, () => {
    // 所有写入和清理仅发生在 mkdtemp 生成的隔离夹具中。
    const fixture = mkdtempSync(path.join(tmpdir(), 'oi-ui-filter-audit-'))
    try {
      mkdirSync(path.join(fixture, 'apps/web/src'), { recursive: true })
      writeFileSync(path.join(fixture, 'apps/web/src/Management.tsx'), body)
      const result = spawnSync(process.execPath, [script], { cwd: fixture, encoding: 'utf8' })
      assert.equal(result.status, valid ? 0 : 1, result.stdout + result.stderr)
      if (!valid) assert.match(result.stderr, /management-filter-contract/)
    } finally { rmSync(fixture, { recursive: true, force: true }) }
  })
}
