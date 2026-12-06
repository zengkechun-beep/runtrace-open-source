# 把 RunTrace 托管到 GitHub（私有仓库）

> 历史记录：这里描述原开发仓库的私有备份方式。2026-12-06 起另用 `runtrace-open-source` 发布清理后的源码；不要将原私有仓库直接设为公开或推送旧历史。参见 [源码发布说明](open-source-release.md)。

目标：代码放在 GitHub 私有仓库里，本机每次提交后同步推上去，但仓库对所有人不可见（不开源）。

---

## 一、先明确几条边界

1. **不开源 ≠ 不备份。** 私有仓库只要你不加协作者，就只有你能看。GitHub 免费账号支持无限私有仓库。
2. **以下内容永远不进仓库**（`.gitignore` 已经排除）：`server/.env`（含管理密钥）、`server/.runtime/`（数据库本体）、`backups/`（数据库 dump）、`.logs/`、`unpackage/`。
3. 数据库内容不在 Git 里。数据靠 `backups/*.dump` 本地备份；如果你以后想让数据也上云，那是另一件事（见文末）。

---

## 二、一次性配置（只做一遍）

### 1. 在 GitHub 上建仓库

浏览器打开 https://github.com/new

- Repository name：`runtrace`（或 `paoji`，随你；建议 `runtrace`，与本地目录一致）
- 选 **Private**
- **不要**勾 "Add a README file"、".gitignore"、"license" —— 本地已经有内容了，勾了会冲突
- 点 Create repository

建好后页面会显示仓库地址，形如：

```
https://github.com/<你的用户名>/runtrace.git
```

### 2. 在本机绑定远程仓库

在 `D:\RunTrace` 打开 PowerShell（或 Git Bash），执行（把地址换成你自己的）：

```powershell
cd D:\RunTrace
git remote add origin https://github.com/<你的用户名>/runtrace.git
git remote -v
```

`git remote -v` 能打印出 fetch/push 两行就说明绑好了。

### 3. 第一次推送

```powershell
git push -u origin master
```

第一次会要求登录。两种方式任选：

- **推荐**：弹出的 Git Credential Manager 窗口里选 "Sign in with your browser"，浏览器登录 GitHub 即可，之后会记住。
- 或者用 **Personal Access Token**：GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token，勾 `repo` 权限；推送时用户名填 GitHub 用户名，密码栏粘贴 token。

`-u` 只需要第一次，它把本地 `master` 和 `origin/master` 绑起来，以后直接 `git push`。

---

## 三、以后的日常同步

每次改完想提交并同步，一条命令：

```powershell
D:\RunTrace\scripts\ship.cmd "fix(admin): 修复审核页日期显示"
```

它做的事：`git add -A` → `git commit -m "..."` → `git push origin master`。

不想用脚本也可以手动两条：

```powershell
git add -A
git commit -m "说明"
git push
```

想确认推没推上去：`git status` 显示 "Your branch is up to date with 'origin/master'"，或 `git log origin/master -1`。

---

## 四、想省事：提交后自动推送

在 `D:\RunTrace\.git\hooks\post-commit`（无扩展名，UTF-8 无 BOM）写入：

```sh
#!/bin/sh
git push origin HEAD --quiet || echo "push failed, run: git push"
```

注意：
- 每次 commit 都会等网络，推送失败也不影响本地提交（只打一行提示）。
- 如果你更想"先攒几个提交再一起推"，就别装这个 hook。

---

## 五、验证私有性

1. 退出 GitHub 登录（或用无痕窗口）访问 `https://github.com/<你的用户名>/runtrace`，应该 404。
2. 仓库页面标题旁应显示 **Private** 标签。
3. 想确认敏感文件没进仓库：

```powershell
cd D:\RunTrace
git ls-files | Select-String -Pattern "\.env|\.runtime|backups/|\.logs/"
```

应该没有任何输出。

---

## 六、以后如果要把数据也备份到云端

不建议把数据库 dump 直接提交进 Git（二进制大文件会把仓库撑爆，GitHub 单文件上限 100MB）。要云端备份，用对象存储（阿里云 OSS / 腾讯云 COS / Cloudflare R2）单独上传 `backups\*.dump`，和代码仓库分开。

---

## 七、当前状态（2026-11-25）

- 本地 `master` 分支，HEAD `90a17db`，**还没有配置 remote**，所以 `ship.cmd` 现在会拒绝执行并提示看本文。
- 工作区有 49 项未提交改动（今天的后台审核流程、周边资料、研究脚本等），按你的要求**先不提交**，等你检查完再一起提交。
