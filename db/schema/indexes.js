/**
 * 索引定义（普通索引 + 部分唯一索引）。
 *
 * 规则：
 * - 唯一索引使用 CREATE UNIQUE INDEX，名字统一以 ux_ 开头；
 *   普通索引以 idx_ 开头。
 * - 被唯一索引覆盖的查询索引不再重复创建（例如 medals(record_id) 只有唯一索引一份）。
 * - 部分唯一索引用于处理 SQLite 的 NULL 唯一性：NULL 之间互不相等，
 *   普通 UNIQUE(event_id, category_id) 无法阻止“同一赛事 + 空项目”重复建关系，
 *   因此 user_events 需要拆成两条部分唯一索引。
 *
 * 本文件只生成 SQL 文本，不打开数据库、不执行任何语句。
 */

const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]*$/

/**
 * 构造单条索引定义。
 * @param {string} name 索引名
 * @param {string} table 表名
 * @param {ReadonlyArray<string>} columns 列名（顺序即索引顺序）
 * @param {{ unique?: boolean, where?: string, description?: string }} [options]
 * @returns {{ name: string, table: string, columns: ReadonlyArray<string>, unique: boolean, where: string|null, description: string, sql: string }}
 */
function defineIndex(name, table, columns, { unique = false, where = null, description = '' } = {}) {
  if (!IDENTIFIER_PATTERN.test(name)) throw new Error(`非法索引名：${name}`)
  if (!IDENTIFIER_PATTERN.test(table)) throw new Error(`非法表名：${table}`)
  if (!Array.isArray(columns) || columns.length === 0) throw new Error(`索引 ${name} 必须指定列`)
  for (const column of columns) {
    if (!IDENTIFIER_PATTERN.test(column)) throw new Error(`索引 ${name} 含非法列名：${column}`)
  }
  const columnList = columns.join(', ')
  const whereClause = where ? ` WHERE ${where}` : ''
  const uniqueClause = unique ? 'UNIQUE ' : ''
  return Object.freeze({
    name,
    table,
    columns: Object.freeze([...columns]),
    unique,
    where,
    description,
    sql: `CREATE ${uniqueClause}INDEX ${name} ON ${table} (${columnList})${whereClause}`
  })
}

/** 全部索引定义 */
export const INDEX_DEFINITIONS = Object.freeze([
  // ── events ────────────────────────────────────────────────────────────────
  defineIndex('idx_events_city_date', 'events', ['city', 'start_date'], {
    description: '按城市筛选 + 按开赛日期排序'
  }),
  defineIndex('idx_events_start_date', 'events', ['start_date'], {
    description: '全局按开赛日期排序 / 日历视图'
  }),
  defineIndex('ux_events_server_id', 'events', ['server_id'], {
    unique: true,
    where: 'server_id IS NOT NULL',
    description: '服务器赛事 ID 非空时必须唯一，NULL 允许重复（手动添加的赛事）'
  }),

  // ── race_categories ───────────────────────────────────────────────────────
  defineIndex('idx_categories_event', 'race_categories', ['event_id'], {
    description: '查询某场赛事的全部项目'
  }),

  // ── user_events ───────────────────────────────────────────────────────────
  defineIndex('idx_user_events_event', 'user_events', ['event_id'], {
    description: '查询某场赛事下的用户关系'
  }),
  defineIndex('idx_user_events_category', 'user_events', ['category_id'], {
    description: '查询某个项目下的用户关系'
  }),
  defineIndex('ux_user_events_event_no_category', 'user_events', ['event_id'], {
    unique: true,
    where: 'category_id IS NULL',
    description: '未指定项目时，同一赛事只能有一条用户关系'
  }),
  defineIndex('ux_user_events_event_category', 'user_events', ['event_id', 'category_id'], {
    unique: true,
    where: 'category_id IS NOT NULL',
    description: '指定项目时，同一赛事 + 同一项目只能有一条用户关系'
  }),

  // ── race_records ──────────────────────────────────────────────────────────
  defineIndex('idx_records_date', 'race_records', ['race_date'], {
    description: '按比赛日期查询参赛历史'
  }),
  defineIndex('idx_records_event', 'race_records', ['event_id'], {
    description: '查询某场赛事的个人成绩'
  }),
  defineIndex('idx_records_category', 'race_records', ['category_id'], {
    description: '查询某个项目下的个人成绩'
  }),

  // ── race_record_history ───────────────────────────────────────────────────
  defineIndex('idx_history_record', 'race_record_history', ['record_id'], {
    description: '查询某条成绩的修改历史'
  }),

  // ── albums ────────────────────────────────────────────────────────────────
  defineIndex('idx_albums_event', 'albums', ['event_id'], {
    description: '查询某场赛事的相册'
  }),
  defineIndex('idx_albums_record', 'albums', ['race_record_id'], {
    description: '查询某条完赛记录的相册'
  }),

  // ── photos ────────────────────────────────────────────────────────────────
  defineIndex('idx_photos_album', 'photos', ['album_id'], {
    description: '查询相册内照片（同时支撑重复索引的排序查询）'
  }),

  // ── certificates ──────────────────────────────────────────────────────────
  defineIndex('idx_certificates_record', 'certificates', ['record_id'], {
    description: '查询某条成绩的证书'
  }),

  // ── medals ────────────────────────────────────────────────────────────────
  defineIndex('ux_medals_record', 'medals', ['record_id'], {
    unique: true,
    description: '每条完赛记录最多一枚电子奖牌（唯一索引同时承担按 record_id 查询）'
  }),

  // ── event_updates ─────────────────────────────────────────────────────────
  defineIndex('idx_updates_event', 'event_updates', ['event_id'], {
    description: '查询某场赛事的动态'
  })
])

/** 索引名清单 */
export const INDEX_NAMES = Object.freeze(INDEX_DEFINITIONS.map((index) => index.name))

/**
 * 完整性检查：索引名唯一、不重复定义同一组(表, 列, 唯一性, 条件)。
 * @returns {void}
 */
export function assertNoDuplicateIndexes() {
  const seenNames = new Set()
  const seenShapes = new Set()
  for (const index of INDEX_DEFINITIONS) {
    if (seenNames.has(index.name)) throw new Error(`索引名重复：${index.name}`)
    seenNames.add(index.name)
    const shape = [index.table, index.columns.join(','), index.unique, index.where || ''].join('|')
    if (seenShapes.has(shape)) throw new Error(`索引重复定义：${shape}`)
    seenShapes.add(shape)
  }
}

export default INDEX_DEFINITIONS
