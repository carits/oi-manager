import type { JudgeExecutionProfile } from '@carits/oi-manager-judge-protocol'
const mib = 1024n ** 2n
// 隔离 PG 夹具中的已验证节点；不代表当前线上容器的能力。
export const executionProfileFixture: JudgeExecutionProfile = {
  schemaVersion: 1, sandboxVersion: 'v1.12.1', problemTypes: ['default', 'interactive', 'communication', 'submit_answer'],
  languages: ['cpp17', 'python3'], maxConcurrent: 8, maxParallelCommands: 3, maxProcesses: 64,
  maxCpuTimeMs: 120000, maxWallTimeMs: 360000, maxMemoryBytes: String(512n * mib),
  maxTaskMemoryBytes: String(1024n * mib), maxOutputBytes: String(64n * mib),
  memoryLimitBytes: String(32768n * mib), memoryAvailableBytes: String(32000n * mib),
  memoryReserveBytes: String(256n * mib), scratchAvailableBytes: String(4096n * mib), scratchReserveBytes: String(1024n * mib),
}
