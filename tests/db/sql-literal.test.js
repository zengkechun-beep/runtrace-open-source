/**
 * SQL 字面量与占位符处理测试。
 * 覆盖：全部参数类型、全部转义场景、占位符识别、数量不匹配、非法 SQL，
 * 并用真实 SQLite（node:sqlite）验证注入字符串不会改变数据库结构或数据。
 */

import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'

import { DatabaseValidationError } from '../../db/utils/errors.js'
import { bindSql, toSqlLiteral } from '../../db/utils/sql-literal.js'
import { generateUuid } from '../../db/utils/uuid.js'
import { NodeSqliteDriver } from '../support/node-sqlite-driver.js'
import { cleanupTempDirs, createTempDbPath } from '../support/temp-db.js'

const openDrivers = []

async function openTestDb() {
  const driver = new NodeSqliteDriver({ path: createTempDbPath() })
  await driver.open()
  openDrivers.push(driver)
  return driver
}

after(async () => {
  for (const driver of openDrivers) {
    try {
      await driver.close()
    } catch (error) {
      // 测试清理阶段忽略关闭失败
    }
  }
  cleanupTempDirs()
})

describe('toSqlLiteral：参数类型与转义', () => {
  test('普通字符串使用单引号包裹', () => {
    assert.equal(toSqlLiteral('abc'), "'abc'")
  })

  test('中文字符原样保留', () => {
    assert.equal(toSqlLiteral('跑迹马拉松'), "'跑迹马拉松'")
  })

  test('字符串内的单引号被翻倍转义', () => {
    assert.equal(toSqlLiteral("O'Brien"), "'O''Brien'")
    assert.equal(toSqlLiteral("''"), "''''''")
  })

  test('字符串内的双引号原样保留', () => {
    assert.equal(toSqlLiteral('say "hi"'), `'say "hi"'`)
  })

  test('字符串内的换行原样保留', () => {
    assert.equal(toSqlLiteral('line1\nline2'), "'line1\nline2'")
  })

  test('字符串内的反斜杠原样保留（SQLite 不把反斜杠当转义符）', () => {
    assert.equal(toSqlLiteral('C:\\temp\\x'), "'C:\\temp\\x'")
    assert.equal(toSqlLiteral('a\\\'b'), "'a\\''b'")
  })

  test('SQL 注入特征文本被完整转义为一个字符串字面量', () => {
    assert.equal(
      toSqlLiteral("Robert'); DROP TABLE events;--"),
      "'Robert''); DROP TABLE events;--'"
    )
  })

  test('null 转成 SQL NULL', () => {
    assert.equal(toSqlLiteral(null), 'NULL')
  })

  test('布尔值转成 1 / 0', () => {
    assert.equal(toSqlLiteral(true), '1')
    assert.equal(toSqlLiteral(false), '0')
  })

  test('整数、负数、小数按字面量输出', () => {
    assert.equal(toSqlLiteral(42), '42')
    assert.equal(toSqlLiteral(-42), '-42')
    assert.equal(toSqlLiteral(42.5), '42.5')
    assert.equal(toSqlLiteral(0), '0')
    assert.equal(toSqlLiteral(-0), '0')
  })

  test('拒绝 NaN、Infinity、-Infinity', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(
        () => toSqlLiteral(value),
        (error) => error instanceof DatabaseValidationError && /非有限数值/.test(error.message)
      )
    }
  })

  test('拒绝 undefined（不允许静默当作 NULL）', () => {
    assert.throws(
      () => toSqlLiteral(undefined),
      (error) => error instanceof DatabaseValidationError && /undefined/.test(error.message)
    )
  })

  test('拒绝对象、数组、Date、函数、Symbol、BigInt', () => {
    const invalidValues = [{}, [], new Date(), () => 1, Symbol('x'), 10n]
    for (const value of invalidValues) {
      assert.throws(
        () => toSqlLiteral(value),
        (error) => error instanceof DatabaseValidationError,
        `应当拒绝：${String(value)}`
      )
    }
  })

  test('拒绝包含 NUL 字符的字符串', () => {
    assert.throws(
      () => toSqlLiteral('a\u0000b'),
      (error) => error instanceof DatabaseValidationError && /NUL/.test(error.message)
    )
  })
})

describe('bindSql：占位符识别', () => {
  test('单个占位符被替换', () => {
    assert.equal(bindSql('SELECT * FROM events WHERE id = ?', ['abc']), "SELECT * FROM events WHERE id = 'abc'")
  })

  test('单引号字符串内的问号不被替换', () => {
    assert.equal(bindSql("SELECT '?' AS a, ? AS b", ['x']), "SELECT '?' AS a, 'x' AS b")
  })

  test('单引号字符串内的转义引号不会提前结束字符串', () => {
    assert.equal(
      bindSql("SELECT 'it''s ?' AS a, ? AS b", [1]),
      "SELECT 'it''s ?' AS a, 1 AS b"
    )
  })

  test('双引号标识符内的问号不被替换', () => {
    assert.equal(bindSql('SELECT "a?b" FROM t WHERE x = ?', [1]), 'SELECT "a?b" FROM t WHERE x = 1')
    assert.equal(bindSql('SELECT "a""?" FROM t WHERE x = ?', [2]), 'SELECT "a""?" FROM t WHERE x = 2')
  })

  test('反引号标识符内的问号不被替换', () => {
    assert.equal(bindSql('SELECT `c?` FROM t WHERE x = ?', ['v']), "SELECT `c?` FROM t WHERE x = 'v'")
  })

  test('方括号标识符内的问号不被替换', () => {
    assert.equal(bindSql('SELECT [c?] FROM t WHERE x = ?', ['v']), "SELECT [c?] FROM t WHERE x = 'v'")
  })

  test('单行注释内的问号不被替换', () => {
    const sql = 'SELECT 1 -- 这里有 ? 和 ?\n, ? AS value'
    assert.equal(bindSql(sql, ['ok']), "SELECT 1 -- 这里有 ? 和 ?\n, 'ok' AS value")
  })

  test('多行注释内的问号不被替换', () => {
    const sql = 'SELECT /* ? ? ? */ ? AS value'
    assert.equal(bindSql(sql, ['ok']), "SELECT /* ? ? ? */ 'ok' AS value")
  })

  test('多个占位符按顺序连续替换', () => {
    assert.equal(
      bindSql('INSERT INTO t (a, b, c) VALUES (?, ?, ?)', [1, 'x', true]),
      "INSERT INTO t (a, b, c) VALUES (1, 'x', 1)"
    )
  })

  test('空参数数组且无占位符时原样返回', () => {
    assert.equal(bindSql('SELECT 1'), 'SELECT 1')
    assert.equal(bindSql('SELECT 1', []), 'SELECT 1')
  })

  test('占位符多于参数时报错', () => {
    assert.throws(
      () => bindSql('SELECT ? , ?', [1]),
      (error) =>
        error instanceof DatabaseValidationError && /占位符数量（2）多于参数数量（1）/.test(error.message)
    )
  })

  test('参数多于占位符时报错', () => {
    assert.throws(
      () => bindSql('SELECT ?', [1, 2]),
      (error) =>
        error instanceof DatabaseValidationError && /参数数量（2）多于占位符数量（1）/.test(error.message)
    )
  })

  test('无占位符却传参数时报错', () => {
    assert.throws(
      () => bindSql('SELECT 1', ['extra']),
      (error) => error instanceof DatabaseValidationError
    )
  })

  test('非法 SQL 输入被拒绝', () => {
    const invalidSqls = [
      '',
      '   ',
      null,
      undefined,
      123,
      "SELECT '未闭合",
      'SELECT "未闭合',
      'SELECT `未闭合',
      'SELECT [未闭合',
      'SELECT 1 /* 未闭合',
      'SELECT 1 -- ok\n/* 未闭合'
    ]
    for (const sql of invalidSqls) {
      assert.throws(
        () => bindSql(sql, []),
        (error) => error instanceof DatabaseValidationError,
        `应当拒绝 SQL：${String(sql)}`
      )
    }
  })

  test('拒绝 ?NNN 形式的带编号占位符', () => {
    assert.throws(
      () => bindSql('SELECT ?1', ['x']),
      (error) => error instanceof DatabaseValidationError && /带编号占位符/.test(error.message)
    )
  })

  test('参数数组本身非法时报错', () => {
    assert.throws(
      () => bindSql('SELECT 1', 'not-array'),
      (error) => error instanceof DatabaseValidationError && /必须是数组/.test(error.message)
    )
  })
})

describe('真实 SQLite 执行：注入与转义', () => {
  const payloads = [
    '普通字符串',
    '跑迹马拉松',
    "O'Brien",
    'say "hi"',
    'line1\nline2',
    'C:\\temp\\x',
    "Robert'); DROP TABLE events;--",
    "1' OR '1'='1",
    '"; DROP TABLE events; --',
    "'); UPDATE events SET name = 'hacked'; --",
    'admin\'--',
    '跑迹\u0000'
  ]

  test('危险字符串写入后内容与结构均未被破坏', async () => {
    const driver = await openTestDb()
    await driver.execute(
      'CREATE TABLE events (id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT)'
    )

    const validPayloads = payloads.filter((value) => !value.includes('\u0000'))
    const ids = []

    for (const payload of validPayloads) {
      const id = generateUuid()
      ids.push(id)
      await driver.execute(
        bindSql('INSERT INTO events (id, name, note) VALUES (?, ?, ?)', [id, payload, null])
      )
    }

    // 表结构未被破坏
    const tables = await driver.select(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'"
    )
    assert.equal(tables.length, 1)

    // 数据条数正确
    const countRows = await driver.select('SELECT count(*) AS total FROM events')
    assert.equal(Number(countRows[0].total), validPayloads.length)

    // 每条数据都原样保存
    for (let index = 0; index < validPayloads.length; index += 1) {
      const rows = await driver.select(
        bindSql('SELECT name, note FROM events WHERE id = ?', [ids[index]])
      )
      assert.equal(rows.length, 1)
      assert.equal(rows[0].name, validPayloads[index])
      assert.equal(rows[0].note, null)
    }
  })

  test('注入字符串作为查询条件不会扩大结果集', async () => {
    const driver = await openTestDb()
    await driver.execute(
      'CREATE TABLE events (id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT)'
    )

    const id = generateUuid()
    await driver.execute(
      bindSql('INSERT INTO events (id, name) VALUES (?, ?)', [id, '北京马拉松'])
    )

    const injection = "' OR '1'='1"
    const rows = await driver.select(
      bindSql('SELECT count(*) AS total FROM events WHERE name = ?', [injection])
    )
    assert.equal(Number(rows[0].total), 0)

    const injection2 = "北京马拉松' OR '1'='1"
    const rows2 = await driver.select(
      bindSql('SELECT count(*) AS total FROM events WHERE name = ?', [injection2])
    )
    assert.equal(Number(rows2[0].total), 0)
  })

  test('数字、布尔、NULL 写入后的实际存储类型正确', async () => {
    const driver = await openTestDb()
    await driver.execute(
      'CREATE TABLE samples (id TEXT PRIMARY KEY, num INTEGER, flag INTEGER, note TEXT)'
    )

    const id = generateUuid()
    await driver.execute(
      bindSql('INSERT INTO samples (id, num, flag, note) VALUES (?, ?, ?, ?)', [
        id,
        42,
        true,
        null
      ])
    )

    const rows = await driver.select(
      bindSql(
        'SELECT num, typeof(num) AS num_type, flag, typeof(flag) AS flag_type, note FROM samples WHERE id = ?',
        [id]
      )
    )
    assert.equal(rows.length, 1)
    assert.equal(rows[0].num, 42)
    assert.equal(rows[0].num_type, 'integer')
    assert.equal(rows[0].flag, 1)
    assert.equal(rows[0].flag_type, 'integer')
    assert.equal(rows[0].note, null)
  })

  test('字符串中的换行、引号、反斜杠经真实 SQLite 往返后保持一致', async () => {
    const driver = await openTestDb()
    await driver.execute('CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)')

    const samples = [
      '第一行\n第二行',
      "引号 ' 与 \" 双引号",
      '反斜杠 \\ 与 \\n 字面量',
      '中文标点，。！？'
    ]

    for (const body of samples) {
      const id = generateUuid()
      await driver.execute(
        bindSql('INSERT INTO notes (id, body) VALUES (?, ?)', [id, body])
      )
      const rows = await driver.select(bindSql('SELECT body FROM notes WHERE id = ?', [id]))
      assert.equal(rows[0].body, body)
    }
  })
})
