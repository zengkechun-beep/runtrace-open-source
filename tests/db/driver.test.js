/**
 * 驱动测试（Node.js 内置 node:sqlite，真实 SQLite 文件）。
 * 覆盖：打开 / 状态 / 执行 / 查询 / 事务提交回滚 / 关闭 / 重复打开关闭 / 错误映射。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { after, describe, test } from 'node:test'

import {
  DRIVER_INTERFACE,
  assertDriverInterface,
  isDriverInterface
} from '../../db/driver/driver-contract.js'
import {
  DatabaseError,
  DatabaseExecuteError,
  DatabaseOpenError,
  DatabaseTransactionError,
  ERROR_CODES
} from '../../db/utils/errors.js'
import { NodeSqliteDriver } from '../support/node-sqlite-driver.js'
import { cleanupTempDirs, createTempDbPath } from '../support/temp-db.js'

const openDrivers = []

async function openDriver(options = {}) {
  const driver = new NodeSqliteDriver({ path: options.path || createTempDbPath(), ...options })
  await driver.open()
  openDrivers.push(driver)
  return driver
}

async function createTable(driver) {
  await driver.execute(
    'CREATE TABLE events (id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT, is_custom INTEGER NOT NULL DEFAULT 0 CHECK (is_custom IN (0, 1)))'
  )
}

after(async () => {
  for (const driver of openDrivers) {
    try {
      await driver.close()
    } catch (error) {
      // 清理阶段忽略
    }
  }
  cleanupTempDirs()
})

describe('驱动接口契约', () => {
  test('NodeSqliteDriver 实现了完整接口', () => {
    const driver = new NodeSqliteDriver({ path: createTempDbPath() })
    assert.doesNotThrow(() => assertDriverInterface(driver, 'NodeSqliteDriver'))
    assert.equal(isDriverInterface(driver), true)
    for (const method of DRIVER_INTERFACE) {
      assert.equal(typeof driver[method], 'function', `缺少方法 ${method}`)
    }
  })

  test('缺少方法的对象被识别为不合规驱动', () => {
    assert.throws(
      () => assertDriverInterface({ open: async () => {} }, 'BrokenDriver'),
      (error) => error instanceof DatabaseError && /close/.test(error.message)
    )
    assert.equal(isDriverInterface({ open: async () => {} }), false)
    assert.throws(() => assertDriverInterface(null), DatabaseError)
  })
})

describe('打开与关闭', () => {
  test('open 创建数据库文件，isOpen 为 true', async () => {
    const filePath = createTempDbPath()
    const driver = new NodeSqliteDriver({ path: filePath })

    assert.equal(await driver.isOpen(), false)
    assert.equal(fs.existsSync(filePath), false)

    await driver.open()
    openDrivers.push(driver)

    assert.equal(await driver.isOpen(), true)
    assert.equal(fs.existsSync(filePath), true)
  })

  test('打开后外键约束处于开启状态', async () => {
    const driver = await openDriver()
    const rows = await driver.select('PRAGMA foreign_keys')
    assert.equal(rows.length, 1)
    assert.equal(Number(Object.values(rows[0])[0]), 1)
  })

  test('未打开时执行与查询给出明确错误', async () => {
    const driver = new NodeSqliteDriver({ path: createTempDbPath() })
    await assert.rejects(
      () => driver.execute('SELECT 1'),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_OPEN
    )
    await assert.rejects(
      () => driver.select('SELECT 1'),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_OPEN
    )
  })

  test('重复 open 安全（幂等）', async () => {
    const driver = await openDriver()
    await driver.open()
    await driver.open()
    assert.equal(await driver.isOpen(), true)
    const rows = await driver.select('SELECT 1 AS ok')
    assert.equal(rows[0].ok, 1)
  })

  test('关闭后 isOpen 为 false、文件保留，重开数据仍在', async () => {
    const filePath = createTempDbPath()
    const driver = new NodeSqliteDriver({ path: filePath })
    await driver.open()
    await createTable(driver)
    await driver.execute(
      "INSERT INTO events (id, name) VALUES ('id-1', '北京马拉松')"
    )
    await driver.close()

    assert.equal(await driver.isOpen(), false)
    assert.equal(fs.existsSync(filePath), true)

    const reopened = new NodeSqliteDriver({ path: filePath })
    await reopened.open()
    openDrivers.push(reopened)

    const rows = await reopened.select('SELECT id, name FROM events')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].name, '北京马拉松')
  })

  test('重复关闭安全', async () => {
    const driver = new NodeSqliteDriver({ path: createTempDbPath() })
    await driver.open()
    await driver.close()
    await driver.close()
    assert.equal(await driver.isOpen(), false)
  })
})

describe('执行与查询', () => {
  test('INSERT 返回受影响行数', async () => {
    const driver = await openDriver()
    await createTable(driver)

    const result = await driver.execute(
      'INSERT INTO events (id, name, city, is_custom) VALUES (?, ?, ?, ?)',
      ['id-1', '成都马拉松', '成都', 1]
    )
    assert.equal(result.changes, 1)
  })

  test('select 返回普通对象数组，无结果返回空数组', async () => {
    const driver = await openDriver()
    await createTable(driver)
    await driver.execute('INSERT INTO events (id, name, city) VALUES (?, ?, ?)', [
      'id-1',
      '上海马拉松',
      '上海'
    ])

    const rows = await driver.select('SELECT id, name, city FROM events WHERE city = ?', ['上海'])
    assert.equal(Array.isArray(rows), true)
    assert.equal(rows.length, 1)
    assert.equal(Object.getPrototypeOf(rows[0]), Object.prototype)
    assert.deepEqual(rows[0], { id: 'id-1', name: '上海马拉松', city: '上海' })

    const empty = await driver.select('SELECT * FROM events WHERE city = ?', ['不存在'])
    assert.deepEqual(empty, [])
  })

  test('UPDATE / DELETE 返回正确行数', async () => {
    const driver = await openDriver()
    await createTable(driver)
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?), (?, ?)', [
      'id-1',
      'A',
      'id-2',
      'B'
    ])

    const updated = await driver.execute('UPDATE events SET name = ? WHERE id = ?', ['C', 'id-1'])
    assert.equal(updated.changes, 1)

    const deleted = await driver.execute('DELETE FROM events')
    assert.equal(deleted.changes, 2)
  })

  test('executeMany 按顺序逐条执行', async () => {
    const driver = await openDriver()
    await driver.execute('CREATE TABLE t (id TEXT PRIMARY KEY, value TEXT)')

    await driver.executeMany([
      { sql: 'INSERT INTO t (id, value) VALUES (?, ?)', params: ['a', '1'] },
      'INSERT INTO t (id, value) VALUES (\'b\', \'2\')',
      { sql: 'UPDATE t SET value = ? WHERE id = ?', params: ['3', 'b'] }
    ])

    const rows = await driver.select('SELECT id, value FROM t ORDER BY id')
    assert.deepEqual(rows, [
      { id: 'a', value: '1' },
      { id: 'b', value: '3' }
    ])
  })

  test('参数类型非法时明确报错', async () => {
    const driver = await openDriver()
    await createTable(driver)

    await assert.rejects(
      () => driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', undefined]),
      (error) => error instanceof DatabaseError && /undefined/.test(error.message)
    )
    await assert.rejects(
      () => driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', Number.NaN]),
      (error) => error instanceof DatabaseError && /有限数值/.test(error.message)
    )
    await assert.rejects(
      () => driver.execute('SELECT ?', 'not-array'),
      (error) => error instanceof DatabaseError && /必须是数组/.test(error.message)
    )
  })

  test('空 SQL 被拒绝', async () => {
    const driver = await openDriver()
    await assert.rejects(
      () => driver.execute('   '),
      (error) => error instanceof DatabaseError && /非空字符串/.test(error.message)
    )
  })

  test('查询不存在的表映射为 DatabaseExecuteError', async () => {
    const driver = await openDriver()
    await assert.rejects(
      () => driver.select('SELECT * FROM not_exists_table'),
      (error) =>
        error instanceof DatabaseExecuteError && error.code === ERROR_CODES.QUERY_FAILED
    )
  })
})

describe('约束错误映射', () => {
  test('主键冲突映射为唯一约束', async () => {
    const driver = await openDriver()
    await createTable(driver)
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', 'A'])

    await assert.rejects(
      () => driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', 'B']),
      (error) =>
        error instanceof DatabaseExecuteError &&
        error.code === ERROR_CODES.UNIQUE_CONSTRAINT &&
        error.cause instanceof Error &&
        /UNIQUE constraint failed/.test(error.cause.message)
    )
  })

  test('外键冲突映射为外键约束', async () => {
    const driver = await openDriver()
    await driver.execute('CREATE TABLE parent (id TEXT PRIMARY KEY)')
    await driver.execute(
      'CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent(id))'
    )

    await assert.rejects(
      () =>
        driver.execute('INSERT INTO child (id, parent_id) VALUES (?, ?)', ['c1', 'missing-parent']),
      (error) =>
        error instanceof DatabaseExecuteError && error.code === ERROR_CODES.FOREIGN_KEY_CONSTRAINT
    )
  })

  test('NOT NULL 与 CHECK 冲突被分别识别', async () => {
    const driver = await openDriver()
    await createTable(driver)

    await assert.rejects(
      () => driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', null]),
      (error) =>
        error instanceof DatabaseExecuteError && error.code === ERROR_CODES.NOT_NULL_CONSTRAINT
    )

    await assert.rejects(
      () => driver.execute('INSERT INTO events (id, name, is_custom) VALUES (?, ?, ?)', [
        'id-2',
        'B',
        5
      ]),
      (error) =>
        error instanceof DatabaseExecuteError && error.code === ERROR_CODES.CHECK_CONSTRAINT
    )
  })
})

describe('事务', () => {
  test('提交后数据持久化', async () => {
    const driver = await openDriver()
    await createTable(driver)

    await driver.beginTransaction()
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', '重庆马拉松'])
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-2', '武汉马拉松'])
    await driver.commit()

    const rows = await driver.select('SELECT count(*) AS total FROM events')
    assert.equal(Number(rows[0].total), 2)
  })

  test('回滚后数据不落库', async () => {
    const driver = await openDriver()
    await createTable(driver)

    await driver.beginTransaction()
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', '广州马拉松'])
    await driver.rollback()

    const rows = await driver.select('SELECT count(*) AS total FROM events')
    assert.equal(Number(rows[0].total), 0)
  })

  test('事务内语句失败后仍可回滚，且不提交半成品数据', async () => {
    const driver = await openDriver()
    await createTable(driver)

    await driver.beginTransaction()
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', 'A'])

    await assert.rejects(
      () => driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', 'B']),
      DatabaseExecuteError
    )

    await driver.rollback()

    const rows = await driver.select('SELECT count(*) AS total FROM events')
    assert.equal(Number(rows[0].total), 0)
  })

  test('重复开启事务被拒绝', async () => {
    const driver = await openDriver()
    await driver.beginTransaction()
    await assert.rejects(
      () => driver.beginTransaction(),
      (error) =>
        error instanceof DatabaseTransactionError && error.code === ERROR_CODES.TRANSACTION_STATE
    )
    await driver.rollback()
  })

  test('没有事务时提交或回滚被拒绝', async () => {
    const driver = await openDriver()
    await assert.rejects(
      () => driver.commit(),
      (error) => error instanceof DatabaseTransactionError
    )
    await assert.rejects(
      () => driver.rollback(),
      (error) => error instanceof DatabaseTransactionError
    )
  })

  test('关闭时存在未结束事务会先回滚，不留下半成品数据', async () => {
    const filePath = createTempDbPath()
    const driver = new NodeSqliteDriver({ path: filePath })
    await driver.open()
    await createTable(driver)

    await driver.beginTransaction()
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', '南京马拉松'])
    await driver.close()

    const reopened = new NodeSqliteDriver({ path: filePath })
    await reopened.open()
    openDrivers.push(reopened)

    const rows = await reopened.select('SELECT count(*) AS total FROM events')
    assert.equal(Number(rows[0].total), 0)
  })

  test('事务提交后状态复位，可再次开启', async () => {
    const driver = await openDriver()
    await createTable(driver)

    await driver.beginTransaction()
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-1', 'A'])
    await driver.commit()

    await driver.beginTransaction()
    await driver.execute('INSERT INTO events (id, name) VALUES (?, ?)', ['id-2', 'B'])
    await driver.commit()

    const rows = await driver.select('SELECT count(*) AS total FROM events')
    assert.equal(Number(rows[0].total), 2)
  })
})

describe('打开失败场景', () => {
  test('缺少文件路径时给出明确错误', () => {
    assert.throws(
      () => new NodeSqliteDriver({}),
      (error) => error instanceof DatabaseOpenError && /文件路径/.test(error.message)
    )
  })
})
