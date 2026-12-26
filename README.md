# 番历 · Fanli

> 今天播什么，一眼就知道。

「番历」是一个原生微信小程序（微信云开发）：三个 Tab 把**动漫资讯、新番放送和我的追番**放在一起。顶部「资讯」看巴哈姆特 GNN 动漫分类的最新整理，「新番」按周一至周日查看放送表，「我的」管理收藏与云端握手；还可以搜索番剧、进入详情查看制作与声优资料。

**当前状态：三 Tab 改版已落地（「资讯 / 新番 / 我的」），当前共有 175 个本地测试通过。放送数据由 GitHub Actions 用公开数据生成快照，`syncAiring` 云函数从 CDN 拉取；小程序端只读云数据库与云函数，不直接访问第三方接口。**

> 2026-12-26 产品调整：按最新要求，导航从「今日 / 日历 / 我的」改为「资讯 / 新番 / 我的」；「新番」沿用原周日历，默认选中今天；原「今日」独立页面移除。订阅消息、推送与额度相关功能全部移除，保留「即将开播 / 已更新」站内标记与追番收藏。新增资讯 Tab，来源选用巴哈姆特 GNN 动漫分类。历史 tickets 见 [Issue #2–#12](https://github.com/beimiankang-lab/fanli/issues)，其中部分已由本次改版取代。

## 文档与仓库

- 当前交付行为：本 README
- 历史 v1 规格原文（仅作背景参考）：[docs/spec.md](docs/spec.md)
- 规格跟踪 Issue：[#1](https://github.com/beimiankang-lab/fanli/issues/1)
- 仓库地址：https://github.com/beimiankang-lab/fanli

## 三个 Tab 与页面

### 资讯

- App 打开后的首页。内容来自巴哈姆特 GNN 动漫分类页（`https://acg.gamer.com.tw/news.php?p=anime`）：标题、摘要、封面图与原文链接；不抓取正文全文。
- 卡片显示来源、标题、摘要、整理时间与「复制原文链接」；点击后复制链接并提示「原文链接已复制」，用浏览器打开阅读完整报道。GNN 不提供稳定的资讯发布时间，因此卡片不展示日期，只展示整理时间。
- 页面有清晰的初始加载、失败重试、空资讯与正常列表状态，右上角可手动刷新。刷新只重新读取云端快照，不抓取上游。
- 云端动作 `getNews` 从 `meta/airingSnapshot` 读取 `news` 字段；最多 30 条，丢弃无效链接。

### 新番

- 周一至周日的周视图，展示整周的放送安排；今天按北京时间高亮并默认选中。可以切换到上一周或下一周，也可以点选任意一天查看当天全部连载番。
- 每条显示封面、番名、集数与放送时间；没有可靠精确时刻的条目显示「具体时刻未定」，不猜时间。
- 条目可点击进入番剧详情；右上角「搜索」进入搜索页。追番筛选已随改版移除，收藏内容统一放在「我的追番」。
- 页面展示同步状态与最近成功同步时间；首次同步失败时给出可读提示和重试入口，已有快照数据不会被清空。
- 站内标记：有精确时刻的单集在开播前 30 分钟起显示「即将开播」，到开播时刻显示「已更新」；只有日期的单集在北京时间当天 09:00 起显示「已更新」。它们由 `shared/onsite-status.js` 按北京时间推导，离线、无网络时仍按本地时间计算，不依赖任何订阅消息。

### 我的

- 品牌信息与「我的追番」列表：每部收藏显示下一集/放送信息、连载中或已完结，以及「即将开播 / 已更新」站内标记。
- 可以取消收藏，或点「去搜索想追的番 / 再去找一部」进入搜索；空列表、加载中与错误重试都有独立状态。
- 「数据来源」说明与占位说明：番剧资料来自社区维护，可能滞后或缺失，没有可靠时刻就标明「具体时刻未定」。
- 「云端连接」保留一次真实握手：`api` 云函数把北京时间对应的 UTC 时刻写入 `meta/handshake`，页面回显状态与最近握手时间。

### 搜索

- 「新番」右上角与「我的追番」入口可进入搜索页；输入关键词后经 `api` 的 `search` 动作请求 Bangumi，并写入 `subjects` 安全摘要缓存。
- 每条结果显示封面、中文名、原名与首播日期；有点击进入详情的入口。具有初始、加载、空结果、失败重试状态。
- 搜索请求可能受免费版云函数 3 秒出网限制影响，失败时只显示可读错误与重试，不写猜测数据；已缓存的详情与快照读取不受影响。

### 番剧详情（#7 番剧详情）

- 从搜索结果或新番条目进入 `pages/detail/index?id=…`。页面覆盖加载、未找到、失败重试与正常状态，并展示封面、中文名 / 原名、首播日期、话数、连载状态、评价与排名、标签、简介、制作与主创、主要 Staff、角色与声优、带标题和放送日期的单集、系列与关联、数据来源及「可能滞后或缺失」提示。
- `api` 的 `getDetail` 首次打开或缓存缺失时，经 `cloudfunctions/api/bangumi-detail-source.js` 向 Bangumi 拉取完整资料与单集，规范化后写入缓存；再次打开优先读缓存。页面上的「刷新资料」会传 `refresh: true` 并重新抓取。
- 缓存写入采用 update-first 合并，保留已有同步字段与精确时刻，不产生重复；`detailFetchedAt` 记录最近一次完整资料抓取时间。`shared/detail.js` 是小程序、云函数与测试共用的纯逻辑源。
- 简介、Staff、角色、单集与条目信息过长时默认折叠，可逐组展开 / 收起；刷新失败时保留已有内容并给出提示。

## 数据与快照

- `.github/workflows/refresh-airing-snapshot.yml` 每天 UTC 18:30（北京时间 02:30）并在手动 `workflow_dispatch` 时运行：`npm ci` 后以 `SNAPSHOT_SOURCE=public` 运行 `node scripts/build-airing-snapshot.js`，把快照提交到独立的 `snapshot` 分支（`snapshots/airing-YYYY-MM-DD.json` 与 `snapshots/airing-latest.json`，保留最近 7 份日期文件，不改 `main`）。
- 放送表使用 npm 公开数据集 `bangumi-data` 的日期、每周广播节奏与 Bangumi / AniList id；AniList 公开 GraphQL 仅用于补齐封面、中文 / 原文标题、简介、总集数，并确认 `countryOfOrigin=JP`。AniList 只补缺失的精确时刻，拿不到时保持「具体时刻未定」；单条失败不阻塞，最终没有可用条目才失败退出，不覆盖上一版。
- 资讯由构建脚本抓取 GNN 动漫分类页并规范化；GNN 抓取失败时保留上一份快照中的资讯，并在日志中记录 `NEWS_TIMEOUT` / `NEWS_NETWORK_ERROR` / `NEWS_EMPTY`，不会发布半成品。
- `cloudfunctions/syncAiring/` 的 `index.js` 是薄入口，`snapshot-handler.js` 用 `snapshot-source.js` 依次尝试今天、昨天、前天的 `https://cdn.jsdelivr.net/gh/beimiankang-lab/fanli@snapshot/snapshots/airing-YYYY-MM-DD.json`，单请求约 2.4 秒、总预算约 2.7 秒。成功时把完整快照（含资讯）写入 `meta/airingSnapshot`，随后把成功状态（`source: "github-snapshot"`）写入 `meta/syncAiring`；失败保留上次的快照与上次成功时间。
- `api` 的 `getWeek`、`getDetail`、`getFollows`、`getNews` 在数据库之上叠加该快照（旧 `getToday` 动作仍保留兼容）；放送日期、时刻、连载状态、集数等放送字段以快照为准，搜索摘要、详情资料、收藏等仍在各集合中。
- 统一按 UTC 存储与计算，展示与归日一律用北京时间（Asia/Shanghai）。集成字段：`hasExactTime`、`airTimeUtc`、`displayDateKey` 与 `onsiteStatus` / `onsiteLabel`。

## 本地测试

需要 Node.js 20+（推荐 22/24）。在仓库根运行：

```powershell
npm test
```

`npm test` 使用 Node 内置 `node:test`，不需要联网、云环境或微信开发者工具；干净检出无需先 `npm install`。当前共有 175 个本地测试，覆盖资讯解析与 `getNews` / 资讯页面、放送快照解析 / 叠加 / 回退 / 下载预算、公开数据集构建器与 JP 过滤、周历、搜索、详情、收藏、站内标记、初始化脚本与页面契约。测试不调用真实微信接口或第三方 API，也不连接真实云数据库。

## 快速开始与部署

本地测试不需要先做以下步骤。要真正运行小程序，按顺序执行：

### 0. 本地准备

需要 Node.js 20+（推荐 22/24）和微信开发者工具。

```powershell
npm install
npm test
```

`npm install` 只安装根项目的开发依赖（`@cloudbase/manager-node@5.11.0` 用于云数据库初始化，`bangumi-data` 用于快照构建）；两个云函数的依赖由开发者工具在部署时安装。

### 1. 导入项目与填写公开配置

1. 用微信开发者工具导入仓库根目录（`project.config.json` 指向 `miniprogram/` 与 `cloudfunctions/`，已预填 AppID `wx3ce111419f845422`）。如需换成自己的小程序，改 `appid` 并重新开通云开发。
2. 把云环境 ID 填入 `miniprogram/config.js` 的 `cloudEnvId`（当前为 `fanli-d5ggmwg1qc25e66d1`，换环境时修改）。品牌文案与占位图标也在这个文件。
3. **不要把 AppSecret、SecretKey 或任何私钥写进仓库、Issue 或聊天。**

### 2. 一条命令初始化云数据库（幂等）

`npm run init:cloud` 是唯一的数据库初始化入口，执行 `scripts/init-cloud.js`。在仓库根 PowerShell 当前会话临时设置环境变量：

```powershell
$env:CLOUDBASE_ENV_ID = '<你的云环境 ID>'
$env:CLOUDBASE_SECRET_ID = '<腾讯云 API 密钥 SecretId>'
$env:CLOUDBASE_SECRET_KEY = '<腾讯云 API 密钥 SecretKey>'
npm run init:cloud
```

- 使用腾讯云 API 密钥（不是小程序 AppSecret），需有该云环境的 CloudBase 管理权限；用完可在当前会话删除这三个环境变量。缺少任一变量时给出中文错误提示，不会读取或写入凭证文件。
- 脚本通过官方 `@cloudbase/manager-node` 幂等创建 **4 个集合**：`meta`、`subjects`、`episodes`、`follows`，全部设为 `ADMINONLY`（仅云函数 / 管理端可读写）。
- 自动创建 **3 个升序非唯一索引**：`episodes.subjectId`（`idx_episodes_subjectId`）、`episodes.displayDateKey`（`idx_episodes_displayDateKey`）、`follows.openid`（`idx_follows_openid`）。`_id` 使用默认索引。
- 可重复运行：只创建缺失的集合与索引，已有集合、索引与数据全部保留。缺腾讯云密钥时，也可在云开发控制台逐个创建上述集合与索引，再把每个集合的「数据权限」设为 `ADMINONLY`；上线前必须设置，否则模拟器中的客户端可能直接读到数据。

### 3. 部署云函数与定时配置

1. 右键 `cloudfunctions/api`，选择「**上传并部署：云端安装依赖**」。它提供握手、`getWeek`、`getDetail`、`getNews`、`search`、`getFollows`、`follow`、`unfollow`（以及兼容的 `getToday`），没有定时器。
2. 右键 `cloudfunctions/syncAiring`，选择「**上传并部署：云端安装依赖**」，并上传 `cloudfunctions/syncAiring/config.json` 中的定时触发器（或在控制台为它新建定时触发器，cron `0 0 4 * * * *`，按北京时间每日 04:00）。它只负责拉取 GitHub Actions 生成的快照。部署后先生成至少一份快照，再在控制台用测试事件 `{}` 或 `{"action":"sync"}` 手动触发；`{"action":"status"}` 只查状态。
3. 两个云函数目录的 `config.json` 都声明 `"timeout": 60`；免费版会在部署时把它固定为 3 秒，这是预期行为，不需要改。新架构下 `syncAiring` 下载并校验快照的总预算约 2.7 秒；`api` 的搜索 / 首次详情若超时会返回可读错误并允许重试，已缓存的详情与来自快照的内容不受影响。

### 4. 生成第一份快照（GitHub Actions）

1. 确认仓库 Actions 已启用，且 Settings → Actions → General 的 Workflow permissions 允许读写（workflow 也声明 `contents: write`）。不需要任何密钥：Actions 通过 `npm ci` 安装公开的 `bangumi-data`，访问 AniList 公开只读 GraphQL 与 GNN 动漫分类页，不访问 `api.bgm.tv`。
2. 在 GitHub 仓库 Actions 页选择 **Refresh airing snapshot** → **Run workflow**，或在本机运行：
   ```powershell
   gh workflow run refresh-airing-snapshot.yml --repo beimiankang-lab/fanli
   ```
3. 成功后检查 `snapshot` 分支包含 `snapshots/airing-latest.json` 与当天 UTC 日期的 `airing-YYYY-MM-DD.json`；快照里同时有 `news`。`https://cdn.jsdelivr.net/gh/beimiankang-lab/fanli@snapshot/snapshots/airing-latest.json` 第一次可能需要 CDN 预热，`syncAiring` 会按今天、昨天、前天自动回退。`testingcf` 镜像曾出现更新滞后，因此默认使用 `cdn.jsdelivr.net`。
4. 回到云开发控制台，给 `syncAiring` 发送 `{}` 或 `{"action":"sync"}` 手动触发；成功返回 `{"ok":true,"data":{...}}`，`data.status.source` 为 `github-snapshot`。再用 `{"action":"status"}` 或小程序「新番」页确认数据更新时间。
5. 若 Actions 暂时不可用：在一台能访问 npm、AniList 与 GNN 的本机执行 `npm ci`，运行 `$env:SNAPSHOT_SOURCE='public'; npm run build:snapshot -- <输出文件>`（bash：`SNAPSHOT_SOURCE=public npm run build:snapshot -- <输出文件>`），把生成的 JSON 放到 `snapshot` 分支 `snapshots/`（至少 `airing-latest.json` 与当天 UTC 日期文件），再触发同步。不要把构建产物提交到 `main`。

### 5. 在模拟器和真机上走一遍

1. 打开小程序首页「资讯」：看到来源卡、最多 30 条资讯卡片与「复制原文链接」按钮；刷新、失败重试与空态都可读。如果 GNN 抓取失败，仍展示上一版资讯并显示原整理时间。
2. 打开「新番」：本周周一至周日、今天高亮并默认选中；切换周与点选日期后列表更新。无数据或同步失败时有独立空态 / 错误提示且不崩溃。
3. 打开右上角「搜索」：输入关键词、提交、看到结果；点击结果进入详情，检查资料、单集折叠、「刷新资料」与数据来源提示。若免费环境请求 Bangumi 超时，看到可读错误与重试。
4. 在详情页收藏，然后打开「我的」→「我的追番」：看到下一集或已完结信息与站内标记；取消收藏后从列表消失；点「去搜索想追的番」可跳搜索。
5. 打开「我的」点「测试云端连接」：状态与最近握手时间（北京时间）应出现。切换浅色 / 深色外观，确认三 Tab 的图标与高亮正常。
6. 真机与真实云环境确认资讯刷新、周历数据、详情 / 搜索、收藏与云端握手；本地测试不连接真实云与第三方接口。

## 常见错误码与排查

| 现象 / 错误码 | 含义与处理 |
|---|---|
| `npm run init:cloud` 提示缺少环境变量 | 当前终端未设置 `CLOUDBASE_ENV_ID`、`CLOUDBASE_SECRET_ID`、`CLOUDBASE_SECRET_KEY` 中的一项或多项；按「一条命令初始化云数据库」设置后再运行。 |
| 初始化提示鉴权 / 权限失败或找不到环境 | 检查 SecretId / SecretKey 是否同属一个腾讯云账号、拥有目标云环境管理权限、环境 ID 拼写正确；不要把密钥贴到 Issue 或聊天。 |
| `UNKNOWN_ACTION`、`INTERNAL_ERROR` | 小程序调用了旧版或未成功部署的 `api`；重新「上传并部署：云端安装依赖」并看云函数日志。共享副本不一致时按「目录结构」同步后运行 `npm test`。 |
| `SYNC_FAILED` | `syncAiring` 下载快照失败或快照不可用；上次可用快照与成功时间会保留。检查 **Refresh airing snapshot** 是否成功、`snapshot` 分支是否有今天或前两天的 `snapshots/airing-*.json` 且可经 `cdn.jsdelivr.net` 访问；再看 `meta/syncAiring` 的 `status.message`，修复后用 `{"action":"sync"}` 重试。 |
| 资讯为空或仍是旧内容 | 在 Actions 运行日志中搜索 `[build-snapshot] 动漫资讯`。`NEWS_TIMEOUT` / `NEWS_NETWORK_ERROR` / `NEWS_EMPTY` 表示 GNN 抓取失败，此时会保留上一版资讯；等 GNN 恢复后再手动运行 workflow。云端 `getNews` 读取的是快照缓存。 |
| `SEARCH_UNAVAILABLE`、`DETAIL_UNAVAILABLE`、`DETAIL_NOT_FOUND` | `api` 请求 Bangumi 暂时不可用 / 超时（免费版固定 3 秒时更容易出现）；稍后重试，已缓存的详情与来自快照的数据不会被清空。`DETAIL_NOT_FOUND` 表示 Bangumi 上不存在该条目。 |
| `UNAUTHENTICATED` | 云函数拿不到微信身份；确认是在真实小程序云开发环境中调用。生产环境从微信云函数上下文获取 openid。 |

## 隐私说明

番历不要求手机号、头像、昵称、位置、通讯录、相册或剪贴板权限，也不接入广告或第三方统计 SDK。为了提供追番，云端在你的云开发环境中保存：微信小程序用户标识 `openid`、收藏的番剧 ID 与时间、番剧缓存与同步状态；身份只由云函数上下文取得，不由小程序前端上报，也不用于出售或共享数据。用户取消收藏会删除该条收藏记录。资讯页的「复制原文链接」只把文章 URL 写入系统剪贴板，由用户自行决定是否用浏览器打开；云函数与快照包含公开的 GNN 链接与摘要，不含用户数据。

上线前请在微信公众平台按实际收集的信息类型、用途、保存方式与联系方式填写并发布《小程序用户隐私保护指引》，在隐私政策 / 用户协议中说明追番数据的用途。当前没有独立账号注销入口，如需删除或查询数据，可由运营者在云开发控制台删除对应用户记录。

## 上线前清单（#12）

- [ ] 完成小程序主体注册、认证（如平台要求）与**小程序备案**，确认服务类目可放送日历 / 追番工具与动漫资讯聚合内容。
- [ ] 在微信公众平台填写并发布**隐私保护指引**，核对与本 README「隐私说明」及实际后台能力一致。
- [ ] 确认 `project.config.json` 的 AppID 是正式小程序（当前 `wx3ce111419f845422`），并确认 `miniprogram/config.js` 的 `cloudEnvId` 正确（当前 `fanli-d5ggmwg1qc25e66d1`）；仓库和 Issue 中不得出现 AppSecret 或 SecretKey，不要提交 `.env` 或 `project.private.config.json`（`.gitignore` 已忽略）。
- [ ] 在正式云环境运行一次 `npm run init:cloud`，确认 4 个集合、3 个索引与 `ADMINONLY` 权限；再运行一次确认幂等（不重建、不清空已有数据）。
- [ ] 部署 `api`、`syncAiring` 两个云函数与每日 04:00 的定时触发器；如控制台里还有旧的推送函数目录，请一并删除以免混淆。
- [ ] 启用 GitHub Actions 的 **Refresh airing snapshot**，成功生成带资讯的 `snapshot` 分支；手动触发 `syncAiring` 成功后，在小程序「资讯」「新番」确认数据。
- [ ] 按「在模拟器和真机上走一遍」验收；本地 `npm test` 全部通过并保留结果与真机验收记录。

### 仍需你的真机验收（自动化边界）

- **已在本地自动验证**：资讯解析与 `getNews` 处理器、周历与放送数据规范化、快照解析 / 叠加 / 回退 / 下载预算、公开数据集构建器与 JP 过滤、周历 / 搜索 / 详情 / 收藏 / 站内标记的纯逻辑与假网络处理器、页面 WXML / 逻辑契约、共享副本一致性、初始化脚本的 4 集合 / 3 索引与幂等行为（假数据库驱动器），以及 `npm test` 的 175 个测试。
- **仍需你在真实环境验收**：用你的 AppID 导入并连接真实云环境；真实腾讯云密钥运行 `npm run init:cloud` 并查看控制台；真实部署两个云函数与每日 04:00 定时触发器；在 GitHub Actions 实际生成包含 GNN 资讯的 `snapshot` 分支并由 `syncAiring` 拉取（受 GNN、AniList、GitHub 与 CDN 可用性影响）；真实资讯刷新 / 复制链接、周历、详情与搜索在免费版 3 秒出口下的表现（可能显示可读错误与重试）；真机浅色 / 深色与收藏数据隔离。
- **反馈方式**：在上述验收中发现问题，请到仓库 [Issues](https://github.com/beimiankang-lab/fanli/issues) 新建 Issue（可 @ `beimiankang-lab`），写明发生时间（北京时间）、页面 / 步骤、预期与实际结果、复现频率、相关错误码（如 `SYNC_FAILED`、`SEARCH_UNAVAILABLE`、`DETAIL_UNAVAILABLE`、`INTERNAL_ERROR`）和脱敏后的 `meta/syncAiring` 记录或截图。请勿发送 AppSecret、SecretKey、完整 `openid` 或他人的隐私数据。

## 目录结构

```text
miniprogram/          原生微信小程序：资讯 / 新番 / 我的（追番）/ 搜索 / 详情页面、主题、占位图标、北京时间工具
  pages/news/         资讯首页（GNN 卡片的读取、刷新、重试与复制原文链接）
  pages/calendar/     新番周日历（默认选中今天；切换周与日期）
  pages/mine/         我的：我的追番、数据来源、云端握手
  pages/search/       搜索番剧
  pages/detail/       番剧详情
miniprogram/styles/   放送行共用样式 airing-list.wxss
cloudfunctions/api/   api 云函数：handler.js 是可本地测试的处理器，index.js 是云数据库薄入口，bangumi-search-source.js / bangumi-detail-source.js 按需适配 Bangumi
cloudfunctions/syncAiring/  快照同步云函数：index.js 薄入口、snapshot-handler.js、snapshot-source.js、config.json 定时触发器
shared/               纯逻辑单一来源：time.js、airing.js、precision.js、snapshot.js、onsite-status.js、search.js、detail.js、follows.js、news.js
scripts/anime-news.js  GNN 动漫分类页抓取与解析（仅 GitHub Actions / 本机构建使用）
scripts/build-airing-snapshot.js  npm run build:snapshot 的入口：SNAPSHOT_SOURCE=public 时用 bangumi-data + AniList 生成放送表，并合并 GNN 资讯与上一版资讯
scripts/build-public-snapshot.js  公开数据构建器：解析 bangumi-data 的每周放送节奏，匹配 AniList 的 JP 条目封面 / 简介 / 集数
scripts/init-cloud.js  npm run init:cloud 的唯一入口：幂等创建 4 个集合、ADMINONLY 权限与 3 个索引
.github/workflows/refresh-airing-snapshot.yml  每日 UTC 18:30（北京时间 02:30）与手动触发，生成并推送 snapshot 分支
tests/                node:test 本地测试
docs/spec.md          历史 v1 规格原文（当前行为以 README 为准）
package.json / package-lock.json  根脚本与开发依赖 @cloudbase/manager-node、bangumi-data
```

共享副本规则：`shared/time.js`、`shared/airing.js`、`shared/snapshot.js`、`shared/onsite-status.js` 同时复制到 `cloudfunctions/api/shared/` 与 `cloudfunctions/syncAiring/shared/`；`shared/precision.js` 复制到 `cloudfunctions/syncAiring/shared/`；`shared/search.js`、`shared/detail.js`、`shared/follows.js`、`shared/news.js` 复制到 `cloudfunctions/api/shared/`。各云函数独立部署，修改后请同步对应副本；契约测试会拦截不一致。

## 免费版限制与可能的上游替换

当前交付的免费版方案把放送表与资讯同步移到 GitHub Actions 快照，确保「新番」与资讯不依赖云函数访问 Bangumi 或 GNN。以下能力仍受免费版 3 秒超时与公网出口限制：

- **搜索**（`api` 的 `search`）与**首次详情抓取**（`getDetail` 在缓存缺失或 `refresh: true` 时）仍由 `api` 云函数访问 Bangumi。免费环境无法稳定直连 Bangumi 时，它们会返回 `SEARCH_UNAVAILABLE` / `DETAIL_UNAVAILABLE`，页面显示可读错误与重试；已缓存的详情仍能读取，来自快照的放送表与详情也能显示。没有写入假数据或猜测字段。
- 要恢复搜索与首次详情，需要给 `api` 提供一个实际可达的 Bangumi 上游：把 `cloudfunctions/api/bangumi-search-source.js` 与 `bangumi-detail-source.js` 的 `baseUrl` 换成你确认可达的兼容镜像，或在自己的服务器 / 代理中转发；不要把任何密钥写进仓库。替换前确认镜像支持 `/v0/search/subjects`、`/v0/subjects/{id}`、`/persons`、`/characters`、`/related`、`/episodes` 与图片链接，并以固定样例测试字段兼容。
- 云开发免费版对云函数调用次数、数据库读写与 CDN 出网可能有配额；快照同步每日一次、定时器只在每日 04:00 触发，请按控制台用量评估。若配额不足可升级环境，无需改代码。
- 资讯来源如果想替换，修改 `scripts/anime-news.js` 的抓取与解析输出为同样的 item 结构（`id`、`title`、`summary`、`coverUrl`、`url`、`sourceLabel`），`shared/news.js` 与页面无需改动；不要把带密钥的来源写入仓库。

## 版本管理约定

- `main` 分支为稳定主线；本次改版直接维护产品，不保留已移除功能的代码或页面。
- 提交信息使用 Conventional Commits 风格：`docs:`、`feat:`、`fix:`、`test:`、`chore:` 等。
- 产品规格的每次变更都应修改 `docs/spec.md` 并在对应 Issue 或提交说明中记录原因；本次三 Tab 改版的当前行为以 README 为准，原 `spec-v1` 标签仅指历史定稿。
- 规格里程碑使用标签：历史标签 `spec-v1`（2026-12-24 定稿）。

## 许可证

尚未指定。
