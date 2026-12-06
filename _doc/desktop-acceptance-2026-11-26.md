# 电脑端验收记录（2026-11-26）

本轮目标是按计划第 6 步先做**电脑端验收**：不碰 Android，先在电脑上确认
「后台登录 → 审核 → 发布 → App 同步 → 断网提示」这条主链路真的能走通。

验收对象是**真实运行的后端**（`http://127.0.0.1:8000`）+ **App 自己的同步代码**
（`services/sync/*`，用真实 SQLite，只把网络层换成 `fetch` 或故障注入），
不是 mock 出来的假数据。

## 一、环境

| 项目 | 值 |
| --- | --- |
| 后端 | `scripts\start-runtrace.cmd`（FastAPI + 内置 PostgreSQL 16.2，127.0.0.1:55432） |
| 数据库版本 | `0009_research_jobs` |
| 验收前数据 | 24 场已发布（16 未开赛 / 8 已结束）、5 份待审草稿、0 条待补证线索 |
| App 测试 | Node v26.13.1，`node --test tests/` |

## 二、验收项与结果

### 1. 同步主链路（自动化，9 项全通过）

脚本：`node scripts\acceptance\sync-acceptance.mjs`

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 首次同步把服务端赛事与项目写进本地 | 通过 |
| 2 | 无变化重跑不产生重复赛事 | 通过 |
| 3 | 服务端改名后本地跟着改，且**只更新这一条** | 通过（修复前这里失败，见第三节） |
| 4 | 增量同步只拉回新增的那条 | 通过 |
| 5 | 服务端删赛事 → 本地软删除 | 通过 |
| 6 | 同步不会删掉用户的成绩记录 | 通过 |
| 7 | 后台不可达时给出可读提示，本地数据不变 | 通过（`SYNC_NETWORK_UNAVAILABLE`） |
| 8 | `page_size` 超过上限被明确拒绝 | 通过（HTTP 422 / 不能超过 200） |
| 9 | 一次真实冲突后的数据一致性 | 通过 |

脚本结束会在后台建 2 场 `验收临时赛事…`，用完执行：

```powershell
server\.venv\Scripts\python.exe server\tools\purge_acceptance_events.py
```

### 2. 审核 → 发布（人工在后台 + 接口核对）

用一条临时线索走完整链路：

1. `POST /api/v1/admin/discovery/candidates` 建线索（pending，无草稿）
2. `PUT /api/v1/admin/discovery/candidates/{id}/review-draft` 写草稿（赛事字段 + 官方证据）
3. `POST /api/v1/admin/discovery/candidates/{id}/publish-reviewed` 发布
4. `GET /api/v1/events?city=…` 能查到，项目、报名状态齐全

结果：线索 → 草稿 → 发布，`published_event_id` 正常写回；发布后的赛事在列表里能看到
1 个项目、`registration_status=closed`。

### 3. 周边酒店/美食：草稿不会污染正式赛事

1. `PUT /api/v1/admin/discovery/events/{id}/nearby-draft` 提交 2 条（起点酒店、终点美食）
2. 草稿待审时 `GET /api/v1/events/{id}` → `nearby_places=0`
3. `POST /api/v1/admin/discovery/nearby-drafts/{id}/publish` 通过后 → `nearby_places=2`
4. 同步接口 `/api/v1/sync/events` 里同样带出这 2 条，且 `distance_m` 为空（未核实不编造）

结论：周边资料确实走「独立草稿 → 审核 → 生效」，审核前 App 侧看不到。

### 4. 赛事查询与展示字段

| 查询 | 结果 |
| --- | --- |
| `event_status=completed` | 8 场，项目带 `registration_status=closed` |
| `event_status=upcoming` | 16 场 |
| `registration_status=closed` | 19 场 |
| `keyword=梅州` | 1 场，项目起终点分别为「梅县人民广场」与「全马：院士广场；半马：梅县区人民广场」 |

说明历史赛事与报名状态在接口层是可区分的；项目级起终点没有丢。

### 5. 后台页面

`/admin/` 返回 200（标题「跑迹 RunTrace · 赛事管理后台」），
`/admin/discovery` 待审区、`/admin/research` 研究任务页此前已用浏览器实际打开验证。

## 三、本轮发现并修复的真实缺陷

**现象**：验收第 3 项失败——服务端只改了一场赛事的名字，App 同步回来 `updated=25`
（本该 1）。

**定位**：服务端没问题，游标与 `sync_version`（`trg_events_sync` 每次 +10）都正确：

```
updated_since=0    → returned=26  next=274
updated_since=227  → returned=2   next=274
updated_since=257  → returned=1   next=274
```

问题在 App 端 `services/sync/sync-service.js` 的 `fetchAllPages()`：

```js
const nextSince = Number(payload.next_updated_since)
```

服务端在没有新数据时返回 `next_updated_since: null`，而 **`Number(null) === 0`**，
`Number.isFinite(0)` 为真 → 游标被写回 0。

**后果**：只要某次同步没有新数据，游标就归零，**下一次同步退化成全量重拉**。
因为 upsert 幂等，不会产生重复数据，所以这个 bug 一直没被数据异常暴露，
但会白跑网络与写库，让「增量同步」名不副实。

**修复**：新增 `cursorVersion(value)`，把 `null` / `undefined` / 空串判为无效，
只有有限的非负数才转成整数；`fetchAllPages()` 改用它。

**回归测试**：`tests/app/sync-events.test.js` 新增
「空响应不会把游标重置为 0（服务端返回 next_updated_since: null）」，
断言同步后 `updatedSince` 仍是 42、`updatedAfterId` 仍为 null。

修复后复跑：

```
node --test tests/            → 657 pass / 0 fail
server pytest -q              → 87 passed
node scripts/acceptance/sync-acceptance.mjs → 9 项通过 0 失败
```

## 四、本轮没有做的事

- Android：未启动模拟器、未打包 APK。按计划放到电脑验收之后。
- 周边资料的「赛事日房价/房态/步行距离」仍未作为事实填写，等有可信来源再补。
- 5 份待审草稿（东莞虎门、东莞松山湖、河源万绿湖、2027 女子半马、2027 顺德容桂）
  仍等人工审核，验收脚本没有替你点发布。

## 五、复现命令

```powershell
# 1. 起后台（自己双击也行，窗口会自动关，服务留在后台）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-runtrace.ps1

# 2. 同步验收（9 项）
node scripts\acceptance\sync-acceptance.mjs

# 3. 清掉验收产生的临时赛事
server\.venv\Scripts\python.exe server\tools\purge_acceptance_events.py

# 4. 测试
node --test tests/
server\.venv\Scripts\python.exe -m pytest -q
```
