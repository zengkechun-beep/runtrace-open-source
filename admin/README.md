# 跑迹 RunTrace 赛事管理后台（Vue 3 + Vite）

轻量管理后台，用于维护公共赛事资料与多项目报名信息，并通过既有的 `/api/v1/sync/events` 增量同步下发到 App。

## 技术栈

- Vue 3（options API）+ Vue Router 4
- Vite 6（开发热更新、生产构建）
- 无 UI 组件库、无状态管理依赖，样式写在 `src/styles.css`

## 目录

```
admin/
├── index.html
├── vite.config.js        # base=/admin/，开发期把 /api、/health 代理到 FastAPI
├── package.json
└── src/
    ├── main.js
    ├── App.vue           # 顶部导航 + 退出
    ├── router.js         # /login /events /events/new /events/:id /import /discovery
    ├── styles.css
    ├── api/
    │   ├── client.js     # fetch 封装：自动带 X-Admin-Key、统一错误结构
    │   ├── events.js     # 赛事/项目/导入接口 + 枚举文案
    │   └── discovery.js  # 网上发现/候选审核接口
    └── views/
        ├── LoginView.vue
        ├── EventListView.vue
        ├── EventFormView.vue   # 赛事编辑 + 项目维护 + 核实动作
        ├── ImportView.vue      # 模板下载 / 预检查 / 确认导入 / 结果
        └── DiscoveryView.vue   # 来源维护 / AI 草稿只读审查 / 发布或退回
```

## 开发

```bash
cd admin
npm install          # 本机可用 npm 镜像：--registry=https://registry.npmmirror.com
npm run dev          # http://127.0.0.1:5173/admin/
```

开发期由 Vite 代理 `/api` 与 `/health` 到 `http://127.0.0.1:8000`，因此需先启动服务端：

```bash
cd server
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## 生产（同源部署）

```bash
cd admin
npm run build        # 产物在 admin/dist
cd ../server
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

FastAPI 启动时会自动挂载 `admin/dist`：

- `/admin` → `/admin/`，返回 SPA 入口
- `/admin/<任意前端路由>` → 回退 `index.html`（刷新不 404）
- `/admin/assets/*` → 构建产物静态文件
- `/api/v1/*` 与 `/health` 不受回退影响

构建产物目录可用环境变量 `ADMIN_DIST_PATH` 覆盖；目录不存在时跳过挂载，不影响 API。

## 管理密钥

- 密钥来自服务端环境变量 `ADMIN_API_KEY`，请求头为 `X-Admin-Key`。
- 前端只在登录页输入，存放于 **sessionStorage**（关闭标签页即清除），不写入构建产物、不使用 localStorage。
- 任何写接口（新增/修改/删除/核实/导入）都必须带密钥；公开查询与同步接口不需要。

## 网上发现

「广东赛事审核」页只要求最后审查：AI/维护流程登记官方线索、补齐赛事与项目、附上来源证据后，你可以查看并发布或退回。未补齐的线索不可发布，不会直接同步到手机。公开赛事日历可定期扫描，但扫描本身只收集链接、并非全自动 AI 核实；动态网页和跨域链接受限，详见 `server/README.md`。

赛事草稿还可附起点/终点附近酒店、美食和逐条来源；已发布赛事的周边资料在同页独立审核，通过前不会修改正式赛事。没有可靠来源的地点不显示推荐。用户拍摄的赛事照片只保存在 App 的私人相册，不属于周边资料，也不会随公共赛事数据同步。

## Excel 导入

1. 点击「下载导入模板」获取 `runtrace-event-import-template.xlsx`（两个工作表：`赛事信息`、`赛事项目`）。
2. 选择文件后「上传并预检查」：服务端解析并在内存里校验（不写正式库），返回错误/警告清单、疑似重复赛事、可导入统计与一次性 token。
3. 确认无误后点「确认导入」：整批在一个事务里写入，失败整体回滚；token 单次使用，过期需重新上传。
4. 「下载错误报告」导出导入结果 JSON（含失败行号与原因）。

导入接口：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/admin/import/template` | 下载 xlsx 模板 |
| GET | `/api/v1/admin/import/template/descriptor` | 模板结构说明（字段/必填/枚举） |
| POST | `/api/v1/admin/import/precheck` | 上传文件预检查（不写库） |
| POST | `/api/v1/admin/import/confirm` | 用 token 确认导入（单次、事务） |

## 与 App 同步的关系

后台只改服务端 PostgreSQL；App 通过既有同步接口增量拉取。项目删除统一走服务端软删除，App 依据本地是否有收藏/报名/完赛记录决定保留或清理，因此后台操作不会破坏用户数据。
