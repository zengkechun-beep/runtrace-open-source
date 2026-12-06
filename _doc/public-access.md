# 让 RunTrace 从公网访问（2026-11-29）

> **现状（2026-11-29 晚）：方案 A 已落地并在每天自动运行。**
> 快照地址 `https://runtrace-snapshot.oss-cn-shenzhen.aliyuncs.com/runtrace/snapshot-latest.json`，
> 任务计划 `RunTraceSnapshot` 每天 09:00 导出并上传；App 已内置该地址，新装即用。
> 下面 A/B/C 的比较与操作步骤保留作背景，具体运维以 `_doc/ops.md` 第六节为准。

> 先说清楚一件事：你说的「公网访问」其实是两个不同的需求，混在一起会花冤枉钱。
>
> 1. **手机在任何地方都能拿到赛事数据**（你、几个跑友，只用来看）。
> 2. **你在任何地方都能改数据**（打开后台加赛事、审草稿）。
>
> 第 1 件用「静态快照」就能解决，**每月 0 元、不用备案、不用云服务器**，App 已经支持。
> 第 2 件才需要公网服务，而它有真实的安全代价（后台密钥等于数据库写权限）。分开做。

---

## 一、三条路对比

| | A. 静态快照（推荐） | B. 家里电脑 + 隧道 | C. 云服务器 |
| --- | --- | --- | --- |
| 手机随时可用 | ✅ | ⚠️ 电脑必须开着 | ✅ |
| 数据新鲜度 | 每天/每次手动发布一次 | 实时 | 实时 |
| 后台能否外部访问 | ❌（保持本机） | ✅ 但需加保护 | ✅ 但需加保护 |
| 费用 | ≈0 元/月 | 0 元/月（固定域名 +30–60 元/年） | 24–40 元/月 + 域名 |
| 备案 | 不需要 | 不需要 | 大陆节点必须 ICP 备案 |
| 要你做什么 | 开个存储桶、建一把只写密钥 | 装一个命令行工具 | 买服务器、买域名、备案、迁移 |
| 适合 | 现在（自己 + 几个跑友） | 想随时看到最新数据 | 以后真要做成公开产品 |

**结论：先做 A。** 你已经在这条路上（P7 已完成），只差一个能放文件的桶。B 可以随时加，C 现在做是浪费。

---

## 二、路线 A：静态快照（推荐，约 30 分钟）

### 原理

```
你电脑（后台 + PostgreSQL）
   └─ 每天跑一次 export_snapshot.py
        └─ snapshot-latest.json（约 64 KB）
             └─ 上传到对象存储（公共读）
                  └─ https://…/snapshot-latest.json
                       └─ 手机：连不上电脑时自动拉这个文件
```

手机上的 App 优先连你电脑；连不上就用快照整体校正本地数据。快照里带版本号和 sha256，手机不会把旧数据覆盖成新的。

### 你要做的 6 步（以阿里云为例，腾讯云 COS 完全同理）

1. **注册实名**：登录 https://www.aliyun.com ，完成个人实名认证（支付宝扫脸，几分钟）。
2. **开通 OSS**：控制台搜索「对象存储 OSS」→ 开通（免费，不买资源包也行）。
3. **建一个 Bucket**：
   - 地域：**华南 1（深圳）**（离你近，快）
   - 名称：`runtrace-snapshot`（全球唯一，被占用就加后缀，如 `runtrace-snapshot-zkc`）
   - 读写权限：**公共读**（只能读，写要靠密钥）
   - 其他全部默认；**不要**开「静态网站托管」（开了反而要备案）
4. **记下两个值**：Bucket 名、Endpoint（形如 `oss-cn-shenzhen.aliyuncs.com`）。
5. **建一把「只写」密钥**（别用主账号的 AccessKey）：
   - 控制台搜「RAM 访问控制」→ 用户 → 创建用户 → 勾选「OpenAPI 调用访问」
   - 得到 `AccessKeyId` / `AccessKeySecret`（Secret 只显示一次）
   - 给这个用户加一条**自定义权限策略**，只允许往这个桶的 `runtrace/` 目录写：
     ```json
     {
       "Version": "1",
       "Statement": [
         {
           "Effect": "Allow",
           "Action": ["oss:PutObject"],
           "Resource": ["acs:oss:*:*:runtrace-snapshot/runtrace/*"]
         }
       ]
     }
     ```
6. **把这四个值发我**：Endpoint、Bucket、AccessKeyId、AccessKeySecret。
   我写进 `server/.env`（`.gitignore` 已排除，不会进 git），并加上传代码 + 每天自动发布。

### 我做什么（拿到值之后）

- `scripts/publish-snapshot.ps1` 加 `-Upload`：导出后直接 PUT 到 OSS，并保留最近 10 版。
- 加一个 Windows 任务计划（每天 09:00 跑一次；电脑没开就跳过，不报错）。
- 把公网地址写进 App 的默认值，跑友装上就能用，不用手填。
- 出一页「安装 + 首次使用」说明给跑友。

### 你的公网地址长这样

```
https://runtrace-snapshot-zkc.oss-cn-shenzhen.aliyuncs.com/runtrace/snapshot-latest.json
```

浏览器打开能看到一段 JSON 就说明成了（文件是 64 KB，会直接显示或下载，都正常）。

### 费用（按量计费，基本是 0）

- 存储：64 KB × 10 版 ≈ 0.64 MB → 约 0.0001 元/月
- 上传请求：每天 1 次 → 30 次/月 → 约 0.0004 元
- 下载流量：每人每天 64 KB，5 个人 ≈ 9.6 MB/月 → 约 0.005 元

合计不到 1 分钱。真要放心，买个 5 GB 存储包（约 5 元/年）就封顶了。

### 验证（3 分钟）

1. 浏览器打开上面那个地址 → 看到 JSON。
2. App「我的 → 关于 → 离线快照地址」填进去。
3. **把后台停掉**（`scripts\stop-runtrace.cmd`），回赛事页下拉同步 → 应提示「已用离线快照更新 29 场」，列表照常有数据。
4. 首页顶部应显示「资料更新至 …」。

### 腾讯云 COS 的差异（如果你更熟腾讯云）

- 地域选「广州」，Endpoint 形如 `cos.ap-guangzhou.myqcloud.com`
- 权限用「公有读私有写」
- 密钥用「访问管理 CAM → 子用户 + 自定义策略」，同样只给 `PutObject`
- 地址形如 `https://runtrace-snapshot-1250000000.cos.ap-guangzhou.myqcloud.com/runtrace/snapshot-latest.json`

---

## 三、路线 B：家里电脑 + Cloudflare 隧道（免费，电脑得开着）

**什么时候选它**：你想在手机上随时看到「今天刚改的」数据，而不是等每天那一次快照。

### 最简做法（临时地址，5 分钟）

```powershell
winget install --id Cloudflare.cloudflared
# 先确认后台已经起来
.\scripts\start-runtrace.cmd
# 另开一个窗口
cloudflared tunnel --url http://127.0.0.1:8000
```

输出里会出现一行 `https://xxxx-xxxx.trycloudflare.com`，这就是公网地址，填进 App 的「服务地址」即可。

缺点：**每次重启地址都会变**，电脑关机就断，Cloudflare 在境内偶尔慢。

### 固定地址（+30–60 元/年，推荐如果你长期用）

1. 买个域名（阿里云/腾讯云/Namesilo 都行，`.top`/`.xyz` 二三十块一年）。
2. 把域名 NS 改到 Cloudflare（免费套餐即可）。
3. 电脑上执行：
   ```powershell
   cloudflared tunnel login
   cloudflared tunnel create runtrace
   cloudflared tunnel route dns runtrace api.你的域名.com
   ```
4. 写 `%USERPROFILE%\.cloudflared\config.yml`：
   ```yaml
   tunnel: <create 时给的 UUID>
   credentials-file: C:\Users\你\.cloudflared\<UUID>.json
   ingress:
     - hostname: api.你的域名.com
       service: http://127.0.0.1:8000
     - service: http_status:404
   ```
5. 装成服务，开机自启：`cloudflared service install`
6. App 里填 `https://api.你的域名.com`。

**不需要 ICP 备案**：服务器在你自己家，出口在 Cloudflare 境外节点，不落在境内机房的域名才要备案。

### 必须注意的安全问题

这条隧道会把 `/admin/`、`/api/v1/admin/*` **一起暴露到公网**。虽然写接口要 `X-Admin-Key`，但那把钥匙等于数据库写权限，不该放在公网上赌。二选一：

- **（推荐）拆只读实例**：我加一个 `scripts\start-public.cmd`，只挂 `events / categories / sync / snapshot / health` 这几组只读路由，监听另一个端口（如 8001），隧道只连 8001。后台永远只在本机。
- **Cloudflare Access**：给域名加一层邮箱验证码（Zero Trust 免费版 50 人以内），不登录看不到任何页面。

---

## 四、路线 C：云服务器（现在不做，只在决定「对外做产品」时启动）

**触发条件**：你要给陌生人用、要 7×24、要 App 里搜全国赛事。现在 29 场数据、3 个用户，做这个是纯投入。

真要做时的清单：

1. 轻量应用服务器 2 核 2G / 3–5M，广州或上海，约 24–40 元/月（新用户首年常有优惠）。
2. 系统 Ubuntu 24.04，装 PostgreSQL 16 + Python 3.12 + venv + uvicorn + Caddy（自动 HTTPS）+ systemd 守护。
3. 数据迁移：本机 `pg_dump` → 服务器 `pg_restore`；之后每天 `pg_dump` 传到对象存储。
4. 域名 + **ICP 备案**（大陆节点必须，个人可备、免费、要域名实名、2–3 周）。不想备案就选香港/新加坡节点，延迟高 50–100ms。
5. 后台保护：HTTPS + 强口令 + IP 白名单（或继续走隧道），数据库端口绝不对外。
6. 监控：`/health` + 每日备份告警 + 日志轮转。

这不是几天的事，而且一旦上线就得一直养着。**等你决定「要做成公开产品」再谈。**

---

## 五、安全底线（不管走哪条路）

- `ADMIN_API_KEY` 等于数据库写权限：不贴群、不发截图、不进 git（现在在 `server/.env`，已被忽略）。
- 公网只给读：`/api/v1/events`、`/categories`、`/sync`、`/snapshot`、`/health`。写接口只在本机。
- 数据库（55432 端口）永远只监听 127.0.0.1。
- 备份别只留本机：`backups\` 里的 dump 至少有一份在云上（对象存储顺手放）。
- Android 9 以后默认禁止明文 HTTP：**公网地址必须是 https**（OSS 和 Cloudflare 隧道都是 https，内网 IP 只适合家里 Wi-Fi）。

---

## 六、常见问题

**Q：为什么不能直接在外面访问家里电脑？**
家用宽带基本没有公网 IP（运营商 NAT），所以只能靠隧道（B）或者把服务放到云上（C）。

**Q：我自己能连、跑友连不上？**
八成是你在用「内网 IP + 同一 Wi-Fi」（`start-runtrace.cmd -Lan`）。跑友要用 A 的快照地址或 B 的 https 地址。

**Q：快照多久更新一次？**
现在是你手动跑 `publish-snapshot.cmd`。给我桶和密钥后改成每天 09:00 自动跑一次；你改完数据也可以立刻手动跑一次。

**Q：快照多大、费流量吗？**
64 KB，一天拉一次一年约 23 MB，可以忽略。

**Q：以后想要「实时」怎么办？**
加 B 的隧道即可，不用推翻 A；App 里两个地址可以同时配（先连服务，连不上用快照）。

---

## 七、你现在只需要决定一件事

回我一句「走 A」，然后把这四个值发我：

```
Endpoint   = oss-cn-shenzhen.aliyuncs.com
Bucket     = runtrace-snapshot-xxx
AccessKeyId = ...
AccessKeySecret = ...
```

剩下的（上传代码、每日任务、默认地址、给跑友的安装说明）我来做。
