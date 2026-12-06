/**
 * PlusSqliteDriver（生产驱动）测试。
 *
 * ⚠️ 本文件使用「替身 plus 运行时」验证驱动的调用接线与参数处理，
 * 不是 Android / iOS 真机验证，也不能替代真机测试。
 * 真机未验证项见第四阶段交付报告。
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DRIVER_FILE_INTERFACE,
  DRIVER_INTERFACE,
  assertDriverInterface,
  isDriverInterface
} from '../../db/driver/driver-contract.js'
import { PlusSqliteDriver } from '../../db/driver/plus-sqlite-driver.js'
import {
  DatabaseError,
  DatabaseOpenError,
  DatabaseTransactionError,
  ERROR_CODES
} from '../../db/utils/errors.js'

/**
 * 构造一个虚拟文件系统，模拟 plus.io 的 Entry 行为。
 * @returns {object} 假 plus.io
 */
function createFakeIo() {
  const entries = new Map()

  /**
   * 创建 Entry 对象。
   * @param {string} url 路径
   * @param {boolean} isDirectory 是否目录
   * @param {number} [size] 文件大小
   * @returns {object} Entry
   */
  function createEntry(url, isDirectory, size = 0) {
    const name = url.replace(/\/$/, '').split('/').pop()
    const entry = {
      url,
      name,
      isDirectory,
      isFile: !isDirectory,
      getMetadata(success) {
        success({ size, modificationTime: Date.now() })
      },
      getDirectory(segment, options, success, fail) {
        const childUrl = `${url.replace(/\/$/, '')}/${segment}/`
        const existing = entries.get(childUrl)
        if (existing) {
          success(existing)
          return
        }
        if (!options || options.create !== true) {
          fail({ code: 404, message: 'Directory not found' })
          return
        }
        const child = createEntry(childUrl, true)
        entries.set(childUrl, child)
        success(child)
      },
      getFile(segment, options, success, fail) {
        const childUrl = `${url.replace(/\/$/, '')}/${segment}`
        const existing = entries.get(childUrl)
        if (existing) {
          success(existing)
          return
        }
        if (!options || options.create !== true) {
          fail({ code: 404, message: 'File not found' })
          return
        }
        const child = createEntry(childUrl, false, 128)
        entries.set(childUrl, child)
        success(child)
      },
      createReader() {
        return {
          readEntries(success) {
            const prefix = url.endsWith('/') ? url : `${url}/`
            const children = [...entries.values()].filter(
              (item) => item.url !== prefix && item.url.startsWith(prefix)
            )
            success(children)
          }
        }
      },
      copyTo(parentEntry, newName, success) {
        const targetUrl = `${parentEntry.url.replace(/\/$/, '')}/${newName}`
        const copy = createEntry(targetUrl, false, size)
        entries.set(targetUrl, copy)
        success(copy)
      },
      remove(success) {
        entries.delete(url)
        for (const key of [...entries.keys()]) {
          if (key.startsWith(url.endsWith('/') ? url : `${url}/`)) {
            entries.delete(key)
          }
        }
        success()
      }
    }
    return entry
  }

  entries.set('_doc/', createEntry('_doc/', true))

  return {
    entries,
    /**
     * 放一个文件进去（用于构造已有数据库文件）。
     * @param {string} url 路径
     * @param {number} size 大小
     */
    putFile(url, size = 512) {
      entries.set(url, createEntry(url, false, size))
    },
    resolveLocalFileSystemURL(url, success, fail) {
      const normalized = String(url)
      const candidates = [normalized, normalized.endsWith('/') ? normalized : `${normalized}/`, normalized.replace(/\/$/, '')]
      for (const candidate of candidates) {
        const entry = entries.get(candidate)
        if (entry) {
          success(entry)
          return
        }
      }
      fail({ code: 404, message: `Not found: ${normalized}` })
    }
  }
}

/**
 * 构造替身 plus 运行时。
 * @param {object} [options]
 * @param {number} [options.foreignKeys] PRAGMA foreign_keys 的返回值
 * @param {number} [options.changes] SELECT changes() 的返回值
 * @param {boolean} [options.withIo] 是否提供 plus.io
 * @param {number} [options.busyTimeout] 读回 PRAGMA busy_timeout 时的返回值
 * @param {boolean} [options.selectBusyTimeoutFails] 用查询接口设置 busy_timeout 时是否失败
 * @param {boolean} [options.executeBusyTimeoutFails] 用执行接口设置 busy_timeout 时是否失败
 * @param {boolean} [options.readBusyTimeoutFails] 读取 PRAGMA busy_timeout 时是否失败
 * @returns {object} 假 plus 运行时
 */
function createFakePlus({
  foreignKeys = 1,
  changes = 1,
  withIo = true,
  busyTimeout = 5000,
  selectBusyTimeoutFails = false,
  executeBusyTimeoutFails = false,
  readBusyTimeoutFails = false
} = {}) {
  const calls = []
  const state = { opened: false }
  const io = withIo ? createFakeIo() : undefined

  return {
    calls,
    state,
    io,
    plusRuntime: {
      io,
      sqlite: {
        isOpenDatabase() {
          return state.opened
        },
        openDatabase(options) {
          calls.push(['openDatabase', options.path])
          state.opened = true
          options.success({ code: 0 })
        },
        closeDatabase(options) {
          calls.push(['closeDatabase'])
          state.opened = false
          options.success({ code: 0 })
        },
        executeSql(options) {
          calls.push(['executeSql', options.sql])
          if (executeBusyTimeoutFails && String(options.sql).startsWith('PRAGMA busy_timeout')) {
            options.fail({ code: 5, message: 'executeSql 不支持该 PRAGMA' })
            return
          }
          options.success({ code: 0 })
        },
        selectSql(options) {
          calls.push(['selectSql', options.sql])
          const sql = String(options.sql)

          if (sql === 'PRAGMA busy_timeout') {
            if (readBusyTimeoutFails) {
              options.fail({ code: 5, message: 'selectSql 读取 busy_timeout 失败' })
              return
            }
            options.success([{ busy_timeout: busyTimeout }])
            return
          }

          if (sql.startsWith('PRAGMA busy_timeout')) {
            if (selectBusyTimeoutFails) {
              options.fail({ code: 5, message: 'selectSql 不支持设置 busy_timeout' })
              return
            }
            options.success([])
            return
          }

          if (sql === 'PRAGMA foreign_keys') {
            options.success([{ foreign_keys: foreignKeys }])
            return
          }
          if (sql === 'SELECT changes() AS changes') {
            options.success([{ changes }])
            return
          }
          if (sql.includes('FROM sample_table')) {
            options.success([{ id: 'r1', name: '示例' }])
            return
          }
          options.success([])
        },
        transaction(options) {
          calls.push(['transaction', options.operation])
          options.success({ code: 0 })
        }
      }
    }
  }
}

/**
 * 临时收集 console.log / console.warn 输出，用于断言日志中是否留下证据与失败原因。
 * @returns {{messages: string[], restore: () => void}}
 */
function captureConsole() {
  const messages = []
  const originalLog = console.log
  const originalWarn = console.warn

  console.log = (...args) => {
    messages.push(args.map((item) => String(item)).join(' '))
  }
  console.warn = (...args) => {
    messages.push(args.map((item) => String(item)).join(' '))
  }

  return {
    messages,
    restore() {
      console.log = originalLog
      console.warn = originalWarn
    }
  }
}

describe('PlusSqliteDriver 接口静态检查', () => {
  test('实现了完整的驱动接口（含文件操作）', () => {
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db' })
    assert.doesNotThrow(() => assertDriverInterface(driver, 'PlusSqliteDriver'))
    assert.equal(isDriverInterface(driver), true)
    for (const method of DRIVER_INTERFACE) {
      assert.equal(typeof driver[method], 'function', `缺少方法 ${method}`)
    }
    for (const method of DRIVER_FILE_INTERFACE) {
      assert.equal(typeof driver[method], 'function', `缺少文件方法 ${method}`)
    }
    assert.equal(DRIVER_INTERFACE.length, 15)
    assert.equal(DRIVER_FILE_INTERFACE.length, 6)
  })

  test('没有 plus 运行时：打开与文件操作都给出明确错误', async () => {
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: {} })

    await assert.rejects(driver.open(), (error) => {
      assert.ok(error instanceof DatabaseOpenError)
      assert.equal(error.code, ERROR_CODES.UNSUPPORTED_ENV)
      return true
    })
    await assert.rejects(driver.execute('SELECT 1'), (error) => {
      assert.equal(error.code, ERROR_CODES.UNSUPPORTED_ENV)
      return true
    })
    await assert.rejects(driver.ensureDir('_doc/backup'), (error) => {
      assert.ok(error instanceof DatabaseError)
      return true
    })
  })
})

describe('PlusSqliteDriver busy_timeout 设置与读回校验', () => {
  test('默认通过查询接口设置，并读回实际生效值', async () => {
    const capture = captureConsole()

    try {
      const fake = createFakePlus()
      const driver = new PlusSqliteDriver({
        path: '_doc/runtrace.db',
        plusRuntime: fake.plusRuntime
      })

      await driver.open()

      assert.equal(driver.busyTimeoutMs, 5000)
      assert.ok(
        fake.calls.some(
          ([method, sql]) => method === 'selectSql' && sql === 'PRAGMA busy_timeout = 5000'
        ),
        '应优先用查询接口设置 busy_timeout'
      )
      assert.equal(
        fake.calls.filter(
          ([method, sql]) => method === 'executeSql' && String(sql).startsWith('PRAGMA busy_timeout')
        ).length,
        0,
        '查询接口可用时不应走执行接口'
      )
      assert.ok(
        fake.calls.some(([method, sql]) => method === 'selectSql' && sql === 'PRAGMA busy_timeout'),
        '设置后必须读回 PRAGMA busy_timeout'
      )

      const log = capture.messages.join('\n')
      assert.match(log, /busy_timeout 已生效：期望 5000ms，读回 5000ms（通过 select 设置）/)

      await driver.close()
    } finally {
      capture.restore()
    }
  })

  test('查询接口设置失败时回退执行接口，并记录失败原因', async () => {
    const capture = captureConsole()

    try {
      const fake = createFakePlus({ selectBusyTimeoutFails: true })
      const driver = new PlusSqliteDriver({
        path: '_doc/runtrace.db',
        plusRuntime: fake.plusRuntime
      })

      await driver.open()

      assert.equal(driver.busyTimeoutMs, 5000)
      assert.ok(
        fake.calls.some(
          ([method, sql]) => method === 'executeSql' && sql === 'PRAGMA busy_timeout = 5000'
        ),
        '查询接口失败后应回退执行接口'
      )

      const log = capture.messages.join('\n')
      assert.match(log, /通过查询接口设置 busy_timeout 失败：/)
      assert.match(log, /selectSql 不支持设置 busy_timeout/)
      assert.match(log, /回退到执行接口/)
      assert.match(log, /读回 5000ms（通过 execute 设置）/)

      await driver.close()
    } finally {
      capture.restore()
    }
  })

  test('两种接口都失败时保留两边原因，且不阻断启动', async () => {
    const capture = captureConsole()

    try {
      const fake = createFakePlus({ selectBusyTimeoutFails: true, executeBusyTimeoutFails: true })
      const driver = new PlusSqliteDriver({
        path: '_doc/runtrace.db',
        plusRuntime: fake.plusRuntime
      })

      await driver.open()

      assert.equal(driver.busyTimeoutMs, null)
      assert.equal(await driver.isOpen(), true)

      const log = capture.messages.join('\n')
      assert.match(log, /设置 busy_timeout 失败（可忽略）：查询接口/)
      assert.match(log, /执行接口.*executeSql 不支持该 PRAGMA/)

      await driver.close()
    } finally {
      capture.restore()
    }
  })

  test('读回值与期望不一致时明确告警', async () => {
    const capture = captureConsole()

    try {
      const fake = createFakePlus({ busyTimeout: 0 })
      const driver = new PlusSqliteDriver({
        path: '_doc/runtrace.db',
        plusRuntime: fake.plusRuntime
      })

      await driver.open()

      assert.equal(driver.busyTimeoutMs, 0)
      assert.match(capture.messages.join('\n'), /busy_timeout 未按预期生效：期望 5000ms，实际 0ms/)

      await driver.close()
    } finally {
      capture.restore()
    }
  })

  test('读回失败时明确记录，不静默通过', async () => {
    const capture = captureConsole()

    try {
      const fake = createFakePlus({ readBusyTimeoutFails: true })
      const driver = new PlusSqliteDriver({
        path: '_doc/runtrace.db',
        plusRuntime: fake.plusRuntime
      })

      await driver.open()

      assert.equal(driver.busyTimeoutMs, null)
      assert.match(capture.messages.join('\n'), /读取 busy_timeout 失败（可忽略）：/)

      await driver.close()
    } finally {
      capture.restore()
    }
  })
})

describe('PlusSqliteDriver 数据库调用接线（替身运行时不等于真机）', () => {
  test('open 依次开启外键、校验并设置 busy_timeout', async () => {
    const fake = createFakePlus()
    const driver = new PlusSqliteDriver({
      path: '_doc/runtrace.db',
      plusRuntime: fake.plusRuntime
    })

    await driver.open()

    assert.equal(fake.state.opened, true)
    const executed = fake.calls.filter(([method]) => method === 'executeSql').map(([, sql]) => sql)
    assert.equal(executed[0], 'PRAGMA foreign_keys = ON')
    // PRAGMA busy_timeout 会返回结果集，优先走 selectSql（执行接口会拒绝此类语句）
    const touchedBusyTimeout = fake.calls.some(
      ([method, sql]) =>
        (method === 'executeSql' || method === 'selectSql') &&
        String(sql).startsWith('PRAGMA busy_timeout')
    )
    assert.ok(touchedBusyTimeout)
    assert.ok(
      fake.calls.some(([method, sql]) => method === 'selectSql' && sql === 'PRAGMA foreign_keys')
    )
    assert.equal(await driver.isOpen(), true)

    await driver.close()
    assert.equal(fake.state.opened, false)
    assert.ok(fake.calls.some(([method]) => method === 'closeDatabase'))
  })

  test('execute 先做参数转义，再读取 changes()', async () => {
    const fake = createFakePlus({ changes: 3 })
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })
    await driver.open()
    fake.calls.length = 0

    const result = await driver.execute('UPDATE sample_table SET name = ? WHERE id = ?', [
      "O'Reilly",
      'r1'
    ])

    assert.deepEqual(result, { changes: 3 })
    const executed = fake.calls.filter(([method]) => method === 'executeSql').map(([, sql]) => sql)
    assert.equal(executed[0], "UPDATE sample_table SET name = 'O''Reilly' WHERE id = 'r1'")
    assert.ok(
      fake.calls.some(([method, sql]) => method === 'selectSql' && sql === 'SELECT changes() AS changes')
    )
  })

  test('select 返回普通对象数组', async () => {
    const fake = createFakePlus()
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })
    await driver.open()

    const rows = await driver.select('SELECT id, name FROM sample_table WHERE id = ?', ['r1'])

    assert.deepEqual(rows, [{ id: 'r1', name: '示例' }])
    assert.equal(Object.getPrototypeOf(rows[0]), Object.prototype)
  })

  test('事务顺序正确，重复开启事务被拒绝', async () => {
    const fake = createFakePlus()
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })
    await driver.open()
    fake.calls.length = 0

    await driver.beginTransaction()
    await driver.commit()

    await driver.beginTransaction()
    await assert.rejects(driver.beginTransaction(), DatabaseTransactionError)
    await driver.rollback()

    const sequence = fake.calls.filter(([method]) => method === 'transaction').map(([, operation]) => operation)
    assert.deepEqual(sequence, ['begin', 'commit', 'begin', 'rollback'])

    // 回滚后可以再次开启事务，说明事务状态已复位
    await driver.beginTransaction()
    await driver.commit()
    assert.deepEqual(
      fake.calls.filter(([method]) => method === 'transaction').map(([, operation]) => operation),
      ['begin', 'commit', 'begin', 'rollback', 'begin', 'commit']
    )
  })

  test('外键未生效时拒绝完成打开', async () => {
    const fake = createFakePlus({ foreignKeys: 0 })
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })

    await assert.rejects(driver.open(), (error) => {
      assert.ok(error instanceof DatabaseOpenError)
      assert.equal(error.code, ERROR_CODES.FOREIGN_KEYS_UNVERIFIED)
      return true
    })
    assert.equal(fake.state.opened, false)
    assert.ok(fake.calls.some(([method]) => method === 'closeDatabase'))
  })
})

describe('PlusSqliteDriver 文件操作（替身 plus.io，未在真机验证）', () => {
  test('ensureDir / copyFile / fileExists / fileStat / listDir / deleteFile', async () => {
    const fake = createFakePlus()
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })
    fake.io.putFile('_doc/runtrace.db', 4096)

    await driver.ensureDir('_doc/backup')

    assert.equal(await driver.fileExists('_doc/runtrace.db'), true)
    assert.equal(await driver.fileExists('_doc/missing.db'), false)

    const stat = await driver.fileStat('_doc/runtrace.db')
    assert.deepEqual(stat, { exists: true, size: 4096, isDirectory: false })

    await driver.copyFile('_doc/runtrace.db', '_doc/backup/runtrace-v1-test.db')
    assert.equal(await driver.fileExists('_doc/backup/runtrace-v1-test.db'), true)

    const list = await driver.listDir('_doc/backup')
    assert.deepEqual(
      list.map((entry) => ({ name: entry.name, size: entry.size, isDirectory: entry.isDirectory })),
      [{ name: 'runtrace-v1-test.db', size: 4096, isDirectory: false }]
    )

    await driver.deleteFile('_doc/backup/runtrace-v1-test.db')
    assert.equal(await driver.fileExists('_doc/backup/runtrace-v1-test.db'), false)

    // 删除不存在的文件是 no-op
    await driver.deleteFile('_doc/backup/runtrace-v1-test.db')
  })

  test('listDir 对不存在的目录返回空数组', async () => {
    const fake = createFakePlus()
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })
    assert.deepEqual(await driver.listDir('_doc/not-exists'), [])
    assert.deepEqual(await driver.fileStat('_doc/not-exists'), {
      exists: false,
      size: 0,
      isDirectory: false
    })
  })

  test('拒绝 _doc 之外的路径', async () => {
    const fake = createFakePlus()
    const driver = new PlusSqliteDriver({ path: '_doc/runtrace.db', plusRuntime: fake.plusRuntime })

    await assert.rejects(driver.ensureDir('/sdcard/backup'), (error) => {
      assert.equal(error.code, ERROR_CODES.FILE_OPERATION_FAILED)
      return true
    })
    await assert.rejects(driver.copyFile('_doc/runtrace.db', '/tmp/x.db'), (error) => {
      assert.equal(error.code, ERROR_CODES.FILE_OPERATION_FAILED)
      return true
    })
  })
})
