# 海岛控制台离线验收补充

更新：2026-12-18。基线：`dev/home-dashboard` / `3ea03bc`，包括本轮尚未提交的修改与对应构建产物。

## 结论与范围

- **本轮离线范围通过**：最终界面构建、严格类型检查、UI 规范检查、112/112 组核心离线测试，以及下列五套隔离浏览器专项。
- 旧计划仅补足本页列明的回归和证据，不把原 37 个页面场景或 T01–T22 全部标为完成。原外部验收台账未被批量回填，本文件作为补充。
- 新计划只实现第一步：16 组能力目录中的 5 组核心只读资料。其他 11 组、推荐方案、应用阵容、资源授权和新托管流程仍属后续；详见 [能力目录](account-profile-capabilities.md)。
- 全部验证使用临时账号目录、隔离配置、声明式假协议及回环 HTTP。未使用真实账号、读取私有协议缓存或连接真实游戏；离线通过不等于真实协议适配完成。

## 最终执行记录

为避免并行浏览器读取正在改写的构建产物，本轮只由集成方构建；构建完成后冻结产物，再运行浏览器专项。以下结果均对应最终窄屏卡片修复后的构建。

| 命令 / 检查 | 最终结果 | 本机证据 |
| --- | --- | --- |
| `npm run build:ui` | 通过；资料 chunk 为 `account-profile-Cn0HXrSg.js` | [构建日志](../output/island-build-20261218.log) |
| `npm run typecheck` | 通过，UI 严格检查及事务/账本检查均成功 | [类型检查日志](../output/island-typecheck-20261218.log) |
| `npm run check:ui` | 通过；3 条既有 CSS 警告、7 条提示（含模板建议和 Biome schema 2.6.8 / CLI 2.6.11 提示），无错误；未批量修改无关样式或依赖 | [UI 规范日志](../output/island-ui-check-20261218.log) |
| `node tools/selftest-offline.mjs` | **112/112 组通过**，包含资料服务、真实 HTTP 与客户端契约 3 个新增分组 | [完整离线日志](../output/island-offline-20261218.log) |
| `node tools/selftest-island-cross-page-browser.mjs` | 5 个宽度 × 2 种乙账号状态，10/10 场景通过 | [跨页切号日志](../output/island-cross-page-20261218.log) |
| `node tools/selftest-console-version-browser.mjs` | 浅色、选定文字对比度、短屏键盘、后台重启、草稿及过期版本阻断通过 | [版本专项日志](../output/island-version-browser-20261218.log) |
| `node tools/selftest-header-browser.mjs` | 8 个宽度、独立 Chrome 实际 125% 缩放、导航与三轮订阅检查通过 | [页头专项日志](../output/island-header-20261218.log) |
| `node tools/selftest-advanced-settings-browser.mjs` | 1440 / 768 / 360 / 320px 四宽通过 | [配置专项日志](../output/island-fields-20261218.log) |
| `node tools/selftest-account-profile-browser.mjs` | N01–N06 × 320 / 360 / 768 / 1440px，**24 场景通过** | [最终成功运行原始输出](../output/account-profile/browser-20261218.log) |

上表先独立构建、类型检查，再直接运行离线脚本，避免重复构建。常规复现可使用 `npm run test:offline`；资料专项使用 `npm run test:account-profile` 和 `npm run test:account-profile:browser`。后者会先构建，不应与其他浏览器验收并行执行。`output/` 是本机生成证据，通常不入 Git；测试脚本保留在仓库中。

## 旧计划补足的具体证据

| 原验收项 | 本轮实际覆盖 | 不扩大为 |
| --- | --- | --- |
| T02 切号隔离 | 同一页面甲→乙→甲；甲的 settings / world / loop 三路完整 HTTP 200 迟到。乙分别为已暂停、已连接但未挂机；身份、按钮、报告、库存和计划不被甲覆盖。回甲保留报告筛选/选择，库存 23 和新版计划独立显示。每场景只有两次本地选账号写入，零设置/游戏写入。 | 未覆盖保存设置 POST 正在发送时切号，也不是所有页面切号组合。 |
| T19 浅色与对比度 | 旧 `cw-theme=dark` 加系统深色条件下，首次打开及刷新仍浅色；6 处关键动态文字/按钮实测 13.84、13.81、5.92、4.84、6.50、6.12:1，均不低于 4.5:1。 | 不是全站逐像素 WCAG 审计。 |
| T20 尺寸与键盘 | 页头宽度 1672 / 1440 / 1280 / 1024 / 768 / 390 / 360 / 320px（720px 高）；独立 Chrome 实际 125% 缩放；320×480 模拟短窗口中计划预览 Tab 滚动、保存焦点和 Esc 返回可用。 | 不替代实体手机、软键盘或真实 Chrome IME 验收。此前 WebView 证据也不等同于 Chrome。 |
| T21 过期页面 | 同端口后台重启后，旧页面检测版本变化，保留草稿并停止自动保存；弹窗可用 Tab 到达停止入口；下载仅含完整游戏配置，无账号/角色/登录标记；旧/缺版本请求 409，停止接口 200，一键刷新后新版本可正常保存。 | 不代表所有接口已重新做安全审计。 |
| T22 导航与订阅 | 1280 / 320px 遍历 18 个导航目标并重复 3 轮；检查 interval、SSE 与地图订阅边界。新增资料入口已计入预期。 | 不代表所有原生事件监听器均做了泄漏检测。 |

跨页专项覆盖宽度为 1440 / 1280 / 768 / 360 / 320px。其测试源码见 [跨页浏览器专项](../tools/selftest-island-cross-page-browser.mjs)；其他旧专项保留原有控件、配置及暂停行为。用户原有的高级配置测试修改未被覆盖。

### 配置字段集合审计

以原设计计划的字段基线与最终 1440px 浏览器实际元数据按唯一 key 做集合对比，而非比较 DOM 控件数量：

- 原基线 **36 组 / 471 个唯一 key**；当前 **35 组 / 475 个唯一 key**。
- **453 个保留、18 个退役隐藏、22 个新增**；唯一消失分组为 `river-series`，没有其他字段无说明丢失。
- 18 项移除精确等于 [活动退役规则](../src/activity-availability.mjs) 的 `hiddenFields`，只是视图过滤，不删除 schema 或用户历史设置。
- 新增为 `loop.heroes`，以及 3 支远征船各 7 项 `cityWar.fleetStrategies` 字段：`cityRefs`、`defenceCityRefs`、`defenceTargetMode`、`defenceTargetPriority`、`strategyMode`、`targetMode`、`targetPriority`。
- 两个精确集合均已执行断言；完整 18/22 项清单与计数见 [字段审计 JSON](../output/island-field-audit-20261218.json)，浏览器原数据见 [字段元数据](../output/advanced-settings/field-metadata.json)。

## 新资料页验收

### 功能和读取边界

- 入口为「更多 → 账号资料」及角色菜单；5 组为身份、拥有英雄、当前主线阵容、游戏库存/货币、已知主线与试炼基础进度。列表提供搜索与分页，超过 3 列的表格复用窄屏字段卡片。
- 首次打开和 F5 恢复只 GET 资料缓存；先隐藏旧总览，避免启动流程走旧的可建连读取。资料页不会自动登录、恢复挂机、切服、保存阵容、消费资源或触发预算结算。
- 更新必须主动点击全组或单组按钮；页面三路请求始终绑定捕获的账号 ID，并校验响应身份/代次。服务端兼容省略 account 的旧式当前账号解析，但显式空或未知 account 绝不回退，且不建立新会话。
- 仅 7 种游戏业务查询可发送：`AllHeroRequest`、`GetFormationRequest`、`MyFormationPresetRequest`、`AllItemRequest`、`AllResourceRequest`、`MainTaskInfoRequest`、`TrialRaidInfoRequest`。试炼只读取配置与会话门槛可核定的副本，最多 16 项；关卡 ID 不当作累计通关次数。
- 缓存只存在内存，TTL 60 秒、显式更新限频 2 秒；过期不自动查询游戏。单组失败保留同角色旧数据、旧来源和原读取时间，不将失败变为空仓。所有组不承诺原子快照。
- 角色/区服、会话、凭据、协议或配置代次变化取消旧任务；发送前再次核验，取消后不接受迟到结果。页面离开、切号或隐藏只取消页面等待；后台已发出的只读请求须排空，不伪称已经撤回。
- 即使账号队列初始为空，资料组也必须持有真实 `GameClient.interleaveRead` 门控；跨组竞争、排队取消和在途排空均有实际 `GameClient.request` 的隔离回归。默认旧 `readJob` 路径另有邻域测试，未改成通用新执行器。
- 超过安全整数的 ID、数量与战力保持精确字符串；protobuf 原型默认值不当作真实字段。缺失值显示未知，明确 0 / 空列表才按原值展示；海兽 UID `null` 为未知，明确 `"0"` 为未携带。

### 浏览器证据及限制

- N01–N06 包含无账号/断开缓存、全组更新、部分失败与单组重试、切号与迟到 HTTP、隐藏/离页/切号三个在途生命周期，以及 F5 / 窄屏布局。每宽实际 **8 次显式 profile POST、14 次 status GET、19 次白名单假游戏读取**；真实游戏连接和游戏写请求均为 0。
- 320 / 360px 额外断言每个英雄的六项数据与对应列名齐全、单元格可见、表及祖先无横向溢出，战力 `9007199254740995` 精确且文本 Range 只有一行；人工查看原生截图也确认品质/职业/阵营及皮肤 ID 可见。截图：[320px 英雄卡片](../output/account-profile/account-profile-320-hero-card.png)、[360px 英雄卡片](../output/account-profile/account-profile-360-hero-card.png)。
- 最初仅检查页面整体无溢出不足以发现表格内横滚和数字拆行；截图发现后已使用现有 `table-stack` 修复，并补上上述细粒度断言。最终 24 场景在修复后的同一构建上重跑通过。
- **可见性限制必须保留**：本机 headless 多标签页仍均为 visible，因此四宽采用明确标注的模拟 Page Visibility 事件驱动。底层仍是真实在途 HTTP：隐藏前 signal 未取消、隐藏后实际 abort，离开 1700ms 未再轮询。不能称为真实浏览器后台标签或系统切应用实测。
- 最终 N04 曾因 fixture 刚连接、3 秒账号状态刷新重挂载与展开详情竞争失败；测试已同步真实页头「已连接 · 未挂机」再展开，并在每次点击前复查折叠状态。未据此改产品数据路径或宣称串号。

源码：[资料服务](../src/account-profile.mjs)、[HTTP 接入](../src/server.mjs)、[前端契约](../src/ui/client/contracts/account-profile.ts)、[资料页](../src/ui/client/pages/account-profile.tsx)、[浏览器专项](../tools/selftest-account-profile-browser.mjs)。

## 明确保留的后续验收

1. 真实协议包中的消息类型、字段和空缺语义、解锁门槛与实际服务器行为；本轮未为验证而读取私有协议或登录游戏。
2. 实体手机、真实 Chrome 软键盘/IME、系统后台切换及实际设备可用性；模拟尺寸、短窗口和 Page Visibility 事件不能替代。
3. 原计划未覆盖的在途设置保存切号、真实跨服、午夜与切号组合，以及各旧页面的其他场景；既有单项回归不冒充完整组合验收。
4. 其余 11 组资料、完整跨玩法占用、预算可用余额、推荐解释、方案应用与新托管。后续扩组须分别审计纯读白名单；涉及游戏写入和消费时另行确认授权。

以上边界不因本轮 112/112 离线与 24 资料浏览器场景通过而取消。
