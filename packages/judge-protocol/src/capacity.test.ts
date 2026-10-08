import { describe, it, expect } from 'vitest'
import { capacityInteger, parseJudgeCapacityReport, parseJudgeCapacityQuote, parseJudgeCapacityReceipt } from './capacity'
const report = {
  connectionId: 'session-1', processBootId: 'boot-1', dataVolumeId: 'volume-1', dataMount: '/data',
  reportSeq: '1', totalBytes: '9007199254740993', availableBytes: '9007199254740992', datasetUsedBytes: '1',
  availableInodes: '1000', writable: true, healthy: true, unsettledReservations: ['reservation-1'],
}
describe('容量协议3', () => {
  it('大容量整数往返不丢精度，不接受 number', () => {
    expect(parseJudgeCapacityReport(report)).toEqual(report)
    expect(capacityInteger(report.totalBytes)).toBe(9007199254740993n)
    for (const value of [1, '-1', '01', '1.0', '9223372036854775808']) expect(() => capacityInteger(value)).toThrow()
  })
  it('容量、身份、路径、重复预留与单调序号结构均校验', () => {
    for (const changes of [{ reportSeq: '0' }, { availableBytes: '9007199254740994' }, { dataMount: '/data/../etc' },
      { unsettledReservations: ['r', 'r'] }, { processBootId: '' }, { healthy: 1 }])
      expect(() => parseJudgeCapacityReport({ ...report, ...changes })).toThrow()
  })
  it('Quote 不允许超过缺失对象的临时对象或低估峰值', () => {
    const quote = { quoteId: 'quote', problemId: 'p', manifestHash: 'a'.repeat(64), homeEpoch: '1',
      connectionId: 'session-1', processBootId: 'boot-1', dataVolumeId: 'volume-1', reportSeq: '1',
      expiresAt: 1234567890, missingBytes: '10', largestMissingObjectBytes: '10', metadataBytes: '20', peakBytes: '40' }
    expect(parseJudgeCapacityQuote(quote)).toEqual(quote)
    for (const changes of [{ peakBytes: '39' }, { largestMissingObjectBytes: '11' }, { homeEpoch: '0' }])
      expect(() => parseJudgeCapacityQuote({ ...quote, ...changes })).toThrow()
  })
  it('只有停止写入且临时文件已计入的回执可结算', () => {
    const receipt = { reservationToken: 'reservation-1', operationId: 'operation-1', disposition: 'completed',
      writesStopped: true, temporaryFilesAccounted: true, report }
    expect(parseJudgeCapacityReceipt(receipt)).toEqual(receipt)
    for (const changes of [{ writesStopped: false }, { temporaryFilesAccounted: false }, { disposition: 'expired' }])
      expect(() => parseJudgeCapacityReceipt({ ...receipt, ...changes })).toThrow()
  })
})
