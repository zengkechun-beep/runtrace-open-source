/**
 * 12 张表的字段元数据（Repository 层校验的唯一来源）。
 *
 * 设计原则：
 * - 与第三阶段 Schema 一一对应，不增加、不删除字段。
 * - 这里的校验只是「提前给出清晰错误」，数据库 CHECK / FOREIGN KEY 仍然是最后一道防线。
 * - 每种类型（type）由 BaseRepository 统一转换与校验，避免 12 个 Repository 各写一套。
 *
 * type 取值：
 * - uuid    主键或外键引用，必须是 UUID 字符串
 * - string  短字符串（默认最长 512，可覆盖）
 * - text    长文本（简介、备注、内容）
 * - integer 整数（可配置 min / max）
 * - real    浮点数（可配置 min / max）
 * - boolean 0 / 1
 * - date    YYYY-MM-DD
 * - iso     ISO 8601 UTC 时间（以 Z 结尾）
 * - json    JSON 文本（接受字符串或对象，写入时序列化）
 * - enum    枚举，取值来自 db/schema/constraints.js 的 ENUMS
 */

import { ENUMS } from '../schema/constraints.js'

/**
 * 构造枚举字段定义。
 * @param {string} enumName ENUMS 中的键
 * @param {object} [options]
 * @param {boolean} [options.required] 是否必填
 * @returns {object} 字段定义
 */
function enumField(enumName, options = {}) {
  const allowed = ENUMS[enumName]
  if (!Array.isArray(allowed) || allowed.length === 0) {
    throw new Error(`未知枚举：${enumName}`)
  }
  return Object.freeze({ type: 'enum', allowed, enumName, ...options })
}

/** 创建时间列（只允许在插入时自动写入） */
export const CREATED_AT = Object.freeze({ type: 'iso', auto: 'createdAt' })

/** 更新时间列（插入与更新时自动写入） */
export const UPDATED_AT = Object.freeze({ type: 'iso', auto: 'updatedAt' })

/** 软删除时间列（只允许由 softDelete / restore 维护） */
export const DELETED_AT = Object.freeze({ type: 'iso', nullable: true, managedBy: 'softDelete' })

/**
 * 全部表的字段定义。
 * @type {Readonly<Record<string, {table: string, primaryKey: string, softDelete: boolean, columns: object, uniqueKeys?: Array<Array<string>>}>>}
 */
export const TABLE_FIELDS = Object.freeze({
  user_profile: Object.freeze({
    table: 'user_profile',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      nickname: { type: 'string', maxLength: 64 },
      avatar_path: { type: 'string' },
      running_years: { type: 'integer', min: 0, max: 100 },
      bio: { type: 'text' },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT
    })
  }),

  events: Object.freeze({
    table: 'events',
    primaryKey: 'id',
    softDelete: true,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      server_id: { type: 'string', maxLength: 128 },
      name: { type: 'string', maxLength: 200, required: true },
      province: { type: 'string', maxLength: 64 },
      city: { type: 'string', maxLength: 64, required: true },
      venue: { type: 'string', maxLength: 200 },
      latitude: { type: 'real', min: -90, max: 90 },
      longitude: { type: 'real', min: -180, max: 180 },
      start_date: { type: 'date' },
      end_date: { type: 'date' },
      organizer: { type: 'string', maxLength: 200 },
      cover_image: { type: 'string' },
      official_url: { type: 'string' },
      registration_url: { type: 'string' },
      nearby_places: { type: 'json', default: '[]' },
      event_status: enumField('event_status', { required: true }),
      verification_status: enumField('verification_status', { required: true }),
      source: { type: 'string', maxLength: 64 },
      source_url: { type: 'string' },
      is_custom: { type: 'boolean', default: 0 },
      last_synced_at: { type: 'iso' },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT,
      deleted_at: DELETED_AT
    })
  }),

  race_categories: Object.freeze({
    table: 'race_categories',
    primaryKey: 'id',
    softDelete: true,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      event_id: { type: 'uuid', required: true, references: 'events' },
      name: { type: 'string', maxLength: 64, required: true },
      distance_km: { type: 'real', min: 0, required: true },
      registration_fee: { type: 'real', min: 0 },
      participant_limit: { type: 'integer', min: 0 },
      registration_start: { type: 'iso' },
      registration_end: { type: 'iso' },
      registration_status: enumField('registration_status'),
      route_data: { type: 'json' },
      start_venue: { type: 'string', maxLength: 200 },
      finish_venue: { type: 'string', maxLength: 200 },
      start_latitude: { type: 'real', min: -90, max: 90 },
      start_longitude: { type: 'real', min: -180, max: 180 },
      finish_latitude: { type: 'real', min: -90, max: 90 },
      finish_longitude: { type: 'real', min: -180, max: 180 },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT,
      deleted_at: DELETED_AT
    })
  }),

  user_events: Object.freeze({
    table: 'user_events',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      event_id: { type: 'uuid', required: true, references: 'events' },
      category_id: { type: 'uuid', references: 'race_categories' },
      user_status: enumField('user_status', { required: true }),
      registration_time: { type: 'iso' },
      notes: { type: 'text' },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT
    })
  }),

  race_records: Object.freeze({
    table: 'race_records',
    primaryKey: 'id',
    softDelete: true,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      event_id: { type: 'uuid', references: 'events' },
      category_id: { type: 'uuid', references: 'race_categories' },
      event_name: { type: 'string', maxLength: 200, required: true },
      province: { type: 'string', maxLength: 64 },
      city: { type: 'string', maxLength: 64 },
      race_date: { type: 'date', required: true },
      project_name: { type: 'string', maxLength: 64, required: true },
      distance_km: { type: 'real', min: 0, required: true },
      finish_time_seconds: { type: 'integer', min: 0 },
      net_time_seconds: { type: 'integer', min: 0 },
      gun_time_seconds: { type: 'integer', min: 0 },
      overall_rank: { type: 'integer', min: 1 },
      gender_rank: { type: 'integer', min: 1 },
      bib_number: { type: 'string', maxLength: 32 },
      notes: { type: 'text' },
      source_type: enumField('source_type', { required: true }),
      created_at: CREATED_AT,
      updated_at: UPDATED_AT,
      deleted_at: DELETED_AT
    })
  }),

  race_record_history: Object.freeze({
    table: 'race_record_history',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      record_id: { type: 'uuid', required: true, references: 'race_records' },
      old_data: { type: 'json', required: true },
      new_data: { type: 'json', required: true },
      modified_at: { type: 'iso', auto: 'createdAt' }
    })
  }),

  albums: Object.freeze({
    table: 'albums',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      event_id: { type: 'uuid', references: 'events' },
      race_record_id: { type: 'uuid', references: 'race_records' },
      name: { type: 'string', maxLength: 128, required: true },
      cover_photo_id: { type: 'uuid' },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT
    })
  }),

  photos: Object.freeze({
    table: 'photos',
    primaryKey: 'id',
    softDelete: true,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      album_id: { type: 'uuid', required: true, references: 'albums' },
      file_path: { type: 'string', required: true },
      thumbnail_path: { type: 'string' },
      file_name: { type: 'string', maxLength: 255 },
      file_size: { type: 'integer', min: 0 },
      mime_type: { type: 'string', maxLength: 128 },
      width: { type: 'integer', min: 1 },
      height: { type: 'integer', min: 1 },
      description: { type: 'text' },
      taken_at: { type: 'iso' },
      sort_order: { type: 'integer', min: 0, default: 0 },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT,
      deleted_at: DELETED_AT
    })
  }),

  certificates: Object.freeze({
    table: 'certificates',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      record_id: { type: 'uuid', required: true, references: 'race_records' },
      file_path: { type: 'string', required: true },
      file_name: { type: 'string', maxLength: 255 },
      file_size: { type: 'integer', min: 0 },
      mime_type: { type: 'string', maxLength: 128 },
      certificate_type: { type: 'string', maxLength: 64 },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT
    })
  }),

  medals: Object.freeze({
    table: 'medals',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      record_id: { type: 'uuid', required: true, references: 'race_records', unique: true },
      medal_name: { type: 'string', maxLength: 128 },
      design_template: { type: 'string', maxLength: 128 },
      design_version: { type: 'integer', min: 1 },
      medal_image_path: { type: 'string' },
      real_medal_photo_path: { type: 'string' },
      generated_at: { type: 'iso' },
      created_at: CREATED_AT,
      updated_at: UPDATED_AT
    })
  }),

  event_updates: Object.freeze({
    table: 'event_updates',
    primaryKey: 'id',
    softDelete: false,
    columns: Object.freeze({
      id: { type: 'uuid', primaryKey: true, generated: true },
      event_id: { type: 'uuid', required: true, references: 'events' },
      title: { type: 'string', maxLength: 200, required: true },
      content: { type: 'text' },
      update_type: enumField('update_type'),
      published_at: { type: 'iso' },
      source: { type: 'string', maxLength: 64 },
      source_url: { type: 'string' },
      created_at: { type: 'iso', auto: 'createdAt' }
    })
  }),

  app_settings: Object.freeze({
    table: 'app_settings',
    primaryKey: 'key',
    softDelete: false,
    columns: Object.freeze({
      key: { type: 'string', maxLength: 128, primaryKey: true, required: true },
      value: { type: 'text' },
      updated_at: UPDATED_AT
    })
  })
})

/**
 * 取某张表的字段定义。
 * @param {string} table 表名
 * @returns {object} 字段定义
 */
export function getTableFields(table) {
  const definition = TABLE_FIELDS[table]
  if (!definition) {
    throw new Error(`未登记的数据库表：${table}`)
  }
  return definition
}

export default TABLE_FIELDS
