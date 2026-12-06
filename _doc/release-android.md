# Android 发布：从代码到跑友手机（2026-11-29）

> 最新公开安装包：GitHub Releases 的 [v1.0.3](https://github.com/zengkechun-beep/runtrace-open-source/releases/tag/v1.0.3)，构建号 104。普通用户只需安装 APK，默认直接使用内置公共快照。下面保留开发打包与签名注意事项；本次结果见 [v1.0.3 发布说明](releases/v1.0.3.md)。

目标：给「自己 + 几个跑友」一个**能装、能解释权限、能长期用**的 APK。不走应用商店。

## 0. 现状

- 包名 `com.runtrace.app`，appid `__UNI__1860E42`，`minSdkVersion 21`，`targetSdkVersion 35`（2026-11-29 从默认 28 提上来）。
- 上一版 APK（`unpackage/.../runtrace-v1.0.1-...apk`）是用本机自签测试证书 `runtrace-test.jks` 打的，`safemode:false`、仅 `arm64-v8a`。
- 自签测试证书能覆盖升级自己打的包，但证书名/口令是当时随手定的，不适合长期用；正式分发前建议换成一次建好、口令记牢的自有证书。

## 1. 生成自有签名证书（一次，之后一直用）

HBuilderX → 菜单「发行 → 原生 App 云打包」→ Android → 证书区点「如何生成证书」会给出图形化工具；或者本机有 JDK 时命令行生成：

```
keytool -genkeypair -v -keystore runtrace-release.keystore -alias runtrace \
  -keyalg RSA -keysize 2048 -validity 36500 \
  -storepass <自己定> -keypass <同上> \
  -dname "CN=RunTrace, OU=Personal, O=RunTrace, L=Guangzhou, ST=Guangdong, C=CN"
```

要点：
- 有效期给足（36500 天），证书丢了就再也无法覆盖升级——把 keystore 和口令放到密码管理器，**不要提交进仓库**（`.gitignore` 已排除 `*.keystore`/`*.jks`）。
- 口令不要写在任何会提交的文件里。
- 生成的 `.keystore` 同时用于云打包的「自有证书」选项。

**已有安装用户时**：同一包名覆盖升级需要沿用原签名；不要为了开源直接更换证书，否则用户可能需要卸载重装。证书、口令与备份仅在自己的安全存储中保管，不写入公开仓库。发布新包前先导出个人数据，验证旧版到新版的覆盖安装与恢复。

历史验收文档曾出现测试签名口令；当前文件已移除，但原私有仓库历史仍有记录。因此公开源码应使用通过审查的全新历史导出，不能直接将原仓库切换为公开。此处修改不会更改本地证书。

## 2. 云打包

HBuilderX → 发行 → 原生 App 云打包：

1. 平台勾 **Android**，包名 `com.runtrace.app`。
2. 证书选「使用自有证书」，填 keystore 路径、别名、口令。
3. 取消勾选「快速安心打包（safemode）」——上一轮真机闪退就是它的证书不匹配导致的。
4. 打包完成后 APK 落在 `unpackage/release/apk/`。
5. 装机自测：冷启动 → 首页「资料更新至」→ 赛事列表 → 详情周边 → 同步（本机关掉时应自动用快照）。

## 3. 发给人之前要确认

- [ ] 首启能看到隐私政策入口（我的 → 关于与设置 → 查看完整隐私政策），权限用途写得和实际一致。
- [ ] 关掉电脑，手机上点「同步」能拿到快照数据（证明不依赖本机）。
- [ ] 版本号：`manifest.json` 的 `versionName` / `versionCode` 每次发版 +1（`versionCode` 必须递增，否则不能覆盖安装）。
- [ ] 安装说明：允许「安装未知来源应用」；首次打开授予相机/相册权限的理由。
- [ ] 告知跑友：数据只在本机，换手机不会自动带走，先用「完整备份」导出。

## 4. 分发

源码通过 GitHub 公开，APK 在完成独立构建、签名与设备验收后通过 Releases 分发。开源源码与联网 App 的公开运营是不同事项；公开分发前仍须核对适用的备案、隐私和第三方服务要求。当前不走应用商店。

## 5. 升级与回滚

- 每次发版前 `scripts\ship.cmd` 提交并打 tag，APK 与 `versionCode` 一起记录在 `_doc/release-notes.md`。
- 用户侧覆盖安装即可保留本地数据；`versionCode` 相同的包不能覆盖，必须递增。
- 数据库迁移只在 App 启动时跑，升级前会自动备份到 `_doc/backup/`（保留 3 份）。
