# 跑迹 RunTrace

面向广东跑友的 Android 赛事助手与个人跑马档案。查赛事、收藏报名计划、记录完赛成绩、整理照片与奖牌；个人资料保存在手机本地，无需注册登录。

[支持开发者](SUPPORT.md) · [参与贡献](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [MIT 许可证](LICENSE) · [素材与第三方服务](ASSETS.md)

## Android 用户直接安装

**[下载 RunTrace v1.0.3 安装包](https://github.com/zengkechun-beep/runtrace-open-source/releases/download/v1.0.3/RunTrace-v1.0.3-android.apk)** · [版本页面与校验文件](https://github.com/zengkechun-beep/runtrace-open-source/releases/tag/v1.0.3) · [安装说明](INSTALL.md)

普通用户只需下载 `.apk` 到安卓手机并安装，**不需要 HBuilderX、电脑后台、开发账号或自行编译**。Releases 下的 `Source code` 是开发者使用的源码，不是安装包。

首次安装已带有一份公共赛事资料，断网也可查看。联网后点击首页「更新公共赛事资料」或赛事页「更新资料」，默认直接获取内置公共快照，不需要填写服务器地址。快照发布时间会影响资料新旧，报名与交通信息仍以官方公告为准。

## 当前功能与边界

- 广东赛事列表、详情、来源链接、收藏、报名计划和公共赛事资料同步。
- 完赛记录、电子奖牌、赛事相册、足迹、分享卡及本地备份恢复。
- 周边地点搜索、独立公共交通攻略页，通过外部地图或浏览器查看目的地。
- 自愿支持入口：我的 → 关于与设置 → 支持开发者，可查看或保存原始微信收款码。无支付 SDK，打赏不解锁功能。

目前没有自己的交互地图、实时跨城路线 / 班次 / 票价查询或自动交通推荐。公共交通攻略仅整理有来源的车站、接驳与起终点信息，具体路线与时刻请在外部服务核实。

项目通过 GitHub 提供 Android 安装包与开源代码，当前未上架应用商店。Android 是主要目标；iOS / 小程序 / 普通浏览器没有完成兼容验证。2026-12-06 维护者反馈荣耀 90 GT 手机测试正常。网页版地图的模拟器搜索与返回流程已验证；高德、百度客户端跳转仍待逐项确认。仅 Releases 中明确提供的 APK 对应可下载版本，其他源码更新不代表已生成新安装包。

## 开发者快速开始

### App

1. 安装 HBuilderX，导入仓库根目录，使用 uni-app / Vue 3 运行方式。
2. 运行到 Android 模拟器或设备。数据库依赖原生 `plus.sqlite`，浏览器预览不能替代原生测试。
3. 默认使用随包赛事资料；主动更新时直接下载内置公共只读 JSON 快照。可在「我的 → 关于与设置」覆盖快照地址。
4. 只有明确填写自定义赛事服务地址后才优先请求该接口；Android 模拟器访问本机可填 `http://10.0.2.2:8000`。Fork / 自行分发请配置自己的服务和快照，不应把作者的公共存储当成长期服务承诺。

App 不需要服务端管理密钥。不要把 ADMIN_API_KEY、对象存储密钥或 AI 服务密钥写进客户端。

App 业务测试需要 Node.js 22.5+（包含 `node:sqlite`）：

```sh
node --test tests/
```

HBuilderX 的配置、原生运行时与打包方式依其实际版本和发行条款使用。当前辅助脚本 `check-sfc.mjs` / `check-bindings.mjs` 默认读取本机 `D:/HBuilderX` 的 Vue 编译器，其他机器需调整路径；它们只做静态检查，不能替代原生验收。

Fork 后自行分发时，请配置自己的 DCloud AppID、包名、签名、服务 / 快照地址和支持入口，并确认所用品牌与素材的授权。

### 可选的赛事后端与管理后台

后端为 FastAPI + PostgreSQL，管理后台为 Vue 3 + Vite。只使用公开快照时，手机不依赖本地后端在线。

1. 使用 Python 3.10+，创建虚拟环境并安装 `server/requirements.txt`。
2. 将 `server/.env.example` 复制为 `server/.env`，配置自己的 PostgreSQL 和随机管理密钥。示例用户名与口令仅供本机开发。
3. 在 `server/` 执行 `alembic upgrade head`，再启动 `uvicorn app.main:app --host 127.0.0.1 --port 8000`。
4. 在 `admin/` 执行 `npm ci` 和 `npm run build`，服务端默认从 `admin/dist` 提供管理页面。
5. Windows 本机运维也可参考 `scripts/start-runtrace.cmd` 与 [_doc/ops.md](_doc/ops.md)。旧文档中的本机目录是维护记录，请按自己的环境调整。

服务端测试：在独立测试数据库配置正确后，于 `server/` 执行 `python -m pytest -q`。测试会重建测试库，勿使用生产数据库。

本仓库不包含实际服务端配置、数据库、私钥、个人照片或构建产物；后端默认本地开发配置并不适合直接暴露公网。公开部署前需自行安排 TLS、访问控制、备份、更新和成本限制。

## 数据与隐私

成绩、个人资料、收藏、报名计划、奖牌与相册保存在本地 SQLite 和 App 私有文件目录。卸载 / 清除应用数据会丢失本地资料，请先完整备份，换机需手动恢复。个人资料没有云同步。

同步只拉取公共赛事资料，不上传个人成绩与照片。公开快照托管在对象存储，服务提供方会收到常规 IP / 请求信息。地图和来源链接仅在用户主动操作后交给外部服务，外部服务按自己的规则处理请求。

App 内隐私说明见 [pages/privacy/privacy.vue](pages/privacy/privacy.vue)，首次启动的原生提示也可离线查看同一份政策。DCloud 原生引擎会按其政策处理必要的设备、应用和故障信息；这与业务成绩 / 照片只保存在本机是不同的数据范围。当前没有广告或推广佣金；若未来增加，应先核对对应的许可与数据处理方式并更新说明。

## 目录

```text
pages/         首页、赛事、档案、相册、个人设置和支持页
components/    共用界面组件
services/      业务、同步、备份、媒体与外部地图入口
db/            SQLite 迁移与仓储
server/        可选的 FastAPI 服务、工具与研究资料
admin/         赛事管理后台
tests/         App / 数据库测试
static/        图标及支持收款码
scripts/       本机开发、校验与发布辅助脚本
_doc/          设计、运维和历史验收文档
```

## 开源、发布与维护

代码采用 MIT，允许修改和商业使用，需保留许可证。赛事公告、摄影作品、品牌和第三方服务不因本项目开源而获得额外授权，详见 [ASSETS.md](ASSETS.md)。Fork 分发时请移除或替换原作者收款码及支持地址。

对外源码仓库从清理后的当前源码开始建立全新历史；原私有仓库保留开发历史，不直接公开。检查与发布流程见 [_doc/open-source-release.md](_doc/open-source-release.md)。

目前由个人维护，无自动更新与个人云恢复。将来分发 APK 时需保留稳定签名、递增版本号、验证覆盖升级，并在 Releases 提供校验值与已知问题。GitHub 托管源码不能替代联网 App 公开运营时适用的隐私、备案或第三方许可要求。

欢迎 [提交反馈](https://github.com/zengkechun-beep/runtrace-open-source/issues) 或 [自愿支持开发者](SUPPORT.md)。
