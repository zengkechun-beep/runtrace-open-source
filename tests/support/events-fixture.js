/**
 * 第八阶段（赛事中心）测试场景。
 *
 * 与 Repository 测试不同，这里创建的数据库实例会从全局活动实例中注销，
 * 避免同一进程内其他测试文件的 closeDatabase() 把它关掉；关闭也走实例本身。
 */

import { clearActiveDatabase } from '../../db/connection-registry.js'
import { createRepositoryScene } from './repository-fixture.js'

/**
 * 创建一套与全局单例隔离的 Repository 场景。
 * @param {object} [options]
 * @param {string} [options.prefix] 临时目录前缀
 * @returns {Promise<object>} 场景对象
 */
export async function createEventsScene({ prefix = 'runtrace-events-' } = {}) {
  const scene = await createRepositoryScene({ prefix })
  clearActiveDatabase(scene.db)

  return {
    ...scene,
    /** 只关闭本场景自己的连接（不触碰全局活动实例） */
    async close() {
      await scene.db.close()
    }
  }
}

/**
 * 新建一场赛事并挂上若干比赛项目。
 *
 * @param {object} repositories Repository 集合
 * @param {object} event 赛事字段
 * @param {Array<object>} [categories] 比赛项目字段（不含 event_id）
 * @returns {Promise<{event: object, categories: Array<object>}>}
 */
export async function seedEventWithCategories(repositories, event, categories = []) {
  const created = await repositories.events.createEvent(event)
  const createdCategories = []
  for (const category of categories) {
    createdCategories.push(
      await repositories.raceCategories.createCategory({ ...category, event_id: created.id })
    )
  }
  return { event: created, categories: createdCategories }
}

/**
 * 广东赛事数据集（6 场赛事 / 9 个项目），用于列表、筛选、详情测试。
 *
 * 比赛日期分布：2025-03-02、2026-09-05、2026-10-01、2026-11-15、2026-11-22、2026-12-20。
 *
 * @param {object} repositories Repository 集合
 * @returns {Promise<object>} 以赛事键名索引的种子数据
 */
export async function seedGuangdongEvents(repositories) {
  const guangzhou = await seedEventWithCategories(
    repositories,
    {
      name: '2026 广州马拉松',
      province: '广东',
      city: '广州',
      venue: '天河体育中心',
      start_date: '2026-11-15',
      organizer: '广州市体育局',
      official_url: 'https://example.com/gz-official',
      registration_url: 'https://example.com/gz-registration',
      event_status: 'upcoming',
      verification_status: 'official_confirmed',
      source: 'manual',
      is_custom: 1
    },
    [
      {
        name: '全程马拉松',
        distance_km: 42.195,
        registration_fee: 200,
        participant_limit: 30000,
        registration_status: 'open'
      },
      {
        name: '半程马拉松',
        distance_km: 21.0975,
        registration_fee: 150,
        participant_limit: 15000,
        registration_status: 'closed'
      }
    ]
  )

  const shenzhen = await seedEventWithCategories(
    repositories,
    {
      name: '2026 深圳马拉松',
      province: '广东',
      city: '深圳',
      start_date: '2026-12-20',
      event_status: 'upcoming',
      verification_status: 'pending',
      source: 'manual',
      is_custom: 1
    },
    [
      {
        name: '半程马拉松',
        distance_km: 21.0975,
        registration_fee: 180,
        participant_limit: 20000,
        registration_status: 'not_started'
      },
      {
        name: '欢乐跑 3 公里',
        distance_km: 3,
        registration_status: 'draw_pending'
      }
    ]
  )

  const zhuhai = await seedEventWithCategories(
    repositories,
    {
      name: '2026 珠海 10 公里精英赛',
      province: '广东',
      city: '珠海',
      start_date: '2026-10-01',
      event_status: 'upcoming',
      verification_status: 'official_confirmed',
      source: 'manual',
      is_custom: 1
    },
    [
      {
        name: '10 公里',
        distance_km: 10,
        registration_fee: 80,
        participant_limit: 5000,
        registration_status: 'open'
      }
    ]
  )

  const foshan = await seedEventWithCategories(
    repositories,
    {
      name: '2026 佛山 5 公里欢乐跑',
      province: '广东',
      city: '佛山',
      start_date: '2026-09-05',
      event_status: 'upcoming',
      verification_status: 'pending',
      source: 'manual',
      is_custom: 1
    },
    [
      {
        name: '5 公里',
        distance_km: 5,
        registration_fee: 50,
        participant_limit: 3000,
        registration_status: 'closed'
      }
    ]
  )

  const dongguan = await seedEventWithCategories(
    repositories,
    {
      name: '2025 东莞马拉松',
      province: '广东',
      city: '东莞',
      start_date: '2025-03-02',
      event_status: 'completed',
      verification_status: 'possibly_outdated',
      source: 'manual',
      is_custom: 1
    },
    [
      {
        name: '全程马拉松',
        distance_km: 42.195,
        registration_status: 'closed'
      }
    ]
  )

  const zhongshan = await seedEventWithCategories(
    repositories,
    {
      name: '2026 中山半程马拉松',
      province: '广东',
      city: '中山',
      start_date: '2026-11-22',
      event_status: 'upcoming',
      verification_status: 'official_confirmed',
      source: 'manual',
      is_custom: 1
    },
    [
      {
        name: '半程马拉松',
        distance_km: 21.0975,
        registration_fee: 120,
        participant_limit: 8000,
        registration_status: 'open'
      },
      {
        name: '5 公里',
        distance_km: 5,
        registration_status: 'open'
      }
    ]
  )

  return {
    guangzhou,
    shenzhen,
    zhuhai,
    foshan,
    dongguan,
    zhongshan,
    all: [dongguan, foshan, zhuhai, guangzhou, zhongshan, shenzhen]
  }
}
