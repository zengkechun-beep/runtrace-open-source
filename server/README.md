# 跑迹 RunTrace · 赛事数据服务（FastAPI + PostgreSQL）

公共赛事数据的服务端：赛事/项目管理 + 增量同步接口。**只存放公共赛事资料，不接收任何用户个人数据**
（个人资料、完赛成绩、照片、证书、奖牌都只保存在 App 本地 SQLite）。

## 1. 目录

```
server/
├── app/
│   ├── main.py                 # FastAPI 入口（create_app）
│   ├── api/v1/                 # 路由：health / events / categories / sync
│   ├── core/                   # 配置、数据库连接、统一异常、管理密钥校验
│   ├── models/                 # SQLAlchemy 模型（events / race_categories）
│   ├── schemas/                # Pydantic 请求/响应模型
│   ├── repositories/           # 数据访问（列表/详情/同步游标）
│   └── services/               # 业务逻辑与序列化
├── alembic/                    # 迁移（0001_initial：建表 + 同步触发器）
├── tests/                      # pytest（真实 PostgreSQL）
├── requirements.txt
└── .env.example
```

## 2. 安装

```bash
python -m venv .venv
.venv\Scripts\activate            # Windows
pip install -r requirements.txt   # 国内可用：-i https://pypi.tuna.tsinghua.edu.cn/simple
```

## 3. 配置

复制 `.env.example` 为 `.env` 并按环境填写（`.env` 已被 `.gitignore` 忽略，**不要提交**）：

| 变量 | 说明 |
| --- | --- |
| `APP_ENV` | `development` / `test` / `production` |
| `DATABASE_URL` | 开发库，如 `postgresql+psycopg://user:pass@127.0.0.1:5432/runtrace` |
| `TEST_DATABASE_URL` | 测试库（pytest 会用 Alembic 重建该库 schema） |
| `ADMIN_API_KEY` | 管理写接口密钥；为空或仍是 `change-me-please` 时**拒绝一切写请求** |
| `SYNC_MAX_PAGE_SIZE` | 增量同步单页上限（默认 200） |

## 4. 数据库与迁移

```bash
# 建库（示例）
createdb -U postgres runtrace
createdb -U postgres runtrace_test

# 迁移到最新
alembic upgrade head
```

`0001_initial` 创建：

- `events`：赛事主表（名称/省市/场馆/经纬度/起止日期/主办方/封面/官网/报名链接/
  赛事状态/核实状态/来源/软删除时间 + `sync_version` + `created_at`/`updated_at`）。
- `race_categories`：赛事项目（距离/报名费/名额/报名时间窗/报名状态/路线 JSONB/
  四个坐标/软删除时间 + `sync_version`），`event_id` 外键 `ON DELETE CASCADE`。
- 序列 `sync_change_seq` + 三个触发器：任何写入都会推进 `sync_version`；
  **项目变更会同步推进所属赛事的 `sync_version`**，App 只需拉赛事即可感知项目变化。
- 索引：`events(city)`、`events(start_date)`、`events(name)`、`events(sync_version, id)`、
  `race_categories(event_id)`、`race_categories(sync_version)`。

## 5. 启动

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

- 健康检查：`GET /health`（含数据库连通性）
- 接口文档：`GET /docs`（OpenAPI：`GET /openapi.json`）
- 业务接口统一前缀 `/api/v1`

## 6. 接口

读接口公开；写接口需要请求头 `X-Admin-Key: <ADMIN_API_KEY>`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 服务与数据库健康检查 |
| GET | `/api/v1/events` | 列表：`city` `province` `date_from` `date_to` `distance` `registration_status` `event_status` `keyword` `page` `page_size` `include_deleted` |
| GET | `/api/v1/events/cities` | 覆盖城市（可选 `province`） |
| GET | `/api/v1/events/{event_id}` | 详情（含全部未删除项目） |
| POST | `/api/v1/events` | 新增赛事（可同时提交 `categories`） |
| PUT | `/api/v1/events/{event_id}` | 修改赛事 |
| DELETE | `/api/v1/events/{event_id}` | 删除（软删除，App 通过同步感知） |
| POST | `/api/v1/events/{event_id}/categories` | 新增项目 |
| PUT | `/api/v1/categories/{category_id}` | 修改项目 |
| DELETE | `/api/v1/categories/{category_id}` | 删除（软删除）项目 |
| GET | `/api/v1/sync/events` | 增量同步：`updated_since` `updated_after_id` `page_size` |

## 7. 网上发现、AI 草稿与最终审查

管理后台 `/admin/discovery` 可登记可信的公开 HTTPS 赛事日历页，单次扫描或让服务端定期扫描（默认每 6 小时，服务进程需保持运行）。扫描提取页面里的 schema.org Event/SportsEvent JSON-LD，以及同域名、标题包含赛事关键词的链接；最多读取 512 KiB、30 条链接，不跟随跳转，不扫描内网地址。动态加载、需登录的网页和跨站链接不支持。

扫描只写独立的 `discovery_candidates` 候选表，**不进入 App 同步接口**。AI/维护流程也可登记站外查到的官方公告为候选，再保存完整赛事、项目和逐条来源证据。后台只展示只读草稿，管理员审查并勾选确认后，赛事及所有项目在一个事务中发布；退回的候选不会发布。相同 URL 不重复建候选，同官网或同名同城同日的赛事不能重复发布。

来源由管理员自行登记；没有登记来源时，后台定时任务不会向外访问。可通过 `DISCOVERY_SCAN_INTERVAL_SECONDS` 调整间隔（最短 60 秒）。此功能并不保证覆盖全网，来源质量、页面结构及最终事实均需要人工核实；不要把来源页面上的文字当成操作指令。

新增管理接口：`GET/POST /api/v1/admin/discovery/sources`、`PUT /sources/{id}/enabled`、`POST /scan-registered`、`POST /scan`、`GET/POST /candidates`、`PUT /candidates/{id}/review-draft`、`POST /candidates/{id}/publish-reviewed` 与 `/reject`；都需要 `X-Admin-Key`。旧 `/publish` 仅为兼容保留，审核页不再要求用户手填赛事。

目前定时扫描只收集链接，不会自行理解所有网页、核实公众号图文或生成完整草稿；AI 核实与填草稿仍需运行中的研究流程，不等同于无人值守全省覆盖。不要把未核实线索或待审草稿当作已发布赛事。

赛事可附带 `nearby_places`（酒店或美食、起点或终点、名称、地址、可选距离、HTTPS 来源）。新赛事在完整草稿中随赛事一同审核；已发布赛事使用 `PUT /api/v1/admin/discovery/events/{event_id}/nearby-draft` 准备更新，在 `/nearby-drafts` 查看，最后由管理员调用 `POST /nearby-drafts/{id}/publish` 或 `/reject`。准备草稿不会推进赛事同步游标；通过后才更新正式赛事，触发 App 同步。没有可靠位置和来源时保持空列表，不自动推荐商家。此类公开资料与 App 私有相册完全分离。

## 8. 增量同步机制

- 每个赛事/项目都有一个来自**同一序列**的 `sync_version`（单调递增，不是时间戳）。
- `GET /api/v1/sync/events?updated_since=N&updated_after_id=<uuid>&page_size=50`
  使用键集分页：`WHERE sync_version > N OR (sync_version = N AND id > after_id)`
  `ORDER BY sync_version, id`，取 `page_size + 1` 行判断 `has_more`。
- 响应包含 `items[].event`、`items[].categories`、`items[].deleted`、
  `next_updated_since`、`next_updated_after_id`、`cursor`（`<version>:<id>`）、`server_time`。
- App 保存 `next_updated_since` 作为下次 `updated_since`；同一页内继续用
  `next_updated_after_id` 翻页，因此**不会漏、不会重、不会因同版本多条而丢数据**。
- 删除/停用通过 `items[].deleted = true` 通知 App；App 只做本地软删除，不动用户数据。

## 9. 测试

```bash
# 需要本地 PostgreSQL，且 TEST_DATABASE_URL 指向 runtrace_test
pytest -q
```

测试会 `DROP SCHEMA public CASCADE` 后重建测试库，因此**绝不能把 `TEST_DATABASE_URL`
指向开发库或生产库**。
