/**
 * 第八阶段：赛事详情、多项目展示、收藏、用户参赛状态与官方报名链接。
 *
 * 全部基于真实 SQLite 文件（NodeSqliteDriver），不使用 mock Repository。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { Database } from '../../db/database.js'
import { createRepositories } from '../../db/repository/index.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import {
  createEventsScene,
  seedEventWithCategories,
  seedGuangdongEvents
} from '../support/events-fixture.js'
import {
  PARTICIPATION_OPTIONS,
  loadEventDetail,
  resolveRegistrationUrl,
  setParticipationStatus,
  toggleFavorite
} from '../../services/events/event-service.js'

let scene
let seed
let minimal

before(async () => {
  scene = await createEventsScene()
  seed = await seedGuangdongEvents(scene.repos)

  // 一场「信息缺失」的赛事：没有地点、主办方、官网与报名链接，也没有项目
  minimal = await seedEventWithCategories(scene.repos, {
    name: '2026 广东某地路跑活动',
    province: '广东',
    city: '云浮',
    start_date: '2026-08-08',
    event_status: 'upcoming',
    verification_status: 'pending',
    source: 'manual',
    is_custom: 1
  })
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('赛事详情', () => {
  test('读取赛事详情与全部比赛项目', async () => {
    const detail = await loadEventDetail(scene.repos, seed.zhongshan.event.id)

    assert.equal(detail.name, '2026 中山半程马拉松')
    assert.equal(detail.city, '中山')
    assert.equal(detail.dateText, '2026-11-22')
    assert.equal(detail.verificationLabel, '官方确认')
    assert.equal(detail.sourceLabel, '用户手动添加')
    assert.equal(detail.categories.length, 2)
  })

  test('多项目赛事按距离倒序展示，字段完整且归属正确', async () => {
    const detail = await loadEventDetail(scene.repos, seed.zhongshan.event.id)
    const names = detail.categories.map((category) => category.name)

    assert.deepEqual(names, ['半程马拉松', '5 公里'])
    assert.equal(detail.categories[0].distanceText, '21.0975 km')
    assert.equal(detail.categories[0].feeText, '¥120')
    assert.equal(detail.categories[0].limitText, '8000 人')
    assert.equal(detail.categories[0].registrationStatusLabel, '报名中')
    assert.equal(detail.categories[0].userStatus, '')

    // 另一场赛事的项目不会串到这场赛事里
    const guangzhou = await loadEventDetail(scene.repos, seed.guangzhou.event.id)
    assert.deepEqual(
      guangzhou.categories.map((category) => category.name),
      ['全程马拉松', '半程马拉松']
    )
  })

  test('不存在的赛事返回明确错误', async () => {
    await assert.rejects(
      () => loadEventDetail(scene.repos, '00000000-0000-4000-8000-000000000000'),
      (error) => {
        assert.equal(error.code, 'DB_NOT_FOUND')
        return true
      }
    )
  })

  test('缺少可选信息时使用「暂无信息」而不是编造数据', async () => {
    const detail = await loadEventDetail(scene.repos, minimal.event.id)

    assert.equal(detail.venue, '')
    assert.equal(detail.organizer, '暂无信息')
    assert.equal(detail.officialUrl, '')
    assert.equal(detail.registrationUrl, '')
    assert.equal(detail.hasOfficialUrl, false)
    assert.equal(detail.hasRegistrationUrl, false)
    assert.equal(detail.registrationSummary, '暂无报名信息')
    assert.deepEqual(detail.categories, [])
    assert.deepEqual(detail.nearbyPlaces, [])
  })

  test('赛事详情区分起终点周边资料，不读取私人相册', async () => {
    const eventId = seed.guangzhou.event.id
    await scene.repos.events.updateEvent(eventId, {
      nearby_places: JSON.stringify([{
        kind: 'food', anchor: 'finish', name: '测试餐厅',
        source_url: 'https://example.org/restaurant', distance_m: 350
      }])
    })
    const detail = await loadEventDetail(scene.repos, eventId)
    assert.equal(detail.nearbyPlaces.length, 1)
    assert.equal(detail.nearbyPlaces[0].anchor, 'finish')
    assert.equal(detail.nearbyPlaces[0].kind, 'food')
  })

  test('交通和逛逛能从本地赛事资料进入详情，仍过滤无来源或损坏的条目', async () => {
    const eventId = seed.guangzhou.event.id
    const places = ['hotel', 'food', 'transport', 'sightseeing'].map((kind) => ({
      kind, anchor: 'start', name: `测试${kind}`, source_url: 'https://example.org/place'
    }))
    await scene.repos.events.updateEvent(eventId, {
      nearby_places: JSON.stringify([
        ...places, null,
        { ...places[0], source_url: 'javascript:alert(1)' },
        { ...places[0], name: '   ' },
        { ...places[0], anchor: 'unknown' }
      ])
    })
    const detail = await loadEventDetail(scene.repos, eventId)
    assert.deepEqual(detail.nearbyPlaces.map((place) => place.kind), ['hotel', 'food', 'transport', 'sightseeing'])
  })
})

describe('赛事收藏', () => {
  test('收藏赛事后详情与列表都显示已收藏', async () => {
    const target = seed.foshan.event.id
    const result = await toggleFavorite(scene.repos, target)
    const detail = await loadEventDetail(scene.repos, target)

    assert.equal(result.favorite, true)
    assert.equal(detail.isFavorite, true)
  })

  test('再次点击取消收藏', async () => {
    const target = seed.foshan.event.id
    const result = await toggleFavorite(scene.repos, target)
    const detail = await loadEventDetail(scene.repos, target)

    assert.equal(result.favorite, false)
    assert.equal(detail.isFavorite, false)
  })

  test('重复收藏不会产生重复数据', async () => {
    const target = seed.zhuhai.event.id

    await scene.repos.userEvents.favorite(target, { category_id: null })
    await scene.repos.userEvents.favorite(target, { category_id: null })

    const relations = await scene.repos.userEvents.findAll({ where: { event_id: target } })
    assert.equal(relations.length, 1)
    assert.equal(relations[0].user_status, 'favorite')
    assert.equal(relations[0].category_id, null)
  })
})

describe('用户参赛状态', () => {
  test('为指定项目设置参赛状态，与赛事报名状态分开保存', async () => {
    const eventId = seed.guangzhou.event.id
    const categoryId = seed.guangzhou.categories[0].id

    await setParticipationStatus(scene.repos, { eventId, categoryId, userStatus: 'registered' })

    const relations = await scene.repos.userEvents.findAll({ where: { event_id: eventId } })
    const relation = relations.find((row) => row.category_id === categoryId)

    assert.ok(relation)
    assert.equal(relation.user_status, 'registered')
    assert.ok(relation.registration_time, '已报名时写入报名时间')

    const detail = await loadEventDetail(scene.repos, eventId)
    const category = detail.categories.find((item) => item.id === categoryId)
    assert.equal(category.userStatus, 'registered')
    assert.equal(category.userStatusLabel, '已报名')
    // 赛事的报名状态不被用户状态覆盖
    assert.equal(category.registrationStatus, 'open')
  })

  test('修改参赛状态时更新同一行而不是新增', async () => {
    const eventId = seed.guangzhou.event.id
    const categoryId = seed.guangzhou.categories[0].id

    await setParticipationStatus(scene.repos, { eventId, categoryId, userStatus: 'selected' })

    const relations = await scene.repos.userEvents.findAll({ where: { event_id: eventId } })
    const matched = relations.filter((row) => row.category_id === categoryId)

    assert.equal(matched.length, 1)
    assert.equal(matched[0].user_status, 'selected')
  })

  test('收藏与参赛状态互不覆盖', async () => {
    const eventId = seed.dongguan.event.id
    const categoryId = seed.dongguan.categories[0].id

    await toggleFavorite(scene.repos, eventId)
    await setParticipationStatus(scene.repos, { eventId, categoryId, userStatus: 'completed' })

    let detail = await loadEventDetail(scene.repos, eventId)
    assert.equal(detail.isFavorite, true)
    assert.equal(detail.categories[0].userStatus, 'completed')

    await toggleFavorite(scene.repos, eventId)

    detail = await loadEventDetail(scene.repos, eventId)
    assert.equal(detail.isFavorite, false)
    assert.equal(detail.categories[0].userStatus, 'completed')
  })

  test('参赛状态必须指定比赛项目', async () => {
    await assert.rejects(
      () =>
        setParticipationStatus(scene.repos, {
          eventId: seed.shenzhen.event.id,
          categoryId: '',
          userStatus: 'registered'
        }),
      (error) => {
        assert.equal(error.code, 'DB_VALIDATION_FAILED')
        assert.match(error.message, /选择参赛项目/)
        return true
      }
    )
  })

  test('不支持的参赛状态被拒绝，且不会写入收藏值', async () => {
    await assert.rejects(
      () =>
        setParticipationStatus(scene.repos, {
          eventId: seed.shenzhen.event.id,
          categoryId: seed.shenzhen.categories[0].id,
          userStatus: 'favorite'
        }),
      (error) => {
        assert.equal(error.code, 'DB_VALIDATION_FAILED')
        return true
      }
    )

    const favorites = PARTICIPATION_OPTIONS.filter((option) => option.value === 'favorite')
    assert.equal(favorites.length, 0, '收藏不属于可选择的参赛状态')
  })

  test('关闭并重新打开数据库后收藏与参赛状态仍然存在', async () => {
    const eventId = seed.shenzhen.event.id
    const categoryId = seed.shenzhen.categories[0].id

    await toggleFavorite(scene.repos, eventId)
    await setParticipationStatus(scene.repos, { eventId, categoryId, userStatus: 'registered' })

    // 用新的连接重新打开同一个数据库文件，模拟 App 重启后重新读取
    const reopened = new Database({ driver: scene.createDriver(), config: scene.config })
    await reopened.open()
    try {
      const repositories = createRepositories({ db: reopened })
      const detail = await loadEventDetail(repositories, eventId)

      assert.equal(detail.isFavorite, true)
      assert.equal(detail.categories[0].userStatus, 'registered')
    } finally {
      await reopened.close()
    }
  })
})

describe('官方报名链接', () => {
  test('正确读取官方报名链接', async () => {
    const detail = await loadEventDetail(scene.repos, seed.guangzhou.event.id)

    assert.equal(detail.registrationUrl, 'https://example.com/gz-registration')
    assert.equal(detail.hasRegistrationUrl, true)
    assert.equal(resolveRegistrationUrl({ registration_url: detail.registrationUrl }), 'https://example.com/gz-registration')
  })

  test('链接为空或格式非法时不允许跳转', async () => {
    assert.equal(resolveRegistrationUrl({ registration_url: '' }), '')
    assert.equal(resolveRegistrationUrl({ registration_url: null }), '')
    assert.equal(resolveRegistrationUrl({ registration_url: '   ' }), '')
    assert.equal(resolveRegistrationUrl({ registration_url: 'gz-registration' }), '')
    assert.equal(resolveRegistrationUrl({}), '')

    const detail = await loadEventDetail(scene.repos, minimal.event.id)
    assert.equal(detail.registrationUrl, '')
    assert.equal(detail.hasRegistrationUrl, false)
  })
})
