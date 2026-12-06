<script>
import { startDatabase, waitForPlusRuntime } from './db/index.js'
import { debugLog, errorLog } from './services/app/log.js'
import { ensureRepositories } from './services/running/db-access.js'
import { runDailyReminders } from './services/notify/reminder-service.js'
import { localDateText } from './services/notify/reminder-plan.js'

/** 记录已检查过的自然日：同一天只检查一次，跨过零点后允许再检查 */
let remindersCheckedDate = ''

/**
 * 启动/回到前台时检查今天的提醒（报名开始/截止、开赛前一天）。
 * 失败只记日志：通知出问题不能影响 App 启动。
 */
function checkReminders() {
  const today = localDateText(new Date())
  if (remindersCheckedDate === today) {
    return
  }
  remindersCheckedDate = today
  ensureRepositories()
    .then((repositories) => runDailyReminders({ repositories }))
    .then((summary) => {
      if (summary && summary.sent > 0) {
        debugLog(`[RunTrace] 已发送 ${summary.sent} 条提醒`)
      }
    })
    .catch((error) => {
      // 失败后允许下次 onShow 重试，不把「今天已检查」当成已成功
      remindersCheckedDate = ''
      errorLog('[RunTrace] 提醒检查失败：', error && error.message ? error.message : error)
    })
}

export default {
  onLaunch() {
    let options = {}
    // #ifdef APP-PLUS
    // App 端 onLaunch 触发时 plus 可能尚未注入，先等 plusready 再初始化数据库
    options = { runtimeReady: () => waitForPlusRuntime({ timeoutMs: 10000 }) }
    // #endif

    // 统一启动入口：内部复用 initDatabase()，并发调用只初始化一次。
    // 失败时状态会被置为 failed 并保留原始错误，页面据此展示错误与重试按钮；
    // 这里捕获 Promise 只是为了避免未处理的 rejection，绝不把失败当成成功。
    startDatabase(options)
      .then(() => checkReminders())
      .catch((error) => {
        errorLog('[RunTrace] 数据库启动失败：', error && error.message ? error.message : error)
      })

    // 生命周期日志只在非生产构建输出（见 services/app/log.js）
    debugLog('[RunTrace] App Launch')
  },
  onShow() {
    debugLog('[RunTrace] App Show')
    // 从后台回到前台也算一次机会：数据库已就绪时立刻检查，未就绪时等 launch 的链
    checkReminders()
  },
  onHide() {
    debugLog('[RunTrace] App Hide')
  }
}
</script>

<style>
/* 全局设计令牌（米白 / 墨绿 / 青绿），见 styles/theme.css */
@import './styles/theme.css';
</style>
