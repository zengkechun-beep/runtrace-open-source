/**
 * 公共工具测试：UUID、时间、JSON、校验。
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DatabaseValidationError } from '../../db/utils/errors.js'
import {
  isJsonText,
  parseJson,
  parseJsonOrNull,
  stringifyJson
} from '../../db/utils/json.js'
import {
  formatSecondsToHms,
  isDateOnly,
  isIsoDateTime,
  isSameUtcDay,
  nowDate,
  nowIso,
  parseHmsToSeconds,
  toDateOnly,
  toIsoDateTime
} from '../../db/utils/time.js'
import { assertUuid, generateUuid, isUuid, UUID_V4_PATTERN } from '../../db/utils/uuid.js'
import {
  assertPlainObject,
  optionalDateOnly,
  optionalEnum,
  optionalIsoDateTime,
  optionalNumber,
  optionalPositiveInteger,
  optionalString,
  optionalUuid,
  pickFields,
  requireArray,
  requireBoolean,
  requireDateOnly,
  requireEnum,
  requireIsoDateTime,
  requireNonNegativeNumber,
  requireNumber,
  requirePositiveInteger,
  requireString,
  requireUuid,
  toBooleanInteger
} from '../../db/utils/validate.js'

describe('uuid', () => {
  test('生成的 ID 符合 UUID v4 格式', () => {
    for (let index = 0; index < 200; index += 1) {
      const id = generateUuid()
      assert.match(id, UUID_V4_PATTERN)
      assert.equal(id.length, 36)
      assert.equal(id[14], '4')
      assert.ok(['8', '9', 'a', 'b'].includes(id[19]))
    }
  })

  test('批量生成不重复', () => {
    const set = new Set()
    for (let index = 0; index < 5000; index += 1) {
      set.add(generateUuid())
    }
    assert.equal(set.size, 5000)
  })

  test('isUuid 判断正确', () => {
    assert.equal(isUuid(generateUuid()), true)
    assert.equal(isUuid('3f2504e0-4f89-41d3-9a0c-0305e82c3301'), true)
    assert.equal(isUuid('3F2504E0-4F89-41D3-9A0C-0305E82C3301'), true)
    assert.equal(isUuid('3f2504e0-4f89-11d3-9a0c-0305e82c3301'), false)
    assert.equal(isUuid('3f2504e0-4f89-41d3-0a0c-0305e82c3301'), false)
    assert.equal(isUuid('not-a-uuid'), false)
    assert.equal(isUuid(''), false)
    assert.equal(isUuid(null), false)
    assert.equal(isUuid(123), false)
  })

  test('assertUuid 在非法输入时抛出带字段名的错误', () => {
    assert.throws(
      () => assertUuid('bad', 'event_id'),
      (error) =>
        error instanceof DatabaseValidationError &&
        error.field === 'event_id' &&
        /event_id/.test(error.message)
    )
    const id = generateUuid()
    assert.equal(assertUuid(id, 'id'), id)
  })
})

describe('time', () => {
  test('nowIso 输出 UTC ISO 8601 毫秒精度', () => {
    const value = nowIso()
    assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    assert.equal(isIsoDateTime(value), true)
  })

  test('nowIso 按指定时间格式化', () => {
    assert.equal(nowIso(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 6))), '2026-01-02T03:04:05.006Z')
    assert.equal(nowIso(Date.UTC(2026, 10, 16, 23, 59, 59, 999)), '2026-11-16T23:59:59.999Z')
  })

  test('nowDate 输出 UTC 日期', () => {
    assert.equal(nowDate(new Date(Date.UTC(2026, 10, 16, 23, 59, 59))), '2026-11-16')
    assert.match(nowDate(), /^\d{4}-\d{2}-\d{2}$/)
  })

  test('isIsoDateTime 接受合法写法', () => {
    assert.equal(isIsoDateTime('2026-11-16T08:27:55Z'), true)
    assert.equal(isIsoDateTime('2026-11-16T08:27:55.1Z'), true)
    assert.equal(isIsoDateTime('2026-11-16T08:27:55.123Z'), true)
    assert.equal(isIsoDateTime('2024-02-29T00:00:00Z'), true)
  })

  test('isIsoDateTime 拒绝非法写法与不存在的日期', () => {
    const invalid = [
      '2026-02-30T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-11-16T24:00:00Z',
      '2026-11-16T08:60:00Z',
      '2026-11-16 08:27:55Z',
      '2026-11-16T08:27:55+08:00',
      '2026-11-16T08:27:55',
      '2026-11-16T08:27:55.1234Z',
      '2026-11-16',
      '',
      null,
      undefined,
      1234567890
    ]
    for (const value of invalid) {
      assert.equal(isIsoDateTime(value), false, `应当判定为非法：${String(value)}`)
    }
  })

  test('isDateOnly 校验真实日期', () => {
    assert.equal(isDateOnly('2026-11-16'), true)
    assert.equal(isDateOnly('2024-02-29'), true)
    assert.equal(isDateOnly('2026-02-29'), false)
    assert.equal(isDateOnly('2026-1-1'), false)
    assert.equal(isDateOnly('2026-11-16T00:00:00Z'), false)
    assert.equal(isDateOnly(null), false)
  })

  test('toIsoDateTime 把带时区偏移的时间换算为 UTC', () => {
    assert.equal(toIsoDateTime('2026-11-16T16:27:55+08:00'), '2026-11-16T08:27:55.000Z')
    assert.equal(toIsoDateTime(new Date(Date.UTC(2026, 10, 16, 8, 27, 55, 123))), '2026-11-16T08:27:55.123Z')
    assert.equal(toIsoDateTime(Date.UTC(2026, 10, 16, 8, 27, 55, 0)), '2026-11-16T08:27:55.000Z')
    assert.equal(toIsoDateTime('2026-11-16T08:27:55Z'), '2026-11-16T08:27:55.000Z')
  })

  test('toIsoDateTime 拒绝无法识别的时间', () => {
    for (const value of ['not-a-date', new Date('invalid'), Number.NaN, {}]) {
      assert.throws(() => toIsoDateTime(value), (error) => error instanceof DatabaseValidationError)
    }
  })

  test('toDateOnly 只接受明确格式，避免本地时区歧义', () => {
    assert.equal(toDateOnly('2026-11-16'), '2026-11-16')
    assert.equal(toDateOnly('2026-11-16T23:30:00Z'), '2026-11-16')
    assert.equal(toDateOnly(new Date(Date.UTC(2026, 10, 16, 1, 2, 3))), '2026-11-16')
    assert.throws(
      () => toDateOnly('2026/11/16'),
      (error) => error instanceof DatabaseValidationError && /无法识别的日期字符串/.test(error.message)
    )
  })

  test('isSameUtcDay 按 UTC 日期比较', () => {
    assert.equal(isSameUtcDay('2026-11-16T00:00:00Z', '2026-11-16T23:59:59Z'), true)
    assert.equal(isSameUtcDay('2026-11-16T00:00:00Z', '2026-11-17T00:00:00Z'), false)
  })

  test('成绩与秒数互转', () => {
    assert.equal(formatSecondsToHms(3661), '1:01:01')
    assert.equal(formatSecondsToHms(0), '0:00:00')
    assert.equal(formatSecondsToHms(12600), '3:30:00')
    assert.throws(() => formatSecondsToHms(-1), DatabaseValidationError)
    assert.throws(() => formatSecondsToHms(1.5), DatabaseValidationError)

    assert.equal(parseHmsToSeconds('3:45:12'), 13512)
    assert.equal(parseHmsToSeconds('45:30'), 2730)
    assert.equal(parseHmsToSeconds('0:00:00'), 0)
    assert.throws(() => parseHmsToSeconds('3:75:00'), DatabaseValidationError)
    assert.throws(() => parseHmsToSeconds('abc'), DatabaseValidationError)
  })
})

describe('json', () => {
  test('对象往返一致', () => {
    const value = { name: '跑迹', nested: { list: [1, 2, 3], flag: true }, empty: null }
    const text = stringifyJson(value)
    assert.deepEqual(parseJson(text), value)
  })

  test('null 与数组正常处理', () => {
    assert.equal(stringifyJson(null), 'null')
    assert.equal(parseJson('null'), null)
    assert.equal(stringifyJson([1, 2, 3]), '[1,2,3]')
    assert.deepEqual(parseJson('[1,2,3]'), [1, 2, 3])
  })

  test('中文字符不被转义破坏', () => {
    const text = stringifyJson({ 城市: '成都', 备注: '完赛成绩 3:45:12' })
    assert.deepEqual(parseJson(text), { 城市: '成都', 备注: '完赛成绩 3:45:12' })
  })

  test('序列化失败时抛出明确错误', () => {
    const circular = {}
    circular.self = circular

    const cases = [
      undefined,
      { value: undefined },
      { fn: () => 1 },
      { symbol: Symbol('x') },
      { big: 10n },
      circular
    ]

    for (const value of cases) {
      assert.throws(
        () => stringifyJson(value),
        (error) => error instanceof DatabaseValidationError,
        `应当拒绝序列化：${String(value)}`
      )
    }
  })

  test('解析失败时抛出明确错误且不返回空对象', () => {
    for (const text of ['{bad json', '', '   ', undefined, null, 123, { a: 1 }]) {
      assert.throws(
        () => parseJson(text),
        (error) => error instanceof DatabaseValidationError && error.field === 'JSON'
      )
    }
  })

  test('parseJsonOrNull 对 NULL 返回 null，对非法 JSON 仍然报错', () => {
    assert.equal(parseJsonOrNull(null), null)
    assert.equal(parseJsonOrNull(undefined), null)
    assert.deepEqual(parseJsonOrNull('{"a":1}'), { a: 1 })
    assert.throws(() => parseJsonOrNull('{bad'), DatabaseValidationError)
  })

  test('isJsonText 判断正确', () => {
    assert.equal(isJsonText('{"a":1}'), true)
    assert.equal(isJsonText('null'), true)
    assert.equal(isJsonText('[1,2]'), true)
    assert.equal(isJsonText('{bad'), false)
    assert.equal(isJsonText(null), false)
    assert.equal(isJsonText(''), false)
  })
})

describe('validate', () => {
  test('requireString 去空白、拒绝空串与非字符串', () => {
    assert.equal(requireString('  跑迹  ', 'nickname'), '跑迹')
    assert.throws(
      () => requireString('   ', 'nickname'),
      (error) => error instanceof DatabaseValidationError && /nickname 不能为空/.test(error.message)
    )
    assert.throws(() => requireString(123, 'nickname'), DatabaseValidationError)
    assert.throws(() => requireString('abc', 'nickname', { minLength: 5 }), DatabaseValidationError)
    assert.throws(() => requireString('abcdef', 'nickname', { maxLength: 3 }), DatabaseValidationError)
  })

  test('optionalString 对空值返回 null，但空串仍然报错', () => {
    assert.equal(optionalString(null, 'bio'), null)
    assert.equal(optionalString(undefined, 'bio'), null)
    assert.equal(optionalString('跑者', 'bio'), '跑者')
    assert.throws(() => optionalString('', 'bio'), DatabaseValidationError)
  })

  test('requireNumber 拒绝 NaN、Infinity 与数字字符串', () => {
    assert.equal(requireNumber(42, 'count'), 42)
    assert.equal(requireNumber(-1.5, 'count'), -1.5)
    assert.throws(() => requireNumber(Number.NaN, 'count'), DatabaseValidationError)
    assert.throws(() => requireNumber(Number.POSITIVE_INFINITY, 'count'), DatabaseValidationError)
    assert.throws(() => requireNumber('42', 'count'), DatabaseValidationError)
    assert.throws(() => requireNumber(1.5, 'count', { integer: true }), DatabaseValidationError)
    assert.throws(() => requireNumber(5, 'count', { max: 3 }), DatabaseValidationError)
  })

  test('非负数与正整数校验', () => {
    assert.equal(requireNonNegativeNumber(0, 'distance_km'), 0)
    assert.throws(() => requireNonNegativeNumber(-0.1, 'distance_km'), DatabaseValidationError)
    assert.equal(requirePositiveInteger(1, 'sort_order'), 1)
    assert.throws(() => requirePositiveInteger(0, 'sort_order'), DatabaseValidationError)
    assert.throws(() => requirePositiveInteger(1.2, 'sort_order'), DatabaseValidationError)
    assert.equal(optionalPositiveInteger(null, 'sort_order'), null)
    assert.equal(optionalNumber(undefined, 'fee'), null)
  })

  test('布尔值只接受 true/false，字符串 "false" 不被当作 false', () => {
    assert.equal(requireBoolean(true, 'is_custom'), true)
    assert.equal(requireBoolean(false, 'is_custom'), false)
    for (const value of ['false', 'true', 0, 1, null, undefined]) {
      assert.throws(
        () => requireBoolean(value, 'is_custom'),
        (error) => error instanceof DatabaseValidationError && /is_custom/.test(error.message)
      )
    }
  })

  test('toBooleanInteger 支持布尔与 0/1，拒绝字符串', () => {
    assert.equal(toBooleanInteger(true, 'is_custom'), 1)
    assert.equal(toBooleanInteger(false, 'is_custom'), 0)
    assert.equal(toBooleanInteger(1, 'is_custom'), 1)
    assert.equal(toBooleanInteger(0, 'is_custom'), 0)
    assert.throws(() => toBooleanInteger('true', 'is_custom'), DatabaseValidationError)
    assert.throws(() => toBooleanInteger(2, 'is_custom'), DatabaseValidationError)
  })

  test('UUID、日期、时间校验', () => {
    const id = generateUuid()
    assert.equal(requireUuid(id, 'record_id'), id)
    assert.throws(() => requireUuid('bad', 'record_id'), DatabaseValidationError)
    assert.equal(optionalUuid(null, 'record_id'), null)
    assert.equal(optionalUuid(undefined, 'record_id'), null)

    assert.equal(requireDateOnly('2026-11-16', 'race_date'), '2026-11-16')
    assert.throws(() => requireDateOnly('2026-02-30', 'race_date'), DatabaseValidationError)
    assert.equal(optionalDateOnly(null, 'race_date'), null)

    assert.equal(requireIsoDateTime('2026-11-16T08:27:55.000Z', 'created_at'), '2026-11-16T08:27:55.000Z')
    assert.throws(() => requireIsoDateTime('2026-11-16', 'created_at'), DatabaseValidationError)
    assert.equal(optionalIsoDateTime(undefined, 'created_at'), null)
  })

  test('枚举校验给出允许值列表', () => {
    const allowed = ['favorite', 'registered', 'selected', 'not_selected', 'completed']
    assert.equal(requireEnum('favorite', 'user_status', allowed), 'favorite')
    assert.throws(
      () => requireEnum('未知状态', 'user_status', allowed),
      (error) =>
        error instanceof DatabaseValidationError &&
        /user_status/.test(error.message) &&
        /favorite/.test(error.message)
    )
    assert.throws(() => requireEnum(null, 'user_status', allowed), DatabaseValidationError)
    assert.equal(optionalEnum(null, 'user_status', allowed), null)
  })

  test('数组与普通对象校验', () => {
    assert.deepEqual(requireArray([1, 2], 'list'), [1, 2])
    assert.throws(() => requireArray('not-array', 'list'), DatabaseValidationError)
    assert.throws(() => requireArray([], 'list', { minLength: 1 }), DatabaseValidationError)
    assert.throws(() => assertPlainObject([], 'input'), DatabaseValidationError)
    assert.throws(() => assertPlainObject(null, 'input'), DatabaseValidationError)
    assert.deepEqual(assertPlainObject({ a: 1 }, 'input'), { a: 1 })
  })

  test('pickFields 丢弃 undefined 并拒绝未知字段', () => {
    assert.deepEqual(pickFields({ name: '跑迹', bio: undefined }, ['name', 'bio']), { name: '跑迹' })
    assert.throws(
      () => pickFields({ unknown: 1 }, ['name']),
      (error) => error instanceof DatabaseValidationError && /unknown/.test(error.message)
    )
  })
})
