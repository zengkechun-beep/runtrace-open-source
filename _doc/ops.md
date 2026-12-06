# RunTrace 本机运行手册

适用：Windows 本机（`D:\RunTrace`），后台 = FastAPI + 本机 PostgreSQL，管理员页面 = `/admin/`。

---

## 一、日常就三个动作

| 想做的事 | 做什么 |
| --- | --- |
| 启动后台 | 双击 `scripts\start-runtrace.cmd` |
| 停止后台 | 双击 `scripts\stop-runtrace.cmd` |
| 看是否正常 | 双击 `scripts\status-runtrace.cmd` |

**重要：不要用 AI 会话里的命令启动后台。** 会话结束时会连带杀掉后台进程（这是之前后台"自己消失"的真正原因）。要让后台活着，必须由你在自己的窗口里启动。

启动成功后窗口会打印：

```
[runtrace] Admin UI : http://127.0.0.1:8000/admin/
[runtrace] API docs : http://127.0.0.1:8000/docs
[runtrace] Health   : http://127.0.0.1:8000/health
```

打印完**窗口会自己关掉，后台继续在后台进程里运行**（数据库和接口都不依赖这个窗口）。要确认还活着，用 `scripts\status-runtrace.cmd`；要关掉，用 `scripts\stop-runtrace.cmd`。

---

## 二、地址与密钥

- 管理后台：http://127.0.0.1:8000/admin/
- 接口文档：http://127.0.0.1:8000/docs
- 健康检查：http://127.0.0.1:8000/health
- 数据库：`127.0.0.1:55432`，库名 `runtrace`
- 管理密钥：在 `server\.env` 的 `ADMIN_API_KEY`（2026-11-27 已从 `admin` 换成 32 位随机值，备份在 `.logs\admin-key.txt`，该目录不入库）。后台登录时填写这个密钥，不是账号密码。
  - 什么时候必须改：用 `-Lan` 暴露到校园网/公司网之后、把后台地址给过别人之后、以及任何一次"密钥可能被看到"的操作之后。
  - 改法：编辑 `server\.env` 里那一行 → 重启（`stop-runtrace.cmd` 再 `start-runtrace.ps1`）→ 浏览器重新登录。

手机要连本机后台时，用 `scripts\start-runtrace.cmd -Lan` 启动（监听 0.0.0.0），并放行 Windows 防火墙 8000 端口；手机和电脑要在同一个 Wi-Fi 下。

---

## 三、每次启动会自动备份

`start-runtrace.cmd` 在数据库起来后会自动执行 `scripts\backup-db.ps1`：

- 输出到 `backups\runtrace-年月日-时分.dump`
- 当天已有备份就跳过（想强制再备份：`scripts\backup-db.ps1 -Force`）
- 只保留最近 7 份

手动备份：双击 `scripts\backup-db.cmd`。

恢复（谨慎，会覆盖当前库）：

```powershell
cd D:\RunTrace
& 'server\.runtime\pginstall\bin\pg_restore.exe' --clean --if-exists -h 127.0.0.1 -p 55432 -U runtrace -d runtrace "backups\runtrace-20261125-2030.dump"
```

---

## 四、健康检查看什么

`http://127.0.0.1:8000/health` 返回里现在包含：

- `status`：`ok` 才算正常
- `database.ok`：数据库连通
- `data.migrations`：当前数据库迁移版本（应为 `0009_research_jobs`）
- `data.published_events`：已发布赛事数
- `data.pending_drafts`：待审草稿数
- `backup.file / at / age_hours`：最近一次备份的时间与距今小时数

`age_hours` 超过 48 通常说明最近没启动过，或备份步骤失败。

---

## 五、覆盖报告（数据盘点）

想看"现在到底有多少场、哪些待审、哪些城市还缺"，生成一份报告：

```powershell
cd D:\RunTrace\server
.\.venv\Scripts\python.exe tools\coverage_report.py
```

输出写到 `server\research\coverage-snapshot.md`，内容全部来自数据库（不是手写的），包含：总数、已发布列表（含项目）、待审草稿（含来源链接）、缺证据线索及缺什么、21 个地市矩阵、来源与周边资料统计。

**以这份报告为准**，`guangdong-2026-coverage.md` 是历史工作笔记，数字会过期。

### 起终点周边（住 / 吃 / 交通 / 逛）

周边数据走「草稿 → 审核 → 发布」：导入只写待审草稿，发布后才进 App，且发布会全量替换该场赛事的周边列表。

```powershell
cd D:\RunTrace\server
.\.venv\Scripts\python.exe tools\nearby_audit.py            # 盘点每场周边条数，--only-empty 只看空白
.\.venv\Scripts\python.exe tools\nearby_import.py --file research\nearby-a.json   # 导入草稿（同一场已有待审草稿时原地更新）
.\.venv\Scripts\python.exe tools\nearby_import.py --file x.json --dry-run        # 只校验格式与赛事匹配
.\.venv\Scripts\python.exe tools\nearby_publish.py --list  # 看待审草稿
.\.venv\Scripts\python.exe tools\nearby_publish.py --city 湛江   # 或 --event-id <uuid> / --all
```

规则：`source_url` 必须是 https 且能打开；`kind ∈ hotel/food/transport/sightseeing`；`anchor ∈ start/finish`；距离没有可信来源就留空，不要估。发布后要重跑一次快照（第六节），手机才拿得到。

---

## 六、离线数据快照（手机不依赖电脑开机）

App 连不上本机后台时，会自动改拉一份发布在公网上的全量快照。**默认地址内置在 App 里**（`services\sync\snapshot-api.js` 的 `SNAPSHOT_DEFAULT_URL`）：

```
https://runtrace-snapshot.oss-cn-shenzhen.aliyuncs.com/runtrace/snapshot-latest.json
```

「我的 → 关于 → 离线快照地址」留空就用它；填了自定义地址就覆盖（比如换桶、换域名、临时用局域网地址）。

一条命令：导出 + 上传 + 校验公共读（需要数据库在跑，先 `scripts\start-runtrace.cmd`）：

```powershell
cd D:\RunTrace
.\scripts\publish-snapshot.ps1 -Upload
```

- 上传目标在 `server\.env`：`OSS_ENDPOINT` / `OSS_BUCKET` / `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` / `OSS_SNAPSHOT_PREFIX`（默认 `runtrace`）。密钥只在 `.env` 里，不进仓库。
- 每次上传 `runtrace/snapshot-latest.json` + `runtrace/manifest.json`；带时间戳的副本留在 `server\exports\`，可选传（`tools\upload_snapshot.py` 默认会一起传，`--no-dated` 只传最新）。
- 上传后脚本会 GET 一次公共地址，返回 200 才算发布成功。
- 校验手法：浏览器打开 `manifest.json`，里面的 `version` 应等于最后一次写入的 sync 版本；正文哈希用 `sha256`（规范化 JSON）、文件哈希用 `file_sha256`。
- `-Dest D:\同步盘\runtrace` 仍然可用：只导出/复制到目录，不上传。
- 本机在线时同一份数据在 `http://127.0.0.1:8000/api/v1/snapshot`。

每天自动发布（已注册的任务名叫 `RunTraceSnapshot`，每天 09:00）：

```powershell
schtasks /query /tn RunTraceSnapshot /fo LIST      # 看有没有、下次几点
schtasks /run   /tn RunTraceSnapshot               # 手动立刻跑一次
schtasks /delete /tn RunTraceSnapshot /f           # 不要了
```

它跑的是 `scripts\daily-snapshot.cmd`：先确保 PostgreSQL 起来，再导出上传，输出追加到 `.logs\snapshot.log`。电脑当天没开机就自然没有新快照，App 会拉到上一次的版本（页面显示的快照时间即文件生成时间）。

---

## 七、开机自动启动（可选）

1. `Win + R` → 输入 `shell:startup` → 回车
2. 把 `D:\RunTrace\scripts\start-runtrace.cmd` 的**快捷方式**放进打开的文件夹
3. 下次登录 Windows 后会自动启动后台（不需要管理员权限）

代价：每次开机都起一个窗口。如果你只是偶尔用，不必装。

注意：电脑关机/休眠时，手机取不到新资料。App 里会提示"本机服务未连接"，这是设计内的行为，不是 bug。

---

## 八、重装依赖（换机器或升级后）

```powershell
cd D:\RunTrace
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-venv.ps1
```

它会用 `server\requirements.txt` 重建 `server\.venv` 并跑 `alembic upgrade head`。

---

## 九、出问题怎么查

| 现象 | 先看 | 常见原因 |
| --- | --- | --- |
| 双击启动脚本窗口一闪就没了 | 用 `scripts\status-runtrace.cmd` 再看一次 | 端口被占用、Python 路径变了 |
| `/admin/` 打不开 | `.logs\api.err.log` 最后 30 行 | 依赖缺失、迁移没跑 |
| 数据库连不上 | `server\.runtime\postgres.log` | `postmaster.pid` 残留（启动脚本会自动清理死 pid）、磁盘满 |
| 8000 端口被别的程序占了 | `netstat -ano \| findstr :8000` | 旧的 python 进程没退 |
| 页面能开但没数据 | `/health` 的 `data.published_events` | 备份恢复错库、连到了测试库 |
| 状态脚本显示 API `DOWN (port listening, /health no response)` | PostgreSQL 那一行是不是 DOWN | 数据库进程被强杀，旧 API 的连接卡死：先杀掉旧 python 再启动 |
| 状态脚本显示两行都 DOWN | 手机端此时用的是公网快照 | 就是没启动，不是坏了；要本机数据就双击启动 |
| 启动后很快又没了 | 是不是从 AI 会话的命令里启动的 | 会话结束连带杀进程 → 改手动双击或让计划任务起 |

状态脚本三种 API 结果的意思：`UP` = `/health` 正常返回；`DOWN (port listening, /health no response)` = 8000 端口还有进程但不回应，几乎都是数据库掉了以后旧连接卡死；`DOWN` = 端口上没进程。

2026-11-29 起健康检查有超时保护（连接 5 秒、整体 4 秒），数据库掉线时 `/health` 会在几秒内返回 `status: degraded` + `database.ok: false`，不会再挂住整个请求。计划任务（`RunTraceSnapshot`）起的进程归任务计划程序管，AI 会话结束不会带走它；只有从 AI 会话里跑 `start-runtrace` 起的 PostgreSQL 会被连带杀掉。

日志位置：

- `D:\RunTrace\.logs\api.out.log`（uvicorn 正常输出）
- `D:\RunTrace\.logs\api.err.log`（错误）
- `D:\RunTrace\server\.runtime\postgres.log`（数据库）
- `D:\RunTrace\.logs\autostart.log`（若是开机自启方式启动）

---

## 十、代码同步到 GitHub

见 `_doc\github-private-setup.md`。日常提交用：

```powershell
D:\RunTrace\scripts\ship.cmd "改动说明"
```

当前仓库**还没有配置 remote**，所以 `ship.cmd` 会先提示你去配 GitHub。
