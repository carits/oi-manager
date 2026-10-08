import type { RuntimeProcessIdentity } from '@oi-manager/contracts'
import { captureProcessIdentity, processIdentitySnapshot } from './release-identity'

// app 构造/监听前加载，后续请求不重新读取磁盘。
export const apiProcessIdentity = captureProcessIdentity('api')
let apiState: RuntimeProcessIdentity['state'] = 'running'
export function setApiRuntimeState(state: RuntimeProcessIdentity['state']) { apiState = state }
export function apiRuntimeSnapshot() { return processIdentitySnapshot(apiProcessIdentity, apiState) }
