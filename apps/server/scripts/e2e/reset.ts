import '../../../../scripts/lib/test-no-database'
import { loadFixtureIds } from '../../../../e2e/fixtures/data'
import { loadRuntimeSecrets } from '../../../../e2e/fixtures/runtime'

// 只检查独立服务提供的测试配置，不得重建 schema 或直接灌入测试记录。
const fixtures = loadFixtureIds()
const runtime = loadRuntimeSecrets()
if (!fixtures.users || !runtime.accountPassword) throw new Error('缺少隔离测试服务的账号或资源信息')
console.log('已检查隔离服务测试配置，未连接数据库')
