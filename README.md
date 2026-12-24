# 番历 · Fanli

> 今天播什么，一眼就知道。

「番历」是一个原生微信小程序（微信云开发）：自动同步日本连载番的放送日历，按北京时间展示今天与本周的安排；可以搜索、收藏番剧，按番独立开关更新提醒，并在详情页查看制作公司、导演、Staff、角色与 CV 等完整资料。

**当前状态：产品规格已定稿（`spec-v1`）；正在按 ticket 落地代码。第 1 张切片（品牌化小程序外壳、双主题、三 Tab 与云端握手）已实现，其余能力见 [Issue #2–#12](https://github.com/beimiankang-lab/fanli/issues)。**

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

放送同步、周历、搜索、详情、收藏、提醒开关与推送、站内标记由后续 ticket 实现；当前界面上的「正在准备中」是如实的占位文案。

## 本地测试

需要 Node.js 20+（推荐 22/24）。测试没有第三方依赖，不需要联网、云环境或微信开发者工具：

```powershell
npm test
```

测试只验证注入假仓储/假时钟的 `api` 握手处理器、北京时间工具与项目配置，不会调用真实微信接口或第三方番剧 API。

## 导入微信开发者工具（第 1 张切片）

1. 用微信开发者工具导入仓库根目录（`project.config.json` 指向 `miniprogram/` 与 `cloudfunctions/`）。仓库里的 AppID 是 `touristappid` 占位；要连接真实云开发，请在导入/项目详情中换成自己的小程序 AppID。
2. 开通微信云开发并记下环境 ID，把它填入 `miniprogram/config.js` 的 `cloudEnvId`；留空时使用工具的默认云环境。`subscribeTemplate` 里的模板 ID 与字段映射也是占位，属于后续提醒 ticket。
3. 在云开发控制台创建 `meta` 集合（仅云函数可读写即可）。握手只写入 `meta/handshake`，不需要预先建索引。
4. 在开发者工具中右键 `cloudfunctions/api`，选择「上传并部署：云端安装依赖」。
5. 用模拟器打开「我的」页，点击「测试云端连接」：状态应变为「已连接」，并显示最近握手时间（北京时间）。

如果还没配置云环境：仍可在模拟器中查看三 Tab、占位页面与双主题切换；握手会给出可读的失败提示，不会崩溃。仓库不包含 AppSecret；不要把它写进代码、Issue 或提交。

## 目录结构

```text
miniprogram/          原生微信小程序：页面、主题、资源、北京日期工具
cloudfunctions/api/   api 云函数；handler.js 是可本地测试的纯处理器，index.js 是云数据库薄入口
tests/                node:test 本地测试
docs/spec.md          产品规格（唯一事实来源）
```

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
