/**
 * BaseRepository 测试（真实 SQLite 文件）。
 *
 * 覆盖：查询条件、分页与排序校验、插入校验、更新时间戳、软删除与恢复、
 * 错误码映射、SQL 注入不会改变数据结构。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedEvent, silentLogger } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-base-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('BaseRepository', () => {
  test('插入后可以按 ID 查询，count / exists 正确', async () => {
    const event = await seedEvent(repos, { name: '基础测试赛事' })
    const found = await repos.events.findById(event.id)
    assert.equal(found.id, event.id)
    assert.equal(found.name, '基础测试赛事')
    assert.equal(await repos.events.count({ city: '北京' }) >= 1, true)
    assert.equal(await repos.events.exists({ id: event.id }), true)
    assert.equal(await repos.events.exists({ id: '00000000-0000-4000-8000-000000000000' }), false)
  })

  test('查询不存在的记录返回 null，findByIdOrFail 抛出 DB_NOT_FOUND', async () => {
    assert.equal(await repos.events.findById('00000000-0000-4000-8000-000000000000'), null)
    await assert.rejects(
      () => repos.events.findByIdOrFail('00000000-0000-4000-8000-000000000000'),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_FOUND
    )
  })

  test('插入未知字段被拒绝', async () => {
    await assert.rejects(
      () => repos.events.insert({ name: 'X', city: 'Y', event_status: 'upcoming', verification_status: 'pending', evil_column: 1 }),
      (error) => error instanceof DatabaseValidationError && /不存在字段/.test(error.message)
    )
  })

  test('undefined 不被当作 null：插入时明确报错', async () => {
    await assert.rejects(
      () =>
        repos.events.insert({
          name: 'X',
          city: 'Y',
          province: undefined,
          event_status: 'upcoming',
          verification_status: 'pending'
        }),
      (error) => error instanceof DatabaseValidationError && /undefined/i.test(error.message)
    )
  })

  test('缺少必填字段被拒绝', async () => {
    await assert.rejects(
      () => repos.events.insert({ name: '没有城市' }),
      (error) => error instanceof DatabaseValidationError && /city/.test(error.message)
    )
  })

  test('更新时不允许修改主键与 created_at，updated_at 自动刷新', async () => {
    const event = await seedEvent(repos, { name: '时间戳赛事' })

    await assert.rejects(
      () => repos.events.update(event.id, { id: '11111111-1111-4111-8111-111111111111' }),
      (error) => error instanceof DatabaseValidationError && /主键/.test(error.message)
    )
    await assert.rejects(
      () => repos.events.update(event.id, { created_at: '2020-01-01T00:00:00.000Z' }),
      (error) => error instanceof DatabaseValidationError && /自动维护|不允许修改/.test(error.message)
    )

    const updated = await repos.events.update(event.id, { name: '改名后的赛事' })
    assert.equal(updated.name, '改名后的赛事')
    assert.equal(updated.created_at, event.created_at)
    assert.notEqual(updated.updated_at, event.updated_at)
  })

  test('空更新被拒绝', async () => {
    const event = await seedEvent(repos)
    await assert.rejects(
      () => repos.events.update(event.id, {}),
      (error) => error instanceof DatabaseValidationError && /没有可更新的字段/.test(error.message)
    )
  })

  test('软删除后默认查询不可见，includeDeleted 可见，findDeleted 可查', async () => {
    const event = await seedEvent(repos, { name: '待删除赛事' })
    await repos.events.softDeleteEvent(event.id)

    assert.equal(await repos.events.findActiveById(event.id), null)
    assert.equal(
      (await repos.events.findByIdOrFail(event.id)) !== null,
      true,
      'findByIdOrFail 可以看到软删除记录'
    )
    assert.equal((await repos.events.findAll({ where: { id: event.id } })).length, 0)
    assert.equal(
      (
        await repos.events.findAll({
          where: { id: event.id },
          includeDeleted: true
        })
      ).length,
      1
    )
    const deleted = await repos.events.findDeleted()
    assert.equal(deleted.some((row) => row.id === event.id), true)
  })

  test('软删除表调用 delete() 会被拒绝，重复删除抛 DB_NOT_FOUND', async () => {
    const event = await seedEvent(repos)
    await assert.rejects(
      () => repos.events.delete(event.id),
      (error) => error instanceof DatabaseValidationError && /软删除/.test(error.message)
    )
    await repos.events.softDeleteEvent(event.id)
    await assert.rejects(
      () => repos.events.softDeleteEvent(event.id),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_FOUND
    )
  })

  test('恢复软删除记录后重新可见', async () => {
    const event = await seedEvent(repos, { name: '可恢复赛事' })
    await repos.events.softDeleteEvent(event.id)
    const restored = await repos.events.restoreEvent(event.id)
    assert.equal(restored.deleted_at, null)
    assert.equal((await repos.events.findById(event.id)).id, event.id)
  })

  test('where 支持 IN 数组、IS NULL 与比较操作符', async () => {
    const a = await seedEvent(repos, { name: 'IN 赛事 A', city: '上海' })
    const b = await seedEvent(repos, { name: 'IN 赛事 B', city: '广州' })
    const rows = await repos.events.findAll({ where: { id: [a.id, b.id] } })
    assert.equal(rows.length, 2)

    const none = await repos.events.findAll({ where: { id: [] } })
    assert.equal(none.length, 0)

    const nullRows = await repos.events.findAll({ where: { server_id: null } })
    assert.equal(nullRows.some((row) => row.id === a.id), true)

    const gte = await repos.events.findAll({
      where: { start_date: { op: 'gte', value: '2026-01-01' } }
    })
    assert.equal(gte.length > 0, true)

    const like = await repos.events.findAll({
      where: { name: { op: 'like', value: '%IN 赛事%' } }
    })
    assert.equal(like.length, 2)
  })

  test('排序与分页参数非法时被拒绝', async () => {
    await assert.rejects(
      () => repos.events.findAll({ orderBy: [['not_a_column', 'ASC']] }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.events.findAll({ orderBy: [['name', 'SIDEWAYS']] }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.events.findAll({ limit: -1 }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.events.findAll({ limit: 5000 }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.events.findAll({ offset: -3 }),
      (error) => error instanceof DatabaseValidationError
    )
  })

  test('默认值被套用（is_custom 默认 0）', async () => {
    const event = await repos.events.insert({
      name: '默认值赛事',
      city: '北京',
      event_status: 'upcoming',
      verification_status: 'pending'
    })
    assert.equal(event.is_custom, 0)
  })

  test('注入文本被原样保存，表结构不受影响', async () => {
    const payload = "'; DROP TABLE events; --"
    const event = await seedEvent(repos, { name: payload })
    const found = await repos.events.findById(event.id)
    assert.equal(found.name, payload)
    const count = await repos.events.count({})
    assert.equal(count > 0, true)
  })

  test('唯一约束冲突映射为 UNIQUE_CONSTRAINT 并保留 cause', async () => {
    await seedEvent(repos, { server_id: 'server-001', name: '重复 server_id 1' })
    await assert.rejects(
      () => seedEvent(repos, { server_id: 'server-001', name: '重复 server_id 2' }),
      (error) =>
        error instanceof DatabaseError &&
        error.code === ERROR_CODES.UNIQUE_CONSTRAINT &&
        Boolean(error.cause)
    )
  })

  test('未知表名被拒绝', async () => {
    const { BaseRepository } = await import('../../../db/repository/base-repository.js')
    assert.throws(
      () => new BaseRepository({ db: scene.db, table: 'not_a_table' }),
      (error) => error instanceof DatabaseError
    )
  })
})

void silentLogger
