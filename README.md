# 番历 · Fanli

> 今天播什么，一眼就知道。

「番历」是一个原生微信小程序（微信云开发）：自动同步日本连载番的放送日历，按北京时间展示今天与本周的安排；可以搜索、收藏番剧，按番独立开关更新提醒，并在详情页查看制作公司、导演、Staff、角色与 CV 等完整资料。

**当前状态：产品规格已定稿（`spec-v1`）；11 张切片（#2–#12，含最终交付脚本、部署手册与上线清单）均已实现并通过本地回归。真实微信云环境部署与真机验收仍需你的 AppID、云环境与订阅模板就绪；本地测试全部通过不等于真实订阅消息已送达。各切片见 [Issue #2–#12](https://github.com/beimiankang-lab/fanli/issues)。**

## 文档

- 产品规格（唯一事实来源）：[docs/spec.md](docs/spec.md)
- 规格跟踪 Issue（标签 `ready-for-agent`）：[#1](https://github.com/beimiankang-lab/fanli/issues/1)
- 实现 tickets（依赖关系见父 Issue 的 sub-issues）：[#2](https://github.com/beimiankang-lab/fanli/issues/2) – [#12](https://github.com/beimiankang-lab/fanli/issues/12)
- 仓库地址：https://github.com/beimiankang-lab/fanli
- 定稿标签：`spec-v1`

## 核心规则速览

| 主题 | 决策 |
|---|---|
| 内容范围 | 首期只做日本连载番的日历与提醒；已完结作品可搜索、可收藏，但不提醒 |
| 时间 | 统一按 UTC 存储与计算，展示与归日一律用北京时间（Asia/Shanghai） |
| 数据源 | Bangumi 为主；AniList 仅补充精确开播时刻，拿不到就标注「具体时刻未定」，不猜 |
| 提醒 | 收藏与提醒开关独立、默认关闭；打开开关时才触发一次性订阅授权；一次成功授权 = 一枚通用额度 |
| 触发 | 有精确时刻：开播前 30 分钟；只有日期：北京时间当天 09:00 的「今日更新」；同一 15 分钟窗口合并一条，只扣 1 次额度 |
| 保底 | 额度为 0 或推送被拒时，站内「即将开播 / 已更新」标记仍在，并提示续订 |
| 品牌 | 靛紫主色、暖黄点缀、干净克制的日历工具风；浅色/深色两套跟随系统 |

完整规则、页面说明、数据模型、验收与测试方式见[产品规格](docs/spec.md)。

## 已落地的切片（#2–#11）

第 1 张切片（[#2 Walking skeleton](https://github.com/beimiankang-lab/fanli/issues/2)）：

- 原生微信小程序外壳，「今日 / 日历 / 我的」三个 Tab，靛紫 + 暖黄品牌与占位图标。
- 浅色与深色两套外观跟随系统切换（使用 `theme.json` 与 WXSS CSS 变量）。
- 「我的」页的关于、口号、数据来源说明，以及一次真实的云端握手：`api` 云函数把北京时间对应的 UTC 时刻写入 `meta/handshake`，界面回显连接状态与最近握手时间（北京时间）。
- 本地 `node:test`：用假仓储、假时钟验证握手处理器与北京日期换算，并检查配置/资源契约。

第 2 张切片（[#3 放送同步与「今日」](https://github.com/beimiankang-lab/fanli/issues/3)）：

- `syncAiring` 云函数从 Bangumi 放送日历与条目接口读取日本 TV/WEB 连载番和本篇单集，规范化后写入 `subjects`、`episodes`，并把成功/失败状态写入 `meta/syncAiring`；支持手动触发和每日北京时间 04:00 的定时触发。
- 同步先拉完并规范化全部外部数据，再一次性提交；外部请求失败或中途分页失败不会写入半成品，也不会覆盖上次可用数据。同步状态会保留上次成功时间并展示可读失败提示。
- 连载/已完结综合放送结束日期、总集数与单集放送日期判断；已完结番保留在缓存中但不再进入「今日」。不根据日期或星期猜测精确时刻。
- `api` 云函数提供 `getToday`：按北京时间当天读取 `episodes` 并关联 `subjects`，精确时刻升序，无精确时刻的按放送星期归入当天，排在后面并标注「具体时刻未定」。
- 「今日」页具备加载、空、失败（可重试）与正常列表状态，展示封面、番名、第几话、北京时间或「具体时刻未定」，并显示同步状态与上次数据更新时间（北京时间）。
- 本地测试覆盖北京时间换算、规范化的已放送/已完结/未定时刻、今日排序、Bangumi 适配层分页与错误码、`syncAiring` 成功与失败路径、`getToday`，以及共享模块/配置契约。

第 3 张切片（[#4 周日历](https://github.com/beimiankang-lab/fanli/issues/4)）：

- 「日历」页以周一至周日的周视图展示整周安排，今天按北京时间高亮；可切换到上一周或下一周，也可点选任意一天查看当天全部日本连载番的放送列表。
- 周视图与今日页共用 `shared/airing.js` 的归日与排序规则：有精确时刻的按 UTC 存储、换算为北京时间归日并升序排列；只有日期或放送星期、没有精确时刻的条目归入对应日期，标注「具体时刻未定」并排在有时间的条目之后。
- 周起始日固定为周一，跨月、跨年以及 UTC 与北京日期不同的边界都有本地测试；只有放送星期、没有日期的单集以空 `displayDateKey` 缓存，读取时与当周日期范围一并加载后再按星期归日。
- 页面具备加载、正常、空（尚未同步 / 本周无放送 / 某天无放送三种文案）与失败可重试状态；`api` 新增 `getWeek` 动作，使用假仓储与固定时钟测试周与日列表。

第 4 张切片（[#5 精确开播时刻](https://github.com/beimiankang-lab/fanli/issues/5)）：

- `syncAiring` 仍以 Bangumi 决定放送日期与单集，额外向 AniList 公共 GraphQL 查询候选；仅在规范化标题（含别名）匹配且首映日期与 Bangumi 相差不超过 1 个日历日时接受候选，并且要有可用的 `airingSchedule` 才写入精确时刻。AniList 只用于时刻，不用于简介、Staff、角色、评分等资料。
- 精确时刻规范化为 UTC ISO 写入 `subjects`/`episodes` 的 `airTimeUtc` 并设置 `hasExactTime`，同时把单集 `displayDateKey` 更新为北京时间日期。成功补全后，今日与周日历按新时刻展示、按北京时间归日并正确排序；午夜跨日、排序与未知时刻排在后面的行为有固定时钟测试。
- 只补全缺失值。同步开始时会读取上次缓存中已验证的精确时刻并优先恢复，之后才对仍缺失的条目查询 AniList；已有可靠时刻不会被新结果覆盖，重复同步幂等且不产生重复条目。AniList 匹配不到、match 有作品但无可用单集时刻、超时或接口报错时，相关条目保持 `airTimeUtc: null`、`hasExactTime: false`，继续显示「具体时刻未定」，Bangumi 数据照常提交、同步状态仍为 `ok`。
- 单条查询失败不会阻塞主流程；同一轮连续失败达到 3 次后会跳过本轮剩余待补全条目。同步结果的 `summary.preciseTimes` 记录 `provider`、`restoredCachedEpisodes`、`attemptedSubjects`、`matchedSubjects`、`filledEpisodes`、`noTimeSubjectIds`、`unmatchedSubjectIds`、`failedSubjects`（含 `subjectId` 与错误码）与 `skippedSubjectIds`，用于排查补全范围。
- AniList 适配层只存在于 `cloudfunctions/syncAiring/`；小程序端与 `api` 云函数都不调用 AniList，也没有任何第三方凭据。测试使用样例与注入的请求函数，不访问真实 AniList。

第 5 张切片（[#6 搜索番剧](https://github.com/beimiankang-lab/fanli/issues/6)）：

- 今日与周日历顶部提供搜索入口。搜索页支持输入关键词并提交，展示封面、中文名、原名与首播日期；具备初始、加载、空结果、失败（可重试）状态，缺字段时有可读回退，不把搜索空结果当作错误。
- `api` 云函数新增 `search` 动作：通过 Bangumi 的 `/v0/search/subjects` 搜索，经云函数代理并限制每页最多 20 条结果；发送 `type: [2]` 与 `nsfw: false` 过滤，并复用 `shared/airing.js` 的日本 TV/WEB 谓词再次过滤，排除国漫、电影、OVA 等非目标条目。小程序端不直接调用第三方 API，也不需要任何第三方凭据。
- 搜索结果只把安全摘要字段写入/合并进 `subjects` 缓存（不覆盖同步拥有的简介、平台、连载状态、集数、更新时间和精确时刻字段）；重复结果按 Bangumi ID 去重，再次搜索不会产生重复条目。无匹配结果时返回成功空列表且不写缓存。
- 搜索适配层和处理器测试使用样例与注入的请求函数，不访问真实网络。搜索页只展示结果，点击条目会进入番剧详情页。

第 6 张切片（[#7 番剧详情](https://github.com/beimiankang-lab/fanli/issues/7)）：

- 从搜索结果、今日与周日历条目均可点击进入 `pages/detail/index?id=…`。详情页覆盖加载、未找到、失败（可重试）与正常状态，并展示封面、中文名 / 原名、首播日期、话数、连载状态、评价与排名、标签、简介、制作与主创、主要 Staff、角色与声优、带标题和放送日期的单集、系列与关联、折叠的条目信息、数据来源与「可能滞后或缺失」提示；缺字段时有可读回退。
- `api` 云函数新增 `getDetail` 动作：首次打开或缓存缺失时，由 `cloudfunctions/api/bangumi-detail-source.js` 按需向 Bangumi 拉取条目、Staff（persons）、角色（characters）、关联条目和本篇单集（`type=0` 分页），规范化后随完整资料写入缓存；再次打开优先读缓存。详情页的「刷新资料」传入 `refresh: true` 会重新抓取并更新缓存。
- 详情缓存写入采用 update-first（保留既有同步字段与精确时刻，不产生重复条目 / 单集；`detailFetchedAt` 记录最近一次完整资料抓取时间），与 `syncAiring` 的快照写入互不覆盖。展示的放送日期与时刻仍按北京时间；无精确时刻时继续标注「具体时刻未定」，不猜测、不伪造。
- 简介、主要 Staff、角色、单集与条目信息过长时默认只展示预览，可逐组展开 / 收起。单集为空时有明确空态；刷新失败时保留既有内容并显示可恢复提示；不是云环境时给出可读错误，不崩溃。
- 共享纯逻辑位于 `shared/detail.js`（并以副本部署到 `cloudfunctions/api/shared/detail.js`）；小程序端、适配层与处理器在本地分别用纯函数、样例数据、假数据源、假仓储与假时钟验证，覆盖字段完整 / 缺失 / 畸形、缓存命中 / 强制刷新、保留同步字段与精确时刻、上游 404 / 失败 / 网络异常、仓储失败与页面状态 / 折叠。

第 7 张切片（[#8 收藏与我的追番](https://github.com/beimiankang-lab/fanli/issues/8)）：

- 详情页提供收藏 / 取消收藏按钮，收藏状态来自 `getDetail` 的 `isFollowed` 并写入云端；云函数只从 `cloud.getWXContext().OPENID` 读取身份，不信任前端传入的 openid。`follow` / `unfollow` / `getFollows` 三个动作让收藏按用户隔离；重复收藏幂等，不会重置该番已有的提醒状态。
- 「我的」页新增「我的追番」列表，展示每部收藏番的下一集与放送信息（没有精确时刻仍写「具体时刻未定」）、连载中 / 已完结；已完结番可收藏但不再有下一集，取消收藏会删除该条收藏记录，因此其上的提醒状态也随之清除。
- 「今日」与「日历」都支持「只看我追的」筛选；切换只影响展示，不改变原始数据，关闭筛选或没有追番时有可区分文案。今日读取、周历读取与详情读取会附带当前用户的 `followedSubjectIds` / `isFollowed`。
- 本地测试覆盖收藏记录默认关闭提醒、身份隔离、幂等、下一集推导、列表组装、筛选视图、API 授权与失败路径、「我的追番」与筛选页面行为，以及共享模块副本一致性。

第 8 张切片（[#9 逐部提醒开关与额度账本](https://github.com/beimiankang-lab/fanli/issues/9)）：

- 详情页与「我的追番」为每部连载中收藏番提供独立的提醒开关，默认关闭；已完结番不提供提醒并明确说明。只有把开关从关拨到开、或在「我的」页点击「续订提醒」时才调用一次微信一次性订阅授权；拒绝或异常时开关保持关闭、不弹错误、不反复弹窗；关闭开关不需要授权。
- 云端新增 `users` 账本，按 `openid` 与订阅模板 ID 保存每次成功授权的 `granted` 与已成功发送的 `consumed`，微信身份只取自 `cloud.getWXContext().OPENID`；`api` 新增 `getQuota`、`recordSubscription` 与 `setReminder`。`recordSubscription` 只接受布尔值 `accepted` 且只对与服务端配置一致的模板加额度，重复授权逐次累加；`setReminder` 只允许当前用户自己的收藏，未收藏返回明确错误，对已完结番开启提醒会被拒绝，同一状态重复设置幂等。
- 「我的」页展示按模板区分的预计剩余提醒次数（`max(0, granted - consumed)`）与「续订提醒」按钮；额度为 0 时明确提示「提醒额度不足，点此续订」，读取中、失败可重试、模板未配置时如实说明而不触发授权。订阅模板 ID 未配置时，开关不会假装成功，额度区显示需要先填写模板。
- 本切片只实现开关、一次性授权与额度账本，**不发送订阅消息**；成功发送才扣减 1 枚额度由后续 `pushReminders` 切片实现。调用 `wx.requestSubscribeMessage` 的小程序端逻辑在元素不存在（如非微信运行环境）时给出可读提示，不崩溃。
- 本地测试覆盖账本归一化、授权加一/拒绝不变、模板与用户隔离、额度不足不扣成负数、过期的模板或布尔参数被拒绝、详情页开关与取消收藏清零、我的页额度/续订/失败回滚，以及 `shared/reminders.js` 与 `cloudfunctions/api/shared/reminders.js` 和两处模板配置占位的一致性。

第 9 张切片（[#10 每 5 分钟推送](https://github.com/beimiankang-lab/fanli/issues/10)）：

- 新增 `cloudfunctions/pushReminders/` 云函数，带每 5 分钟执行的定时触发器 `0 */5 * * * * *` 与 `subscribeMessage.send` 云调用权限；`index.js` 是薄入口，`handler.js` 的 `createPushRemindersHandler` 通过注入仓储、发送器、模板配置与时钟即可离线测试，不直接依赖微信 SDK 或网络。
- 提醒范围：只纳入连载中、已收藏、`remind === true` 且有下一集或当天待播单集的番；精确时刻番以**开播前 30 分钟**（`T = 开播时刻 - 30 分钟`）为目标，只有日期的番以北京时间当天 **09:00** 的「今日更新」为目标。目标时刻已过去、尚未进入窗口或已错过窗口的记录都不补发，发送前还会按最新收藏、开关、连载状态与单集重新过滤。
- 每 15 分钟整点分桶（窗口起点为 `windowKey`）；同一 `openid` + 模板在同一窗口只发一条消息，窗口开始后的首次检查整桶发送，实际送达比 `T` 最多提前一个窗口（不晚于窗口内）。单番消息跳转 `pages/detail/index?subjectId=...`，多番合并跳转 `pages/today/index`；三个模板字段按配置映射填入中文顿号分隔的番名、集数与时间（如 `22:35 开播` / `今日更新`），每个 `thing` 值最多 20 个字符（超出以 `…` 截断）。
- 发送前检查额度：`users` 模板账本剩余 `max(0, granted - consumed)` 小于 1 时跳过并写 `pushLogs`，不调用发送接口。只有微信返回成功（`errCode: 0`）才扣减 1 枚；成功后以确定性的 `success_<templateId>_<openid>_<windowStartMs>` 记录去重，同一 openid / 模板 / 窗口不会重发或重复扣减；发送前重读最新设置，消费也只在确认成功后才写入账本。
- 失败处理：`43101`（无订阅授权）是终态，不扣额度但把该模板标为失效、剩余视为 0；后续窗口不再自动尝试并写 `TEMPLATE_INVALID` 跳过记录，用户续订后只恢复新授权的 1 枚额度。`47003` 等模板或参数类错误（40037、41030、43102、43107、45168、47002）写终态告警且同一窗口不盲重试，不扣额度；其他错误视为可重试，记录后在同一窗口的后续检查中重试，直到成功或窗口结束。所有尝试（success / failure / skipped）写入 `pushLogs`，记录类别、错误码、消息条目、窗口与原因便于排查。
- 模板配置缺失（模板 ID 或三个字段关键词未填/重复）时，任务在读取提醒与调用发送器之前返回 `TEMPLATE_NOT_CONFIGURED` 并写可读日志。消息对象当前不传可选的 `miniprogramState` / `lang`，使用微信默认值；`config.json` 的权限、定时触发器与 `package.json` 的 `wx-server-sdk` 版本由契约测试检查。`shared/push-plan.js`、`shared/template-config.js` 是纯逻辑单一来源，按各云函数独立部署规则复制到对应 `shared/` 副本。
- 本地测试覆盖：30 分钟提前量与 15 分钟分桶、跨北京时间午夜/UTC 日、纯日期 09:00 与精确同窗合并、过滤与发送前重过滤、成功才扣额度与窗口去重、43101 失效与续订恢复、47003 终态不重试、瞬态错误窗口内重试、模板缺失、按 openid 拆分与消息字段/20 字符截断，以及定时器、权限、共享副本与「只由 `pushReminders` 发送」的契约。

## 站内保底标记（#11）

- 今日页、周日历与「我的追番」中的放送条目会显示「即将开播」或「已更新」站内标记；标记由 `shared/onsite-status.js` 使用同一套触发时刻与开播时刻按北京时间推导，与是否授权、额度是否用尽、推送是否成功无关。即使账本失效或额度为 0，标记仍然可见。
- 有精确时刻的单集：在触发时刻 `T = 开播时刻 - 30 分钟` 起显示「即将开播」，到达开播时刻后显示「已更新」。只有日期的单集不猜测具体时刻：北京时间当天 09:00 前不显示标记，09:00 起显示「已更新」。无效的时钟或放送数据降级为无标记。
- 我的追番按下一集推导：下一集尚未开播时按上面的规则显示；即使下一集已开播，只要今天还有该番的放送单集，开播后当天仍会显示「已更新」，到次日清除。已完结番不显示标记。
- 账本被 `pushReminders` 的 `43101` 等终态无授权错误标记为失效后，`api` 的 `getQuota` 返回 `invalid: true` 并把剩余额度按 0 展示；授权/续订被接受后，按新的成功授权重新计算额度并清除失效状态。详情页与我的追番的开关仍可操作，但额度区会明确显示「提醒已失效，点此续订」；额度为 0 且未失效时显示「提醒额度不足，点此续订」。点续订只走既有的一次性订阅授权流程，拒绝不会清除失效状态、不会发错提示，也不会要求再次弹窗。
- 相关纯逻辑在 `shared/onsite-status.js`，已按部署规则复制到 `cloudfunctions/api/shared/`、`cloudfunctions/syncAiring/shared/` 与 `cloudfunctions/pushReminders/shared/`；`shared/airing.js` 与 `shared/follows.js` 共用它。本地测试覆盖精确时刻与纯日期边界、跨 UTC 日、我的追番开播后当天保留、账本失效与续订、页面标记与两种续订提示，以及共享副本一致性。

最终交付脚本、部署手册、上线清单与全链路回归见下文「快速开始与部署」与「上线前清单（#12）」；「日历」页首版不做月历。

## 本地测试

需要 Node.js 20+（推荐 22/24）。在仓库根运行：

```powershell
npm test
```

`npm test` 使用的是 Node 内置 `node:test`，不需要联网、云环境或微信开发者工具；直接从干净检出运行也不需要先 `npm install`。当前共有 195 个本地测试，覆盖 11 张切片的纯逻辑、假仓储/假时钟/假数据源处理器、配置/资源/共享副本契约，以及初始化脚本的幂等与安全约束。测试不会调用真实微信接口或第三方番剧 API，也不会连接真实云数据库。真实 Bangumi 接口的手工冒烟、真实云部署与真机送达不作为测试依赖。

## 快速开始与部署

本地测试不需要先做下面任何部署。要真正运行小程序，按这个顺序：

### 0. 本地准备

需要 Node.js 20+（推荐 22/24）和微信开发者工具。在仓库根运行：

```powershell
npm install
npm test
```

`npm install` 只安装根项目的开发依赖 `@cloudbase/manager-node@5.11.0`，用于下一键初始化云数据库；三个云函数的依赖由开发者工具在部署时安装。`npm test` 仍只用 Node 内置测试运行器，不联网、不需要云环境或微信工具。

### 1. 导入项目与填写公开配置

1. 用微信开发者工具导入仓库根目录（`project.config.json` 指向 `miniprogram/` 与 `cloudfunctions/`，并已预填你的小程序 AppID `wx3ce111419f845422`）。导入时确认 AppID 正确；如果换成别的小程序再修改 `appid`。随后开通微信云开发并记下环境 ID。
2. 把环境 ID 填入 `miniprogram/config.js` 的 `cloudEnvId`（与准备初始化时用的 `CLOUDBASE_ENV_ID` 保持一致）。品牌文案与占位图标也在这个文件里。
3. 按「订阅提醒模板配置」填写模板 ID、标题与字段映射，并同步共享副本；提醒功能需要真实模板方可上线。
4. 不要把 AppSecret、SecretKey 或任何私钥写进仓库、Issue 或聊天。

### 2. 一条命令初始化云数据库（幂等）

`npm run init:cloud` 是唯一的数据库初始化入口，执行 `scripts/init-cloud.js`。在仓库根 PowerShell 当前会话临时设置环境变量（只在该终端生效，不写入文件）：

```powershell
$env:CLOUDBASE_ENV_ID = '<你的云环境 ID>'
$env:CLOUDBASE_SECRET_ID = '<腾讯云 API 密钥 SecretId>'
$env:CLOUDBASE_SECRET_KEY = '<腾讯云 API 密钥 SecretKey>'
npm run init:cloud
```

- 凭证使用腾讯云 API 密钥（不是小程序 AppSecret），需要拥有该云环境的 CloudBase 管理权限；用完可在当前会话删除：`Remove-Item Env:\CLOUDBASE_ENV_ID, Env:\CLOUDBASE_SECRET_ID, Env:\CLOUDBASE_SECRET_KEY`。缺少任一变量时会给出中文错误提示，不会自动读取或写入任何凭证文件。
- 脚本通过官方 `@cloudbase/manager-node` 创建 6 个集合 `meta`、`subjects`、`episodes`、`follows`、`users`、`pushLogs`，全部设为 `ADMINONLY`（仅云函数/管理员可读写）。
- 自动创建 7 个升序非唯一索引：`subjects.isAiring`、`subjects.hasExactTime`、`episodes.subjectId`、`episodes.displayDateKey`、`episodes.hasExactTime`、`follows.openid`、`follows.remind`。`_id` 使用默认索引；其他字段由前面切片里的真实查询路径决定。
- 脚本可重复运行：只创建缺失的集合与索引，已存在的集合、索引和数据都保留，不删除或清空任何东西。若 `miniprogram/config.js` 的环境 ID 或模板仍是占位，脚本会在成功初始化数据库后打印「还需要手动处理」的警告；占位模板不阻塞数据库初始化。
- 本脚本的幂等、权限与索引契约已用假数据库驱动器在本地测试；真实云环境执行需由你在拥有权限的终端运行。执行后请到云开发控制台确认 6 个集合、7 个索引与数据库权限，第二次运行应显示「新建 0 个 / 已存在并保留」。
- 没有腾讯云 API 密钥时，也可以在微信开发者工具的云开发控制台（或它的 `wechatide` CLI）逐个新建集合与前面列出的索引，再在控制台把每个集合的「数据权限」改为「仅管理端可读写（ADMINONLY）」；数据库权限不会阻塞云函数运行，但上线前必须设置，否则模拟器里的客户端可能直接读到集合。`wechatide` 的结构工具只能建集合和索引，不能改权限。

### 3. 部署云函数与定时配置

1. 右键 `cloudfunctions/api`，选择「上传并部署：云端安装依赖」。它提供握手、`getToday`、`getWeek`、`search`、`getDetail`、`getFollows`、`follow`、`unfollow`、`getQuota`、`recordSubscription` 与 `setReminder`；没有定时器。
2. 右键 `cloudfunctions/syncAiring`，选择「上传并部署：云端安装依赖」，并上传 `cloudfunctions/syncAiring/config.json` 里的定时触发器（或在云开发控制台为 `syncAiring` 新建定时触发器，cron `0 0 4 * * * *`，按北京时间每日 04:00 触发）。部署后在云开发控制台用测试事件 `{}` 或 `{"action":"sync"}` 手动触发一次同步；成功时返回 `ok: true` 与 `summary`，也可以传 `{"action":"status"}` 只查状态。
3. 右键 `cloudfunctions/pushReminders`，选择「上传并部署：云端安装依赖」，并上传 `cloudfunctions/pushReminders/config.json` 里的定时触发器（cron `0 */5 * * * * *`，即每 5 分钟）与云调用权限 `subscribeMessage.send`。部署后可用测试事件 `{}` 手动触发一次；返回的 `summary` 含 `plans`、`sent`、`failed`、`retryableFailed` 与 `skipped`，每次尝试都写入数据库 `pushLogs`。

三个云函数目录的 `config.json` 都声明了 `"timeout": 60`（`api` 的配置文件只含超时时间）。**部署后请确认函数配置里的执行超时时间是 60 秒**：新环境默认只有 3 秒，`api` 的搜索/详情以及 `syncAiring` 的 Bangumi + AniList 请求会被直接掐断，表现为模拟器提示旧版错误或同步超时。`wechatide -c dsh cloud_fn_info --env <环境 ID> --names api,syncAiring,pushReminders` 的返回里可看到每个函数的 `timeout`；如果不是 60，请在云开发控制台把函数超时时间改为 60 秒后重新部署。

### 4. 在模拟器和真机上走一遍

1. 打开「今日」页：应有今日放送列表（当天没有放送时为空态），并显示「数据更新于 …」；如果最近一次同步失败，列表仍会显示上次可用数据并出现错误提示。
2. 打开「我的」页，点击「测试云端连接」：状态应变为「已连接」，并显示最近握手时间（北京时间）。
3. 打开「日历」页：应显示本周周一至周日与今天高亮；切换上一周/下一周、点选某天后，列表与日期标题应同步更新。没有放送数据的周或日期显示空态，而不是报错。
4. 在今日/日历/搜索结果中点击条目进入详情页（`pages/detail/index?id=…`）：应看到完整资料、单集、数据来源与「可能滞后或缺失」提示；再次进入优先读缓存，点「刷新资料」会传入 `refresh: true` 并重新抓取。
5. 在详情页点收藏，回到「我的」页应看到「我的追番」及下一集信息；已完结番标为「已完结」且不显示下一集。打开「今日」或「日历」的「只看我追的」，列表只保留收藏番；取消收藏后该番从列表和筛选结果中消失。换一个微信用户（或清除本地登录态）应看不到上一位用户的收藏。
6. 在详情页或「我的追番」中把某部连载番的提醒开关从关拨到开，应只弹一次订阅授权；接受后开关打开，「我的」页额度摘要的获得次数 +1、预计剩余次数随之增加；拒绝后开关保持关闭。点「续订提醒」再次授权也应只加 1 次。今日页、周日历与「我的追番」的条目会按同一套触发时刻显示「即将开播 / 已更新」站内标记，它不依赖授权或推送成功；额度为 0 或模板失效时，「我的」页额度区分别显示「提醒额度不足，点此续订」或「提醒已失效，点此续订」。
7. 满足提醒条件、有额度且到达触发窗口时，由 `pushReminders` 推送；在 `pushLogs` 中查看每次尝试。真实收到订阅消息需要真机、真实模板、用户已授权且仍有额度，本地测试不调用微信接口。

### 订阅提醒模板配置

- 在小程序后台按所选类目申请**一次性订阅消息**模板，记下模板 ID 与三个可用的关键词。把同一模板 ID 与字段映射同时填入 `shared/template-config.js`（云端配置的单一来源，按部署规则复制到 `cloudfunctions/api/shared/template-config.js` 与 `cloudfunctions/pushReminders/shared/template-config.js`）和小程序的 `miniprogram/config.js`；`cloudfunctions/api/template-config.js` 是兼容入口。几处不一致时，`recordSubscription` 会以 `UNKNOWN_TEMPLATE` 拒绝，推送会按模板未配置跳过。模板 ID、标题和关键词字段映射属于可公开配置；**不要把 AppSecret 写进仓库或 Issue**。
- `subscribeTemplate.fields.name / episode / time` 对应订阅消息的三个模板关键词（分别放番名、集数/提示、时间/今日更新）；#9 的授权账本按模板 ID 记账，#10 的 `pushReminders` 按此映射组装 `data`。请按模板后台的关键词顺序/含义填写，而不是把关键词值写死到代码里；每个 `thing` 类型值截断到 20 字符。当前消息不传可选的 `miniprogramState`、`lang`，使用微信默认值。
- 模板 ID 或任一关键词仍为空、或关键词重复时，详情页与「我的」页会明确说明模板尚未配置，不会调用授权、不会加额度；`pushReminders` 会返回 `TEMPLATE_NOT_CONFIGURED` 并写可读日志，不发送空消息。本地测试不受影响。

首次同步失败或尚未同步时，「今日」页会给出可读提示，不会崩溃或展示猜测的放送数据；再次触发 `syncAiring` 即可。如果还没配置云环境：仍可在模拟器中查看三 Tab 与双主题切换；握手与今日读取会给出可读的失败提示，不会崩溃。仓库不包含 AppSecret；不要把它写进代码、Issue 或提交。

### 常见错误码与排查

| 现象 / 错误码 | 含义与处理 |
|---|---|
| `npm run init:cloud` 提示缺少环境变量 | 当前终端没有设置 `CLOUDBASE_ENV_ID`、`CLOUDBASE_SECRET_ID`、`CLOUDBASE_SECRET_KEY` 中的一项或多项；按「一条命令初始化云数据库」设置后再运行。 |
| 初始化提示鉴权/权限失败或找不到环境 | 检查 SecretId/SecretKey 是否属于同一腾讯云账号、是否拥有目标云环境的管理权限、环境 ID 是否拼写正确；不要把密钥贴到 Issue 或聊天里。 |
| `UNKNOWN_ACTION`、`INTERNAL_ERROR` | 小程序调用到了旧版或没有部署成功的 `api`；重新「上传并部署：云端安装依赖」，并查看云函数日志。共享文件副本不一致时先按「目录结构」同步并运行 `npm test`。 |
| `SYNC_FAILED` | Bangumi/AniList 请求失败或数据不可用；上次可用数据会保留。看 `meta/syncAiring` 的状态与 `syncAiring` 日志，稍后用手动事件 `{"action":"sync"}` 重试。 |
| `SEARCH_UNAVAILABLE`、`DETAIL_UNAVAILABLE` | Bangumi 暂时不可用或请求超时；稍后重试，已在缓存里的资料与今天/周历数据不会被清空。`DETAIL_NOT_FOUND` 表示该条目在 Bangumi 不存在。 |
| `UNAUTHENTICATED` | 云函数拿不到微信身份；确认是在真实小程序云开发环境里调用，而不是本地模拟事件缺少身份的场景。生产环境请从微信云函数上下文获取 openid。 |
| `TEMPLATE_NOT_CONFIGURED`、`UNKNOWN_TEMPLATE` | 模板 ID 或三个字段关键词为空/重复，或小程序与云端配置不一致。按「订阅提醒模板配置」填写并同步副本、重新部署；模板未配置时不会发送、不会假装授权成功。 |
| `43101` | 用户没有订阅授权或一次性授权已被消费。发送不扣额度，云函数会把该模板标为失效，之后不再自动尝试并写 `TEMPLATE_INVALID` 跳过记录；让用户点「续订提醒」重新授权，新的成功授权 +1 并清除失效状态。 |
| `47003` 等模板/参数类错误（包括 40037、41030、43102、43107、45168、47002） | 检查模板 ID、模板关键词映射、字段长度（`thing` 20 字符）和页面路径；同一窗口不盲目重试，不扣额度，在 `pushLogs` 里查看 errorCode 修正后再试。 |
| `TEMPLATE_INVALID`、`QUOTA_EMPTY` 跳过记录 | 前者按 `43101` 的续订流程恢复；后者说明额度不足，小程序仍展示站内「即将开播 / 已更新」标记并提示续订。 |

### 隐私说明

番历不要求手机号、位置、通讯录、相册或剪贴板权限，也不接入广告或第三方统计 SDK。为了提供追番、提醒开关与订阅消息，云端在你的云开发环境中保存：微信小程序用户标识 `openid`、收藏的番剧 ID 与提醒开关、按模板记录的订阅额度（成功授权次数与成功发送次数）、推送尝试日志（`openid`、模板、时间窗、消息摘要、结果与错误码），以及番剧缓存与同步状态。身份只由云函数上下文取得，不由小程序前端上报，也不用于向第三方出售或共享数据；数据存放在运营者自己的腾讯云开发环境中。

上线前请在微信公众平台按实际收集的信息类型、用途、保存方式与联系方式填写并发布《小程序用户隐私保护指引》，在隐私政策/用户协议中说明追番与提醒数据的用途；用户取消收藏会清除该番的收藏与提醒记录。当前没有独立账号注销入口，如需处理额外的删除或查询请求，可由运营者在云开发控制台删除对应用户的数据。

### 上线前清单（#12）

- [ ] 完成小程序主体注册、认证（如平台要求）与**小程序备案**，确认服务类目可用于放送日历/追番工具。
- [ ] 在微信公众平台填写并发布**隐私保护指引**，核对与本 README「隐私说明」及实际后台能力一致。
- [ ] 完成**订阅消息模板申请**（一次性订阅），取得模板 ID 与 `name`、`episode`、`time` 三个关键词映射；同步 `shared/template-config.js`、`cloudfunctions/api/shared/template-config.js`、`cloudfunctions/pushReminders/shared/template-config.js` 与 `miniprogram/config.js`，然后重新部署 `api` 和 `pushReminders`。
- [ ] 确认 `project.config.json` 的 AppID 已是你的正式小程序（当前为 `wx3ce111419f845422`），并确认 `miniprogram/config.js` 的云环境 ID 正确（当前为 `fanli-d5ggmwg1qc25e66d1`；换环境时修改）；仓库和 Issue 中不得出现 AppSecret 或 SecretKey，不要提交 `.env` 或 `project.private.config.json`（开发者工具导入后会生成本地私有配置，`.gitignore` 已忽略它）。
- [ ] 在正式云环境运行一次 `npm run init:cloud`，确认 6 个集合、7 个索引与 `ADMINONLY` 权限；再运行一次确认幂等（不重建、不清空已有数据）。
- [ ] 部署 `api`、`syncAiring`、`pushReminders` 三个云函数与两个定时触发器（每日 04:00 同步、每 5 分钟推送），上传 `subscribeMessage.send` 权限，并手动触发同步成功。
- [ ] 按「在模拟器和真机上走一遍」验收；在真机确认订阅消息真实送达、合并、跳转与额度扣减。
- [ ] 运行 `npm test` 全部通过，并保留上线前的测试与真机验收记录。

### 仍需你的真机验收（自动化边界）

下面是本地自动化已覆盖与仍需真实环境确认的边界，交付时请按此验收：

- **已在本地自动验证**：11 张切片的纯逻辑与处理器（假时钟、假仓储、假网络）、页面脚本与 WXML/CSS 契约、共享模块副本、两个定时配置和 `subscribeMessage.send` 权限；`scripts/init-cloud.js` 的集合/索引/权限、幂等与保留既有数据的行为（假数据库驱动器）；`npm test` 的完整回归。
- **仍需你在真实环境验收**：用你的 AppID 导入并连接真实云环境；用真实腾讯云 API 密钥运行 `npm run init:cloud` 并查看控制台；真实部署三个云函数、两个定时触发器与权限；真实 Bangumi 同步与 AniList 补全（受上游数据与网络影响）；真实微信订阅授权弹窗（接受/拒绝）；真实**订阅消息送达**、单番与多番合并、15 分钟窗口去重、点击跳转 `pages/detail/index` 或 `pages/today/index`、成功才扣额度；以及 `43101` 失效后「提醒已失效，点此续订」与续订恢复。本地测试不调用真实微信接口，仓库也不包含你的密钥或 AppID。
- **反馈方式**：在上述验收中发现问题，请到仓库 [Issues](https://github.com/beimiankang-lab/fanli/issues) 新建 Issue（可 @ `beimiankang-lab`），写明发生时间（北京时间）、页面/步骤、预期与实际结果、复现频率、相关错误码（如 `43101`、`47003`、`SYNC_FAILED`）和脱敏后的 `pushLogs`/`meta/syncAiring` 记录或截图。请勿发送 AppSecret、SecretKey、完整 `openid` 或他人的隐私数据。

## 目录结构

```text
miniprogram/          原生微信小程序：今日 / 日历 / 我的（追番）/ 搜索 / 详情页面、主题、资源、北京日期工具
cloudfunctions/api/   api 云函数；handler.js 是可本地测试的纯处理器，index.js 是云数据库薄入口，内含 Bangumi 搜索与详情适配层
cloudfunctions/syncAiring/  Bangumi 同步与 AniList 精确时刻补全云函数：handler.js、bangumi-source.js、anilist-source.js、config.json 定时触发器
cloudfunctions/pushReminders/  每 5 分钟推送云函数：handler.js 可测试处理器、index.js 薄入口、config.json 定时器与权限、package.json
miniprogram/styles/   今日与周历共用的放送列表样式 airing-list.wxss
shared/               纯逻辑单一来源：time.js（UTC+8 与周起算）、airing.js（规范化、今日与周历视图）、precision.js（AniList 匹配与精确时刻回填）、onsite-status.js（站内「即将开播 / 已更新」标记与触发时刻）、search.js（搜索摘要与缓存）、detail.js（详情规范化、合并与展示视图）、follows.js（收藏记录、下一集推导、我的追番与筛选）、reminders.js（订阅额度账本）、push-plan.js（推送候选、窗口与消息组装）、template-config.js（模板配置占位）
scripts/init-cloud.js  npm run init:cloud 的唯一入口：幂等创建 6 个集合、ADMINONLY 权限与 7 个索引，并提示仍需手动填写的配置
tests/                node:test 本地测试
docs/spec.md          产品规格（唯一事实来源）
package.json / package-lock.json  根脚本与初始化专用开发依赖 @cloudbase/manager-node@5.11.0；npm test 仍只用 Node 内置测试运行器
```

`shared/` 下的 `time.js`、`airing.js`、`onsite-status.js` 会复制到 `cloudfunctions/api/shared/`、`cloudfunctions/syncAiring/shared/` 与 `cloudfunctions/pushReminders/shared/`；`precision.js` 只复制到 `cloudfunctions/syncAiring/shared/`；`search.js`、`detail.js` 复制到 `cloudfunctions/api/shared/`；`follows.js`、`reminders.js`、`template-config.js` 复制到 `cloudfunctions/api/shared/` 与 `cloudfunctions/pushReminders/shared/`；`push-plan.js` 只复制到 `cloudfunctions/pushReminders/shared/`。各云函数独立部署，修改后请同步对应副本；契约测试会拦截不一致。

## 开始之前需要准备（真实环境）

1. 注册个人主体小程序，取得 AppID（**不要把 AppSecret 发到 Issue、提交到仓库或发到聊天里**）。
2. 安装微信开发者工具。
3. 开通云开发，记下云环境 ID。
4. 在小程序后台按类目选择一次性订阅消息模板，记下模板 ID、标题与关键词字段。

这些准备不阻塞代码编写与本地测试；真实订阅消息推送需要上述信息齐全后由用户真机验收。

## 版本管理约定

- `main` 分支为稳定主线；本仓库先以产品规格起步，代码实现开始后沿用同一分支模型。
- 提交信息使用 Conventional Commits 风格：`docs:`、`feat:`、`fix:`、`test:`、`chore:` 等。
- 产品规格的每次变更都应修改 `docs/spec.md` 并在对应 Issue 或提交说明中记录原因。
- 规格里程碑使用标签：当前为 `spec-v1`（2026-12-24 定稿）。

## 许可证

尚未指定。
