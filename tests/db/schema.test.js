/**
 * 第三阶段：12 张核心表 Schema 的真实 SQLite 测试。
 *
 * 所有断言都建立在真实数据库文件上（tests/support/node-sqlite-driver.js），
 * 通过 PRAGMA table_info / foreign_key_list / index_list / index_info
 * 以及真实 INSERT / DELETE 行为验证，不检查 SQL 字符串。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { NodeSqliteDriver } from '../support/node-sqlite-driver.js'
import { createTempDir } from '../support/temp-db.js'
import {
  getIndexStatements,
  getSchemaStatements,
  getTableStatements,
  INDEX_NAMES,
  TABLE_NAMES
} from '../../db/schema/index.js'
import { generateUuid } from '../../db/utils/uuid.js'

const CREATED_AT = '2026-11-16T12:00:00.000Z'

/**
 * 建立“已建好全部表与索引”的临时数据库并执行回调。
 * @param {(db: NodeSqliteDriver) => Promise<void>} run
 */
async function withSchemaDb(run) {
  const dir = createTempDir()
  const db = new NodeSqliteDriver({ path: path.join(dir, 'runtrace.db') })
  try {
    await db.open()
    for (const sql of getSchemaStatements()) {
      await db.execute(sql)
    }
    await run(db)
  } finally {
    await db.close()
    // 只清理本次测试自己的目录，避免并发运行的其它测试文件互相删除数据库
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

/** 按对象键顺序生成参数化 INSERT */
async function insertRow(db, table, row) {
  const columns = Object.keys(row)
  const placeholders = columns.map(() => '?').join(', ')
  return db.execute(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
    columns.map((column) => row[column])
  )
}

/** 断言写入被约束拒绝（错误码 + 底层错误保留） */
async function assertRejected(db, table, row, expectedCode, message) {
  await assert.rejects(
    () => insertRow(db, table, row),
    (error) => {
      assert.equal(error.code, expectedCode, `${message}：期望 ${expectedCode}，实际 ${error.code}`)
      assert.ok(error.cause, `${message}：必须保留底层 SQLite 错误（cause）`)
      return true
    }
  )
}

/** 断言删除被外键约束拒绝（错误码 + 底层错误保留） */
async function assertDeleteRejected(db, table, id, message) {
  await assert.rejects(
    () => db.execute(`DELETE FROM ${table} WHERE id = ?`, [id]),
    (error) => {
      assert.equal(
        error.code,
        'DB_FOREIGN_KEY_CONSTRAINT',
        `${message}：期望外键约束错误，实际 ${error.code}`
      )
      assert.ok(error.cause, `${message}：必须保留底层 SQLite 错误（cause）`)
      return true
    }
  )
}

/** 统计表内行数 */
async function countRows(db, table, where = '', params = []) {
  const sql = `SELECT COUNT(*) AS c FROM ${table}${where ? ` WHERE ${where}` : ''}`
  const rows = await db.select(sql, params)
  return rows[0].c
}

// ── 测试数据构造 ─────────────────────────────────────────────────────────────

function eventRow(overrides = {}) {
  return {
    id: generateUuid(),
    server_id: null,
    name: '广州马拉松',
    province: '广东省',
    city: '广州市',
    event_status: 'upcoming',
    verification_status: 'pending',
    is_custom: 1,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides
  }
}

function categoryRow(eventId, overrides = {}) {
  return {
    id: generateUuid(),
    event_id: eventId,
    name: '全程马拉松',
    distance_km: 42.195,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides
  }
}

function recordRow(overrides = {}) {
  return {
    id: generateUuid(),
    event_name: '广州马拉松',
    province: '广东省',
    city: '广州市',
    race_date: '2026-11-15',
    project_name: '全程马拉松',
    distance_km: 42.195,
    source_type: 'manual',
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides
  }
}

function userEventRow(eventId, overrides = {}) {
  return {
    id: generateUuid(),
    event_id: eventId,
    category_id: null,
    user_status: 'favorite',
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides
  }
}

function albumRow(overrides = {}) {
  return {
    id: generateUuid(),
    name: '赛事相册',
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides
  }
}

function photoRow(albumId, overrides = {}) {
  return {
    id: generateUuid(),
    album_id: albumId,
    file_path: '_doc/photos/album/a.jpg',
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides
  }
}

function historyRow(recordId, overrides = {}) {
  return {
    id: generateUuid(),
    record_id: recordId,
    old_data: '{"finish_time_seconds":14000}',
    new_data: '{"finish_time_seconds":13530}',
    modified_at: CREATED_AT,
    ...overrides
  }
}

// ── 1. Schema 语句本身 ────────────────────────────────────────────────────────

test('schema 语句：12 条建表 + 18 条建索引，全部为独立语句', () => {
  const tableStatements = getTableStatements()
  const indexStatements = getIndexStatements()
  const all = getSchemaStatements()

  assert.equal(tableStatements.length, 12, '建表语句必须正好 12 条')
  assert.equal(indexStatements.length, 18, '建索引语句必须正好 18 条')
  assert.equal(all.length, 30, 'Schema 语句总数应为 30')
  assert.deepEqual(all.slice(0, 12), tableStatements, '先建表')
  assert.deepEqual(all.slice(12), indexStatements, '后建索引')

  for (const sql of all) {
    assert.ok(/^CREATE (TABLE|UNIQUE INDEX|INDEX) /.test(sql), `语句类型不正确：${sql.slice(0, 40)}`)
    assert.ok(!sql.includes(';'), `语句不得包含分号（禁止多语句拼接）：${sql.slice(0, 40)}`)
  }
})

test('schema 语句：表名与索引名唯一且与导出清单一致', () => {
  assert.equal(TABLE_NAMES.length, 12)
  assert.equal(new Set(TABLE_NAMES).size, 12, '表名不得重复')
  assert.equal(INDEX_NAMES.length, 18)
  assert.equal(new Set(INDEX_NAMES).size, 18, '索引名不得重复')
})

test('schema 语句：按返回顺序逐条执行即可建成（父表先于子表）', async () => {
  await withSchemaDb(async (db) => {
    const tables = await db.select(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    assert.equal(tables.length, 12)
  })
})

// ── 2. 表与字段 ───────────────────────────────────────────────────────────────

const EXPECTED_COLUMNS = {
  user_profile: [
    ['id', 'TEXT', 1],
    ['nickname', 'TEXT', 0],
    ['avatar_path', 'TEXT', 0],
    ['running_years', 'INTEGER', 0],
    ['bio', 'TEXT', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1]
  ],
  events: [
    ['id', 'TEXT', 1],
    ['server_id', 'TEXT', 0],
    ['name', 'TEXT', 1],
    ['province', 'TEXT', 0],
    ['city', 'TEXT', 1],
    ['venue', 'TEXT', 0],
    ['latitude', 'REAL', 0],
    ['longitude', 'REAL', 0],
    ['start_date', 'TEXT', 0],
    ['end_date', 'TEXT', 0],
    ['organizer', 'TEXT', 0],
    ['cover_image', 'TEXT', 0],
    ['official_url', 'TEXT', 0],
    ['registration_url', 'TEXT', 0],
    ['event_status', 'TEXT', 1],
    ['verification_status', 'TEXT', 1],
    ['source', 'TEXT', 0],
    ['source_url', 'TEXT', 0],
    ['is_custom', 'INTEGER', 1],
    ['last_synced_at', 'TEXT', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1],
    ['deleted_at', 'TEXT', 0]
  ],
  race_categories: [
    ['id', 'TEXT', 1],
    ['event_id', 'TEXT', 1],
    ['name', 'TEXT', 1],
    ['distance_km', 'REAL', 1],
    ['registration_fee', 'REAL', 0],
    ['participant_limit', 'INTEGER', 0],
    ['registration_start', 'TEXT', 0],
    ['registration_end', 'TEXT', 0],
    ['registration_status', 'TEXT', 0],
    ['route_data', 'TEXT', 0],
    ['start_latitude', 'REAL', 0],
    ['start_longitude', 'REAL', 0],
    ['finish_latitude', 'REAL', 0],
    ['finish_longitude', 'REAL', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1]
  ],
  user_events: [
    ['id', 'TEXT', 1],
    ['event_id', 'TEXT', 1],
    ['category_id', 'TEXT', 0],
    ['user_status', 'TEXT', 1],
    ['registration_time', 'TEXT', 0],
    ['notes', 'TEXT', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1]
  ],
  race_records: [
    ['id', 'TEXT', 1],
    ['event_id', 'TEXT', 0],
    ['category_id', 'TEXT', 0],
    ['event_name', 'TEXT', 1],
    ['province', 'TEXT', 0],
    ['city', 'TEXT', 0],
    ['race_date', 'TEXT', 1],
    ['project_name', 'TEXT', 1],
    ['distance_km', 'REAL', 1],
    ['finish_time_seconds', 'INTEGER', 0],
    ['net_time_seconds', 'INTEGER', 0],
    ['gun_time_seconds', 'INTEGER', 0],
    ['overall_rank', 'INTEGER', 0],
    ['gender_rank', 'INTEGER', 0],
    ['bib_number', 'TEXT', 0],
    ['notes', 'TEXT', 0],
    ['source_type', 'TEXT', 1],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1],
    ['deleted_at', 'TEXT', 0]
  ],
  race_record_history: [
    ['id', 'TEXT', 1],
    ['record_id', 'TEXT', 1],
    ['old_data', 'TEXT', 1],
    ['new_data', 'TEXT', 1],
    ['modified_at', 'TEXT', 1]
  ],
  albums: [
    ['id', 'TEXT', 1],
    ['event_id', 'TEXT', 0],
    ['race_record_id', 'TEXT', 0],
    ['name', 'TEXT', 1],
    ['cover_photo_id', 'TEXT', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1]
  ],
  photos: [
    ['id', 'TEXT', 1],
    ['album_id', 'TEXT', 1],
    ['file_path', 'TEXT', 1],
    ['thumbnail_path', 'TEXT', 0],
    ['file_name', 'TEXT', 0],
    ['file_size', 'INTEGER', 0],
    ['mime_type', 'TEXT', 0],
    ['width', 'INTEGER', 0],
    ['height', 'INTEGER', 0],
    ['description', 'TEXT', 0],
    ['taken_at', 'TEXT', 0],
    ['sort_order', 'INTEGER', 1],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1],
    ['deleted_at', 'TEXT', 0]
  ],
  certificates: [
    ['id', 'TEXT', 1],
    ['record_id', 'TEXT', 1],
    ['file_path', 'TEXT', 1],
    ['file_name', 'TEXT', 0],
    ['file_size', 'INTEGER', 0],
    ['mime_type', 'TEXT', 0],
    ['certificate_type', 'TEXT', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1]
  ],
  medals: [
    ['id', 'TEXT', 1],
    ['record_id', 'TEXT', 1],
    ['medal_name', 'TEXT', 0],
    ['design_template', 'TEXT', 0],
    ['design_version', 'INTEGER', 0],
    ['medal_image_path', 'TEXT', 0],
    ['real_medal_photo_path', 'TEXT', 0],
    ['generated_at', 'TEXT', 0],
    ['created_at', 'TEXT', 1],
    ['updated_at', 'TEXT', 1]
  ],
  event_updates: [
    ['id', 'TEXT', 1],
    ['event_id', 'TEXT', 1],
    ['title', 'TEXT', 1],
    ['content', 'TEXT', 0],
    ['update_type', 'TEXT', 0],
    ['published_at', 'TEXT', 0],
    ['source', 'TEXT', 0],
    ['source_url', 'TEXT', 0],
    ['created_at', 'TEXT', 1]
  ],
  app_settings: [
    ['key', 'TEXT', 1],
    ['value', 'TEXT', 0],
    ['updated_at', 'TEXT', 1]
  ]
}

test('表结构：12 张表全部存在且表名正确', async () => {
  await withSchemaDb(async (db) => {
    const rows = await db.select(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    const names = rows.map((row) => row.name)
    assert.deepEqual(names, [...TABLE_NAMES].sort())
    assert.equal(names.length, 12)
  })
})

test('表结构：每张表的字段名、类型、顺序与设计文档一致', async () => {
  await withSchemaDb(async (db) => {
    for (const [table, expected] of Object.entries(EXPECTED_COLUMNS)) {
      const info = await db.select(`PRAGMA table_info(${table})`)
      assert.deepEqual(
        info.map((column) => [column.name, column.type, column.notnull]),
        expected,
        `表 ${table} 的字段定义与设计不一致`
      )
    }
  })
})

test('表结构：主键为 TEXT 且 pk 标记正确', async () => {
  await withSchemaDb(async (db) => {
    for (const table of TABLE_NAMES) {
      const info = await db.select(`PRAGMA table_info(${table})`)
      const primaryKeys = info.filter((column) => column.pk > 0)
      assert.equal(primaryKeys.length, 1, `表 ${table} 必须只有一个主键列`)
      const expectedKey = table === 'app_settings' ? 'key' : 'id'
      assert.equal(primaryKeys[0].name, expectedKey, `表 ${table} 主键列不正确`)
      assert.equal(primaryKeys[0].type, 'TEXT', `表 ${table} 主键必须是 TEXT`)
      assert.equal(primaryKeys[0].notnull, 1, `表 ${table} 主键必须显式 NOT NULL`)
    }
  })
})

test('表结构：created_at / updated_at 为必填，时间字段没有依赖 strftime 的默认值', async () => {
  await withSchemaDb(async (db) => {
    for (const table of TABLE_NAMES) {
      const info = await db.select(`PRAGMA table_info(${table})`)
      const createdAt = info.find((column) => column.name === 'created_at')
      if (createdAt) {
        assert.equal(createdAt.notnull, 1, `表 ${table}.created_at 必须 NOT NULL`)
        assert.equal(createdAt.dflt_value, null, `表 ${table}.created_at 不允许默认表达式`)
      }
      const updatedAt = info.find((column) => column.name === 'updated_at')
      if (updatedAt) {
        assert.equal(updatedAt.notnull, 1, `表 ${table}.updated_at 必须 NOT NULL`)
        assert.equal(updatedAt.dflt_value, null, `表 ${table}.updated_at 不允许默认表达式`)
      }
    }

    const eventsInfo = await db.select('PRAGMA table_info(events)')
    const isCustom = eventsInfo.find((column) => column.name === 'is_custom')
    assert.equal(isCustom.dflt_value, '0', 'is_custom 的默认值应为 0')
  })
})

// ── 3. 外键与删除规则 ─────────────────────────────────────────────────────────

const EXPECTED_FOREIGN_KEYS = [
  ['race_categories', 'event_id', 'events', 'id', 'RESTRICT'],
  ['user_events', 'event_id', 'events', 'id', 'RESTRICT'],
  ['user_events', 'category_id', 'race_categories', 'id', 'SET NULL'],
  ['race_records', 'event_id', 'events', 'id', 'SET NULL'],
  ['race_records', 'category_id', 'race_categories', 'id', 'SET NULL'],
  ['race_record_history', 'record_id', 'race_records', 'id', 'CASCADE'],
  ['albums', 'event_id', 'events', 'id', 'SET NULL'],
  ['albums', 'race_record_id', 'race_records', 'id', 'SET NULL'],
  ['photos', 'album_id', 'albums', 'id', 'CASCADE'],
  ['certificates', 'record_id', 'race_records', 'id', 'CASCADE'],
  ['medals', 'record_id', 'race_records', 'id', 'CASCADE'],
  ['event_updates', 'event_id', 'events', 'id', 'CASCADE']
]

test('外键：PRAGMA foreign_key_list 与已确认的删除规则完全一致', async () => {
  await withSchemaDb(async (db) => {
    const actual = []
    for (const table of TABLE_NAMES) {
      const rows = await db.select(`PRAGMA foreign_key_list(${table})`)
      for (const row of rows) {
        actual.push([table, row.from, row.table, row.to, row.on_delete])
      }
    }
    const sortByJoin = (list) => [...list].sort((a, b) => a.join('.').localeCompare(b.join('.')))
    assert.deepEqual(sortByJoin(actual), sortByJoin(EXPECTED_FOREIGN_KEYS))
    assert.equal(actual.length, 12, '外键数量必须为 12')
  })
})

test('外键：开启约束后写入不存在的父记录被拒绝', async () => {
  await withSchemaDb(async (db) => {
    const fakeEventId = generateUuid()
    await assertRejected(
      db,
      'race_categories',
      categoryRow(fakeEventId),
      'DB_FOREIGN_KEY_CONSTRAINT',
      '赛事不存在的比赛项目'
    )
    await assertRejected(
      db,
      'race_records',
      recordRow({ event_id: generateUuid() }),
      'DB_FOREIGN_KEY_CONSTRAINT',
      '赛事不存在的完赛记录'
    )
    await assertRejected(
      db,
      'photos',
      photoRow(generateUuid()),
      'DB_FOREIGN_KEY_CONSTRAINT',
      '相册不存在的照片'
    )
  })
})

test('外键：外键约束默认处于开启状态', async () => {
  await withSchemaDb(async (db) => {
    const rows = await db.select('PRAGMA foreign_keys')
    assert.equal(rows[0].foreign_keys, 1)
  })
})

test('删除：删除赛事后，完赛记录保留且 event_id 置空，快照字段不变', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const record = recordRow({ event_id: event.id, event_name: '广州马拉松' })
    await insertRow(db, 'race_records', record)

    await db.execute('DELETE FROM events WHERE id = ?', [event.id])

    const records = await db.select('SELECT * FROM race_records WHERE id = ?', [record.id])
    assert.equal(records.length, 1, '个人完赛记录不得因删除赛事而丢失')
    assert.equal(records[0].event_id, null)
    assert.equal(records[0].event_name, '广州马拉松')
    assert.equal(records[0].province, '广东省')
    assert.equal(records[0].city, '广州市')
  })
})

test('删除：删除赛事后，相册保留且 event_id 置空', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const album = albumRow({ event_id: event.id })
    await insertRow(db, 'albums', album)

    await db.execute('DELETE FROM events WHERE id = ?', [event.id])

    const albums = await db.select('SELECT * FROM albums WHERE id = ?', [album.id])
    assert.equal(albums.length, 1, '用户相册不得因删除公共赛事而丢失')
    assert.equal(albums[0].event_id, null)
  })
})

test('删除：赛事仍有比赛项目时，直接删除赛事被 RESTRICT 拒绝', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const category = categoryRow(event.id)
    await insertRow(db, 'race_categories', category)

    await assertDeleteRejected(db, 'events', event.id, '存在比赛项目的赛事')

    assert.equal(await countRows(db, 'events', 'id = ?', [event.id]), 1, '赛事不得被删除')
    assert.equal(await countRows(db, 'race_categories', 'id = ?', [category.id]), 1, '比赛项目不得被删除')
  })
})

test('删除：赛事仍有用户赛事关系时，直接删除赛事被 RESTRICT 拒绝', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const userEvent = userEventRow(event.id, { user_status: 'favorite' })
    await insertRow(db, 'user_events', userEvent)

    await assertDeleteRejected(db, 'events', event.id, '存在用户赛事关系的赛事')

    assert.equal(await countRows(db, 'events', 'id = ?', [event.id]), 1, '赛事不得被删除')
    assert.equal(await countRows(db, 'user_events', 'id = ?', [userEvent.id]), 1, '用户赛事关系不得被删除')
  })
})

test('删除：赛事没有项目与用户关系时允许删除，赛事动态级联删除', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    await insertRow(db, 'event_updates', {
      id: generateUuid(),
      event_id: event.id,
      title: '报名开启',
      update_type: 'registration',
      created_at: CREATED_AT
    })

    const result = await db.execute('DELETE FROM events WHERE id = ?', [event.id])

    assert.equal(result.changes, 1, '无引用关系的赛事应当删除成功')
    assert.equal(await countRows(db, 'events'), 0)
    assert.equal(await countRows(db, 'event_updates'), 0, '赛事动态随赛事级联删除')
  })
})

test('删除：先解除用户赛事关系与比赛项目后，赛事可以正常删除', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const category = categoryRow(event.id)
    await insertRow(db, 'race_categories', category)
    await insertRow(db, 'user_events', userEventRow(event.id, { category_id: category.id }))

    await db.execute('DELETE FROM user_events WHERE event_id = ?', [event.id])
    await db.execute('DELETE FROM race_categories WHERE event_id = ?', [event.id])
    const result = await db.execute('DELETE FROM events WHERE id = ?', [event.id])

    assert.equal(result.changes, 1, '解除引用后赛事应当可以删除')
    assert.equal(await countRows(db, 'events'), 0)
  })
})

test('删除：删除比赛项目后，个人成绩保留且 category_id 置空', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const category = categoryRow(event.id, { name: '半程马拉松', distance_km: 21.0975 })
    await insertRow(db, 'race_categories', category)
    const record = recordRow({ event_id: event.id, category_id: category.id })
    await insertRow(db, 'race_records', record)

    await db.execute('DELETE FROM race_categories WHERE id = ?', [category.id])

    const records = await db.select('SELECT * FROM race_records WHERE id = ?', [record.id])
    assert.equal(records.length, 1, '不得因删除项目而丢失个人完赛记录')
    assert.equal(records[0].category_id, null)
    assert.equal(records[0].event_id, event.id)
  })
})

test('删除：比赛项目仍被用户赛事关系引用时，删除项目按 category_id SET NULL 处理', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const category = categoryRow(event.id)
    await insertRow(db, 'race_categories', category)
    const userEvent = userEventRow(event.id, { category_id: category.id, user_status: 'registered' })
    await insertRow(db, 'user_events', userEvent)

    const result = await db.execute('DELETE FROM race_categories WHERE id = ?', [category.id])

    assert.equal(result.changes, 1, '删除项目本身应当成功')
    assert.equal(await countRows(db, 'race_categories', 'id = ?', [category.id]), 0)
    const rows = await db.select('SELECT * FROM user_events WHERE id = ?', [userEvent.id])
    assert.equal(rows.length, 1, '不得因删除项目而删除用户的赛事关系')
    assert.equal(rows[0].category_id, null)
    assert.equal(rows[0].event_id, event.id, '用户赛事关系仍然保留所属赛事')
    assert.equal(rows[0].user_status, 'registered')
  })
})

test('删除：删除相册后，照片数据库记录级联删除', async () => {
  await withSchemaDb(async (db) => {
    const album = albumRow()
    await insertRow(db, 'albums', album)
    await insertRow(db, 'photos', photoRow(album.id))
    await insertRow(db, 'photos', photoRow(album.id, { file_path: '_doc/photos/album/b.jpg' }))

    await db.execute('DELETE FROM albums WHERE id = ?', [album.id])

    assert.equal(await countRows(db, 'photos'), 0, '相册删除后不得残留照片记录')
  })
})

test('删除：成绩软删除时，历史、证书、奖牌、相册全部保留', async () => {
  await withSchemaDb(async (db) => {
    const record = recordRow()
    await insertRow(db, 'race_records', record)
    await insertRow(db, 'race_record_history', historyRow(record.id))
    await insertRow(db, 'certificates', {
      id: generateUuid(),
      record_id: record.id,
      file_path: '_doc/certificates/a.pdf',
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    await insertRow(db, 'medals', {
      id: generateUuid(),
      record_id: record.id,
      medal_name: '广州马拉松完赛奖牌',
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    const album = albumRow({ race_record_id: record.id })
    await insertRow(db, 'albums', album)

    await db.execute('UPDATE race_records SET deleted_at = ? WHERE id = ?', [CREATED_AT, record.id])

    assert.equal(await countRows(db, 'race_record_history', 'record_id = ?', [record.id]), 1, '软删除必须保留历史')
    assert.equal(await countRows(db, 'certificates', 'record_id = ?', [record.id]), 1)
    assert.equal(await countRows(db, 'medals', 'record_id = ?', [record.id]), 1)
    assert.equal(await countRows(db, 'albums', 'race_record_id = ?', [record.id]), 1)
    const rows = await db.select('SELECT deleted_at FROM race_records WHERE id = ?', [record.id])
    assert.notEqual(rows[0].deleted_at, null)
  })
})

test('删除：成绩物理删除时，历史/证书/奖牌级联删除，相册保留但解除关联', async () => {
  await withSchemaDb(async (db) => {
    const record = recordRow()
    await insertRow(db, 'race_records', record)
    await insertRow(db, 'race_record_history', historyRow(record.id))
    await insertRow(db, 'certificates', {
      id: generateUuid(),
      record_id: record.id,
      file_path: '_doc/certificates/a.pdf',
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    await insertRow(db, 'medals', {
      id: generateUuid(),
      record_id: record.id,
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    const album = albumRow({ race_record_id: record.id })
    await insertRow(db, 'albums', album)

    await db.execute('DELETE FROM race_records WHERE id = ?', [record.id])

    assert.equal(await countRows(db, 'race_record_history'), 0, '仅在物理删除时级联删除历史')
    assert.equal(await countRows(db, 'certificates'), 0)
    assert.equal(await countRows(db, 'medals'), 0)
    const albums = await db.select('SELECT * FROM albums WHERE id = ?', [album.id])
    assert.equal(albums.length, 1, '物理删除成绩也应保留相册记录')
    assert.equal(albums[0].race_record_id, null)
  })
})

test('删除：其余保护规则未变化（完赛记录/相册/照片/证书/奖牌）', async () => {
  await withSchemaDb(async (db) => {
    const unchanged = [
      ['race_records', 'event_id', 'SET NULL'],
      ['race_records', 'category_id', 'SET NULL'],
      ['albums', 'event_id', 'SET NULL'],
      ['albums', 'race_record_id', 'SET NULL'],
      ['photos', 'album_id', 'CASCADE'],
      ['certificates', 'record_id', 'CASCADE'],
      ['medals', 'record_id', 'CASCADE'],
      ['race_record_history', 'record_id', 'CASCADE'],
      ['user_events', 'category_id', 'SET NULL'],
      ['event_updates', 'event_id', 'CASCADE']
    ]
    for (const [table, column, expected] of unchanged) {
      const rows = await db.select(`PRAGMA foreign_key_list(${table})`)
      const found = rows.find((row) => row.from === column)
      assert.ok(found, `${table}.${column} 外键必须存在`)
      assert.equal(found.on_delete, expected, `${table}.${column} 的 ON DELETE 必须保持 ${expected}`)
    }

    const event = eventRow()
    await insertRow(db, 'events', event)
    const record = recordRow({ event_id: event.id })
    await insertRow(db, 'race_records', record)
    await insertRow(db, 'race_record_history', historyRow(record.id))
    await insertRow(db, 'certificates', {
      id: generateUuid(),
      record_id: record.id,
      file_path: '_doc/certificates/a.pdf',
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    await insertRow(db, 'medals', {
      id: generateUuid(),
      record_id: record.id,
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    const eventAlbum = albumRow({ event_id: event.id, race_record_id: record.id })
    await insertRow(db, 'albums', eventAlbum)
    await insertRow(db, 'photos', photoRow(eventAlbum.id))
    await insertRow(db, 'event_updates', {
      id: generateUuid(),
      event_id: event.id,
      title: '报名开启',
      created_at: CREATED_AT
    })

    // 删除赛事：成绩与相册保留，赛事动态删除，证书/奖牌/照片/历史不受影响
    await db.execute('DELETE FROM events WHERE id = ?', [event.id])
    assert.equal(await countRows(db, 'events'), 0)
    assert.equal(await countRows(db, 'event_updates'), 0, '赛事动态仍随赛事级联删除')
    assert.equal(await countRows(db, 'race_records', 'id = ?', [record.id]), 1, '个人成绩不得丢失')
    assert.equal(await countRows(db, 'albums', 'id = ?', [eventAlbum.id]), 1, '相册不得丢失')
    assert.equal(await countRows(db, 'photos'), 1, '照片记录不得丢失')
    assert.equal(await countRows(db, 'certificates'), 1)
    assert.equal(await countRows(db, 'medals'), 1)
    assert.equal(await countRows(db, 'race_record_history'), 1)
    const keptRecord = (await db.select('SELECT * FROM race_records WHERE id = ?', [record.id]))[0]
    assert.equal(keptRecord.event_id, null, '成绩的 event_id 置空')
    const keptAlbum = (await db.select('SELECT * FROM albums WHERE id = ?', [eventAlbum.id]))[0]
    assert.equal(keptAlbum.event_id, null, '相册的 event_id 置空')
    assert.equal(keptAlbum.race_record_id, record.id, '相册仍关联成绩')

    // 物理删除成绩：历史/证书/奖牌级联，相册与照片保留
    await db.execute('DELETE FROM race_records WHERE id = ?', [record.id])
    assert.equal(await countRows(db, 'race_record_history'), 0)
    assert.equal(await countRows(db, 'certificates'), 0)
    assert.equal(await countRows(db, 'medals'), 0)
    assert.equal(await countRows(db, 'albums'), 1)
    assert.equal(await countRows(db, 'photos'), 1)
    const albumAfter = (await db.select('SELECT * FROM albums WHERE id = ?', [eventAlbum.id]))[0]
    assert.equal(albumAfter.race_record_id, null)
  })
})

// ── 4. 唯一约束与部分唯一索引 ─────────────────────────────────────────────────

test('唯一：events.server_id 非空时必须唯一', async () => {
  await withSchemaDb(async (db) => {
    await insertRow(db, 'events', eventRow({ server_id: 'SRV-001', is_custom: 0 }))
    await assertRejected(
      db,
      'events',
      eventRow({ server_id: 'SRV-001', name: '另一场赛事' }),
      'DB_UNIQUE_CONSTRAINT',
      '重复的 server_id'
    )
  })
})

test('唯一：events.server_id 允许多个 NULL（用户手动添加的赛事）', async () => {
  await withSchemaDb(async (db) => {
    await insertRow(db, 'events', eventRow({ server_id: null }))
    await insertRow(db, 'events', eventRow({ server_id: null, name: '深圳马拉松' }))
    await insertRow(db, 'events', eventRow({ server_id: null, name: '北京马拉松' }))
    assert.equal(await countRows(db, 'events'), 3)
  })
})

test('唯一：user_events 同一赛事 + 空项目只能有一条', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    await insertRow(db, 'user_events', userEventRow(event.id))
    await assertRejected(
      db,
      'user_events',
      userEventRow(event.id, { user_status: 'registered' }),
      'DB_UNIQUE_CONSTRAINT',
      '同一赛事 + 空项目的重复关系'
    )
  })
})

test('唯一：user_events 同一赛事 + 同一项目只能有一条', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const category = categoryRow(event.id)
    await insertRow(db, 'race_categories', category)
    await insertRow(db, 'user_events', userEventRow(event.id, { category_id: category.id }))
    await assertRejected(
      db,
      'user_events',
      userEventRow(event.id, { category_id: category.id, user_status: 'registered' }),
      'DB_UNIQUE_CONSTRAINT',
      '同一赛事 + 同一项目的重复关系'
    )
  })
})

test('唯一：user_events 允许同赛事不同项目、以及空项目与具体项目并存', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const full = categoryRow(event.id, { name: '全程马拉松', distance_km: 42.195 })
    const half = categoryRow(event.id, { name: '半程马拉松', distance_km: 21.0975 })
    await insertRow(db, 'race_categories', full)
    await insertRow(db, 'race_categories', half)

    await insertRow(db, 'user_events', userEventRow(event.id))
    await insertRow(db, 'user_events', userEventRow(event.id, { category_id: full.id, user_status: 'registered' }))
    await insertRow(db, 'user_events', userEventRow(event.id, { category_id: half.id, user_status: 'selected' }))

    assert.equal(await countRows(db, 'user_events'), 3)
  })
})

test('唯一：同一赛事可有多条完赛记录（允许用户修正重复录入）', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    await insertRow(db, 'race_records', recordRow({ event_id: event.id }))
    await insertRow(db, 'race_records', recordRow({ event_id: event.id, project_name: '半程马拉松' }))
    assert.equal(await countRows(db, 'race_records'), 2)
  })
})

test('唯一：medals.record_id 不允许重复（每条记录最多一枚奖牌）', async () => {
  await withSchemaDb(async (db) => {
    const record = recordRow()
    await insertRow(db, 'race_records', record)
    await insertRow(db, 'medals', {
      id: generateUuid(),
      record_id: record.id,
      medal_name: '完赛奖牌',
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    await assertRejected(
      db,
      'medals',
      {
        id: generateUuid(),
        record_id: record.id,
        medal_name: '重复奖牌',
        created_at: CREATED_AT,
        updated_at: CREATED_AT
      },
      'DB_UNIQUE_CONSTRAINT',
      '同一条记录的重复奖牌'
    )
  })
})

test('唯一：app_settings 主键重复被拒绝', async () => {
  await withSchemaDb(async (db) => {
    await insertRow(db, 'app_settings', { key: 'map_mode', value: 'standard', updated_at: CREATED_AT })
    await assertRejected(
      db,
      'app_settings',
      { key: 'map_mode', value: 'satellite', updated_at: CREATED_AT },
      'DB_UNIQUE_CONSTRAINT',
      '重复的设置项'
    )
  })
})

// ── 5. CHECK 约束 ─────────────────────────────────────────────────────────────

test('CHECK：event_status 只接受规定枚举', async () => {
  await withSchemaDb(async (db) => {
    const allowed = ['upcoming', 'ongoing', 'completed', 'postponed', 'cancelled']
    for (const status of allowed) {
      await insertRow(db, 'events', eventRow({ event_status: status }))
    }
    await assertRejected(
      db,
      'events',
      eventRow({ event_status: 'finished' }),
      'DB_CHECK_CONSTRAINT',
      '非法的 event_status'
    )
  })
})

test('CHECK：verification_status 只接受规定枚举', async () => {
  await withSchemaDb(async (db) => {
    const allowed = ['official_confirmed', 'pending', 'possibly_outdated']
    for (const status of allowed) {
      await insertRow(db, 'events', eventRow({ verification_status: status }))
    }
    await assertRejected(
      db,
      'events',
      eventRow({ verification_status: 'unknown' }),
      'DB_CHECK_CONSTRAINT',
      '非法的 verification_status'
    )
  })
})

test('CHECK：registration_status 只接受规定枚举（允许 NULL）', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const allowed = ['not_started', 'open', 'closed', 'draw_pending', 'completed']
    for (const status of allowed) {
      await insertRow(db, 'race_categories', categoryRow(event.id, { registration_status: status }))
    }
    await insertRow(db, 'race_categories', categoryRow(event.id, { registration_status: null }))
    await assertRejected(
      db,
      'race_categories',
      categoryRow(event.id, { registration_status: 'pending_draw' }),
      'DB_CHECK_CONSTRAINT',
      '非法的 registration_status'
    )
  })
})

test('CHECK：user_status 只接受规定枚举', async () => {
  await withSchemaDb(async (db) => {
    const allowed = ['favorite', 'registered', 'selected', 'not_selected', 'completed']
    for (const status of allowed) {
      const event = eventRow()
      await insertRow(db, 'events', event)
      await insertRow(db, 'user_events', userEventRow(event.id, { user_status: status }))
    }
    const event = eventRow()
    await insertRow(db, 'events', event)
    await assertRejected(
      db,
      'user_events',
      userEventRow(event.id, { user_status: 'won' }),
      'DB_CHECK_CONSTRAINT',
      '非法的 user_status'
    )
  })
})

test('CHECK：source_type 只接受 manual / imported', async () => {
  await withSchemaDb(async (db) => {
    await insertRow(db, 'race_records', recordRow({ source_type: 'manual' }))
    await insertRow(db, 'race_records', recordRow({ source_type: 'imported' }))
    await assertRejected(
      db,
      'race_records',
      recordRow({ source_type: 'sync' }),
      'DB_CHECK_CONSTRAINT',
      '非法的 source_type'
    )
  })
})

test('CHECK：update_type 只接受规定枚举（允许 NULL）', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const allowed = ['registration', 'route', 'schedule', 'announcement', 'other']
    for (const type of allowed) {
      await insertRow(db, 'event_updates', {
        id: generateUuid(),
        event_id: event.id,
        title: '动态',
        update_type: type,
        created_at: CREATED_AT
      })
    }
    await assertRejected(
      db,
      'event_updates',
      {
        id: generateUuid(),
        event_id: event.id,
        title: '动态',
        update_type: 'news',
        created_at: CREATED_AT
      },
      'DB_CHECK_CONSTRAINT',
      '非法的 update_type'
    )
  })
})

test('CHECK：布尔字段只接受 0 / 1', async () => {
  await withSchemaDb(async (db) => {
    await insertRow(db, 'events', eventRow({ is_custom: 1 }))
    await assertRejected(
      db,
      'events',
      eventRow({ is_custom: 2 }),
      'DB_CHECK_CONSTRAINT',
      '非法的 is_custom'
    )
    await assertRejected(
      db,
      'events',
      eventRow({ is_custom: -1 }),
      'DB_CHECK_CONSTRAINT',
      '非法的 is_custom（负数）'
    )
  })
})

test('CHECK：距离、名额、秒数不能为负数', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)

    await assertRejected(
      db,
      'race_categories',
      categoryRow(event.id, { distance_km: -1 }),
      'DB_CHECK_CONSTRAINT',
      '负数距离'
    )
    await assertRejected(
      db,
      'race_categories',
      categoryRow(event.id, { participant_limit: -1 }),
      'DB_CHECK_CONSTRAINT',
      '负数名额'
    )
    await assertRejected(
      db,
      'race_records',
      recordRow({ finish_time_seconds: -1 }),
      'DB_CHECK_CONSTRAINT',
      '负数完赛秒数'
    )
    await assertRejected(
      db,
      'race_records',
      recordRow({ net_time_seconds: -1 }),
      'DB_CHECK_CONSTRAINT',
      '负数净计时'
    )
    await assertRejected(
      db,
      'race_records',
      recordRow({ gun_time_seconds: -1 }),
      'DB_CHECK_CONSTRAINT',
      '负数枪声成绩'
    )
    await assertRejected(
      db,
      'race_categories',
      categoryRow(event.id, { registration_fee: -0.01 }),
      'DB_CHECK_CONSTRAINT',
      '负数报名费'
    )
  })
})

test('CHECK：名次必须大于 0，坐标必须在有效范围内', async () => {
  await withSchemaDb(async (db) => {
    await assertRejected(
      db,
      'race_records',
      recordRow({ overall_rank: 0 }),
      'DB_CHECK_CONSTRAINT',
      '排名 0'
    )
    await assertRejected(
      db,
      'race_records',
      recordRow({ gender_rank: -5 }),
      'DB_CHECK_CONSTRAINT',
      '负数性别排名'
    )
    await assertRejected(
      db,
      'events',
      eventRow({ latitude: 91 }),
      'DB_CHECK_CONSTRAINT',
      '纬度越界'
    )
    await assertRejected(
      db,
      'events',
      eventRow({ longitude: -181 }),
      'DB_CHECK_CONSTRAINT',
      '经度越界'
    )
    await insertRow(db, 'events', eventRow({ latitude: 23.13, longitude: 113.26 }))
  })
})

test('CHECK：必填文本不允许空字符串或纯空白', async () => {
  await withSchemaDb(async (db) => {
    await assertRejected(
      db,
      'events',
      eventRow({ name: '   ' }),
      'DB_CHECK_CONSTRAINT',
      '空白赛事名称'
    )
    await assertRejected(db, 'events', eventRow({ city: '' }), 'DB_CHECK_CONSTRAINT', '空城市')
    await assertRejected(
      db,
      'race_records',
      recordRow({ event_name: '' }),
      'DB_CHECK_CONSTRAINT',
      '空赛事名称快照'
    )
    await assertRejected(
      db,
      'race_records',
      recordRow({ project_name: '  ' }),
      'DB_CHECK_CONSTRAINT',
      '空项目名称'
    )

    const album = albumRow()
    await insertRow(db, 'albums', album)
    await assertRejected(
      db,
      'photos',
      photoRow(album.id, { file_path: '' }),
      'DB_CHECK_CONSTRAINT',
      '空照片路径'
    )
  })
})

test('CHECK：NOT NULL 字段缺失时被拒绝', async () => {
  await withSchemaDb(async (db) => {
    await assertRejected(
      db,
      'user_profile',
      { id: generateUuid(), nickname: '跑者', avatar_path: null, running_years: null, bio: null, updated_at: CREATED_AT },
      'DB_NOT_NULL_CONSTRAINT',
      '缺少 created_at'
    )
    await assertRejected(
      db,
      'race_records',
      { ...recordRow(), event_name: null },
      'DB_NOT_NULL_CONSTRAINT',
      '缺少 event_name'
    )
    await assertRejected(
      db,
      'user_profile',
      { id: null, nickname: '跑者', created_at: CREATED_AT, updated_at: CREATED_AT },
      'DB_NOT_NULL_CONSTRAINT',
      '主键为 NULL'
    )
  })
})

// ── 6. 索引 ───────────────────────────────────────────────────────────────────

const EXPECTED_INDEXES = {
  events: [
    ['idx_events_city_date', 0, 0, ['city', 'start_date']],
    ['idx_events_start_date', 0, 0, ['start_date']],
    ['ux_events_server_id', 1, 1, ['server_id']]
  ],
  race_categories: [['idx_categories_event', 0, 0, ['event_id']]],
  user_events: [
    ['idx_user_events_category', 0, 0, ['category_id']],
    ['idx_user_events_event', 0, 0, ['event_id']],
    ['ux_user_events_event_category', 1, 1, ['event_id', 'category_id']],
    ['ux_user_events_event_no_category', 1, 1, ['event_id']]
  ],
  race_records: [
    ['idx_records_category', 0, 0, ['category_id']],
    ['idx_records_date', 0, 0, ['race_date']],
    ['idx_records_event', 0, 0, ['event_id']]
  ],
  race_record_history: [['idx_history_record', 0, 0, ['record_id']]],
  albums: [
    ['idx_albums_event', 0, 0, ['event_id']],
    ['idx_albums_record', 0, 0, ['race_record_id']]
  ],
  photos: [['idx_photos_album', 0, 0, ['album_id']]],
  certificates: [['idx_certificates_record', 0, 0, ['record_id']]],
  medals: [['ux_medals_record', 1, 0, ['record_id']]],
  event_updates: [['idx_updates_event', 0, 0, ['event_id']]]
}

test('索引：每张表的索引名称、唯一性与部分索引标记正确', async () => {
  await withSchemaDb(async (db) => {
    for (const [table, expected] of Object.entries(EXPECTED_INDEXES)) {
      const list = await db.select(`PRAGMA index_list(${table})`)
      const actual = list
        .filter((index) => !index.name.startsWith('sqlite_autoindex'))
        .map((index) => [index.name, index.unique, index.partial])
        .sort((a, b) => a[0].localeCompare(b[0]))
      const wanted = expected
        .map(([name, unique, partial]) => [name, unique, partial])
        .sort((a, b) => a[0].localeCompare(b[0]))
      assert.deepEqual(actual, wanted, `表 ${table} 的索引列表不正确`)
    }
  })
})

test('索引：索引列与顺序通过 PRAGMA index_info 校验', async () => {
  await withSchemaDb(async (db) => {
    for (const [table, expected] of Object.entries(EXPECTED_INDEXES)) {
      for (const [name, , , columns] of expected) {
        const info = await db.select(`PRAGMA index_info(${name})`)
        assert.deepEqual(
          info.map((item) => item.name),
          columns,
          `索引 ${name}（表 ${table}）的列顺序不正确`
        )
      }
    }
  })
})

test('索引：medals(record_id) 只有一份唯一索引，没有冗余普通索引', async () => {
  await withSchemaDb(async (db) => {
    const list = await db.select('PRAGMA index_list(medals)')
    const onRecordId = []
    for (const index of list) {
      if (index.name.startsWith('sqlite_autoindex')) continue
      const info = await db.select(`PRAGMA index_info(${index.name})`)
      if (info.length === 1 && info[0].name === 'record_id') onRecordId.push(index.name)
    }
    assert.deepEqual(onRecordId, ['ux_medals_record'])
  })
})

test('索引：全部 18 个索引都已真实创建', async () => {
  await withSchemaDb(async (db) => {
    const rows = await db.select(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    assert.deepEqual(
      rows.map((row) => row.name),
      [...INDEX_NAMES].sort()
    )
  })
})

// ── 7. 完整业务流程冒烟 ───────────────────────────────────────────────────────

test('业务冒烟：赛事 + 两个项目 + 收藏 + 完赛记录 + 相册 + 照片 + 证书 + 奖牌', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow({ server_id: 'SRV-GZ-2026', is_custom: 0 })
    await insertRow(db, 'events', event)

    const full = categoryRow(event.id, { name: '全程马拉松', distance_km: 42.195, registration_fee: 200 })
    const half = categoryRow(event.id, { name: '半程马拉松', distance_km: 21.0975, registration_fee: 150 })
    await insertRow(db, 'race_categories', full)
    await insertRow(db, 'race_categories', half)
    assert.equal(await countRows(db, 'race_categories', 'event_id = ?', [event.id]), 2)

    const userEvent = userEventRow(event.id, { category_id: full.id, user_status: 'registered' })
    await insertRow(db, 'user_events', userEvent)
    await db.execute('UPDATE user_events SET user_status = ?, updated_at = ? WHERE id = ?', [
      'completed',
      CREATED_AT,
      userEvent.id
    ])
    const updated = await db.select('SELECT user_status FROM user_events WHERE id = ?', [userEvent.id])
    assert.equal(updated[0].user_status, 'completed')

    const record = recordRow({
      event_id: event.id,
      category_id: full.id,
      finish_time_seconds: 13530,
      net_time_seconds: 13480,
      overall_rank: 1024,
      bib_number: 'A12345'
    })
    await insertRow(db, 'race_records', record)

    const album = albumRow({ event_id: event.id, race_record_id: record.id })
    await insertRow(db, 'albums', album)
    const photo = photoRow(album.id, { file_name: 'finish.jpg', file_size: 204800, width: 1200, height: 800 })
    await insertRow(db, 'photos', photo)
    await db.execute('UPDATE albums SET cover_photo_id = ? WHERE id = ?', [photo.id, album.id])

    await insertRow(db, 'certificates', {
      id: generateUuid(),
      record_id: record.id,
      file_path: '_doc/certificates/gz-2026.pdf',
      file_name: 'gz-2026.pdf',
      file_size: 512000,
      mime_type: 'application/pdf',
      certificate_type: 'finisher',
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })
    await insertRow(db, 'medals', {
      id: generateUuid(),
      record_id: record.id,
      medal_name: '广州马拉松 2026 完赛奖牌',
      design_template: 'standard',
      design_version: 1,
      medal_image_path: '_doc/medals/gz-2026.png',
      generated_at: CREATED_AT,
      created_at: CREATED_AT,
      updated_at: CREATED_AT
    })

    assert.equal(await countRows(db, 'photos', 'album_id = ?', [album.id]), 1)
    assert.equal(await countRows(db, 'certificates', 'record_id = ?', [record.id]), 1)
    assert.equal(await countRows(db, 'medals', 'record_id = ?', [record.id]), 1)

    const joined = await db.select(
      `SELECT r.event_name, r.finish_time_seconds, c.name AS category, m.medal_name
         FROM race_records r
         JOIN race_categories c ON c.id = r.category_id
         JOIN medals m ON m.record_id = r.id
        WHERE r.id = ?`,
      [record.id]
    )
    assert.equal(joined.length, 1)
    assert.equal(joined[0].finish_time_seconds, 13530)
    assert.equal(joined[0].category, '全程马拉松')
  })
})

test('业务冒烟：同一赛事同一项目的用户关系状态流转，不产生重复行', async () => {
  await withSchemaDb(async (db) => {
    const event = eventRow()
    await insertRow(db, 'events', event)
    const category = categoryRow(event.id)
    await insertRow(db, 'race_categories', category)
    const userEvent = userEventRow(event.id, { category_id: category.id, user_status: 'favorite' })
    await insertRow(db, 'user_events', userEvent)

    for (const status of ['registered', 'selected', 'completed']) {
      await db.execute('UPDATE user_events SET user_status = ?, updated_at = ? WHERE id = ?', [
        status,
        CREATED_AT,
        userEvent.id
      ])
    }

    assert.equal(await countRows(db, 'user_events'), 1)
    const rows = await db.select('SELECT user_status FROM user_events WHERE id = ?', [userEvent.id])
    assert.equal(rows[0].user_status, 'completed')
  })
})
