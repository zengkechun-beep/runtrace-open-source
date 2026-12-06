/**
 * 12 张核心表的定义。
 *
 * 规则（第三阶段任务书）：
 * - 主键统一 TEXT UUID，并显式声明 NOT NULL
 *   （SQLite 的非 INTEGER 主键本身不强制 NOT NULL，必须自己写出来）。
 * - 时间字段保存 ISO 8601 UTC 字符串，不设置依赖 strftime 的默认值，
 *   由 Repository 显式写入（DEFAULT 只用于 is_custom / sort_order 这类布尔与排序值）。
 * - 布尔字段用 INTEGER 0/1，并加 CHECK。
 * - JSON 字段用 TEXT 保存（old_data / new_data / route_data）。
 * - 图片、证书、奖牌只保存路径与元数据，不保存二进制。
 *
 * 本文件只生成 SQL 文本，不打开数据库、不执行任何语句。
 */

import {
  ENUMS,
  booleanCheck,
  enumCheck,
  nonEmptyCheck,
  nonNegativeCheck,
  positiveCheck,
  rangeCheck
} from './constraints.js'

const TABLE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/

/**
 * 构造单表定义。
 * @param {string} name 表名
 * @param {string} description 用途说明
 * @param {ReadonlyArray<string>} columns 列定义片段（含行内约束）
 * @returns {{ name: string, description: string, sql: string }}
 */
function defineTable(name, description, columns) {
  if (!TABLE_NAME_PATTERN.test(name)) {
    throw new Error(`非法表名：${name}`)
  }
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new Error(`表 ${name} 必须至少包含一列`)
  }
  const body = columns.map((column) => `  ${column}`).join(',\n')
  return Object.freeze({
    name,
    description,
    sql: `CREATE TABLE ${name} (\n${body}\n)`
  })
}

/**
 * 12 张表，按外键依赖顺序排列：父表必须先于子表创建。
 * @type {ReadonlyArray<{name: string, description: string, sql: string}>}
 */
export const TABLE_DEFINITIONS = Object.freeze([
  defineTable('user_profile', '个人资料（V1.0 单机，最多一份资料）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'nickname TEXT',
    'avatar_path TEXT',
    'running_years INTEGER CHECK (' + nonNegativeCheck('running_years') + ')',
    'bio TEXT',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL'
  ]),

  defineTable('events', '赛事信息（服务器缓存 + 用户手动添加）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'server_id TEXT',
    'name TEXT NOT NULL CHECK (' + nonEmptyCheck('name') + ')',
    'province TEXT',
    'city TEXT NOT NULL CHECK (' + nonEmptyCheck('city') + ')',
    'venue TEXT',
    'latitude REAL CHECK (' + rangeCheck('latitude', -90, 90) + ')',
    'longitude REAL CHECK (' + rangeCheck('longitude', -180, 180) + ')',
    'start_date TEXT',
    'end_date TEXT',
    'organizer TEXT',
    'cover_image TEXT',
    'official_url TEXT',
    'registration_url TEXT',
    'event_status TEXT NOT NULL CHECK (' + enumCheck('event_status', ENUMS.event_status) + ')',
    'verification_status TEXT NOT NULL CHECK (' +
      enumCheck('verification_status', ENUMS.verification_status) +
      ')',
    'source TEXT',
    'source_url TEXT',
    'is_custom INTEGER NOT NULL DEFAULT 0 CHECK (' + booleanCheck('is_custom') + ')',
    'last_synced_at TEXT',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL',
    'deleted_at TEXT'
  ]),

  defineTable('race_categories', '赛事比赛项目（全马、半马等）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'event_id TEXT NOT NULL REFERENCES events (id) ON DELETE RESTRICT',
    'name TEXT NOT NULL CHECK (' + nonEmptyCheck('name') + ')',
    'distance_km REAL NOT NULL CHECK (' + nonNegativeCheck('distance_km', { allowNull: false }) + ')',
    'registration_fee REAL CHECK (' + nonNegativeCheck('registration_fee') + ')',
    'participant_limit INTEGER CHECK (' + nonNegativeCheck('participant_limit') + ')',
    'registration_start TEXT',
    'registration_end TEXT',
    'registration_status TEXT CHECK (' +
      enumCheck('registration_status', ENUMS.registration_status, { allowNull: true }) +
      ')',
    'route_data TEXT',
    'start_latitude REAL CHECK (' + rangeCheck('start_latitude', -90, 90) + ')',
    'start_longitude REAL CHECK (' + rangeCheck('start_longitude', -180, 180) + ')',
    'finish_latitude REAL CHECK (' + rangeCheck('finish_latitude', -90, 90) + ')',
    'finish_longitude REAL CHECK (' + rangeCheck('finish_longitude', -180, 180) + ')',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL'
  ]),

  defineTable('user_events', '用户与赛事的关系及个人参赛状态', [
    'id TEXT PRIMARY KEY NOT NULL',
    'event_id TEXT NOT NULL REFERENCES events (id) ON DELETE RESTRICT',
    'category_id TEXT REFERENCES race_categories (id) ON DELETE SET NULL',
    'user_status TEXT NOT NULL CHECK (' + enumCheck('user_status', ENUMS.user_status) + ')',
    'registration_time TEXT',
    'notes TEXT',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL'
  ]),

  defineTable('race_records', '个人完赛记录（含事件信息快照，可脱离赛事库存在）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'event_id TEXT REFERENCES events (id) ON DELETE SET NULL',
    'category_id TEXT REFERENCES race_categories (id) ON DELETE SET NULL',
    'event_name TEXT NOT NULL CHECK (' + nonEmptyCheck('event_name') + ')',
    'province TEXT',
    'city TEXT',
    'race_date TEXT NOT NULL',
    'project_name TEXT NOT NULL CHECK (' + nonEmptyCheck('project_name') + ')',
    'distance_km REAL NOT NULL CHECK (' + nonNegativeCheck('distance_km', { allowNull: false }) + ')',
    'finish_time_seconds INTEGER CHECK (' + nonNegativeCheck('finish_time_seconds') + ')',
    'net_time_seconds INTEGER CHECK (' + nonNegativeCheck('net_time_seconds') + ')',
    'gun_time_seconds INTEGER CHECK (' + nonNegativeCheck('gun_time_seconds') + ')',
    'overall_rank INTEGER CHECK (' + positiveCheck('overall_rank') + ')',
    'gender_rank INTEGER CHECK (' + positiveCheck('gender_rank') + ')',
    'bib_number TEXT',
    'notes TEXT',
    'source_type TEXT NOT NULL CHECK (' + enumCheck('source_type', ENUMS.source_type) + ')',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL',
    'deleted_at TEXT'
  ]),

  defineTable('race_record_history', '成绩修改历史（修改前后完整数据 JSON）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'record_id TEXT NOT NULL REFERENCES race_records (id) ON DELETE CASCADE',
    'old_data TEXT NOT NULL',
    'new_data TEXT NOT NULL',
    'modified_at TEXT NOT NULL'
  ]),

  defineTable('albums', '赛事相册（可关联赛事或完赛记录）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'event_id TEXT REFERENCES events (id) ON DELETE SET NULL',
    'race_record_id TEXT REFERENCES race_records (id) ON DELETE SET NULL',
    'name TEXT NOT NULL CHECK (' + nonEmptyCheck('name') + ')',
    // 封面照片不建外键：albums 与 photos 互相引用会形成循环，
    // 封面引用由 Repository 在照片删除时维护。
    'cover_photo_id TEXT',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL'
  ]),

  defineTable('photos', '赛事照片（只保存本地文件路径与元数据）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE',
    'file_path TEXT NOT NULL CHECK (' + nonEmptyCheck('file_path') + ')',
    'thumbnail_path TEXT',
    'file_name TEXT',
    'file_size INTEGER CHECK (' + nonNegativeCheck('file_size') + ')',
    'mime_type TEXT',
    'width INTEGER CHECK (' + positiveCheck('width') + ')',
    'height INTEGER CHECK (' + positiveCheck('height') + ')',
    'description TEXT',
    'taken_at TEXT',
    'sort_order INTEGER NOT NULL DEFAULT 0 CHECK (' +
      nonNegativeCheck('sort_order', { allowNull: false }) +
      ')',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL',
    'deleted_at TEXT'
  ]),

  defineTable('certificates', '完赛证书（只保存本地文件路径与元数据）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'record_id TEXT NOT NULL REFERENCES race_records (id) ON DELETE CASCADE',
    'file_path TEXT NOT NULL CHECK (' + nonEmptyCheck('file_path') + ')',
    'file_name TEXT',
    'file_size INTEGER CHECK (' + nonNegativeCheck('file_size') + ')',
    'mime_type TEXT',
    'certificate_type TEXT',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL'
  ]),

  defineTable('medals', '电子奖牌（每条完赛记录最多一枚）', [
    'id TEXT PRIMARY KEY NOT NULL',
    'record_id TEXT NOT NULL REFERENCES race_records (id) ON DELETE CASCADE',
    'medal_name TEXT',
    'design_template TEXT',
    'design_version INTEGER CHECK (' + positiveCheck('design_version') + ')',
    'medal_image_path TEXT',
    'real_medal_photo_path TEXT',
    'generated_at TEXT',
    'created_at TEXT NOT NULL',
    'updated_at TEXT NOT NULL'
  ]),

  defineTable('event_updates', '赛事动态与公告', [
    'id TEXT PRIMARY KEY NOT NULL',
    'event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE',
    'title TEXT NOT NULL CHECK (' + nonEmptyCheck('title') + ')',
    'content TEXT',
    'update_type TEXT CHECK (' + enumCheck('update_type', ENUMS.update_type, { allowNull: true }) + ')',
    'published_at TEXT',
    'source TEXT',
    'source_url TEXT',
    'created_at TEXT NOT NULL'
  ]),

  defineTable('app_settings', '应用本地设置（key-value）', [
    'key TEXT PRIMARY KEY NOT NULL',
    'value TEXT',
    'updated_at TEXT NOT NULL'
  ])
])

/** 表名清单（顺序与建表顺序一致） */
export const TABLE_NAMES = Object.freeze(TABLE_DEFINITIONS.map((table) => table.name))

export default TABLE_DEFINITIONS
