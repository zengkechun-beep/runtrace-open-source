import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { generateUuid, isUuid } from '../../db/utils/uuid.js'
import { DatabaseValidationError, ERROR_CODES } from '../../db/utils/errors.js'

const ANDROID_UUID = 'C64CBEB7-2DBD-4AAE-BCB8-50852E02A657'
const IOS_UUID = '3F2504E0-4F89-41D3-9A0C-0305E82C3301'

/**
 * 临时移除 globalThis.crypto，模拟 App 端（weex JS 引擎）运行环境。
 *
 * @param {Function} run
 */
async function withoutCrypto(run) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', {
    value: undefined,
    configurable: true,
    writable: true
  })
  try {
    return await run()
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'crypto', descriptor)
    } else {
      delete globalThis.crypto
    }
  }
}

/**
 * 临时注入 plus 运行时替身。
 *
 * @param {object} stub
 * @param {Function} run
 */
async function withPlus(stub, run) {
  const hadPlus = Object.prototype.hasOwnProperty.call(globalThis, 'plus')
  const previous = globalThis.plus
  globalThis.plus = stub
  try {
    return await run()
  } finally {
    if (hadPlus) {
      globalThis.plus = previous
    } else {
      delete globalThis.plus
    }
  }
}

function createAndroidStub(value, { onImport } = {}) {
  return {
    android: {
      importClass(name) {
        assert.equal(name, 'java.util.UUID')
        if (onImport) onImport()
        return { randomUUID: () => ({ toString: () => value }) }
      }
    }
  }
}

function createIosStub(value) {
  return {
    ios: {
      importClass(name) {
        assert.equal(name, 'NSUUID')
        return { UUID: () => ({ UUIDString: () => value }) }
      }
    }
  }
}

describe('UUID 平台随机源', () => {
  test('Node/H5 环境优先使用 crypto，不触碰 plus', async () => {
    let imported = false
    const stub = createAndroidStub(ANDROID_UUID, {
      onImport() {
        imported = true
      }
    })

    const id = await withPlus(stub, () => generateUuid())

    assert.equal(isUuid(id), true)
    assert.equal(imported, false)
  })

  test('App 端缺少 crypto 时使用 Android 原生 UUID，并统一为小写', async () => {
    const id = await withoutCrypto(() =>
      withPlus(createAndroidStub(ANDROID_UUID), () => generateUuid())
    )

    assert.equal(id, ANDROID_UUID.toLowerCase())
    assert.equal(isUuid(id), true)
  })

  test('App 端缺少 crypto 时使用 iOS 原生 UUID，并统一为小写', async () => {
    const id = await withoutCrypto(() =>
      withPlus(createIosStub(IOS_UUID), () => generateUuid())
    )

    assert.equal(id, IOS_UUID.toLowerCase())
    assert.equal(isUuid(id), true)
  })

  test('Android 原生接口失败时回退到 iOS 原生接口', async () => {
    const stub = {
      android: {
        importClass() {
          throw new Error('java bridge unavailable')
        }
      },
      ios: createIosStub(IOS_UUID).ios
    }

    const id = await withoutCrypto(() => withPlus(stub, () => generateUuid()))

    assert.equal(id, IOS_UUID.toLowerCase())
  })

  test('原生接口返回非法字符串时继续报错，不降级为弱随机', async () => {
    await assert.rejects(
      async () =>
        withoutCrypto(() => withPlus(createAndroidStub('not-a-uuid'), () => generateUuid())),
      (error) => {
        assert.equal(error instanceof DatabaseValidationError, true)
        assert.equal(error.code, ERROR_CODES.RANDOM_UNAVAILABLE)
        assert.match(error.message, /安全随机数/)
        return true
      }
    )
  })

  test('既无 crypto 也无 plus 时明确报错', async () => {
    await assert.rejects(
      async () => withoutCrypto(() => generateUuid()),
      (error) => {
        assert.equal(error instanceof DatabaseValidationError, true)
        assert.equal(error.code, ERROR_CODES.RANDOM_UNAVAILABLE)
        return true
      }
    )
  })
})
