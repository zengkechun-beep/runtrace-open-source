/**
 * 页面异步加载守卫（第十七阶段性能与稳定性优化）。
 *
 * 解决两类真实问题：
 * 1. 竞态覆盖：`onShow` 与用户操作（改筛选、切年份、下拉刷新）可能同时发起加载，
 *    先发起的请求后返回时会覆盖新结果，表现为「列表内容与筛选条件不一致」。
 * 2. 重复请求：同一页面快速重复触发（连点搜索、连切 Tab、返回时 onShow 与手动刷新叠加）
 *    会并发发起完全相同的查询，浪费数据库与渲染开销。
 *
 * 用法：
 *   const token = this.beginLoad()
 *   const data = await loadSomething()
 *   if (!this.isLoadCurrent(token)) return   // 已有更新的请求，丢弃本次结果
 *   this.list = data
 *
 * 只丢弃过期结果，不取消已在执行的查询：SQLite 串行队列本身会排队执行，
 * 这里的目标是避免旧结果回写与重复渲染。
 */
export default {
  data() {
    return {
      loadToken: 0
    }
  },
  methods: {
    beginLoad() {
      this.loadToken += 1
      return this.loadToken
    },
    isLoadCurrent(token) {
      return token === this.loadToken
    }
  }
}
