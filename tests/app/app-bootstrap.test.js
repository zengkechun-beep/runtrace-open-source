/**
 * 第六阶段：App 数据库启动流程测试。
 *
 * 全部使用真实 SQLite 文件（NodeSqliteDriver + node:sqlite），
 * 只把「驱动创建」当作可控开关，不 Mock 数据库本身。
 */

import { after, afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AppBootstrap,
  AppBootstrapError,
  BOOTSTRAP_CODES,
  BOOTSTRAP_STATUS,
  getAppBootstrap,
  getBootstrapState,
  startDatabase,
  waitForPlusRuntime
} from '../../db/app-bootstrap.js'
import { initDatabase, closeDatabase } from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { DatabaseOpenError } from '../../db/utils/errors.js'
import { silentLogger } from '../support/repository-fixture.js'
import { createTestScene } from '../support/test-db.js'
import { cleanupTempDirs } from '../support/temp-db.js'

/** 12 个 Repository 的键名 */
const REPOSITORY_KEYS = [
  'albums',
  'appSettings',
  'certificates',
  'eventUpdates',
  'events',
  'medals',
  'photos',
  'raceCategories',
  'raceRecordHistory',
  'raceRecords',
  'userEvents',
  'userProfile'
]

/** 创建一个受控的启动器 */
function createBootstrap(scene, overrides = {}) {
  return new AppBootstrap({
    driverFactory: scene.driverFactory,
    config: scene.config,
    logger: silentLogger,
    ...overrides
  })
}

/** 创建一个可以手动放行的 Promise */
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 统计用户表数量（不含 sqlite_ 内部表） */
async function countUserTables(db) {
  const row = await db.get(
    "SELECT COUNT(*) AS total FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
  )
  return row.total
}

describe('App 数据库启动流程', () => {
  afterEach(async () => {
    // 只关闭本文件创建的连接（单进程模式下所有测试文件共用一个进程，
    // 直接调用全局 closeDatabase() 会把别的测试文件的活动实例一起关掉）
    const state = getBootstrapState()
    if (state.database && state.database.isOpen()) {
      await state.database.close()
    }
    clearActiveDatabase()
  })

  after(() => {
    cleanupTempDirs()
  })

  test('首次启动成功：idle → initializing → ready，数据库可用', async () => {
    const scene = createTestScene('runtrace-boot-')
    const bootstrap = createBootstrap(scene)
    const states = []
    bootstrap.subscribe((state) => {
      states.push(state.status)
    })

    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.IDLE)
    assert.equal(bootstrap.isReady, false)

    const db = await bootstrap.start()

    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.READY)
    assert.equal(bootstrap.isReady, true)
    assert.equal(bootstrap.error, null)
    assert.equal(await db.isOpen(), true)
    assert.equal(await countUserTables(db), 12)
    assert.deepEqual(states, [BOOTSTRAP_STATUS.INITIALIZING, BOOTSTRAP_STATUS.READY])

    await bootstrap.close()
  })

  test('重复启动不会重复初始化：复用同一个实例与同一个连接', async () => {
    const scene = createTestScene('runtrace-boot-')
    let driversCreated = 0
    let initCalls = 0

    const bootstrap = createBootstrap(scene, {
      driverFactory: (options) => {
        driversCreated += 1
        return scene.driverFactory(options)
      },
      initImpl: async (options) => {
        initCalls += 1
        return initDatabase(options)
      }
    })

    const first = await bootstrap.start()
    const second = await bootstrap.start()

    assert.strictEqual(first, second)
    assert.equal(driversCreated, 1)
    assert.equal(initCalls, 1)

    await bootstrap.close()
  })

  test('多个并发启动请求只执行一次初始化', async () => {
    const scene = createTestScene('runtrace-boot-')
    let initCalls = 0

    const bootstrap = createBootstrap(scene, {
      initImpl: async (options) => {
        initCalls += 1
        return initDatabase(options)
      }
    })

    const first = bootstrap.start()
    const second = bootstrap.start()
    const third = bootstrap.start()

    assert.strictEqual(first, second)
    assert.strictEqual(second, third)

    const [db1, db2, db3] = await Promise.all([first, second, third])
    assert.strictEqual(db1, db2)
    assert.strictEqual(db2, db3)
    assert.equal(initCalls, 1)
    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.READY)

    await bootstrap.close()
  })

  test('初始化失败后状态为 failed，并保留原始错误', async () => {
    const scene = createTestScene('runtrace-boot-')
    const bootstrap = createBootstrap(scene, {
      driverFactory: () => {
        throw new Error('模拟数据库文件被占用')
      }
    })

    await assert.rejects(
      () => bootstrap.start(),
      (error) => {
        assert.ok(error instanceof AppBootstrapError)
        assert.equal(error.code, BOOTSTRAP_CODES.BOOTSTRAP_FAILED)
        assert.equal(error.stage, 'init')
        assert.match(error.message, /模拟数据库文件被占用/)
        assert.equal(error.cause.message, '模拟数据库文件被占用')
        return true
      }
    )

    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.FAILED)
    assert.equal(bootstrap.isReady, false)
    assert.equal(bootstrap.database, null)
    assert.ok(bootstrap.error instanceof AppBootstrapError)
  })

  test('初始化失败后允许重试，重试成功后状态变为 ready', async () => {
    const scene = createTestScene('runtrace-boot-')
    let attempts = 0

    const bootstrap = createBootstrap(scene, {
      driverFactory: (options) => {
        attempts += 1
        if (attempts === 1) {
          throw new Error('第一次打开失败')
        }
        return scene.driverFactory(options)
      }
    })

    await assert.rejects(() => bootstrap.start(), /第一次打开失败/)
    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.FAILED)

    const db = await bootstrap.retry()

    assert.equal(attempts, 2)
    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.READY)
    assert.equal(bootstrap.isReady, true)
    assert.equal(bootstrap.error, null)
    assert.equal(await db.isOpen(), true)

    await bootstrap.close()
  })

  test('初始化未完成时不允许访问数据库与 Repository', async () => {
    const scene = createTestScene('runtrace-boot-')
    const gate = deferred()

    const bootstrap = createBootstrap(scene, {
      initImpl: async () => {
        await gate.promise
        return initDatabase({ driver: scene.createDriver(), config: scene.config, logger: silentLogger })
      }
    })

    const pending = bootstrap.start()
    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.INITIALIZING)

    await assert.rejects(
      () => bootstrap.requireDatabase(),
      (error) => {
        assert.ok(error instanceof AppBootstrapError)
        assert.equal(error.code, BOOTSTRAP_CODES.NOT_READY)
        assert.match(error.message, /正在初始化/)
        return true
      }
    )

    await assert.rejects(
      () => bootstrap.getRepositories(),
      (error) => error.code === BOOTSTRAP_CODES.NOT_READY
    )

    gate.resolve()
    await pending
    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.READY)

    await bootstrap.close()
  })

  test('初始化成功后可以通过统一入口访问 Repository', async () => {
    const scene = createTestScene('runtrace-boot-')
    const bootstrap = createBootstrap(scene)

    const db = await bootstrap.start()
    const repositories = await bootstrap.getRepositories()

    assert.deepEqual(Object.keys(repositories).sort(), REPOSITORY_KEYS)
    assert.strictEqual(repositories.events.db, db, 'Repository 必须复用已初始化的数据库实例')

    const event = await repositories.events.createEvent({
      name: '启动流程验证赛事',
      province: '北京',
      city: '北京',
      start_date: '2026-05-01',
      event_status: 'upcoming',
      verification_status: 'official_confirmed',
      source: 'manual',
      is_custom: 1
    })
    assert.ok(event.id)

    const again = await bootstrap.getRepositories()
    assert.strictEqual(again, repositories, 'Repository 集合应被缓存复用')

    await bootstrap.close()
  })

  test('初始化失败时错误信息能够正确传递（含原始错误码）', async () => {
    const scene = createTestScene('runtrace-boot-')
    const bootstrap = createBootstrap(scene, {
      driverFactory: () => {
        throw new DatabaseOpenError('无法打开数据库文件（模拟磁盘只读）', {
          code: 'DB_OPEN_FAILED'
        })
      }
    })

    await assert.rejects(
      () => bootstrap.start(),
      (error) => {
        assert.ok(error instanceof AppBootstrapError)
        assert.match(error.message, /磁盘只读/)
        assert.equal(error.details.originalCode, 'DB_OPEN_FAILED')
        assert.equal(error.cause.code, 'DB_OPEN_FAILED')
        return true
      }
    )

    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.FAILED)
  })

  test('不支持的运行环境不会被误判为初始化成功', async () => {
    const scene = createTestScene('runtrace-boot-')
    // 不注入驱动、Node 环境也没有 plus.sqlite → initDatabase() 必须明确报错
    const bootstrap = new AppBootstrap({ config: scene.config, logger: silentLogger })

    await assert.rejects(
      () => bootstrap.start(),
      (error) => {
        assert.ok(error instanceof AppBootstrapError)
        assert.equal(error.details.originalCode, 'DB_UNSUPPORTED_ENV')
        assert.match(error.message, /不支持|plus\.sqlite/)
        return true
      }
    )

    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.FAILED)
    assert.equal(bootstrap.isReady, false)
    assert.equal(bootstrap.database, null)
  })

  test('启动状态订阅可以取消，取消后不再收到通知', async () => {
    const scene = createTestScene('runtrace-boot-')
    const bootstrap = createBootstrap(scene)
    const seen = []

    const unsubscribe = bootstrap.subscribe((state) => {
      seen.push(state.status)
    })
    assert.equal(typeof unsubscribe, 'function')

    await bootstrap.start()
    unsubscribe()
    await bootstrap.close()

    assert.deepEqual(seen, [BOOTSTRAP_STATUS.INITIALIZING, BOOTSTRAP_STATUS.READY])
  })

  test('关闭后状态复位为 idle，连接被关闭', async () => {
    const scene = createTestScene('runtrace-boot-')
    const bootstrap = createBootstrap(scene)

    const db = await bootstrap.start()
    await bootstrap.close()

    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.IDLE)
    assert.equal(bootstrap.database, null)
    assert.equal(bootstrap.isReady, false)
    assert.equal(await db.isOpen(), false)
  })

  test('失败后并发重试也只执行一次初始化', async () => {
    const scene = createTestScene('runtrace-boot-')
    let attempts = 0

    const bootstrap = createBootstrap(scene, {
      driverFactory: (options) => {
        attempts += 1
        if (attempts === 1) {
          throw new Error('首次打开失败')
        }
        return scene.driverFactory(options)
      }
    })

    await assert.rejects(() => bootstrap.start(), /首次打开失败/)

    const first = bootstrap.retry()
    const second = bootstrap.retry()
    assert.strictEqual(first, second)
    await first

    assert.equal(attempts, 2)
    assert.equal(bootstrap.status, BOOTSTRAP_STATUS.READY)

    await bootstrap.close()
  })

  test('waitForPlusRuntime：没有 plus 运行时会在超时后明确报错', async () => {
    await assert.rejects(
      () => waitForPlusRuntime({ timeoutMs: 80, pollIntervalMs: 10 }),
      (error) => {
        assert.ok(error instanceof AppBootstrapError)
        assert.equal(error.code, 'DB_UNSUPPORTED_ENV')
        assert.equal(error.stage, 'runtime')
        assert.match(error.message, /超时/)
        return true
      }
    )
  })

  test('应用级启动器是单例，未启动时状态为 idle', () => {
    const first = getAppBootstrap()
    const second = getAppBootstrap()

    assert.strictEqual(first, second)
    assert.strictEqual(getBootstrapState().status, BOOTSTRAP_STATUS.IDLE)
    assert.strictEqual(getBootstrapState().isReady, false)
    assert.equal(typeof startDatabase, 'function')
  })
})
