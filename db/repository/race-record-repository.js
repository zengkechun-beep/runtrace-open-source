/**
 * RaceRecordRepository：个人完赛记录（本阶段最重要的 Repository 之一）。
 *
 * 关键规则：
 * 1. 成绩时间统一用整数秒保存（finish / net / gun）。
 * 2. 每次成功修改成绩，都要在同一事务内写入 race_record_history
 *    （修改前完整数据 + 修改后完整数据）。历史写入失败 → 成绩更新回滚。
 * 3. 删除采用软删除（deleted_at），软删除不会删除历史、证书、奖牌。
 * 4. race_records.event_id / category_id 在赛事或项目被删除时由外键置 NULL，
 *    记录本身保留（event_name / province / city 是快照）。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'
import { RaceRecordHistoryRepository } from './race-record-history-repository.js'

const ACTIVE = '"deleted_at" IS NULL'

/**
 * 省份解析表达式：优先成绩快照，快照为空且 event_id 仍有效时回落到赛事省份。
 * 赛事已删除 / event_id 为空时结果为 NULL（不猜测地区）。
 */
const PROVINCE_EXPRESSION =
  'COALESCE(NULLIF(TRIM("province"), \'\'), ' +
  '(SELECT "e"."province" FROM "events" "e" WHERE "e"."id" = "race_records"."event_id"))'

/** 城市解析表达式：规则同省份。 */
const CITY_EXPRESSION =
  'COALESCE(NULLIF(TRIM("city"), \'\'), ' +
  '(SELECT "e"."city" FROM "events" "e" WHERE "e"."id" = "race_records"."event_id"))'

/** 全马距离区间（公里，左闭右开） */
const MARATHON_RANGE = Object.freeze({ min: 42, max: 43 })
/** 半马距离区间（公里，左闭右开） */
const HALF_RANGE = Object.freeze({ min: 21, max: 22 })

export class RaceRecordRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   * @param {object} [options.historyRepository] 历史记录 Repository（默认自行创建）
   */
  constructor({ db, historyRepository = null }) {
    super({ db, table: 'race_records' })
    this.history = historyRepository || new RaceRecordHistoryRepository({ db })
  }

  /**
   * 新增完赛记录。
   *
   * 允许 event_id / category_id 为空（手动添加、赛事库里没有对应赛事）。
   * 两者同时存在时，项目必须属于该赛事。
   *
   * @param {object} data 成绩字段
   * @returns {Promise<object>} 创建后的成绩
   */
  async createRecord(data) {
    await this._assertCategoryMatchesEvent(data && data.event_id, data && data.category_id)
    return this.insert(data)
  }

  /**
   * 查询未删除的成绩，不存在或已删除时抛 DB_NOT_FOUND。
   * @param {string} id 成绩 ID
   * @returns {Promise<object>} 成绩
   */
  async requireRecord(id) {
    const row = await this.findActiveById(id)
    if (!row) {
      throw new DatabaseValidationError(`成绩不存在或已删除：${String(id)}`, {
        field: 'id',
        code: ERROR_CODES.NOT_FOUND
      })
    }
    return row
  }

  /**
   * 查询成绩列表。
   * @param {object} [filters]
   * @param {string} [filters.eventId] 赛事 ID
   * @param {string|number} [filters.year] 年份（YYYY）
   * @param {string} [filters.city] 城市
   * @param {string} [filters.projectName] 项目名
   * @param {number} [filters.limit] 限制条数
   * @param {number} [filters.offset] 跳过条数
   * @param {boolean} [filters.includeDeleted] 是否包含已删除成绩
   * @returns {Promise<Array<object>>} 成绩列表（按比赛日期降序）
   */
  async listRecords({
    eventId,
    year,
    city,
    province,
    provinceIn,
    cityIn,
    projectName,
    limit,
    offset,
    includeDeleted = false
  } = {}) {
    // 地区筛选（省份 / 城市）必须支持「快照为空时回落到关联赛事」与「同一地区多种写法」，
    // 因此统一走 _findWithRegionFilters：WHERE、ORDER BY、LIMIT/OFFSET 都在同一条 SQL 内。
    if (province !== undefined || provinceIn !== undefined || cityIn !== undefined) {
      return this._findWithRegionFilters({
        year,
        eventId,
        province,
        provinceIn,
        city,
        cityIn,
        projectName,
        limit,
        offset,
        includeDeleted,
        orderBy: [
          ['race_date', 'DESC'],
          ['created_at', 'DESC']
        ]
      })
    }
    if (year === undefined) {
      const where = {}
      if (eventId !== undefined) {
        where.event_id = eventId
      }
      if (city !== undefined) {
        where.city = city
      }
      if (projectName !== undefined) {
        where.project_name = projectName
      }
      return this.findAll({
        where,
        orderBy: [
          ['race_date', 'DESC'],
          ['created_at', 'DESC']
        ],
        limit,
        offset,
        includeDeleted
      })
    }
    // 有年份时不能只按年份查询，否则 city / projectName / eventId 会被静默忽略。
    // 统一走 _findByYearWithFilters：年份、城市、项目、赛事全部在 SQL 的 WHERE 中完成，
    // 排序与 LIMIT / OFFSET 也在同一条 SQL 内、位于筛选之后。
    return this._findByYearWithFilters({
      year,
      eventId,
      city,
      projectName,
      limit,
      offset,
      includeDeleted,
      orderBy: [
        ['race_date', 'DESC'],
        ['created_at', 'DESC']
      ]
    })
  }

  /**
   * 按地区（省份 / 城市）+ 可选条件查询成绩（内部方法）。
   *
   * 地区条件使用 `COALESCE(成绩快照, 关联赛事字段)`：
   * 成绩快照为空且 event_id 仍有效时，回落到 events 表读取省份 / 城市；
   * 赛事已被物理删除或 event_id 为空时，回落值为 NULL（不猜测）。
   * 同一地区的多种写法由调用方传入别名数组（provinceIn / cityIn），
   * 全部通过 ? 占位符绑定。
   *
   * @param {object} options
   * @param {string|number} [options.year] 年份（YYYY）
   * @param {string} [options.eventId] 赛事 ID
   * @param {string} [options.province] 省份（精确匹配快照列）
   * @param {string[]} [options.provinceIn] 省份别名列表
   * @param {string} [options.city] 城市（精确匹配快照列）
   * @param {string[]} [options.cityIn] 城市别名列表
   * @param {string} [options.projectName] 项目名
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩
   * @param {Array<[string, ('ASC'|'DESC')]>} [options.orderBy] 排序
   * @returns {Promise<Array<object>>} 成绩列表
   */
  async _findWithRegionFilters({
    year,
    eventId,
    province,
    provinceIn,
    city,
    cityIn,
    projectName,
    limit,
    offset,
    includeDeleted = false,
    orderBy = []
  } = {}) {
    const filters = []
    const params = []

    if (year !== undefined) {
      const value = String(year)
      if (!/^\d{4}$/.test(value)) {
        throw new DatabaseValidationError('年份必须是 4 位数字', { field: 'year' })
      }
      filters.push('substr("race_date", 1, 4) = ?')
      params.push(value)
    }

    // 列名为本 Repository 内的固定常量，不来自调用方输入；值一律通过 ? 绑定。
    const appendEquals = (column, input) => {
      if (input === undefined) {
        return
      }
      if (input === null) {
        filters.push(`"${column}" IS NULL`)
        return
      }
      filters.push(`"${column}" = ?`)
      params.push(this._convertValue(column, this.fields.columns[column], input))
    }
    appendEquals('event_id', eventId)
    appendEquals('project_name', projectName)

    const appendRegionAliases = (column, aliases) => {
      if (!Array.isArray(aliases) || aliases.length === 0) {
        return
      }
      const values = aliases.map((alias) => this._convertValue(column, this.fields.columns[column], alias))
      const holders = values.map(() => '?').join(', ')
      const resolved = `COALESCE(NULLIF(TRIM("${column}"), ''), (SELECT "e"."${column}" FROM "events" "e" WHERE "e"."id" = "race_records"."event_id"))`
      filters.push(`${resolved} IN (${holders})`)
      params.push(...values)
    }

    // province / city 的精确匹配也走别名通道，避免「精确匹配绕过了快照回落」。
    appendRegionAliases('province', province === undefined ? provinceIn : [province, ...(provinceIn || [])])
    appendRegionAliases('city', city === undefined ? cityIn : [city, ...(cityIn || [])])

    if (!includeDeleted) {
      filters.push(ACTIVE)
    }

    const whereSql = filters.length > 0 ? filters.join(' AND ') : '1 = 1'
    let sql = `SELECT * FROM "race_records" WHERE ${whereSql}${this._buildOrderBy(orderBy)}`

    if (limit !== undefined || offset !== undefined) {
      const safeLimit = this._validatePagination(limit, 'limit', 1000)
      const safeOffset = this._validatePagination(offset, 'offset', Number.MAX_SAFE_INTEGER)
      sql += ` LIMIT ${safeLimit === undefined ? -1 : safeLimit} OFFSET ${safeOffset || 0}`
    }

    return this._selectAll(sql, params)
  }

  /**
   * 省份聚合（只读）。
   *
   * 统计口径：只统计未删除成绩；省份取「成绩快照，快照为空时回落到关联赛事」；
   * 无法识别省份（NULL / 空字符串）的记录不进入结果，由调用方按总数差值计算未归类。
   *
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩（默认 false）
   * @returns {Promise<Array<{province: string, count: number, latest_race_date: string|null}>>}
   */
  async countByProvince({ includeDeleted = false } = {}) {
    const resolved = PROVINCE_EXPRESSION
    const where = [includeDeleted ? '1 = 1' : ACTIVE, `${resolved} IS NOT NULL`, `TRIM(${resolved}) <> ''`]
    const sql =
      `SELECT ${resolved} AS "province", COUNT(*) AS "count", MAX("race_date") AS "latest_race_date" ` +
      `FROM "race_records" WHERE ${where.join(' AND ')} GROUP BY ${resolved} ` +
      `ORDER BY "count" DESC, "province" ASC`
    return this._selectAll(sql, [])
  }

  /**
   * 城市聚合（只读）。
   *
   * @param {object} [options]
   * @param {string[]} [options.provinceIn] 限定省份别名列表（不传则统计全部城市）
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩（默认 false）
   * @returns {Promise<Array<{city: string, province: string|null, count: number, latest_race_date: string|null}>>}
   */
  async countByCity({ provinceIn, includeDeleted = false } = {}) {
    const cityExpr = CITY_EXPRESSION
    const provinceExpr = PROVINCE_EXPRESSION
    const where = [includeDeleted ? '1 = 1' : ACTIVE, `${cityExpr} IS NOT NULL`, `TRIM(${cityExpr}) <> ''`]
    const params = []
    if (Array.isArray(provinceIn) && provinceIn.length > 0) {
      where.push(`${provinceExpr} IN (${provinceIn.map(() => '?').join(', ')})`)
      params.push(...provinceIn)
    }
    const sql =
      `SELECT ${cityExpr} AS "city", ${provinceExpr} AS "province", COUNT(*) AS "count", ` +
      `MAX("race_date") AS "latest_race_date" FROM "race_records" WHERE ${where.join(' AND ')} ` +
      `GROUP BY ${cityExpr}, ${provinceExpr} ORDER BY "count" DESC, "city" ASC`
    return this._selectAll(sql, params)
  }

  /**
   * 按赛事查询成绩。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩
   * @returns {Promise<Array<object>>} 成绩列表
   */
  async findByEvent(eventId, { includeDeleted = false } = {}) {
    return this.findAll({
      where: { event_id: eventId },
      orderBy: [['race_date', 'DESC']],
      includeDeleted
    })
  }

  /**
   * 按年份查询成绩。
   * @param {string|number} year 年份
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩
   * @returns {Promise<Array<object>>} 成绩列表
   */
  async findByYear(year, { limit, offset, includeDeleted = false } = {}) {
    return this._findByYearWithFilters({
      year,
      limit,
      offset,
      includeDeleted,
      orderBy: [['race_date', 'DESC']]
    })
  }

  /**
   * 按年份 + 可选组合条件查询成绩（内部方法）。
   *
   * 年份用 `substr("race_date", 1, 4) = ?` 匹配，城市 / 项目 / 赛事用等值条件，
   * 全部拼在同一条 SQL 的 WHERE 中；ORDER BY、LIMIT、OFFSET 位于筛选之后，
   * 因此不会出现「先取一页、再在 JavaScript 里按条件过滤」的情况。
   *
   * @param {object} options
   * @param {string|number} options.year 年份（YYYY）
   * @param {string} [options.eventId] 赛事 ID
   * @param {string|null} [options.city] 城市
   * @param {string|null} [options.projectName] 项目名
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩
   * @param {Array<[string, ('ASC'|'DESC')]>} [options.orderBy] 排序
   * @returns {Promise<Array<object>>} 成绩列表
   */
  async _findByYearWithFilters({
    year,
    eventId,
    city,
    projectName,
    limit,
    offset,
    includeDeleted = false,
    orderBy = []
  } = {}) {
    const value = String(year)
    if (!/^\d{4}$/.test(value)) {
      throw new DatabaseValidationError('年份必须是 4 位数字', { field: 'year' })
    }

    const filters = ['substr("race_date", 1, 4) = ?']
    const params = [value]

    // 列名为本 Repository 内的固定常量，不来自调用方输入，不存在拼接风险；
    // 值一律通过 ? 占位符绑定，并复用 BaseRepository 的列校验与类型转换。
    const appendEquals = (column, input) => {
      if (input === undefined) {
        return
      }
      if (input === null) {
        filters.push(`"${column}" IS NULL`)
        return
      }
      filters.push(`"${column}" = ?`)
      params.push(this._convertValue(column, this.fields.columns[column], input))
    }
    appendEquals('event_id', eventId)
    appendEquals('city', city)
    appendEquals('project_name', projectName)

    if (!includeDeleted) {
      filters.push(ACTIVE)
    }

    let sql = `SELECT * FROM "race_records" WHERE ${filters.join(' AND ')}${this._buildOrderBy(orderBy)}`

    if (limit !== undefined || offset !== undefined) {
      const safeLimit = this._validatePagination(limit, 'limit', 1000)
      const safeOffset = this._validatePagination(offset, 'offset', Number.MAX_SAFE_INTEGER)
      sql += ` LIMIT ${safeLimit === undefined ? -1 : safeLimit} OFFSET ${safeOffset || 0}`
    }

    return this._selectAll(sql, params)
  }

  /**
   * 按城市查询成绩。
   * @param {string} city 城市
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩
   * @returns {Promise<Array<object>>} 成绩列表
   */
  async findByCity(city, { includeDeleted = false } = {}) {
    return this.findAll({
      where: { city },
      orderBy: [['race_date', 'DESC']],
      includeDeleted
    })
  }

  /**
   * 按项目查询成绩。
   * @param {string} projectName 项目名
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含已删除成绩
   * @returns {Promise<Array<object>>} 成绩列表
   */
  async findByProject(projectName, { includeDeleted = false } = {}) {
    return this.findAll({
      where: { project_name: projectName },
      orderBy: [['race_date', 'DESC']],
      includeDeleted
    })
  }

  /**
   * 查询最佳全马成绩（按枪声/完赛秒数中较小的 finish_time_seconds 升序）。
   * @returns {Promise<object|null>} 最佳成绩
   */
  async findBestMarathon() {
    return this._findBestInRange(MARATHON_RANGE)
  }

  /**
   * 查询最佳半马成绩。
   * @returns {Promise<object|null>} 最佳成绩
   */
  async findBestHalfMarathon() {
    return this._findBestInRange(HALF_RANGE)
  }

  /**
   * 查询某个距离区间内的最佳成绩。
   * @param {{min: number, max: number}} range 距离区间（左闭右开）
   * @returns {Promise<object|null>} 最佳成绩
   */
  async _findBestInRange(range) {
    const sql = `SELECT * FROM "race_records"
      WHERE ${ACTIVE}
        AND "finish_time_seconds" IS NOT NULL
        AND "distance_km" >= ? AND "distance_km" < ?
      ORDER BY "finish_time_seconds" ASC, "race_date" ASC
      LIMIT 1`
    return this._selectOne(sql, [range.min, range.max])
  }

  /**
   * 统计某个距离区间内的完赛次数（未删除）。
   *
   * 用区间而不是等值比较：42.195 / 42.2 / 42.20 都能正确归入全马，
   * 21.0975 / 21.1 都能正确归入半马，不受小数精度影响。
   *
   * @param {{min: number, max: number}} range 距离区间（左闭右开）
   * @returns {Promise<number>} 次数
   */
  async countByDistanceRange(range) {
    const row = await this._selectOne(
      `SELECT COUNT(*) AS total FROM "race_records"
        WHERE ${ACTIVE} AND "distance_km" >= ? AND "distance_km" < ?`,
      [range.min, range.max]
    )
    return row ? Number(row.total) : 0
  }

  /**
   * 全马完赛次数。
   * @returns {Promise<number>} 次数
   */
  async countMarathon() {
    return this.countByDistanceRange(MARATHON_RANGE)
  }

  /**
   * 半马完赛次数。
   * @returns {Promise<number>} 次数
   */
  async countHalfMarathon() {
    return this.countByDistanceRange(HALF_RANGE)
  }

  /**
   * 某个年份的完赛次数（未删除）。
   * @param {string|number} year 年份（YYYY）
   * @returns {Promise<number>} 次数
   */
  async countRunsInYear(year) {
    const value = this._validateYear(year)
    const row = await this._selectOne(
      `SELECT COUNT(*) AS total FROM "race_records"
        WHERE ${ACTIVE} AND substr("race_date", 1, 4) = ?`,
      [value]
    )
    return row ? Number(row.total) : 0
  }

  /**
   * 某个年份的累计距离（公里，未删除）。
   * @param {string|number} year 年份（YYYY）
   * @returns {Promise<number>} 总距离
   */
  async totalDistanceInYear(year) {
    const value = this._validateYear(year)
    const row = await this._selectOne(
      `SELECT COALESCE(SUM("distance_km"), 0) AS total FROM "race_records"
        WHERE ${ACTIVE} AND substr("race_date", 1, 4) = ?`,
      [value]
    )
    return row ? Number(row.total) : 0
  }

  /**
   * 校验年份参数。
   * @param {*} year 年份
   * @returns {string} 4 位年份字符串
   */
  _validateYear(year) {
    const value = String(year)
    if (!/^\d{4}$/.test(value)) {
      throw new DatabaseValidationError('年份必须是 4 位数字', { field: 'year' })
    }
    return value
  }

  /**
   * 累计参赛次数（未删除的成绩数）。
   * @returns {Promise<number>} 次数
   */
  async countRuns() {
    return this.count({})
  }

  /**
   * 累计跑步距离（公里）。
   * @returns {Promise<number>} 总距离
   */
  async totalDistance() {
    const row = await this._selectOne(
      `SELECT COALESCE(SUM("distance_km"), 0) AS total FROM "race_records" WHERE ${ACTIVE}`
    )
    return row ? Number(row.total) : 0
  }

  /**
   * 参赛城市数量（去重，忽略空城市）。
   * @returns {Promise<number>} 城市数量
   */
  async countCities() {
    const row = await this._selectOne(
      `SELECT COUNT(DISTINCT "city") AS total FROM "race_records"
        WHERE ${ACTIVE} AND "city" IS NOT NULL AND trim("city") <> ''`
    )
    return row ? Number(row.total) : 0
  }

  /**
   * 参赛年份列表（降序）。
   * @returns {Promise<Array<number>>} 年份
   */
  async listYears() {
    const rows = await this._selectAll(
      `SELECT DISTINCT substr("race_date", 1, 4) AS year FROM "race_records"
        WHERE ${ACTIVE} ORDER BY year DESC`
    )
    return rows.map((row) => Number(row.year))
  }

  /**
   * 修改成绩。
   *
   * 在同一个事务中：
   * 1. 读取修改前的完整数据；
   * 2. 更新成绩；
   * 3. 写入修改历史（old_data / new_data）；
   * 4. 任一步失败整体回滚。
   *
   * @param {string} id 成绩 ID
   * @param {object} changes 变更字段
   * @returns {Promise<object>} 更新后的成绩
   */
  async updateRecord(id, changes) {
    const key = this._validatePrimaryKey(id)

    return this.db.transaction(async () => {
      const before = await this.findActiveById(key)
      if (!before) {
        throw new DatabaseValidationError(`成绩不存在或已删除：${String(id)}`, {
          field: 'id',
          code: ERROR_CODES.NOT_FOUND
        })
      }

      const updated = await this.update(key, changes)
      await this.history.insert({
        record_id: key,
        old_data: before,
        new_data: updated
      })
      return updated
    })
  }

  /**
   * 软删除成绩（保留历史、证书、奖牌）。
   * @param {string} id 成绩 ID
   * @returns {Promise<object>} 删除后的成绩
   */
  async softDeleteRecord(id) {
    return this.softDelete(id)
  }

  /**
   * 恢复成绩。
   * @param {string} id 成绩 ID
   * @returns {Promise<object>} 恢复后的成绩
   */
  async restoreRecord(id) {
    return this.restore(id)
  }

  /**
   * 查询已删除成绩。
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @returns {Promise<Array<object>>} 已删除成绩
   */
  async findDeletedRecords(options = {}) {
    return this.findDeleted(options)
  }

  /**
   * 校验项目与赛事的归属关系。
   * @param {string|undefined|null} eventId 赛事 ID
   * @param {string|undefined|null} categoryId 项目 ID
   * @returns {Promise<void>}
   */
  async _assertCategoryMatchesEvent(eventId, categoryId) {
    if (!categoryId) {
      return
    }
    const category = await this.db.get(
      'SELECT "id", "event_id" FROM "race_categories" WHERE "id" = ? LIMIT 1',
      [categoryId]
    )
    if (!category) {
      throw new DatabaseValidationError(`比赛项目不存在：${categoryId}`, {
        field: 'category_id',
        code: ERROR_CODES.FOREIGN_KEY_CONSTRAINT
      })
    }
    if (eventId && category.event_id !== eventId) {
      throw new DatabaseValidationError('比赛项目不属于该赛事', {
        field: 'category_id',
        code: ERROR_CODES.FOREIGN_KEY_CONSTRAINT
      })
    }
  }
}

export default RaceRecordRepository
