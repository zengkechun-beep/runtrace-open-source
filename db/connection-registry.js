/**
 * 当前活动数据库实例的登记表。
 *
 * 单独放在一个模块里，避免 init.js 与 backup.js / restore 相互 import 形成循环依赖。
 * 这里只保存引用，不做任何数据库操作。
 */

/** @type {import('./database.js').Database|null} */
let activeDatabase = null

/**
 * 取当前活动的数据库实例。
 * @returns {import('./database.js').Database|null} 实例或 null
 */
export function getActiveDatabase() {
  return activeDatabase
}

/**
 * 登记当前活动的数据库实例。
 * @param {import('./database.js').Database} db 数据库实例
 * @returns {import('./database.js').Database} 原实例
 */
export function setActiveDatabase(db) {
  activeDatabase = db
  return db
}

/**
 * 清除登记（只在登记的实例与传入实例一致时清除，避免误清别人的实例）。
 * @param {import('./database.js').Database|null} [db] 期望被清除的实例
 * @returns {void}
 */
export function clearActiveDatabase(db = null) {
  if (!db || activeDatabase === db) {
    activeDatabase = null
  }
}
