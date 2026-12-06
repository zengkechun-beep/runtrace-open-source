/**
 * 同步 HTTP 客户端：请求拼装、错误归一化、超时与不可用分支（不依赖真实网络）。
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createSyncApi, SyncError, SYNC_ERROR_CODES } from '../../services/sync/sync-api.js'

function fakeTransport(handler) {
  const calls = []
  const transport = async (options) => {
    calls.push(options)
    return await handler(options)
  }
  return { transport, calls }
}

describe('同步 HTTP 客户端', () => {
  test('拼装同步请求地址与查询参数', async () => {
    const { transport, calls } = fakeTransport(async () => ({
      status: 200,
      body: { items: [], has_more: false, next_updated_since: 0, next_updated_after_id: null }
    }))
    const api = createSyncApi({ baseUrl: 'http://10.0.2.2:8000/', transport })

    await api.fetchEventPage({ updatedSince: 12, updatedAfterId: 'abc', pageSize: 20 })
    assert.equal(calls.length, 1)
    assert.equal(
      calls[0].url,
      'http://10.0.2.2:8000/api/v1/sync/events?updated_since=12&updated_after_id=abc&page_size=20'
    )
    assert.equal(api.baseUrl, 'http://10.0.2.2:8000')
  })

  test('字符串响应会被解析成对象', async () => {
    const { transport } = fakeTransport(async () => ({
      status: 200,
      body: JSON.stringify({ items: [{ event: { id: 'x' }, categories: [], deleted: false }], has_more: false })
    }))
    const api = createSyncApi({ baseUrl: 'http://server', transport })
    const payload = await api.fetchEventPage()
    assert.equal(payload.items.length, 1)
  })

  test('网络失败归类为「无网络」', async () => {
    const { transport } = fakeTransport(async () => {
      throw new Error('request:fail')
    })
    const api = createSyncApi({ baseUrl: 'http://server', transport })
    await assert.rejects(
      () => api.fetchEventPage(),
      (error) => {
        assert.ok(error instanceof SyncError)
        assert.equal(error.code, SYNC_ERROR_CODES.NETWORK_UNAVAILABLE)
        assert.match(error.message, /网络不可用/)
        return true
      }
    )
  })

  test('超时归类为超时错误', async () => {
    const { transport } = fakeTransport(async () => {
      throw { errMsg: 'request:fail timeout' }
    })
    const api = createSyncApi({ baseUrl: 'http://server', transport })
    await assert.rejects(
      () => api.fetchEventPage(),
      (error) => {
        assert.equal(error.code, SYNC_ERROR_CODES.TIMEOUT)
        assert.match(error.message, /超时/)
        return true
      }
    )
  })

  test('5xx 与业务错误码透传', async () => {
    const failing = fakeTransport(async () => ({ status: 503, body: { error: { code: 'X' } } }))
    const api = createSyncApi({ baseUrl: 'http://server', transport: failing.transport })
    await assert.rejects(() => api.fetchEventPage(), (error) => {
      assert.equal(error.code, SYNC_ERROR_CODES.SERVER_ERROR)
      return true
    })

    const rejected = fakeTransport(async () => ({
      status: 422,
      body: { error: { code: 'VALIDATION_FAILED', message: 'page_size 不能超过 200' } }
    }))
    const api2 = createSyncApi({ baseUrl: 'http://server', transport: rejected.transport })
    await assert.rejects(() => api2.fetchEventPage({ pageSize: 9999 }), (error) => {
      assert.equal(error.code, 'VALIDATION_FAILED')
      assert.match(error.message, /page_size/)
      return true
    })
  })

  test('响应缺少 items 视为非法响应', async () => {
    const { transport } = fakeTransport(async () => ({ status: 200, body: { ok: true } }))
    const api = createSyncApi({ baseUrl: 'http://server', transport })
    await assert.rejects(
      () => api.fetchEventPage(),
      (error) => {
        assert.equal(error.code, SYNC_ERROR_CODES.INVALID_RESPONSE)
        return true
      }
    )
  })

  test('未配置地址时直接拒绝创建客户端', () => {
    assert.throws(
      () => createSyncApi({ baseUrl: '   ' }),
      (error) => {
        assert.equal(error.code, SYNC_ERROR_CODES.NOT_CONFIGURED)
        assert.match(error.message, /尚未配置同步服务地址/)
        return true
      }
    )
  })
})
