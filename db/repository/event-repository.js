/**
 * EventRepository：赛事信息（服务器缓存 + 用户手动添加）。
 *
 * 说明：
 * - 赛事使用软删除（deleted_at），默认查询排除已删除赛事。
 * - 删除赛事不会删除用户的完赛记录：race_records.event_id 是 ON DELETE SET NULL，
 *   软删除也不触碰关联数据，恢复赛事后原有项目 / 报名 / 成绩都仍然可用。
 * - 赛事被 race_categories、user_events 以 ON DELETE RESTRICT 引用，
 *   因此本 Repository 不做物理删除，避免绕过外键规则。
 */

import { DatabaseValidationError } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'

/** 距离筛选区间（与赛事项目表 race_categories.distance_km 对应，单位 km） */
export const DISTANCE_RANGES = {
  marathon: { min: 42, max: 43 },
  half_marathon: { min: 21, max: 22 },
  ten_k: { min: 9.5, max: 10.5 },
  five_k: { min: 4.5, max: 5.5 }
}

/** 允许按项目过滤的报名状态（枚举与 race_categories 的 CHECK 一致） */
export const REGISTRATION_STATUSES = [
  'not_started',
  'open',
  'closed',
  'draw_pending',
  'completed'
]

export class EventRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'events' })
  }

  /**
   * 新增赛事。
   * @param {object} data 赛事字段
   * @returns {Promise<object>} 创建后的赛事
   */
  async createEvent(data) {
    return this.insert(data)
  }

  /**
   * 查询未删除的赛事，不存在时返回 null。
   * @param {string} id 赛事 ID
   * @returns {Promise<object|null>} 赛事
   */
  async findActiveEvent(id) {
    return this.findActiveById(id)
  }

  /**
   * 查询赛事，不存在时抛出 DB_NOT_FOUND。
   * @param {string} id 赛事 ID
   * @returns {Promise<object>} 赛事
   */
  async requireEvent(id) {
    return this.findByIdOrFail(id)
  }

  /**
   * 按条件查询赛事列表。
   * @param {object} [filters]
   * @param {string} [filters.city] 城市
   * @param {string} [filters.province] 省份
   * @param {string} [filters.startDateFrom] 开始日期（含），YYYY-MM-DD
   * @param {string} [filters.startDateTo] 开始日期（含），YYYY-MM-DD
   * @param {string} [filters.eventStatus] 赛事状态
   * @param {string} [filters.verificationStatus] 核实状态
   * @param {string} [filters.keyword] 名称关键字
   * @param {number} [filters.limit] 限制条数
   * @param {number} [filters.offset] 跳过条数
   * @param {boolean} [filters.includeDeleted] 是否包含已删除赛事
   * @returns {Promise<Array<object>>} 赛事列表（按开始日期升序，空日期在后）
   */
  async listEvents({
    city,
    province,
    startDateFrom,
    startDateTo,
    eventStatus,
    verificationStatus,
    keyword,
    limit,
    offset,
    includeDeleted = false
  } = {}) {
    const where = {}
    if (city !== undefined) {
      where.city = city
    }
    if (province !== undefined) {
      where.province = province
    }
    if (startDateFrom !== undefined && startDateTo !== undefined) {
      where.start_date = { op: 'between', value: [startDateFrom, startDateTo] }
    } else if (startDateFrom !== undefined) {
      where.start_date = { op: 'gte', value: startDateFrom }
    } else if (startDateTo !== undefined) {
      where.start_date = { op: 'lte', value: startDateTo }
    }
    if (eventStatus !== undefined) {
      where.event_status = eventStatus
    }
    if (verificationStatus !== undefined) {
      where.verification_status = verificationStatus
    }
    if (keyword !== undefined) {
      where.name = { op: 'like', value: `%${keyword}%` }
    }

    // 日期上下界、其它筛选、排序与分页全部交给 SQLite：
    // 先由数据库完成完整条件筛选（含日期 BETWEEN），再按 LIMIT / OFFSET 取页，
    // 不在 JavaScript 里对已取出的结果二次过滤或切片，避免「先分页后过滤」。
    return this.findAll({
      where,
      orderBy: [
        ['start_date', 'ASC'],
        ['created_at', 'ASC']
      ],
      limit,
      offset,
      includeDeleted
    })
  }

  /**
   * 赛事中心综合查询：关键词 + 省份/城市 + 日期范围 + 项目距离 + 项目报名状态。
   *
   * 项目相关条件通过 EXISTS 子查询关联 race_categories（不按赛事名称猜项目），
   * 所有条件、排序与分页都在同一条 SQL 内完成，避免「先分页后过滤」。
   *
   * @param {object} [filters]
   * @param {string} [filters.keyword] 赛事名称关键字
   * @param {string} [filters.province] 省份
   * @param {string} [filters.city] 城市
   * @param {string} [filters.startDateFrom] 比赛日期下界（含）
   * @param {string} [filters.startDateTo] 比赛日期上界（含）
   * @param {'marathon'|'half_marathon'|'ten_k'|'five_k'|'other'} [filters.distanceRange] 项目距离
   * @param {string} [filters.registrationStatus] 项目报名状态
   * @param {string} [filters.eventStatus] 赛事状态
   * @param {string} [filters.verificationStatus] 核实状态
   * @param {number} [filters.limit] 限制条数
   * @param {number} [filters.offset] 跳过条数
   * @param {boolean} [filters.includeDeleted] 是否包含已删除赛事
   * @returns {Promise<Array<object>>} 赛事列表（按比赛日期升序，同日按创建时间、ID 稳定排序）
   */
  async searchEvents(filters = {}) {
    const { whereSql, params } = this._buildSearchClause(filters)
    const pagination = this._buildPagination(filters.limit, filters.offset)
    const sql = [
      'SELECT e.* FROM "events" e',
      whereSql,
      'ORDER BY e."start_date" ASC, e."created_at" ASC, e."id" ASC',
      pagination
    ]
      .filter((part) => part && part.length > 0)
      .join(' ')

    return this.db.all(sql, params)
  }

  /**
   * 与 searchEvents 条件一致的总数查询（用于「共 N 场」与是否还有下一页）。
   * @param {object} [filters] 同 searchEvents（limit/offset 会被忽略）
   * @returns {Promise<number>} 总条数
   */
  async countSearchEvents(filters = {}) {
    const { whereSql, params } = this._buildSearchClause(filters)
    const sql = ['SELECT COUNT(*) AS total FROM "events" e', whereSql]
      .filter((part) => part && part.length > 0)
      .join(' ')
    const row = await this.db.get(sql, params)
    return row && row.total ? Number(row.total) : 0
  }

  /**
   * 组装 searchEvents / countSearchEvents 的 WHERE 子句。
   * @param {object} filters 查询条件
   * @returns {{whereSql: string, params: Array<*>, }}
   */
  _buildSearchClause(filters = {}) {
    const {
      keyword,
      province,
      city,
      startDateFrom,
      startDateTo,
      distanceRange,
      registrationStatus,
      eventStatus,
      verificationStatus,
      includeDeleted = false
    } = filters

    const conditions = []
    const params = []

    if (!includeDeleted) {
      conditions.push('e."deleted_at" IS NULL')
    }
    if (province !== undefined && province !== null) {
      conditions.push('e."province" = ?')
      params.push(province)
    }
    if (city !== undefined && city !== null) {
      conditions.push('e."city" = ?')
      params.push(city)
    }
    if (startDateFrom !== undefined && startDateFrom !== null) {
      conditions.push('e."start_date" >= ?')
      params.push(startDateFrom)
    }
    if (startDateTo !== undefined && startDateTo !== null) {
      conditions.push('e."start_date" <= ?')
      params.push(startDateTo)
    }
    if (eventStatus !== undefined && eventStatus !== null) {
      conditions.push('e."event_status" = ?')
      params.push(eventStatus)
    }
    if (verificationStatus !== undefined && verificationStatus !== null) {
      conditions.push('e."verification_status" = ?')
      params.push(verificationStatus)
    }
    if (keyword !== undefined && keyword !== null) {
      const trimmed = String(keyword).trim()
      if (trimmed.length > 0) {
        conditions.push('e."name" LIKE ?')
        params.push(`%${trimmed}%`)
      }
    }

    const categoryCondition = this._buildCategoryCondition(distanceRange, registrationStatus, params)
    if (categoryCondition) {
      conditions.push(categoryCondition)
    }

    return {
      whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
      params
    }
  }

  /**
   * 组装项目相关条件（距离区间 / 报名状态），条件都通过 EXISTS 关联 race_categories。
   * @param {string} [distanceRange] 距离档位，'other' 表示四档之外
   * @param {string} [registrationStatus] 项目报名状态
   * @param {Array<*>} params 参数收集数组（会被就地追加）
   * @returns {string} SQL 片段，无条件时返回空串
   */
  _buildCategoryCondition(distanceRange, registrationStatus, params) {
    const parts = []

    if (distanceRange !== undefined && distanceRange !== null && distanceRange !== 'all') {
      if (distanceRange === 'other') {
        const ranges = Object.values(DISTANCE_RANGES)
        const matched = ranges
          .map(() => '(c."distance_km" >= ? AND c."distance_km" < ?)')
          .join(' OR ')
        parts.push(
          `EXISTS (SELECT 1 FROM "race_categories" c WHERE c."event_id" = e."id" AND NOT (${matched}))`
        )
        for (const range of ranges) {
          params.push(range.min, range.max)
        }
      } else {
        const range = DISTANCE_RANGES[distanceRange]
        if (!range) {
          throw new DatabaseValidationError(`未知的距离筛选：${distanceRange}`, {
            field: 'distanceRange'
          })
        }
        parts.push(
          'EXISTS (SELECT 1 FROM "race_categories" c WHERE c."event_id" = e."id" AND c."distance_km" >= ? AND c."distance_km" < ?)'
        )
        params.push(range.min, range.max)
      }
    }

    if (registrationStatus !== undefined && registrationStatus !== null) {
      if (!REGISTRATION_STATUSES.includes(registrationStatus)) {
        throw new DatabaseValidationError(`未知的报名状态：${registrationStatus}`, {
          field: 'registrationStatus'
        })
      }
      parts.push(
        'EXISTS (SELECT 1 FROM "race_categories" c WHERE c."event_id" = e."id" AND c."registration_status" = ?)'
      )
      params.push(registrationStatus)
    }

    return parts.length > 0 ? `(${parts.join(' AND ')})` : ''
  }

  /**
   * 组装分页子句（数值已校验，不参与参数绑定）。
   * @param {number} [limit] 限制条数
   * @param {number} [offset] 跳过条数
   * @returns {string} SQL 片段
   */
  _buildPagination(limit, offset) {
    const clauses = []

    if (limit !== undefined && limit !== null) {
      if (!Number.isInteger(limit) || limit < 0 || limit > 1000) {
        throw new DatabaseValidationError('limit 必须是 0 到 1000 之间的整数', { field: 'limit' })
      }
      clauses.push(`LIMIT ${limit}`)
    }

    if (offset !== undefined && offset !== null) {
      if (!Number.isInteger(offset) || offset < 0) {
        throw new DatabaseValidationError('offset 必须是非负整数', { field: 'offset' })
      }
      if (clauses.length === 0) {
        clauses.push('LIMIT -1')
      }
      clauses.push(`OFFSET ${offset}`)
    }

    return clauses.join(' ')
  }

  /**
   * 查询数据库中真实存在的城市列表（用于筛选选项，避免出现查不到结果的城市）。
   * @param {object} [options]
   * @param {string} [options.province] 限定省份
   * @returns {Promise<Array<string>>} 城市名（按名称升序）
   */
  async listCities({ province } = {}) {
    const params = []
    const conditions = [
      'e."deleted_at" IS NULL',
      'e."city" IS NOT NULL',
      'TRIM(e."city") <> \'\''
    ]
    if (province !== undefined && province !== null) {
      conditions.push('e."province" = ?')
      params.push(province)
    }
    const rows = await this.db.all(
      `SELECT DISTINCT e."city" AS city FROM "events" e WHERE ${conditions.join(' AND ')} ORDER BY e."city" ASC`,
      params
    )
    return rows.map((row) => row.city)
  }

  /**
   * 按名称搜索赛事（包含已删除的赛事需显式指定）。
   * @param {string} keyword 关键字
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @param {boolean} [options.includeDeleted] 是否包含已删除赛事
   * @returns {Promise<Array<object>>} 赛事列表
   */
  async searchByName(keyword, { limit, includeDeleted = false } = {}) {
    if (typeof keyword !== 'string' || keyword.trim().length === 0) {
      return []
    }
    return this.findAll({
      where: { name: { op: 'like', value: `%${keyword.trim()}%` } },
      orderBy: [['start_date', 'ASC']],
      limit,
      includeDeleted
    })
  }

  /**
   * 按城市查询赛事。
   * @param {string} city 城市
   * @param {object} [options] 透传给 listEvents
   * @returns {Promise<Array<object>>} 赛事列表
   */
  async findByCity(city, options = {}) {
    return this.listEvents({ ...options, city })
  }

  /**
   * 按日期范围查询赛事（含两端）。
   * @param {string} from 开始日期 YYYY-MM-DD
   * @param {string} to 结束日期 YYYY-MM-DD
   * @param {object} [options] 透传给 listEvents
   * @returns {Promise<Array<object>>} 赛事列表
   */
  async findByDateRange(from, to, options = {}) {
    return this.listEvents({ ...options, startDateFrom: from, startDateTo: to })
  }

  /**
   * 按赛事状态查询。
   * @param {string} status 赛事状态
   * @param {object} [options] 透传给 listEvents
   * @returns {Promise<Array<object>>} 赛事列表
   */
  async findByStatus(status, options = {}) {
    return this.listEvents({ ...options, eventStatus: status })
  }

  /**
   * 按核实状态查询。
   * @param {string} status 核实状态
   * @param {object} [options] 透传给 listEvents
   * @returns {Promise<Array<object>>} 赛事列表
   */
  async findByVerificationStatus(status, options = {}) {
    return this.listEvents({ ...options, verificationStatus: status })
  }

  /**
   * 更新赛事资料（不允许修改主键与时间戳）。
   * @param {string} id 赛事 ID
   * @param {object} changes 变更字段
   * @returns {Promise<object>} 更新后的赛事
   */
  async updateEvent(id, changes) {
    return this.update(id, changes)
  }

  /**
   * 软删除赛事。
   * @param {string} id 赛事 ID
   * @returns {Promise<object>} 删除后的赛事
   */
  async softDeleteEvent(id) {
    return this.softDelete(id)
  }

  /**
   * 恢复赛事。
   * @param {string} id 赛事 ID
   * @returns {Promise<object>} 恢复后的赛事
   */
  async restoreEvent(id) {
    return this.restore(id)
  }

  /**
   * 查询已删除赛事。
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @returns {Promise<Array<object>>} 已删除赛事
   */
  async findDeletedEvents(options = {}) {
    return this.findDeleted(options)
  }
}

export default EventRepository
