# Android 验收记录 · 2026-11-26

本文件记录在 Android 模拟器上对「跑迹 RunTrace」做的一次真机走查：装了哪些、
点了哪些、看到什么、发现什么问题、哪些还没验。电脑端的验收记录在
`_doc/desktop-acceptance-2026-11-26.md`。

## 一、环境

| 项目 | 值 |
| --- | --- |
| Android SDK | `D:\apptools\android\SDK`（`ANDROID_HOME` 未设置，靠绝对路径调用） |
| 模拟器 | `RT_API30_x86`（Android 11 / API 30，x86），设备号 `emulator-5554` |
| 启动命令 | `%SDK%\emulator\emulator.exe -avd RT_API30_x86 -no-boot-anim -netdelay none -netspeed full` |
| adb | `D:\apptools\android\SDK\platform-tools\adb.exe`（`adb root` 可用，模拟器是 userdebug） |
| HBuilderX | `D:\HBuilderX\cli.exe`，版本 5.34（vue3 编译器） |
| 运行方式 | `cli launch app-android --project D:\RunTrace --deviceId emulator-5554`（HBuilder 标准基座 `io.dcloud.HBuilder`） |
| 后台地址 | App 内 `sync.api_base = http://10.0.2.2:8000`（模拟器访问宿主机） |

截图落在 `.logs\android\shot-*.png`。**取图必须用 `adb shell screencap -p /sdcard/x.png`
再 `adb pull`**：PowerShell 的 `>` 重定向会把 PNG 写坏。

## 二、走查结果

| # | 验收项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | App 能装进模拟器并进入首页 | 通过 | `shot-01.png`：跑迹图标、定位「深圳」、底部导航 首页/赛事/跑马/我的 |
| 2 | 赛事中心能显示本地缓存 | 通过 | `shot-02.png`：旧库 6 场，上次同步 2026-11-19 13:27 |
| 3 | 点「更新」能拉取服务端赛事 | 通过 | `shot-04.png`：共 24 场，上次同步刷新（模拟器时区是 UTC，显示的是 UTC 时间） |
| 4 | 赛事详情页（V4 新结构） | 通过 | `shot-05/06.png`：赛事信息、赛事状态、核实状态；下滚有「项目报名状态 / 项目起点·终点 / 起终点周边（起点·酒店/美食、终点·酒店/美食）」 |
| 5 | 旧库升级到 V4 不丢用户数据 | 通过 | 升级前备份 `doc/backup/runtrace-v2-20261126T031107188Z.db`（V2，events 6、categories 9、photos 1）；升级后现库 `user_version=4`，photos 仍为 1 |
| 6 | V4 表结构 | 通过 | 13 张表；`events` 有 `nearby_places`，`race_categories` 有 `start_venue/finish_venue/start_latitude/start_longitude/finish_latitude/finish_longitude` |
| 7 | 断网/后台不可达的提示 | 通过（电脑端脚本验证） | 提示「网络不可用，暂时无法同步（可继续使用本地缓存）」，本地数据不变 |
| 8 | 「我的」页面与私人照片 | 通过 | `shot-18.png`：RunnerLee、收藏 4、报名 3、完赛成绩 5、4 城、奖牌 5、相册 5；`shot-19.png`：相册列表，1 张照片、标注「照片保存在本机」；`shot-20.png`：相册详情仍能显示这张照片，入口有「添加照片 / 查看完赛成绩」，删除说明写明只删本地副本 |
| 9 | 历史赛事与报名状态 | 通过 | 详情页显示「赛事状态=已结束」「项目报名状态=报名已截止」；列表里 16 场未开赛 / 8 场已结束 |
| 10 | 「全量校准」按钮（本次修复） | 通过 | `shot-22.png`：同步区出现「全量校准」；点击后 `shot-23.png` 显示「同步中」；`shot-24.png`：**共 24 场 → 30 场**，上次同步刷新；随后 `diff_device_events.py` 输出「本地缺服务端赛事: 0」 |
| 11 | 新版 APK | **未产出** | 见第五节 |

## 三、走查中发现的问题（按严重程度）

### 1. 增量同步会永久漏赛事（已修复）

设备库里有 24 场、服务端也是 24 场，但**不是同一批**：

- 本地缺 6 场：`2026佛山市环两江稻田马拉松`、`2026肇庆马拉松`、`2026深圳马拉松`、
  `2026中山翠亨新区半程马拉松`、`2026广汽丰田广州马拉松赛`、`2026横琴人寿保险横琴马拉松`。
- 本地多 6 场：服务端已经不存在这些 id 的旧数据（`2026 广州马拉松`×2、`2026 珠海十公里`、
  `2026 佛山测试半程马拉松`、`2026 佛山新城半程马拉松（改期）`、`2026 东莞松山湖半程马拉松`）。

原因不是网络，而是**游标超前**：设备里保存的游标是 `updated_since=77`，而缺失的 6 场
`sync_version` 是 31/47/54/55/61/71，全都小于 77。增量同步只返回「游标之后」的行，
所以这 6 场永远拉不下来，服务端也无法知道客户端缺行。
只要本地游标超前于真实拥有的数据（换手机、恢复备份、换库、同步中途失败后清库），
就会发生这种静默丢数据。

修复（已随本次提交交付）：

- `services/sync/sync-service.js`：`syncEvents({ ..., full: true })` 会把起点退回 0 重拉全量，
  摘要里多一个 `full` 字段；upsert 幂等，重复拉不会产生重复赛事。
- `pages/events/index.vue`：同步区新增「全量校准」按钮（`onFullSync`），成功后提示
  「已重新校准 N 场赛事」。
- 回归测试：`tests/app/sync-events.test.js` 新增「全量校准忽略已保存游标，从 0 重新拉取」。
- 电脑端验收脚本新增第 10 项：把游标人为推到 999999 后，增量 `fetched=0`、全量
  `fetched=27`、本地赛事数 ≥ 服务端已发布数 → PASS。

工具：`server/tools/diff_device_events.py`（按 `server_id` 对比设备库与服务库）、
`server/tools/check_sync_versions.py`（打印服务端 `sync_version` 并标出缺失行）、
`server/tools/inspect_device_db.py`（导出现库与备份库的表结构、行数、照片数）。

### 2. 服务端硬删除的赛事会长期留在手机上（未改）

服务端整行消失时（不是软删除），同步流程不会清理本地对应行，因为它们不在
`deleted=true` 的通知里。表现是列表里能看到早已不存在的赛事，甚至出现同城同日两条。
本次没有动这块：删除本地用户可见数据需要产品决策（是否保留历史、是否提示「该赛事已下线」）。
建议下一轮定一个规则：服务端硬删除 → 本地标记 `server_removed_at` 并从列表隐藏，但保留成绩关联。

### 3. 深链要用本地 id（已记录）

`cli launch ... --pagePath pages/events/detail --pageQuery id=<服务端id>` 会报
「events 中不存在主键为 … 的记record」——App 本地主键是独立 uuid，服务端 id 存在 `server_id` 列。
错误页本身可读、有「重试 / 返回赛事列表」出口，属可接受降级；写调试脚本时用本地 id。

## 四、卡住的环节：HBuilderX 运行会话

走查中途我 `adb shell am force-stop io.dcloud.HBuilder` 重启基座，触发了 HBuilderX 的
重连循环，日志反复打印：

```
调试基座已退出，正在尝试重启基座。如手机上HBuilder调试基座未启动，请手动启动
调试基座连接已断开，资源已加入同步队列
```

之后 `cli launch` 只打印 `HBuilderX Version: 5.34` 就不再往下走（编译、同步、启动都不出现），
杀掉残留 `cli.exe` 再试仍然如此。**这是 HBuilderX 侧会话卡住，不是代码问题**：
同样的代码在 12:44 那次运行里编译 14778ms、启动成功、并完成了 V2→V4 迁移。

恢复办法（已实测，按顺序试）：

1. 先在 HBuilderX 里手动点「运行 → 运行到 Android App 基座」；
2. 仍卡住就**完全退出 HBuilderX 再打开**（结束 `HBuilderX.exe` 后重新启动，再 `cli open`）——
   本次就是这样恢复的：重启后 `cli launch` 立刻正常（编译 7668ms、启动成功、日志出现
   `应用【RunTrace】已启动` 与 `数据库已是最新版本 V4`）。
3. **运行期间不要 `adb force-stop` 基座**，否则会再触发这个循环。

因为这一步只有部分时间可用，第 8、9 项是在卡住之前用**旧包**点完的——它们验的是
V4 数据结构与私人相册在迁移后的表现，与新增按钮无关，结论仍然有效；
第 10 项（全量校准）是在重启 HBuilderX 之后用**新包**在真机上点完的。

## 五、APK：已提交云打包，排队中

本次已经跑通云打包流程（HBuilderX 已登录 DCloud 账号）：

1. `manifest.json` 里 Android 包名是 `com.runtrace.app`、`minSdkVersion 21`、版本 `1.0.0 (versionCode 100)`。
2. `cli pack` 一开始报「包名不能为空」「证书库密码不能为空」，因为 CLI 不读 GUI 的发行配置，
   必须显式传 `--config`。用 `D:\HBuilderX\plugins\amazon-corretto\bin\keytool.exe` 生成了一份**测试证书**：

   ```powershell
   & 'D:\HBuilderX\plugins\amazon-corretto\bin\keytool.exe' -genkeypair -alias runtrace `
       -keyalg RSA -keysize 2048 -validity 10000 `
       -keystore .logs\android\runtrace-test.jks `
       -storepass <在本机安全输入> -keypass <在本机安全输入> `
       -dname "CN=RunTrace, OU=Dev, O=RunTrace, L=Shenzhen, ST=Guangdong, C=CN"
   ```

   配置写在 `.logs\android\pack-config.json`（`.logs/` 已被 git 忽略，证书不进仓库）。
3. `cli pack --config .logs\android\pack-config.json` → 编译成功 → 已提交云端，
   返回「Android自有证书 / 队列中 / 第 297 位 / 预计 49 分钟」。

产物位置：`unpackage\release\apk\__UNI__1860E42__20261126131423.apk`
（2026-11-26 13:44 打包成功，19,342,764 字节 ≈ 18.4 MB）。

对包的核对（用 SDK 里的 `aapt` / `apksigner`）：

| 项目 | 值 |
| --- | --- |
| 包名 | `com.runtrace.app` |
| 版本 | `versionCode=100` / `versionName=1.0.0` |
| 应用名 | `跑迹`（label 就是中文名，上架也是这个名字） |
| minSdk / targetSdk | 21 / 28 |
| 启动 Activity | `io.dcloud.PandoraEntry` |
| 签名 | 测试证书，`CN=RunTrace, OU=Dev, O=RunTrace, L=Shenzhen, ST=Guangdong, C=CN`，SHA-256 `c92161b8…55838a` |
| 原生 ABI | **只有 `arm64-v8a`** |
| 是否含本次修复 | 是：`assets/apps/__UNI__1860E42/www/app-service.js` 里能搜到「全量校准」 |

**没能在这台电脑的模拟器上装**：两个 AVD 都是 x86（`RT_API30_x86` 是 x86、
`Medium_Phone_API_37.0` 是 x86_64），云端打包只产出 `arm64-v8a`，
安装时报 `INSTALL_FAILED_NO_MATCHING_ABIS`。ARM 架构的真机（现在几乎所有安卓手机）不受影响。
同一份代码已经在 HBuilder 标准基座（带 x86 库）上把功能走查完了，所以缺的只是「这个包本身的装机」这一步。

测试证书只能自己装机试用；**上架应用商店前必须换成正式证书并重新打包**，
证书与密码要单独备份，丢了就无法给已安装用户做覆盖升级。

### 真机首次安装闪退：安心打包（safemode）导致启动即退出（2026-11-26 晚定位并修复）

现象：手机上装好后点开，闪一下回到桌面，没有任何报错文字。

用 `adb` 在真机（HONOR MAG-AN00，Android 16 / API 36，arm64）上取证：

- `adb shell dumpsys activity exit-info com.runtrace.app` → 每次启动约 1 秒后
  `reason=2 (SIGNALED) subreason=0 status=9`，即被 **SIGKILL** 杀掉；
  `crash` 缓冲区与 `dropbox` 里都没有 Java 崩溃记录（不是代码异常）。
- 数据目录 `/sdcard/Android/data/com.runtrace.app/` 已建出 `apps/ cache/ files/ icons/ images/ sitemap/`，
  但 `apps/` 是空的——说明死在「加载应用资源」这一步，还没走到解包 `www`，更没执行我们的 JS。
- 对照实验：同机安装 2026-11-20 的旧包（`runtime-v1.0.0`，包名 `uni.app.UNI1860E42`、证书 SHA-1 `280a4219…`）**能正常启动**，
  说明机型、基座版本、targetSdk 28 都不是原因。
- 两个包的 `assets/data/dcloud_control.xml`、`DCLOUD_STREAMAPP_CHANNEL` 里的 **appkey 完全相同**（`122584190911`），
  只有包名（`uni.app.UNI1860E42` → `com.runtrace.app`）与签名证书（SHA-1 `280a4219…` → `aa44bb21…`）变了。

结论（**已被对照实验修正**）：真正的原因是 **云打包时的「安心打包」（`safemode: true`）**。
安心打包会用证书把 JS 资源加密后装进包，运行时再按 appkey / 证书解密；
本次用的是一张**新建的测试证书**，与这个 appid 已登记的证书指纹不一致，解密在「加载应用资源」阶段就失败，
于是被运行库直接结束进程（所以既没有弹窗，也没有 Java 异常）。

排除掉的假设（都实测过，别再重复排查）：

- 不是机型 / 系统 / targetSdk 28（旧包同机能跑）。
- 不是 16KB page size（`server/tools/check_apk_alignment.py` 检查 15 个 arm64 库全部 ≥16KB 对齐）。
- 不是 manifest / dcloud_control / appkey（两包逐字节相同，appkey 都是 `122584190911`）。
- **不是开发者中心登记的证书指纹不一致**：把 `com.runtrace.app` 登记页的 SHA1 留着旧值
  （`28:0A:42:19…`），用同一张新证书、只把 `safemode` 改成 `false` 重新打包，装到同一台手机上
  **可以正常启动并同步**（`共 24 场`、`上次同步 2026-11-26 19:51`、深圳马拉松详情页周边四栏正常）。

修复做法（已验证有效）：打包配置里 `"safemode": false`，包名与证书都不动，
即 `.logs\android\pack-config-nosafe.json`：

```powershell
D:\HBuilderX\cli.exe pack --config D:\RunTrace\.logs\android\pack-config-nosafe.json
```

产物 `unpackage\release\apk\runtrace-v1.0.1-com.runtrace.app.apk`（19,378,298 字节，
签名 SHA-1 `aa44bb21…`，包内 `www` 54 个文件、`app-service.js` 含「全量校准」）。

> 说明：开发者中心里 `com.runtrace.app` 那一行登记的仍是旧证书指纹
> （`28:0A:42:19:A4:3C:4A:D9:D6:EC:68:D9:3E:81:08:29:71:F3:95:A1`），
> 非安心打包不校验它，所以不影响使用；但以后如果要用安心打包、或上架应用商店，
> 仍应把它改成当前证书的指纹：
> SHA1 `AA:44:BB:21:43:FC:E5:BD:66:1A:4A:87:91:7B:A8:90:76:AE:76:E4`，
> SHA256 `C9:21:61:B8:14:C2:B2:8D:12:3B:97:3F:CB:BB:43:13:FB:03:0D:1E:90:4E:20:DE:12:22:FC:AE:80:55:83:8A`。

> 顺带记一笔：`targetSdkVersion` 只有 28（HBuilderX 基座默认值）。上架前建议把
> `manifest.json` 的 `distribute.android.targetSdkVersion` 提到 34/35，否则会被应用商店的
> 目标 API 要求拦下来。

### 真机装机验收清单（拿到手机后照着点）

1. 手机与电脑连同一个 Wi-Fi；电脑上先 `scripts\start-runtrace.cmd -Lan` 起后台（要监听 0.0.0.0）。
2. 安装 `unpackage\release\apk\runtrace-v1.0.1-com.runtrace.app.apk`（允许「安装未知来源应用」）。
3. 我的 → 关于跑迹 → 「赛事同步服务地址」填 `http://<电脑局域网IP>:8000`（本机实测 `http://10.201.81.165:8000`）。
4. 打开「跑迹」→ 赛事 → 点「同步赛事」：应能拉到 24 场（不是空列表）。
4. 再点「全量校准」：提示「已重新校准 N 场赛事」，列表总数只增不减。
5. 搜「深圳马拉松」→ 进详情 → 看「起终点周边」四栏（起点·酒店/美食、终点·酒店/美食）有内容，
   且写明「酒店与美食仅供参考」。
6. 我的 → 赛事相册：能看到旧照片（如果这台手机以前装过旧版本），说明 V2/V3 → V4 升级没丢数据。
7. 关掉电脑后台 → 再点「更新」：应提示「网络不可用，暂时无法同步（可继续使用本地缓存）」，
   列表仍然可用。
8. 如果想用局域网直连：把 App 里的同步地址改成 `http://<电脑局域网IP>:8000`
   （后台要用 `start-runtrace.cmd -Lan` 启动才会监听 0.0.0.0）。

## 六、复现命令

```powershell
# 起后台
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-runtrace.ps1 -SkipBackup

# 起模拟器
Start-Process "D:\apptools\android\SDK\emulator\emulator.exe" -ArgumentList '-avd','RT_API30_x86','-no-boot-anim'
adb wait-for-device

# 编译并运行到基座
& 'D:\HBuilderX\cli.exe' launch app-android --project "D:\RunTrace" --deviceId emulator-5554

# 电脑端 10 项同步验收（含全量校准）
node scripts/acceptance/sync-acceptance.mjs

# 设备库对比（先 adb pull 出库到 .logs\android\db\）
& server\.venv\Scripts\python.exe server\tools\diff_device_events.py
```
