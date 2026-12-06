# AI 赛事研究流水线（P3）

> 目标：把"我去搜资料、整理成草稿"这件事交给后台，你只做审核。
> 现状：已接入真实 DeepSeek 密钥并在真实外网上跑过（2027 女子半马、2027 顺德容桂两场都出了完整草稿）。

## 一句话原理

一条**研究任务**（job）进去，后台抓取来源网页 → 交给 DeepSeek 按固定 JSON 结构整理 → **逐字段回查原文引用** → 校验不过就拒绝入库 → 通过就写进**待审草稿**，等你审核。

## 它保证什么

| 保证 | 实现方式 |
| --- | --- |
| 只用真实网页内容，不允许模型凭记忆编 | 模型必须对 `name`/`start_date`/`city`/`categories` 逐字引用原文（≥8 字符），程序在抓到的正文里做子串比对，找不到就是不通过 |
| 官网必须是本次真的打开过的页面 | `official_url` 必须命中本次抓取的页面清单 |
| 证据必须有官方来源 | 证据里至少一条 `organizer` / `government` / `association`，纯媒体稿不够 |
| 查不到就留空，不补造 | 提示词强制 `null`，并把这些缺口写进 `gaps` 交给审核人 |
| 不覆盖你已处理的赛事 | 只写 `pending` 条目；已发布或已退回的不会被覆盖 |
| 不静默失败 | 抓不到页面、密钥无效、引用对不上，都会写成 `blocked` 并写明原因，不会当成"已完成" |

## 两种任务

| kind | 用途 | target 示例 |
| --- | --- | --- |
| `url` | 已知一场赛事的官方页面，让它整理成草稿 | 官网公告 URL 或线索 URL |
| `lead` | 只知道"某市某年有场马拉松"，让它先找官网再整理 | `2026 汕尾马拉松` |

`lead` 任务会先做一次网页搜索，把命中的页面抓下来；搜索不到才让模型猜 1–3 个可能的官网地址。只接受同时包含赛事关键词、城市、年份的页面，避免抓一堆无关页面浪费钱。

## 抓网页的现实限制（2026-11 实测）

- **官网常常是 http**：广东省内大量政府与赛事站点仍是 `http`，甚至用 8085/8443 端口。研究流水线已放开 `http/https` 任意端口，但仍强制"公网地址"校验（防 SSRF），带账号密码的链接一律拒绝。
- **编码经常标错**：不少政府站实际是 GBK/GB18030，响应头却写 utf-8。抓取时按"响应头 → meta charset → utf-8 → gb18030"顺序尝试解码，否则正文会变成乱码。
- **搜索引擎不可靠**（同一台机器、同一天实测）：
  - Bing（含 `format=rss`）能给真实链接，但中文查询经常只保留年份，返回日历和百科；
  - Sogou 结果相关，但连续请求第二次就出验证码；
  - 360 结果相关，但链接被包在 `so.com/link?m=` 里，直接请求返回 400，拿不到真实地址；
  - Baidu 返回 JS 壳页，解析不到结果。
  
  结论：`lead` 任务只把搜索当"尽力而为"。搜不到时任务 `blocked`，并明确提示"请把官方公告网址贴到「官方页面」一栏"——`url` 任务（你贴网址）才是可靠路径。

## 承办公司站群：目前最好用的入口（2026-11-26 实测）

广东不少路跑赛事的运营方是**广东新中体育集团（第一赛道）**，它把每场赛事做成一个子站。这条路径比搜索引擎可靠得多，因为页面是运营方自己维护的竞赛规程和报名须知。

| 地址 | 内容 |
| --- | --- |
| `https://www.sport-china.cn/race` | 承办方日历，SSR 直出 24 张卡片（地点/名称/起跑时间/详情 id），**没有分页**，只有"接下来的 24 场" |
| `https://www.sport-china.cn/sites` | 全部赛事子站清单（实测 66 个，其中与广东相关 19 个） |
| `https://<赛事>.sport-china.cn/` | 单场赛事子站，`/doc/<场次>/<文档>` 是竞赛规程、报名须知、参赛声明 |
| `https://app.sport-china.cn/race/` | App 壳，接口 `api.sport-china.cn` 全部返回 `code:204 请求路由错误`，**不要走接口** |

有的站点用自有域名而不是子域名，例如容桂是 `http://rg-marathon.com/doc/968/7606`（竞赛规程）、`/doc/968/7607`（报名须知）。所以"扫描子站"只能当线索，真正跑研究任务前要先确认页面能打开。

配套工具（都在 `server/tools/`）：

```powershell
# 1) 承办方日历里有哪些赛事、哪些我们还没有
python tools/operator_calendar.py

# 2) 扫一遍全部子站，看哪些有 2026 内容
python tools/scan_operator_sites.py --all

# 3) 拿子站页面跑研究任务（规程 + 报名须知一起喂）
python tools/research_worker.py --enqueue "2027万和顺德容桂马拉松" --city 佛山 --year 2027 `
  --seed-url "http://rg-marathon.com/doc/968/7606 http://rg-marathon.com/doc/968/7607"
```

`enqueue` 的 `--seed-url` 支持空格或逗号分隔的多个页面（最多 4 个），因为日期和规模通常在竞赛规程里、报名时间和费用在报名须知里，分开抓能让引用更容易对上。

## 查漏用的第三方聚合平台

`chinamarathon.com` 会把全国赛事按日期倒序列出来，适合发现"我们还没收录的赛事"。但它**不是田协官方**，卡片只有名称/日期/省市区，没有状态和报名信息，所以只用来发现线索，不能当发布依据。

```powershell
# 抓平台的赛事日历，只留广东的全马/半马，与数据库比对（含待审草稿）
python tools/scan_official_calendar.py --json research/official-calendar-gd.json
```

注意：平台首页**最多只翻 10 页（约 240 场）**，第 11 页返回 404，所以它只能覆盖最近的赛事。结论写进 `server/research/guangdong-gaps-2026.md`。

## 写库前的确定性后处理

模型判断有波动，能用规则算出来的就不赌模型：

| 规则 | 处理 |
| --- | --- |
| 报名截止日已过 → 报名状态应为已截止 | `_normalize_draft()` 用当前日期重算 `registration_status`（`closed` / `not_started` / `open`），覆盖模型结果 |
| 多个项目的名额完全相同 → 很可能是整场规模 | 把这些项目的 `participant_limit` **清空**，并在 `gaps` 里写明"来源里的规模 N 人是整场口径，请审核时按报名须知补填" |
| 场馆为空 → 起终点未公布 | 追加 gap"起终点未公布，场馆与各项目起终点留空" |

这三条都有单元测试（`server/tests/test_research.py::test_normalize_draft_*`）。
- **模型判断有波动**：同一个页面跑两次，可能一次判 `draft_ready`、一次判"缺少一手来源"。这不是数据变坏，重跑一次或换个更权威的公告页即可；连续两次都 blocked 才说明来源确实不够。
- **重复赛事会被拦**：同城、同日、同名的线索只保留一条。AI 换个网址再研究一次，会得到 `blocked`："同城同日已经有一条线索「…」，没有重复建立草稿"；若赛事库里已发布同一场，也会拒绝覆盖。

## 接口（都需要 `X-Admin-Key`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/admin/research/status` | 是否配好密钥、今日任务数/用量、队列长度 |
| POST | `/api/v1/admin/research/jobs` | 建任务；`run_now=true`（默认）当场跑完返回 |
| GET | `/api/v1/admin/research/jobs?status=&limit=` | 任务列表 |
| GET | `/api/v1/admin/research/jobs/{id}` | 单任务详情（含 gaps、错误、token） |
| POST | `/api/v1/admin/research/jobs/{id}/run` | 重跑 |
| POST | `/api/v1/admin/research/jobs/{id}/retry` | 失败后重试（`attempts` 回 0） |
| POST | `/api/v1/admin/research/run-queued?limit=` | 批量处理排队中的任务 |

任务状态：`queued` → `running` → `succeeded` / `blocked` / `failed`。

- `blocked`：**是给审核人看的结论**（证据不足、引用对不上、抓不到页面），不是系统故障。
- `failed`：重试次数用尽（网络/接口错误），可以手动 retry。

## 环境变量（写进 `server/.env`）

```dotenv
DEEPSEEK_API_KEY=sk-...        # 必填，不填则所有任务 blocked
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-chat
RESEARCH_RUN_ON_STARTUP=true   # 启动时自动补跑排队任务
```

可选：`LLM_MAX_TOKENS=2600`、`RESEARCH_MAX_PAGES=4`、`RESEARCH_PAGE_CHARS=6000`、`RESEARCH_DAILY_JOB_LIMIT=12`、`RESEARCH_DAILY_TOKEN_BUDGET=300000`。

## 为什么是"开机补齐"

你的电脑不能长期开机，所以没有常驻守护进程。做法是：任务先落库为 `queued`，后台下次启动时自动把排队的跑完（日志里会出现"开机补齐研究任务 N 个"）。

因此：

- 你不在电脑前时，不会有任何采集发生。
- 后台启动后才知道有没有新赛事，所以 App 里必须显示"数据更新于 X"，不要让用户以为实时。

## 命令行用法

```powershell
cd D:\RunTrace\server
$env:PYTHONIOENCODING='utf-8'

# 看状态
.\.venv\Scripts\python.exe tools\research_worker.py --status

# 把排队的跑完（退出即结束，适合放进启动脚本）
.\.venv\Scripts\python.exe tools\research_worker.py --once

# 长时间轮询（调试用，Ctrl+C 结束）
.\.venv\Scripts\python.exe tools\research_worker.py --loop --interval 60

# 单条重跑
.\.venv\Scripts\python.exe tools\research_worker.py --job <job-id>
```

## 钱和时间

- 一条任务通常抓 1–4 个页面、一次模型调用。2026-11-25 实测：只抓 1 个页面时，失败判定的任务约 2.3 千 token，成功出草稿约 5.1 千 token（DeepSeek 计费很便宜，但仍按量算）。
- 默认每天最多 12 条任务、30 万 token；超了当天不再接新任务（返回限流提示），避免一觉醒来账单失控。
- 单条任务最长 120 秒超时，5xx/429 自动重试 2 次。

## 它做什么、不做什么

**做**：抓已给的官方页面或搜索命中的页面、抽取字段、逐字核对引用、生成带来源的草稿、发现官网有新公告时给"更新草稿"（同一赛事复用同一条线索）。

**不做**：

- 不替你做"全网搜索广东有哪些赛事"——目录级查漏（P2）仍需要人来定口径、给线索；搜索只在 `lead` 任务里尽力找当届公告。
- 不绕过登录/验证码：微信公众号正文、需要登录的报名页抓不到，会写 `blocked` 并说明卡在哪。
- 不自动发布：草稿永远停在 `pending`，发布按钮只在你的审核页上。
- 不碰用户照片和私人数据。

## 调试线索

| 现象 | 先看 |
| --- | --- |
| 所有任务 `blocked`，原因含"未配置" | `server/.env` 没有 `DEEPSEEK_API_KEY`，改完要重启后台 |
| `blocked`，原因含"引用未在原文找到" | 模型在编，或页面是 JS 渲染（正文为空）。换成静态公告页再试 |
| `blocked`，原因含"抓不到"或"不是可公开访问的网页" | 页面需要登录/JS，或地址是内网；换成政府或媒体转载页 |
| `blocked`，原因含"自动搜索" | 搜索引擎没给出可读页面（见上文限制），改用 `url` 任务贴官方网址 |
| `blocked`，原因含"同城同日已有" | 赛事已在库里或队列里，避免重复；确需替换先删旧线索 |
| 任务一直 `queued` | 后台没重启，或 `RESEARCH_RUN_ON_STARTUP=false` |
| `failed` | 网络/接口错误用尽重试，`POST /jobs/{id}/retry` |
