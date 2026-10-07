import { describe, expect, it } from 'vitest'
import { DataGenerationJobSchema } from '@oi-manager/contracts'
import { serializeDataGenerationJob } from '../src/modules/problem/problem.data-generation.service'

describe('数据生成任务响应契约', () => {
  it.each([0, 7, null])('将持久化 fence %s 映射到公开契约', fence => {
    const job = { id: 'generation-job', status: 'queued', expectedEvolvingFence: fence, promotedGraphHash: null, createdAt: new Date() }
    expect(DataGenerationJobSchema.safeParse(job).success).toBe(false)
    const response = DataGenerationJobSchema.parse(serializeDataGenerationJob(job))
    expect(response.expectedEvolvingFencingToken).toBe(fence)
    expect(job).not.toHaveProperty('expectedEvolvingFencingToken')
  })
})
