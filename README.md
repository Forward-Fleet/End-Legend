<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../纯黑底白字.png">
  <img src="EL.png" alt="END LEGEND — Ultimate Eschaton" width="420">
</picture>

# 终末传说 Online

**END LEGEND · ULTIMATE ESCHATON**

一个可自托管的联网卡牌游戏 · 382 张正式卡 + 9 张衍生 token · 完整词条引擎 · 2–4 人联机对战

**所有结局都已写就，只是还没有抵达。**

[终末传说Online官网](https://end-legend.celestivast.com) · [27.0 Beta](#快速开始) · [Apache 2.0](#许可与权属)

</div>

---

## 概览

| 项目 | 状态 |
|---|---|
| 版本 | 27.0.0-beta（协议 27.0.0-beta） |
| 卡表 | 391 条记录（382 张正式卡 + 9 张衍生 token）全部有精确效果定义并实装 |
| 测试 | **294 项全过**（含 4 组真实 WebSocket 联机链路测试，CI 每次提交自动跑） |
| 模式 | 离线（昵称）/ 在线（官网账号 UUID 正版认证） |
| 平台 | Web 浏览器 · Electron 桌面 · Capacitor Android/iOS |
| 账号 | Supabase Auth（邮箱注册/登录/找回，SMTP 已配置） |
| 成就 | 25 项，服务端上报 → 官网 Edge Function 判定（含隐藏/半隐藏） |
| 社区 | [社区服务器列表](https://end-legend.celestivast.com/profile#servers)，公网服务器可申请收录并获成就上报权限 |

---

## 关于本项目

终末传说 Online 是由 **前进舰队（Forward Fleet）** 出品、 **沧海四象（Celestivast）** 开发的，基于线下卡牌游戏《终末传说 V》（END LEGEND V）的可自托管联网版本。终末传说（END LEGEND）是 **EndReaper** 创作的自制卡牌游戏，最终推广并持续运营的有 III 和 V 两个版本（特此鸣谢 EndReaper）。

项目**不设强制官服**：任何人都可以在自己的电脑上运行服务端，一条命令开服，局域网内填 `IP:端口` 即可游玩；公网穿透由懂技术的服主自行选择，不强制。作者自己长开一台运营服（`playel.celestivast.com`，7×24），它在官网名录里与社区服务器同等登记、同等校验，不享有特权。项目以 Apache License 2.0 开源。

- **完整映射**：线下卡牌的每一张、每一个词条都完整映射到线上，382 张正式卡全部有精确效果定义；抉择、探底、发现等选择型效果由玩家亲自决定。
- **自托管 · 无官方服**：服务端在你自己手里，局域网直连，或通过 Cloudflare Tunnel 在公网与朋友对局；权威服务端 + 权威随机，客户端只发操作意图。
- **时间基石**：终末传说的线下版本持续开发约 8 年并一直在运行中迭代，其合理性与平衡性经过时间检验。

> 你正在回看一件尚未发生的事。所有结局都已写就，只是还没有抵达。
> —— FROM THE FUTURE'S FUTURE · 将来过去时

## 卡牌来源与录入

- **38 张手稿**：原始卡面来自终末传说 V 的 38 张实体卡图片，每页 10 张，覆盖第 1 组到第 38 组；卡面右下角的小数字（1.0 / 1.2 / 2.0 等）是版本号，表示加入批次。
- **逐张识别与核对**：逐张确认卡牌内容、词条以及攻防优先级，形成正式规则。
- **13 批精修**：391 条卡表记录分 13 批逐张写入精确定义，每张配单元测试；通用效果编译器覆盖伤害/治疗/抽牌/AOE/召唤/复活等，特殊词条由独立执行器处理。

---

## 快速开始

### 1. 启动服务端

需要 Node.js 18+。进入 `Server/` 目录：

```bash
cd Server
npm install
npm start
```

服务端监听 `0.0.0.0:25565`，启动后控制台会直接打印本机真实局域网 IP（如 `10.228.199.165:25565`），把这个地址发给朋友即可。

- 本机试玩：浏览器打开 `http://localhost:25565`
- 局域网联机：朋友在客户端填控制台打印的 `局域网IP:25565`

### 2. 创建房间并入房

房间**必须先由服主在终端创建**，否则玩家进入会提示"房间不存在"：

```
start 1              # 房间号随意，如 start EndLegend1145TH
```

玩家打开页面，填昵称、服务器地址、房间号即可进入。两个窗口填同一房间号，全员点「准备」后由服主/任意玩家开始对局。

### 3. 游玩

- **出牌**：轮到你时点手牌的「打出」；需要选目标的法术会高亮敌方单位和英雄占位，没有合法目标时无法打出（不浪费结晶）
- **探底**：展示牌库底部 3 张，点一张加入手牌
- **攻击**：点己方士兵的「攻击」，只有敌方可选目标会高亮；服务端拒绝攻击自己/己方单位
- **回合结束**：点「结束回合」

---

## 服主控制台

服务端运行后，在开服的终端里直接输入命令（只有能接触终端的人可用，杜绝网络越权）：

```
help                                显示命令列表
rooms                               列出所有房间及状态
config                              查看当前默认配置
set <项> <值>                        修改默认配置，如 set initialHp 40
start <房间号>                       创建房间
stop <房间号>                        终止对局（不关服务器，玩家回大厅）
stopall                             终止所有对局
close <房间号>                       关闭房间并踢出所有玩家
online [on|off]                      正版认证开关（在线模式用官网账号 UUID 识别身份，自动启用黑名单）
whitelist [on|off]                   白名单开关
whitelist add|remove <名字|UUID>     管理白名单（离线按名字，在线按 UUID 或名字）
whitelist list|clear                 查看/清空白名单
ban <名字|UUID>                      加入黑名单（在线模式生效，按 UUID 拦截）
pardon <名字|UUID>                   解除黑名单（名字/UUID 都行）
banlist                             查看黑名单
achievements [on|off]                成就上报开关
achievements token <值>              设置 server_token（官网名录服务器专属）
achievements endpoint <URL>          覆盖上报地址（默认官网，一般不用改）
achievements status                  查看上报配置
achievements retry                   重新上报本地存档的所有摘要（补报用）
quit                                关闭服务器
```

可配置项：`initialHp`、`maxSoldiers`、`maxBuildings`、`handLimit`、`reshuffleThreshold`、`deckCopies`、`blockWindowMs`、`turnSeconds`。配置改动对新房间生效，进行中的对局不受影响。

> **不提供网络管理接口 / 玩家端终止按钮**，所有管理操作只能在服主终端执行。
> **本地私有配置**（token、开关、白/黑名单）保存在被 git 忽略的 `Server/local-data.json`，命令会自动创建，重启后自动恢复，永不被 git 提交。

### 在线模式与账号体系

- **离线模式**：按昵称识别玩家，无需官网账号，对局只存本地
- **在线模式**（`online on`）：玩家必须先在官网登录，客户端把会话回传给服务端，服务端用 Supabase 验证并按官网账号 UUID 识别身份；断线重连也按 UUID 匹配
- **白名单**：按名字或 UUID 限制可进入的玩家（申请方式见官网个人中心）
- **黑名单**：在线模式自动启用，按 UUID 封禁，`ban`/`pardon` 管理

官网账号体系（Supabase Auth）：邮箱注册/登录/找回密码、个人中心改名/换邮箱、成就展示、社区服务器列表。详见 [终末传说Online官网](#官网)。

---

## 界面与动画

- **视觉语言**：黑洞 / 视界 / 吸积盘、黑白配色、将来完成时（IT WILL HAVE BEEN）叙事；开场为定制字标 + 奇点背景的渐进淡入
- **牌桌**：左侧牌堆（牌背用正式 Logo）、中央判定区、右侧弃牌堆；2/3/4 人座位自动布局（左上/右上/左下/右下）
- **动画**：服务端事件驱动——摸牌飞入、出牌判定、法术射线、攻击光束、受击抖动、圣盾碎片、死亡灰化消散、风怒逐击、回响计数等
- **聊天/通知**：半透明面板，T 键聚焦，回车发送，服务端广播

---

## 已实现的规则框架

- 全桌共用 382 张牌库（每张 1 份）+ 公共弃牌堆；牌库 ≤100 张时洗回
- 起手 5 张，首轮不额外摸牌，第 2 轮起每回合开始前摸 2 张
- 结晶按轮次：第 1 轮 3，第 2 轮 4……第 8 轮起 10；首轮后手补偿 +1/+2/+3
- 载荷（原魔盒）：初始 10，可被卡牌增减，每多 1 点每轮多刷 1 点结晶
- 卡牌类型：士兵、法术、建筑、装备（武器/防具/坐骑）
- 伤害结算：绝对免疫 → 免疫 → 圣盾 → 抗性 → 护盾 → 血量；真伤/绝对真伤/秒杀/移出
- 格挡、奥秘（隐藏/触发/揭示）、反击、战吼、冲锋/突击、无限复生、回响（本回合无限叠加）、不屈、回溯等完整词条
- 权威服务端、协议版本校验、子协议协商、Origin 准入（防网页灌水）、连接限流、WebSocket 心跳保活
- 状态视图过滤：手牌/奥秘/牌库顺序隐藏，per-player 视图

规则以 [终末V-用户裁定.md](Docs/终末V-用户裁定.md) 为准，词条以 [终末V-词条手册.md](Docs/终末V-词条手册.md) 为准。

---

## 成就系统

25 项成就，分三类：

- **公开**：解锁前显示名字与条件（如「传说之始」「杀死比赛」）
- **隐藏**：解锁前只显示 `？？？`，名字与条件都隐藏
- **半隐藏**：解锁前显示名字与一句提示（如「空城计」——「什么都没有，也是一种防守。」）

**判定链路**：服务端引擎如实记录事件与统计 → 对局结束生成 `match_summary`（本地存档 + 在线模式上报）→ 官网 Edge Function 校验 `server_token` 后逐条判定写入 `achievement_events`。**判定逻辑在官网，不放服务端**——服主魔改本地引擎也改不了官方成就标准。只有在线模式下用官网账号进入的对局才计入官方成就。

- 服务端命令：`achievements on` / `token` / `status` / `retry`（补报）
- 本地存档：`Server/match_summaries/`（被 git 忽略）
- 建表迁移与部署脚本：`supabase/migrations/20261218000000_achievements.sql`（幂等，Supabase GitHub 集成会自动执行）、`supabase/functions/achievements/index.ts`（集成会自动部署）

---

## 官网

`Landing/` 是纯静态官网，部署在 Cloudflare Pages：

- 首页介绍、技术实现、公网部署须知、成就与社区服务器说明
- 账号：登录 / 注册 / 找回密码 / 重置密码 / 个人中心（资料/成就/社区服务器列表）
- SEO：`sitemap.xml`、`robots.txt`、Open Graph / Twitter Card
- 移动端适配、自定义 404 页（「视界之外」叙事）

官网地址：**https://end-legend.celestivast.com**

---

## 客户端

### 桌面客户端（Electron）

```bash
cd Costumer
npm install
npm start       # 开发运行
npm run dist    # 打包（dmg / exe / AppImage）
```

分发包未经 Apple 公证，macOS 首次打开需执行（详见 [安装说明](Docs/安装说明.md)）：

```bash
xattr -cr /Applications/终末传说Online.app
```

Windows 遇到 SmartScreen 提示时点「更多信息 → 仍要运行」。

### 移动端 App（Capacitor 9）

Android Debug APK 可在官网直接下载：**https://end-legend.celestivast.com/downloads/end-legend-27.0.0-beta-debug.apk**
（安装需允许「未知来源」；登录官网账号后会话通过 `endlegend://auth` 自定义 scheme 回跳到 App。）

`Mobile/` 是 Android / iOS 壳，复用同一份客户端页面。`node sync-web.mjs` 从 `Costumer/public` 同步页面。构建方式见 [移动端App](Docs/移动端App.md)。

### 浏览器直接访问

服务端会托管客户端页面，打开 `http://localhost:25565` 即可快速验证，无需安装。

---

## 公网部署与安全

公网部署前**务必**阅读 [部署与安全.md](Docs/部署与安全.md)。要点：

- 内置协议版本校验、子协议协商（end-legend.v1）、Origin 准入、连接限流、WebSocket 心跳（40s ping，防代理 100s 空闲断连）
- **客户端开箱即连**：桌面端（无 Origin）与移动 App（壳内 `localhost` 来源）默认视为合法，不需要任何配置
- `ALLOWED_ORIGINS` 只约束**网页版**：把你的站点域名登记进去（多个用逗号分隔）；不登记则公网域名上的浏览器访问会被 403，客户端不受影响
- 这层检查是连接准入（挡住"路人网页让每个访客都来连"），不是身份认证；身份校验靠 `ClientHello.accessToken`，且仅在线模式开启时生效
- 公网务必走 `wss://`（Cloudflare Tunnel 自动提供 TLS）
- 想让你的服务器出现在官网社区服务器列表并获得成就上报权限，发邮件申请：`contact@celestivast.com`（需同意社区公约：不魔改服务端伪造成就/战报，提供真实反馈）

```bash
# Cloudflare Tunnel 示例（只有用网页版访问时才需要这一行）
ALLOWED_ORIGINS=https://game.你的域名.com npm start
```

---

## 目录结构

```
终末传说Online/
├── README.md             本文件
├── Docs/                 文档（技术设计、部署与安全、用户裁定、词条手册、安装说明、移动端App）
├── Server/               权威服务端
│   ├── index.js          HTTP + WebSocket + 多房间 + 终端控制台 + 在线认证 + 白/黑名单 + 成就上报
│   ├── local-config.js   本地私有配置（自动创建、git 忽略）
│   ├── engine/
│   │   ├── cards_v.json     382 张卡表
│   │   ├── card_defs.js     382 张卡精确定义
│   │   ├── effects.js       效果执行器库
│   │   ├── rng.js           服务端权威随机
│   │   └── game_v.js        规则引擎核心（含 match_summary 生成）
│   ├── tests/            24 个测试文件 / 294 项测试
│   ├── match_summaries/  本地对局摘要存档（git 忽略）
│   └── local-data.json   本地私有配置（git 忽略）
├── Costumer/             Electron 桌面客户端 + 打包配置
├── Mobile/               Capacitor 9 移动端工程（Android/iOS）
├── Landing/              纯静态官网（Cloudflare Pages）
├── supabase/             成就系统 migrations（GitHub 集成自动执行）+ Edge Function（自动部署）
├── EL.png / 纯黑底白字.png / 去字版本.png   Logo 资源
├── LICENSE               Apache 2.0
├── NOTICE / TRADEMARK.md 权属与商标声明
├── 实体卡组图片/         原始卡组扫描件
└── .github/workflows/    CI（服务端测试、手动 Android 打包）
```

---

## 测试

```bash
cd Server
npm ci
npm test        # 引擎单测 + 真实 WebSocket 联机链路测试，退出码即结论
```

CI（`.github/workflows/test.yml`）在每次 push / PR 上跑同一套命令。

当前 **294 项**测试覆盖起手/首轮不摸牌、结晶按轮次统一、后手补偿、载荷逐轮增长、洗回、秒杀去向、格挡、建筑区、玩家中途离开判定、绝对真伤、回响/复生新规则等核心交互，并覆盖全部 391 条卡表记录与触发时机接线；另有 4 组联机链路测试（入房/准备/开局/出牌/换手、房间不存在、协议版本不匹配、子协议缺失）。

---

## 已知限制（27.0 Beta）

1. 房间必须先由服主用 `start <房间号>` 创建，否则进入提示不存在——避免玩家乱填房间号刷爆内存
2. 终止对局只能在服主终端用 `stop <房间号>`，玩家端没有越权按钮
3. 玩家中途离开按"不屈"处理（其卡移出对战），剩余玩家自动判定胜负，全员确认后回大厅
4. 未实现回合 90 秒自动结束、手牌超限 20 秒选择期等计时器类功能
5. 部分规则（护甲、装备耐久、圣盾等）为基础实现，等扫描件到位后按正式词条细化
6. 在线鉴权已可用，但游戏服务端验证 Supabase token 依赖官网账号会话回传；纯命令行/第三方客户端需自行实现登录流程

---

## 许可与权属

- 代码：[Apache License 2.0](LICENSE)
- 卡牌内容版权归 **EndReaper** 所有
- 项目出品：**前进舰队（Forward Fleet）**；开发：**沧海四象（Celestivast）**
- Apache 2.0 不授予商标、美术、卡面及卡牌内容权利，详见 [TRADEMARK.md](TRADEMARK.md) 与 [NOTICE](NOTICE)

<div align="center">

**END LEGEND · ULTIMATE ESCHATON · IT WILL HAVE BEEN**

</div>
