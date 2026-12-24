# 番历 · Fanli

> 今天播什么，一眼就知道。

「番历」是一个原生微信小程序（微信云开发）：自动同步日本连载番的放送日历，按北京时间展示今天与本周的安排；可以搜索、收藏番剧，按番独立开关更新提醒，并在详情页查看制作公司、导演、Staff、角色与 CV 等完整资料。

**当前状态：产品规格已定稿（`spec-v1`）；正在按 ticket 落地代码。前两张切片（#2 品牌化小程序外壳与云端握手；#3 放送同步与「今日」）已实现并通过本地测试；真实微信云环境部署与真机验收仍待 AppID、云环境与订阅模板就绪。其余能力见 [Issue #2–#12](https://github.com/beimiankang-lab/fanli/issues)。**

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

## 当前已落地的切片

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

周历、搜索、详情、收藏、提醒开关与推送、站内标记由后续 ticket 实现；「日历」页当前的占位文案是如实的占位说明。

## 本地测试

需要 Node.js 20+（推荐 22/24）。测试没有第三方依赖，不需要联网、云环境或微信开发者工具：

```powershell
npm test
```

当前共有 42 个本地测试。测试只验证注入假仓储/假时钟的处理器、纯逻辑、配置与契约，不会调用真实微信接口或第三方番剧 API，也不需要云环境。真实 Bangumi 接口的手工冒烟不作为测试依赖。

## 导入微信开发者工具与首次同步

1. 用微信开发者工具导入仓库根目录（`project.config.json` 指向 `miniprogram/` 与 `cloudfunctions/`）。仓库里的 AppID 是 `touristappid` 占位；要连接真实云开发，请在导入/项目详情中换成自己的小程序 AppID。
2. 开通微信云开发并记下环境 ID，把它填入 `miniprogram/config.js` 的 `cloudEnvId`；留空时使用工具的默认云环境。`subscribeTemplate` 里的模板 ID 与字段映射也是占位，属于后续提醒 ticket。
3. 在云开发控制台创建集合 `meta`、`subjects`、`episodes`，权限设为仅云函数可读写（小程序端只通过 `api` 云函数读取）。建议创建索引：
   - `subjects`：`isAiring` 升序（同步时查找需要退役的旧条目）。
   - `episodes`：`displayDateKey` 升序（「今日」按北京时间日期读取单集）。
   - `meta`：无需额外索引；`subjects`、`episodes` 的 `_id` 使用默认索引。
4. 在开发者工具中右键 `cloudfunctions/api`，选择「上传并部署：云端安装依赖」。
5. 右键 `cloudfunctions/syncAiring`，选择「上传并部署：云端安装依赖」。再上传 `cloudfunctions/syncAiring/config.json` 中的定时触发器（或在云开发控制台为 `syncAiring` 新建定时触发器，cron 为 `0 0 4 * * * *`，按北京时间每日 04:00 触发）。
6. 在云开发控制台找到 `syncAiring`，用测试事件 `{}` 或 `{"action":"sync"}` 手动触发一次同步。成功时返回 `ok: true` 与 `summary`；也可以传 `{"action":"status"}` 只查状态，或用 `{"action":"sync"}` 手动刷新。
7. 用模拟器打开「今日」页：应有今日放送列表（当天没有放送时为空态），并显示「数据更新于 …」；如果最近一次同步失败，列表仍会显示上次可用数据并出现错误提示。
8. 用模拟器打开「我的」页，点击「测试云端连接」：状态应变为「已连接」，并显示最近握手时间（北京时间）。

首次同步失败或尚未同步时，「今日」页会给出可读提示，不会崩溃或展示猜测的放送数据；再次触发 `syncAiring` 即可。如果还没配置云环境：仍可在模拟器中查看三 Tab 与双主题切换；握手与今日读取会给出可读的失败提示，不会崩溃。仓库不包含 AppSecret；不要把它写进代码、Issue 或提交。

## 目录结构

```text
miniprogram/          原生微信小程序：页面、主题、资源、北京日期工具
cloudfunctions/api/   api 云函数；handler.js 是可本地测试的纯处理器，index.js 是云数据库薄入口
cloudfunctions/syncAiring/  Bangumi 同步云函数：handler.js、bangumi-source.js、config.json 定时触发器
shared/               纯逻辑单一来源：time.js（UTC+8 换算）、airing.js（规范化和今日视图）
tests/                node:test 本地测试
docs/spec.md          产品规格（唯一事实来源）
```

`shared/` 下的 `time.js` 与 `airing.js` 会复制到 `cloudfunctions/api/shared/` 和 `cloudfunctions/syncAiring/shared/`，因为各云函数独立部署。修改后请同步这三处；契约测试会拦截不一致。

## 开始之前需要准备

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
