/**
 * Database 门面测试（真实 SQLite 文件）。
 * 覆盖：打开关闭 / 执行查询 / 参数绑定 / 操作串行化 /
 * 事务提交、回滚、嵌套、错误透传 / user_version / 外键状态 / 完整性检查 / 兄弟实例。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { after, describe, test } from 'node:test'

import { Database } from '../../db/database.js'
import { DatabaseValidationError } from '../../db/utils/errors.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { createTestScene } from '../support/test-db.js'

const openDatabases = []

after(async () => {
  for (const db of openDatabases) {
    try {
      await db.close()
    } catch (error) {
      // 清理阶段忽略
    }
  }
  cleanupTempDirs()
})

/**
 * 打开一个带 counters 表的真实数据库。
 * @returns {Promise<{db: Database, scene: object}>}
 */
async function openDatabase() {
  const scene = createTestScene()
  const db = new Database({
    driver: scene.createDriver(),
    config: scene.config,
    driverFactory: scene.driverFactory
  })
  await db.open()
  await db.run(
    'CREATE TABLE counters (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL UNIQUE)'
  )
  openDatabases.push(db)
  return { db, scene }
}

describe('Database 基础操作', () => {
  test('run / get / all 在真实 SQLite 上工作', async () => {
    const { db } = await openDatabase()

    const inserted = await db.run('INSERT INTO counters (label) VALUES (?)', ['first'])
    assert.equal(inserted.changes, 1)

    await db.run('INSERT INTO counters (label) VALUES (?)', ['second'])

    const one = await db.get('SELECT id, label FROM counters WHERE label = ?', ['first'])
    assert.deepEqual(one, { id: 1, label: 'first' })

    const rows = await db.all('SELECT label FROM counters ORDER BY id')
    assert.deepEqual(rows, [{ label: 'first' }, { label: 'second' }])
  })

  test('get 在没有匹配行时返回 null', async () => {
    const { db } = await openDatabase()
    assert.equal(await db.get('SELECT * FROM counters WHERE id = ?', [999]), null)
  })

  test('参数绑定不拼接 SQL：注入文本被原样保存', async () => {
    const { db } = await openDatabase()
    const payload = "x'); DROP TABLE counters; --"
    await db.run('INSERT INTO counters (label) VALUES (?)', [payload])
    const row = await db.get('SELECT label FROM counters')
    assert.equal(row.label, payload)
    const table = await db.get(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'counters'"
    )
    assert.equal(table.name, 'counters')
  })

  test('runMany 逐条执行多条语句', async () => {
    const { db } = await openDatabase()
    await db.runMany([
      { sql: 'INSERT INTO counters (label) VALUES (?)', params: ['a'] },
      { sql: 'INSERT INTO counters (label) VALUES (?)', params: ['b'] },
      { sql: 'INSERT INTO counters (label) VALUES (?)', params: ['c'] }
    ])
    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 3)
  })

  test('并发调用被串行化，不会互相干扰', async () => {
    const { db } = await openDatabase()
    const labels = Array.from({ length: 25 }, (_, index) => `label-${index}`)

    const results = await Promise.all(
      labels.map((label) => db.run('INSERT INTO counters (label) VALUES (?)', [label]))
    )

    assert.equal(results.length, 25)
    assert.ok(results.every((result) => result.changes === 1))
    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 25)
  })

  test('isOpen 反映连接状态', async () => {
    const { db } = await openDatabase()
    assert.equal(await db.isOpen(), true)
    await db.close()
    assert.equal(await db.isOpen(), false)
  })

  test('未打开时执行语句会抛出明确错误', async () => {
    const scene = createTestScene()
    const db = new Database({ driver: scene.createDriver(), config: scene.config })
    await assert.rejects(db.run('SELECT 1'), /未打开|not open/i)
  })
})

describe('Database 事务', () => {
  test('事务提交后数据可见', async () => {
    const { db } = await openDatabase()
    const result = await db.transaction(async (tx) => {
      await tx.run('INSERT INTO counters (label) VALUES (?)', ['inside'])
      const row = await tx.get('SELECT COUNT(*) AS total FROM counters')
      return row.total
    })

    assert.equal(result, 1)
    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 1)
    assert.equal(db.inTransaction, false)
  })

  test('事务体抛错时回滚，并原样抛出原始错误', async () => {
    const { db } = await openDatabase()
    const original = new Error('业务失败')

    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO counters (label) VALUES (?)', ['will-rollback'])
        assert.equal(db.inTransaction, true)
        throw original
      }),
      (error) => error === original
    )

    assert.equal(db.inTransaction, false)
    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 0)
  })

  test('嵌套事务由最外层统一提交或回滚', async () => {
    const { db } = await openDatabase()

    await assert.rejects(
      db.transaction(async (outer) => {
        await outer.run('INSERT INTO counters (label) VALUES (?)', ['outer'])
        await outer.transaction(async (inner) => {
          await inner.run('INSERT INTO counters (label) VALUES (?)', ['inner'])
        })
        throw new Error('最外层失败')
      }),
      /最外层失败/
    )

    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 0)
  })

  test('嵌套事务成功时一次性提交', async () => {
    const { db } = await openDatabase()

    await db.transaction(async (outer) => {
      await outer.run('INSERT INTO counters (label) VALUES (?)', ['outer'])
      await outer.transaction(async (inner) => {
        await inner.run('INSERT INTO counters (label) VALUES (?)', ['inner'])
      })
    })

    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 2)
  })

  test('事务失败后队列仍然可用', async () => {
    const { db } = await openDatabase()

    await assert.rejects(
      db.transaction(async () => {
        throw new Error('失败一次')
      })
    )

    await db.run('INSERT INTO counters (label) VALUES (?)', ['after-failure'])
    const row = await db.get('SELECT COUNT(*) AS total FROM counters')
    assert.equal(row.total, 1)
  })

  test('transaction 需要函数参数', async () => {
    const { db } = await openDatabase()
    await assert.rejects(db.transaction(null), DatabaseValidationError)
  })
})

describe('Database 版本与完整性', () => {
  test('user_version 读写', async () => {
    const { db } = await openDatabase()
    assert.equal(await db.getUserVersion(), 0)
    await db.setUserVersion(1)
    assert.equal(await db.getUserVersion(), 1)
    await assert.rejects(db.setUserVersion(-1), DatabaseValidationError)
    await assert.rejects(db.setUserVersion('1'), DatabaseValidationError)
  })

  test('外键已开启且没有违规记录', async () => {
    const { db } = await openDatabase()
    assert.equal(await db.foreignKeysEnabled(), 1)
    assert.deepEqual(await db.foreignKeyCheck(), [])
  })

  test('quick_check 返回 ok', async () => {
    const { db } = await openDatabase()
    assert.equal(await db.quickCheck(), 'ok')
  })
})

describe('Database 兄弟实例', () => {
  test('可以针对另一个文件创建同类型实例', async () => {
    const scene = createTestScene()
    const { db } = await openDatabase()
    const otherPath = `${scene.directory}/other.db`

    const sibling = db.createSibling({
      driver: scene.createDriver({ path: otherPath }),
      config: { ...scene.config, path: otherPath }
    })
    openDatabases.push(sibling)

    await sibling.open()
    assert.equal(sibling.path, otherPath)
    await sibling.run('CREATE TABLE other_table (id INTEGER PRIMARY KEY, value TEXT)')
    await sibling.run('INSERT INTO other_table (value) VALUES (?)', ['ok'])

    const row = await sibling.get('SELECT value FROM other_table')
    assert.deepEqual(row, { value: 'ok' })
    assert.equal(fs.existsSync(otherPath), true)

    // 两个文件互不影响
    const own = await db.get("SELECT name FROM sqlite_master WHERE name = 'other_table'")
    assert.equal(own, null)
  })
})
