# 个性化功能维护台账

## 2027-01-02 新手手册调整主流桌面端与聊天软件接入位置及模型推荐

- `operations-center/public/documents/yunhop-guide/index.html`：将接入步骤 `02 连接聊天软件` 中的 Cherry Studio 与 Chatbox 替换为当前主流的 **Codex**（`#client-codex-desktop`）与 **Claude Code Desktop**（`#client-claude-desktop`），均通过 **CC Switch（CCS）** 一键导入并重启桌面端生效；润色该步引导文案，明确 **GPT 模型推荐用 Codex**、**Claude 模型推荐用 Claude Code Desktop**、**国产模型（国模）推荐用 DeepSeek Harness（dsh）**，右侧速查卡同步提供 Codex 地址（`https://yunhop.cc/v1`）与 Claude Code Desktop 根地址（`https://yunhop.cc`）一键复制。同步在按需接入 `06 常用 AI 软件设置教程` 的「桌面与编辑器」分组中新增 **Codex 桌面版**（`#app-codex-desktop`）与 **Claude Code Desktop**（`#app-claude-desktop`）CCS 配置教程，并将原有的 **Cherry Studio**（`#cherry`）与 **Chatbox**（`#chatbox`）移入该分组，保留原锚点 ID 与标准聊天地址核对说明。
- `operations-center/public/documents/yunhop-guide/guide.js`、`ai-reference.md`、`software-recipes.json`：更新默认搜索推荐列表，同步模型与客户端选型推荐、CCS 桌面端重启生效步骤以及新增的两款桌面编辑器条目。
- `operations-center/scripts/documents-browser-check.cjs`：扩展第 `06` 步软件切换回归断言，覆盖 Codex 桌面版、Claude Code Desktop、Cherry Studio 与 Chatbox 的点击切换与可见性。

验证：`npm run check:documents`、`node --test tests/public-documents.test.js`（5 项全部通过）、`git diff --check` 及 Chromium 1440px（浅/深色）、390px 手机与 320px 窄屏四套全流程浏览器回归通过，零页面错误与零外部请求；已在本地预览中复核渲染效果，未部署服务器。

## 2027-01-02 修复号池维护配置状态恢复与自动巡检触发

修复质量巡检保存后下次打开未恢复已配置分组与参数的问题，并一并排查修复额度提醒、调度策略、模拟回放等配置页的同类多分组覆盖与无法跨组勾选问题；同时排查并修复保存巡检配置后未能及时自动触发后台巡检与页面无状态反馈的问题。

- `operations-center/public/{pool-guard-ui.js,pool-guard.css,index.html}`：为质量巡检、额度提醒、调度策略与模拟回放增加跨页签独立的分组记忆、`localStorage` 按站点视图持久化及服务端已配置分组自动恢复（`isGroupConfigured` / `primaryGroupFor` / `restoreTabGroups`）；修复 `mergedGroupConfig()` 在多选或新勾空白分组时用默认值覆盖已保存配置的问题；统一额度提醒与调度策略页的多分组账号勾选能力并按所属分组拆分保存；在维护分组卡片增加配置摘要徽标；在质量巡检页接入并展示 `probeDiagnostics` 全局阻断与分组轮询诊断条；修复 10 秒轮询与离开提示被 `selectionDirty` 误阻塞的问题；递增静态资源版本号至 `20270102-pool-guard-fix-2`。
- `operations-center/src/services/pool-guard/{quality,service}.js`：修复 `scan(false)` 吞掉并发定时 `scan(true)` 导致自动巡检/调度漏跑的竞态；保存启用自动巡检配置且全站放行时改为 500ms 快速触发后台评估而非空等一整轮采集间隔；冷却判断限定为同 `profile` 且排除已中止任务，避免修改模型/参数或中止旧任务后仍被锁死 30 分钟；新增 `quality.diagnose()` 并在状态接口返回 `status.probeDiagnostics`。
- `operations-center/tests/{pool-guard,frontend-layout}.test.js`、`scripts/pool-guard-browser-check.cjs`、`operations-center/docs/pool-guard.md`：补充诊断状态、变更 profile/中止任务去冷却、并发 `scan(false)/scan(true)`、快速调度、刷新与清 `localStorage` 后纯服务端自动恢复及多分组防覆盖的单元测试与四分辨率 Playwright 端到端回归测试。

验证：`npm run check:pool-guard`、三端 66 项专项单元测试及 1440/1060/390/320px Playwright 浏览器回归检查全部通过（零控制台错误、零 CSP 违规、零横向溢出）。

## 2027-01-02 号池维护质量巡检保存与全链路异常修复

全面评审并修复运营中心号池维护页面及跨服务质量探测链路的多项功能缺陷，根治质量巡检多分组保存失败、回显重置、跨页覆盖、CSP 内联样式拦截及跨服务探测失败问题。

- `operations-center/src/services/pool-guard/{settings,service,source,quality,actions,policy}.js`、`src/pool-guard-store.js`：新增分组原子批量保存 `kind: 'groups'`，避免多组保存触发 30 次/分限流与重复扫表；旧分组配置读取补齐默认值；允许全站采集暂停时保存分组与更新购买成本；`maxAgeMinutes=0` 语义修正为不按时间过期；动态按任务超时判断在途巡检过期，不再在 330 秒强杀长任务；无关配置保存不再强杀在途巡检；跨组 OAuth `inspect` 按证据来源分组复核避免 `stamp` 误失效；修复自动执行队头阻塞、401 刷屏挤掉非 401 审计记录、含子号母号口径与 `usage_logs` 数值型 `user_id` 索引过滤。
- `degradation-detector/src/{account-quality,pool-guard-oauth-client,config,server}.js`、`provider-monitor/src/services/pool-guard-oauth-probe.js`：放宽长超时 HTTP 与探测代理透传；允许活跃 OAuth 账号在正常业务流量推进 `last_used_at`/`updated_at` 或 Provider Monitor 周期同步滞后时继续完成质量探测（仍拒绝过期快照）；支持 `POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET=0` 取消预算上限并透传明确的超限错误码 `QUALITY_DAILY_BUDGET_EXCEEDED`。
- `operations-center/public/{pool-guard-ui.js,pool-guard.css,index.html}`：多选分组回显改用并集配置，保存改按当前页签作用域局部合并并走单次批量保存；新增内置 `<dialog>` 确认弹窗替换受限 iframe 下易静默失败的原生 `window.confirm`；补全目标模型必填联动、隐藏字段兜底、`<input type="time">` 监听、跨组 OAuth 禁止调优、清空分组防白屏死锁、切换平台清空草稿、模拟回放独立演练状态、总览/审计平台筛选、OAuth 账号分组筛选/搜索计数/批量载入策略/列设置菜单/跨组质量保留及窄屏布局修复；移除全部内联 `style` 消除严格 CSP 违规并递增静态资源版本号。
- `operations-center/tests/{pool-guard,frontend-layout}.test.js`、`scripts/pool-guard-browser-check.cjs`、`degradation-detector/tests/account-quality.test.js`、`provider-monitor/tests/pool-guard-oauth-probe.test.js`、`operations-center/docs/pool-guard.md`：同步文档并补齐前后端、跨服务单元测试与四分辨率 Playwright 真实浏览器端到端回归检查。

验证：`npm run check:pool-guard`、三端 64 项专项单元测试、`degradation-detector/tests/config.test.js` 与 1440/1060/390/320px Playwright 浏览器检查全部通过（零控制台错误、零 CSP 违规、零横向溢出）。

## 2027-01-01 质量巡检多分组全选按归属拆分保存

质量巡检页多选分组时，账号列表按所选分组展示 OAuth 账号并集；全选后保存会将每个账号自动写入其实际绑定的每个分组。正常的跨分组合并不再提示“账号被忽略”；只有某个分组过滤后没有可巡检账号时，才提示并关闭该分组定时轮询。

- `operations-center/public/pool-guard-ui.js`：为多分组质量巡检保存增加按归属拆分的成功提示，并区分自动关闭定时轮询的分组。
- `operations-center/docs/pool-guard.md`：补充多分组巡检范围的合并与拆分规则。
- `operations-center/tests/frontend-layout.test.js`：校验新的保存提示并防止旧的误导文案回归。

验证：前端布局测试和 `node --check public/pool-guard-ui.js` 通过；未更新服务器。

## 2027-01-01 号池维护成本读取主站备注默认值

OAuth 账号购买成本优先使用运营中心本地覆盖值；本地没有覆盖时自动解析主站账号备注中的金额，支持纯金额和“购买成本：金额”格式。清除本地成本后会恢复备注默认值，用户扣费、利润和利润率继续动态计算。

- `operations-center/src/services/pool-guard/source.js`：只读采集主站账号备注并解析购买成本，不返回备注原文或账号凭据。
- `operations-center/src/services/pool-guard/service.js`：区分手工成本与主站备注默认成本，清除手工覆盖后自动回退。
- `operations-center/public/pool-guard-ui.js`、`operations-center/docs/pool-guard.md`：显示成本来源和回退提示。
- `operations-center/tests/pool-guard.test.js`、`tests/pool-guard-fixture.js`：覆盖备注解析、利润计算、手工覆盖及清除回退。

验证：`npm run check:pool-guard`、号池维护测试和前端布局测试通过；未连接或更新服务器。

## 2026-12-31 号池维护账号购买成本与历史利润

号池维护账号列表新增 OAuth 账号购买成本人工录入。成本按账号和站点范围持久化，支持留空清除；用户扣费改为读取 `usage_logs` 的全历史记录并排除系统管理员 `user_id=1`，不再使用近 24 小时窗口或上游成本字段。利润 = 用户扣费 - 购买成本，利润率 = 利润 / 用户扣费，录入成本或新增请求后随下一轮采集动态更新。

- `operations-center/src/pool-guard-store.js`：增加站点隔离的账号购买成本表和读写方法，保留更新时间与操作者审计信息。
- `operations-center/src/services/pool-guard/source.js`：按账号汇总全历史非管理员用户扣费；缺少必要字段时返回未知，不伪造金额。
- `operations-center/src/services/pool-guard/service.js`、`src/services/pool-guard/settings.js`、`src/app.js`：增加受 CSRF 和会话保护的购买成本接口，仅允许 OAuth 账号，动态计算利润与利润率。
- `operations-center/public/pool-guard-ui.js`、`pool-guard.css`：账号列表成本单元格改为可直接输入，列头展示全历史口径和管理员排除规则。
- `operations-center/tests/pool-guard.test.js`：覆盖历史扣费、管理员排除、成本保存 / 清除及利润计算。

验证：`npm run check:pool-guard`、`node --test --test-concurrency=1 tests/pool-guard.test.js`（22 项）和 `tests/frontend-layout.test.js`（8 项）通过；浏览器检查未运行，当前工作区未部署、未推送。

## 2026-12-31 号池维护 OAuth 全量写授权与分组筛选刷新

号池维护增加 OAuth-only 全量条件写授权开关 `POOL_GUARD_WRITER_OAUTH_ALL`，不再要求为每个新增 OAuth 账号逐条配置授权。该开关放行非影子 OAuth 账号的 `schedulable` / `priority` 条件写；跨组 OAuth 的 `schedulable` 变更改为账号级一次写入并投影到全部绑定分组，`priority` 仍不按共享关系自动调优。API Key、其它凭据类型和普通管理员写入仍被拒绝；主站条件写端点必须已部署，运营中心不会回退到普通更新接口。额度提醒、调度策略、质量巡检和消息审计的分组复选状态改为统一本地投影，选择后立即刷新账号 / 事件列表；支持多分组范围、全部分组与清空，并取消旧请求，避免慢响应覆盖新选择。

- `operations-center/src/services/pool-guard/settings.js`、`actions.js`：解析 OAuth 全量开关，维持站点、密钥、版本、分组和字段门禁；显式授权列表继续兼容。
- `operations-center/public/pool-guard-ui.js`：增加统一分组范围状态、即时本地筛选、请求 AbortController 和旧响应序列保护。
- `operations-center/.env.example`、`docs/pool-guard*.md`、`tests/pool-guard.test.js`：补充部署说明与 OAuth-only 权限回归。

## 2026-12-31 降智检测内置通知通道

按用户要求移除降智检测对 Provider Monitor 通知通道目录和派发接口的依赖，将通道配置、凭据加密、测试投递、重试及 HTTP 安全校验内置到降智检测服务。管理页可直接新增、编辑、启停、测试和删除 Webhook、Telegram、Gotify、Bark、Email、企业微信、Server酱、钉钉及飞书通道；提醒分组仍按主站模型平台隔离，删除通道会自动清理提醒路由。未部署、未连接 Provider Monitor、未发送真实消息。

- `degradation-detector/src/notification-service.js`、`src/notification-level-schedule.js`、`src/notification-http.js`、`src/credential-vault.js`：复制 Provider Monitor 的通道 CRUD、凭据加密、Bark 分时级别、投递重试和渠道发送逻辑，加入通知地址 DNS / SSRF 校验，不再保存或请求 Provider Monitor 通道 ID。
- `degradation-detector/src/server.js`、`src/alert-service.js`、`admin/index.html`、`admin/alert-config.js`、`admin/alert-config.css`：增加本服务管理员通道 API 和管理弹窗，失败提醒直接调用内置通道；移除 Provider Monitor 集成客户端和通道读取逻辑。
- `degradation-detector/src/config.js`、`.env.example`、`package.json`、`package-lock.json`、`README.md`：移除 Provider Monitor 集成环境变量，增加通知网络白名单、超时及 SMTP 默认配置，加入 `nodemailer` / `ipaddr.js` 依赖并更新使用说明。
- `degradation-detector/tests/notification-service.test.js`、`tests/alert-service.test.js`、`tests/config.test.js`：覆盖内部通道加密、投递、Bark 校验、删除路由、SSRF 防护、提醒审计和环境变量白名单。

验证：降智检测 `npm run check`、`npm test` 通过；未部署、未发送真实消息，Demo 和截图文件未提交。

## 2026-12-31 失败提醒分组只展示在用分组

失败提醒管理页现在按当前主站分组目录过滤，仅保留主站状态为 active 且降智检测或模型检测已启用并配置凭据的分组；已删除、主站停用、平台停用、检测停用或未配置专用 Key 的历史分组不再显示。保留数据库中的历史规则和检测记录，不在读取页面时删除历史数据。

- `degradation-detector/src/server.js`：提醒分组目录改为读取当前主站分组，按平台和 active 状态与本地启用检测配置求交集，避免展示已删除或停用分组。
- `degradation-detector/tests/server.test.js`：增加主站停用与已删除分组不会进入失败提醒目录的回归测试。

验证：`node --test tests/server.test.js` 10 项通过；未部署、未推送、未提交 Demo 或生成物。

## 2026-12-30 号池维护 OAuth-only 视图与财务列

基于现有运营中心 `pool-guard` 模块改造，未删除其它运营中心模块，也未修改主站核心代码。页面名称改为“号池维护”，账号列表只展示所有平台的 OAuth 账号，按平台和分组区分；5h/7d 额度、鹈鹕检测、指纹检测、优先级评分规则、近 24 小时成本/用户扣费/利润/利润率分别展示。分组筛选改为可视复选卡，桌面账号表固定布局避免横向滚动，完整账号名称保留（仅凭据仍脱敏）。

- `operations-center/src/services/pool-guard/source.js`：OAuth 识别扩展到所有平台；兼容 `codex_*` 与通用 daily/weekly 配额字段及旧数据库的 `usage_logs` 财务聚合；账号名称不再替换为 `[邮箱]`。
- `operations-center/src/services/pool-guard/policy.js`：OAuth 调度不依赖供应商钱包，API Key 仍保留钱包门槛；增加可用 OAuth 统计。
- `operations-center/public/pool-guard-ui.js`、`pool-guard.css`、`index.html`、`app.js`：号池维护页面、平台/分组卡片筛选、OAuth-only 账号表、质量拆列和财务列；原有运营中心页面与 API 路径保持兼容。

验证：`node --test tests/pool-guard.test.js tests/frontend-layout.test.js` 26 项通过；目标 JavaScript 均通过 `node --check`。未部署、未推送、未提交 Demo 或生成物。

## 2026-12-30 降智检测失败提醒正式接入（已由 2026-12-31 内置通道实现替代）

按用户确认的 Demo 方案开始实现降智检测提醒。未部署、未连接生产 Provider Monitor、未发送真实消息；默认提醒关闭。降智检测仅保存 Provider Monitor 通道 ID，不复制通道凭据，不修改计费、余额或运营中心对账逻辑。

- `degradation-detector/src/provider-monitor-client.js`：历史版本曾通过 Provider Monitor 集成接口读取通道和派发通知；该客户端已删除，当前逻辑见 2026-12-31 内置通知通道条目。
- `degradation-detector/src/alert-store.js`、`src/alert-service.js`：新增提醒设置、分组订阅规则、失败事件、通道投递审计 SQLite 表；支持智商 / Fingerpoint 失败类型、分组启停、全局与分组冷却、主动/时效/严重/被动级别、时区、跨午夜分时段及重叠校验。通知失败不回滚检测结果。
- `degradation-detector/src/server.js`、`src/detection-runner.js`、`src/model-detection.js`、`admin/index.html`、`admin/alert-config.js`、`admin/alert-config.css`：接入管理员提醒设置 API、管理页设置区域和检测完成后的失败提醒钩子；Fingerpoint 只有 `candidate_differs` 触发，`partial`、`unscorable` 和通过结果不触发。
- `degradation-detector/.env.example`、`README.md`、`tests/config.test.js`、`tests/alert-service.test.js`、`tests/provider-monitor-alert-client.test.js`：补充可选 Provider Monitor 集成配置及白名单、分时段、分组订阅、去重、投递审计和安全降级测试，并记录配置与边界。

## 2026-12-30 降智检测提醒按主站模型平台分组

将提醒分组配置从全局平铺调整为主站模型平台下的独立配置。每个平台（如 OpenAI、Anthropic、Gemini）只展示该平台的分组，平台相同编号不会互相继承提醒开关或检测类型。保留旧版无平台规则的兼容读取并在启动时迁移表结构；未部署、未连接生产 Provider Monitor、未发送真实消息。

- `degradation-detector/src/alert-store.js`、`src/alert-service.js`、`src/server.js`：提醒规则、事件和去重键增加 `platform_id` 作用域，旧 SQLite 分组规则自动迁移；接口返回 `platforms[].groups[]`，检测完成提醒按实际主站模型平台匹配。
- `degradation-detector/admin/index.html`、`admin/alert-config.js`、`admin/alert-config.css`：管理页按平台 Tab 展示分组提醒，分组和通道配置改为滑动开关，优化移动端布局、平台摘要和分组状态扫描。
- `degradation-detector/tests/alert-service.test.js`：增加平台隔离与旧规则迁移回归测试。

## 2026-12-30 运营中心号池保障与分时提醒

按确认的方案开始正式改造，未部署、推送、启用真实调度或付费检测。首次运行默认只读采集、冻结变更，真实通知、巡检、条件写分别授权。未修改计费、对账或发布渠道。

- `operations-center/public/index.html`、`app.js`、`styles.css`、`notification-channel-ui.js`：保留运营中心原有 17 个模块，在分组监控之后增加号池保障。系统设置的 Bark 编辑器使用供应商监控原生 `levelSchedule`，支持时区、跨日、空档默认级别和重叠校验。已有凭据留空不覆盖；非 Bark 渠道保留原 JSON 编辑。
- `operations-center/public/pool-guard-ui.js`、`pool-guard.css`：服务总览、账号额度、分组额度提醒、调度策略、质量巡检、模拟回放、消息审计及全站安全闸门，复用渠道目录。
- `operations-center/src/{app,config,server,latency-telemetry-store,pool-guard-store}.js`、`src/services/pool-guard/{settings,source,signals,alerts,policy,notifications,quality,actions,service}.js`：接入管理员与 CSRF 路由、按主站隔离的 SQLite 状态/审计/发件箱、只读快照和单次最终请求信号。实现 5h/7d、积分、卡、到期、撤销 401、钱包与分组故障、授权名单、质量排序、预算、冻结、审核及自动条件写、人工接管、脱敏回放。条件写依赖主站 dev 的独立窄接口，不直接写主站数据库。
- `degradation-detector/src/{config,server,account-quality,fingerpoint-worker}.js`：可选受签名保护的账号定向任务。仅限受信主站、明确授权且未过期的单组直连 OpenAI Key 和模型；后端读取原地址和凭据并核验目标。复用鹈鹕 HTML 分类、Fingerpoint 数据租约和判断，定向请求限额、凭据不出检测服务。未配置时不注册入口。
- `operations-center/docs/pool-guard-demo/{export-center.cjs,center-preview.js}`：适配新导航和 Bark 字段，离线示例继续隔离真实接口与凭据。`tests/frontend-layout.test.js`、`tests/pool-guard-fixture.js`、`scripts/pool-guard-preview.cjs`、`scripts/pool-guard-browser-check.cjs`：布局、PGlite 虚构主站、隔离预览与跨尺寸交互检查。
- `operations-center/integrations/sub2api/{install.cjs,latency_middleware.go,latency_middleware_test.go}`：适配主站 dev 共用上游 HTTP 调用及会话尾读，已接入时校验模板不重复安装；保留网关请求 ID 与计费标识，支持关闭采集，使用本地回环测试。
- `operations-center/tests/pool-guard.test.js`、`degradation-detector/tests/account-quality.test.js`：覆盖分时段、告警、权限、窗口、定向巡检、预算、并发变更与回放，均使用隔离数据。

## 2026-12-29 运营中心集成评审与分组订阅额度提醒

本次仍仅更新 `operations-center/docs/pool-guard-demo/` 下的离线评审稿。用户确认前不注册生产模块、不连接主站或 Provider Monitor、不发送真实通知、不检测或调度真实账号。原有运营中心生产代码、配置、依赖、数据库、计费与发布流程均未改动。

- 新增 `export-center.cjs`、`center-preview.js`、`center-preview.css`：按白名单打包公共前端及许可，仅在导出的副本里于「分组监控」之后插入一级模块「号池保障」。保留 17 个原模块，补充全部模块菜单、分组监控入口和渠道设置往返。旧业务使用只读样例或空态，系统设置和号池共用可增改、停用、删除的内存示例目录。禁用真实会话、敏感输入、网络和外部表单提交，不改原有静态文件。
- 新增 `alerts.js`，更新 `simulator.js`：按现有消息渠道接口投影 ID、名称、类型和启用状态。按组继承或指定订阅账号及渠道，5h / 7d 低额、紧急、耗尽、常开余量保底、提前与确认重置、未知值保护、跨档升级和回升去重。按 ID 留存回执，无可用渠道时不擅自转投，变更通知不可用时阻断模拟调度。401 仍独立告警，模拟触发不改实时余额或告警状态。
- 更新 `index.html`、`style.css`、`demo.js`、`export-demo.cjs`：保留独立评审入口，增加嵌入生命周期、低额清单、分组额度提醒编辑、全站默认渠道、指定已启用渠道、示例正文、模拟回执和审计。更新 `README.md` 的评审步骤、模块边界、通知契约和正式接入前提。
- 更新 `simulator.test.cjs`、`browser-check.cjs`：补充阈值穿越、紧急升级、组保底、有效快照、去重、同类型渠道区分、停用与改名、目录字段白名单、投递隔离和设置往返。检查原模块首屏、七个号池视图和多尺寸无网络演练。

本地验证：45 项模拟器测试通过。源码页、号池独立单页和运营中心集成版均通过 Playwright 1440、1060、390、320 像素及系统深色偏好检查，未发现外部请求、控制台警告或页面错误；集成版桌面和移动端逐一打开原有 17 个模块，已实测模拟渠道增改、停用、删除及定向投递。生成物放在仓库外，未部署、推送或改动线上数据。

## 2026-12-29 运营中心号池保障与质量巡检离线评审

仅在 `operations-center/docs/pool-guard-demo/` 新增独立评审材料。按用户要求先演示，正式接入、付费检测和自动调度待确认。未修改生产入口、服务代码、数据库、依赖、环境变量、计费或发布配置，未部署、推送或操作真实账号。

- `README.md`：基于主站 fork 的 `dev`（`b54f02962`）说明插件范围、订阅优先的真实回退条件、401 撤销的单号补报、全组保障与独立白名单、额度及重置、检测授权、条件写与回收、通知和分期验收。定向检测及原子条件写均列为前置条件，不把原生分组巡检当作单号检测。
- `index.html`、`style.css`、`demo.js`：六个离线视图，含保障缺口、401 待处理与模拟复核、策略草稿试算、质量轮询和预算、演练回放、投递重试与审计。仅内存示例，禁用网络连接；`export-demo.cjs` 可将本地 Lucide、ECharts、许可和演示资源打包成不覆盖已有文件的单页，未将生成物纳入仓库。
- `simulator.js`：模拟 7 组的请求窗口、OAuth 额度与 Key 余额、认证撤销与冷却分流、质量排序和保护条件、授权启用和优先级托管、主力稳定回收、全局冻结、固定桶回放与独立情景推演。鹈鹕题目、指纹库版本、检测和通知均为本地模拟。
- `simulator.test.cjs`、`browser-check.cjs`：离线验证授权、并发冲突、恢复、质量门槛、用户 401 排除、真实报错格式补报与去重，以及交互、窄屏、回放隔离、消息重试和无外部请求。

本地验证：33 项模拟器测试通过；源码页和导出单文件分别通过 Playwright 1440、1060、390、320 像素及系统深色偏好检查，均无外部请求或页面错误。主站只读核对并运行 37 项相关 Go 顶层单元测试，覆盖订阅优先及粘性、401、插件账号目录和池模式 Key 熔断，全部通过。未接触线上数据或发送真实提醒。

## 2026-12-29 运营中心号池维护支出与消费毛利

按用户确认的付款日口径，只有明确选择“支出 → 号池维护”的有效现金记录同时扣减当日消费毛利。同日多笔相加，一次支出不跨日分摊；供应商付款、自定义支出不扣毛利。不凭名称或备注转换旧账，不另造支出、扣用户余额或写入主站。

- `operations-center/src/accounting-store.js`、`src/services/cash-flow-service.js`：现有现金记录增加 `pool_maintenance` 类型，保留原幂等、审计、改删和来源去重。按数据源和付款日读取，带关联单号时复用全账合并结果，避免重复扣费。号池支出不能核销实际现金退款。
- `src/services/cost-analysis-service.js`、`src/services/daily-profit-service.js`、`src/daily-profit-store.js`：消费毛利 = 主站消费 - 外采实际消费 - 号池维护 - 充值抽奖所得。报表、日明细、趋势、期间合计与完整日期小计均按当前账本计算，毛利率为合计毛利除以合计主站消费。补记、改日、改类型或删除不改写原归档和今日缓存，不重查历史上游。账本读取失败不按零处理。
- `src/app.js`、`src/server.js`：接入现金成本读取、分页明细及管理员成本来源设置。默认保留全部启用供应商，可按 ID 排除仅监控的自营账号，明确选择纯自营时日报不请求上游消费。沿用日报元数据记录生效日、版本与操作者，变更仅从资金时区当日起生效；混合模式保留监控原始明细，外采缺失或汇总矛盾不得推断为零。
- `public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/index.html`：在原有两个视图增加支出类型、六项指标、趋势与日明细、号池收支下钻及成本来源设置，兼容窄屏，更新资源版本。号池快捷记账不等待供应商目录。
- `scripts/accounting-preview.cjs`、`scripts/accounting-browser-check.cjs`、`scripts/provider-group-browser-check.cjs`：接入隔离预览，覆盖记账、改删、图表、成本来源、分组与号池侧栏逐级返回，按现有双视图和手动分组刷新契约校正旧断言，保留历史不请求上游的检查。
- `tests/cash-flow.test.js`、`tests/cost-consumption.test.js`、`tests/daily-profit.test.js`、`tests/pool-maintenance.test.js`：补充真实 SQLite、模拟主站、鉴权 HTTP、来源与防重、跨日编辑、纯自营和混合来源、归档保护及故障回归。同步 `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis.md`、`docs/metrics.md`。

本地验证：运营中心 `npm test` 最终 1174 项全部通过（含 100 项相关测试），`npm run check`、400 天跨年日 / 周 / 月 / 年汇总校验、成本分析与供应商分组两套 Playwright 检查通过，覆盖桌面、嵌入、390px、320px 和系统深色偏好。隔离预览实测当日主站消费 140 元、外采 18.50 元、号池维护 150.25 元、抽奖 0 元，现金支出 150.25 元、消费毛利 -28.75 元。无新增依赖、环境变量或表结构变更，未部署。

## 2026-12-24 活动中心与用量排行榜恢复 PostgreSQL 服务名解析

按用户要求排查并修复生产环境。两个容器已经接入主站数据库所在的 Docker 网络，但生产 Compose 额外把 `sub2api-postgres` 指向宿主机网关，覆盖了 Docker DNS。宿主机没有监听 5432，导致活动中心查询充值记录返回 `RECHARGE_UNAVAILABLE`，用量排行榜 `/readyz` 返回 503。仅检查容器健康状态无法发现这两个错误。

- 生产 `/root/sub2api-extra/activity-center/compose.yaml` 仅移除 `sub2api-postgres:host-gateway`，保留 `host.docker.internal`；生产 `/root/sub2api-extra/usage-leaderboard/compose.yaml` 移除同一映射和随之清空的 `extra_hosts`。保留外部网络、只读连接串和活动数据卷，不固定容器 IP，不开放数据库端口。仓库模板无该错误映射，未改本地服务源码、模板或测试。
- 原配置与活动账本 SQLite 在线备份在服务器 `/root/sub2api-pg-dns-20261224-ZLQlZ8/`，备份完整性及外键检查通过。核对配置差异后，用原 Compose 和在用镜像逐个重建活动中心、用量排行榜，未拉取或构建镜像。主站、PostgreSQL 及另外五个扩展服务的容器 ID 与启动时间均未变化。
- 上线后复查七个扩展服务的生效配置与容器，均无上述覆盖。两个服务通过原只读连接访问主站，活动中心按原活动起点核验充值与可用次数，排行榜实际查询今日前十和个人七日趋势成功。三个入口的公网首页和 `/readyz` 均为 200，源站未登录业务接口仍为 401。活动库结构和数据的 SQLite 摘要与备份一致，未执行抽奖、补发或余额调整。

## 2026-12-20 降智检测升级 Fingerpoint SDK 至 0.4.0

- `degradation-detector/package.json`、`package-lock.json`、`README.md`：将官方 `lmfpd-sdk` 从 `0.3.0` 固定升级至 `0.4.0`，其他依赖不变。新版主要增加 `rerank_version=2` 参考数据的校准兼容，并保持现有 `loadDetector`、`buildRequest`、`detect` 和 `onSample` 公共接口不变。
- 保留已应用的 Fingerpoint 参考数据、历史结果、模型配置和分组专用 Key。升级镜像不会自动切换参考数据；当前官网和镜像数据仍为 `lmfpd-data-v1` / `shared-detector-v2`，最新清单为 84 个模型，需管理员在“指纹检测数据与更新”中检查并应用候选数据后才会启用。

本地验证：降智检测 `npm test` 的 294 项全部通过，`node scripts/check.cjs` 语法检查通过，Fingerpoint 请求构造、SDK Worker、缓存状态恢复和离线评分回归通过。未部署服务器，未修改其他服务或线上配置。

## 2026-12-18 降智检测升级 Fingerpoint SDK 至 0.3.0

- `degradation-detector/package.json`、`package-lock.json`、`README.md`：将官方 `lmfpd-sdk` 从 `0.2.2` 固定升级至 `0.3.0`，同步新版 SDK 说明，其他依赖不变。新版包含参考数据重排校准、更多挑战语言及 OpenCode 请求会话兼容；服务现有 Worker 仍使用公开的 `loadDetector`、`buildRequest`、`detect` 和 `onSample` 接口，不在本地复制 SDK 逻辑。
- 保留已应用的 Fingerpoint 参考数据、历史结果、模型配置和分组专用 Key。升级镜像只替换 SDK，参考数据不会自动切换；仍需管理员在“指纹检测数据与更新”中检查并应用候选数据。旧数据库的 SDK 状态会按镜像内版本重新判断，不会额外请求网络或修改历史。

本地验证：降智检测 `npm test` 的 294 项全部通过，`node scripts/check.cjs` 语法检查及 SDK 请求构造、离线参考数据加载和评分回归通过。未部署服务器，未修改其他服务或线上配置。

## 2026-12-17 运营中心上游请求时间与对话验收核对

按用户要求只读核对生产归档。仅修改运营中心本地代码，保留已有无关工作区改动，不更改线上策略、正文、账本和主站，不部署或重发历史。

- `operations-center/src/services/conversation-envelope.js`、`conversation-export-worker.js`、`conversation-push-service.js`、`conversation-push-transport.js`、`conversation-jsonl-{format,priority,service,transport}.js`、`src/conversation-{push,jsonl}-store.js` 对新下载和新任务使用 v5 四字段，按采集器记录的上游请求起点输出毫秒 UTC 时间。旧任务和已确认分片保持原格式，时间异常明确失败并保留归档。
- `src/services/conversation-quality.js`、`scripts/conversation-quality-audit.cjs`、`tests/conversation-quality.test.js` 按协议核对系统指令、工具、历史轮数、签名、可见输出与终止证据。仅检查真实存在的字段，不合成对话、不更改用户请求，不自动丢弃中间轮。
- `tests/conversation-envelope.test.js` 等下载、推送、续传测试及交付文档同步更新，具体验证结果在完成后补记。
- `operations-center/src/services/conversation-completion.js` 升级完成证据版本，兼容真实 SSE / JSON / Chat / Claude / Gemini 数组及 Claude `message_delta.stop_reason`，不覆盖采集侧传输状态。`conversation-quality.js` 增加请求 / 响应工具调用、系统提示、工具定义、可见文本、推理签名、工具步骤和当前响应回合的结构诊断；`conversation-quality-audit.cjs` 只读、限量、跳过排除用户和模型，输出聚合结果，不输出正文或标识。
- 归档子进程改用已由父进程初始化后的只读启动路径，避免重启时重复执行 DDL、竞争大 WAL 写锁；保留 FULL durability、WAL、短 busy timeout 和周期 checkpoint。新增并通过写锁并发启动回归。Dockerfile 包含离线质量审计脚本。
- 只读生产核对使用服务器现有数据卷的限量抽样，没有写入数据库、修改策略、部署或清理数据。最新归档游标在检查时追平。抽样 100 条原始正文中，27 条标记 `read_error`，原有 `complete=1` 的 73 条；原始正文中工具 / 系统 / 开发者字段均有实际命中，但工具中间响应需要按后续请求关联，不能单条视作最终回答。12 月 15 日截止前在当前数据卷只找到 1 条记录，不能把当前抽样换算为验收的 1141 GiB 通过率。
- 本次检查期间曾发生约 65 分钟的归档空档，时间晚于验收截止日，重查询造成的 IO / WAL 压力是可疑因素。已停止所有长查询，归档进程恢复、WAL 回落、游标继续推进。无法恢复未写入归档的字节，线上变更需另行确认。
- 服务器最近 500 条元数据中 499 个 `request_id` 唯一、仅 1 个请求 ID 有 2 次尝试，HTTP 记录的 `session_id` 均为空；因此不能只按现有 ID 把不同请求拼成多轮链路。抽样原始正文中的工具结果和历史消息应由接收方解析每条 request 的完整 messages / input，不能以单条 tool-only response 判定最终回答丢失。

## 2026-12-15 运营中心与供应商监控上线及 12 月上游分组复核

用户随后要求先备份，再部署两个服务并重算本月。使用 SQLite 在线备份保存供应商监控、运营中心分组、日利润、核算四个库到服务器 `/root/cost-backup-20261215-2240/`，另存写入前分组库 `before-write.sqlite`。已核对备份，分组、日利润、核算完整性和监控库相关两张表检查通过，监控整库 quick_check 也返回 ok。保留两个服务的 `local/sub2api-extra:<服务名>-before-sg-1215-2240` 回滚镜像。基于在用镜像仅替换下条记录中的十个运行文件，通过原 Compose 逐个重建，监控为 `934fec0be3c1`、运营中心为 `2df036377c34`。未推送镜像或更改生产配置。大库校验和服务启动期间供应商监控出现健康检查超时，降低校验优先级并暂缓扫描后完成，两服务及主站复核健康。

一次性维护脚本 `recheck.cjs`、`reconcile.cjs`、`verify.cjs` 随备份保留，未加入常驻采集。只读重查 12 月 1 至 14 日共 119 个供应商日，限流后分批重试。按同账号、原币金额、人民币金额、请求数及日志分组交叉核验。对 12 月 10 日 fuelapi 的日志只按真实 token_id 关联目录编号，未用次日指纹推断主站账号。隔离试写及报表回读通过后，校验计划摘要和全部原始日记录指纹，在单个事务中只更新运营中心分组库 `sg_days` 的 14 个日记录。调整 41 个供应商日，其中 21 个按 Key 核对，20 个按分组核对。日利润 14 个日记录与原备份逐条一致，未修改主站用量、余额或计费。

北京时间 23:17 后台补查后再次从历史报表路径复核。98 个供应商日的分组合计含未定位金额与账号总额一致，其中 18 个仍有未定位金额。其余 21 个上游记录缩短，保留原值，9 个原有金额已对平。仍有缺口的是 lingsu 1 至 4 日、xcmapi 2 日、ailzd 2 至 5 日及 7 至 9 日。14 日 xigong 账号 493 仍为 58.97719080，未定位 13 笔 0.08263412。15 日为实时采集，未提前归档。

## 2026-12-15 供应商上游分组复核、归档续查与清理后原值保护

本轮按用户要求仅修改本地代码和测试，未部署、未回填线上历史数据。沿用资金日和昨日后台归档窗口。更早的历史页面只读已有归档。

- `provider-monitor/src/adapters/sub2api.js` 在昨日归档和今日增量超限时，按资金日读取账号分组统计，与账号日汇总交叉核验请求数和实际消费。保留逐 Key 明细核验。`provider-monitor/src/adapters/one-api-family.js` 新增 New API 账号消费日志分页，按真实 token_id 和日志分组统计，校验日期、记录 ID、消费类型及额度单位。
- `provider-monitor/src/services/group-day-pages.js` 新增昨日分页续查，首页、配置和账号汇总一致才可复用进度，校验连续页、全局重复 ID 和整数额度合计。每轮首页外最多追加 48 页，单日限 20 万条。`provider-monitor/src/services/group-daily-cost-service.js` 自动创建独立的 SQLite 进度表 `provider_group_page_progress`，轮换采集顺序，昨日归档放宽到整份 30 秒、单供应商 15 秒，保留原今日预算。分组折算沿用原倍率和汇率。已知 Key 缺失时保留小计并允许重试。`provider-monitor/src/services/daily-cost-service.js` 防止明显清理或缩短的账号记录覆盖已核验的日汇总，日内小计不能冒充全天消费。
- `operations-center/src/provider-monitor-client.js` 配套调整昨日分组读取超时。`operations-center/src/services/supplier-group-service.js` 保留首次归档及重试前的账号、分组及 Key 记录。核验分组金额和请求数后仅用于当日已观察的分组，计算未定位消费时去重。明细缺失、分布冲突或仅有旧快照时禁止计算受影响的差额、收益率和提醒。未向 Key 分摊组内消费。
- `operations-center/public/cost-accounting-ui.js`、`operations-center/public/supplier-group-ui.js` 区分分组已核验、上次已知小计及缺失状态，`operations-center/public/index.html` 更新脚本版本，配套更新 `operations-center/docs/supplier-group-costs.md`。
- `provider-monitor/tests/daily-cost.test.js`、`provider-monitor/tests/group-daily-cost.test.js` 覆盖清理、部分记录、410,779 笔大额日、38,551 条日志跨轮续查、页中断、首页变化、重复记录和额度不符。`operations-center/tests/supplier-groups.test.js` 覆盖金额与请求数冲突、原值保留、无 Key 明细时的分组核验和未定位余量。`operations-center/scripts/provider-group-browser-check.cjs` 同步已有收益率表头并验证清理后原值、未知及零消费展示。

本地运营中心专项 141 项、供应商监控专项 84 项、运营中心 `npm run check` 及分组明细桌面、嵌入、390px、320px、深色浏览器回归均通过。没有新增依赖或环境变量，未改主站和计费。

## 2026-12-15 降智检测 Fingerpoint 末轮流中断时保留最近完整轮评分

生产只读核对 GPT 不降智特惠（105）第 699 次指纹检测。北京时间 20:16:05 和 20:20:03 同一上游账号的 Responses 请求报 HTTP/2 流中断，第 1 轮样本 3 和第 3 轮样本 1 均无有效整数。SDK 三轮分别采纳 2、3、2 个样本，末轮截断的另一份回答已被采纳。原摘要只取末轮，遗漏第 2 轮完整评分。

- `degradation-detector/src/model-results.js`、`src/model-detection.js` 在非严格、每轮 3 样本、轮次齐全且连续末轮缺口均由明确的上游 HTTP/2 流中断或响应流超时解释时，使用最近一轮 SDK 完整评分，注明轮次和末轮有效数。保留逐轮证据，遇到其他异常或无完整轮次仍按末轮展示，不跨轮合并、不重发请求。
- `src/model-store.js`、`src/model-routes.js` 在列表、历史和详情读取时兼容保留完整响应的旧记录，逐条处理候选记录，不改写历史。 `public/model-result-renderer.js` 标明摘要的样本和排名来自哪一轮，区分样本传输状态和 SDK 采纳情况，回退时默认展开末轮。同步 `degradation-detector/README.md`。
- `tests/fingerpoint-model.test.js`、`scripts/model-browser-check.cjs` 覆盖 2/3/2、连续上游流中断、无可用评分、严格模式、限流和内容拒绝、历史兼容、普通与管理员详情一致及页面展示。浏览器测试按依赖读取 SDK 版本，修正原有固定 0.2.0 的断言。全量 294 项测试、86 个文件语法检查和桌面、390px、320px、深色浏览器回归通过。

用户明确要求仅部署降智检测服务。基于在用镜像构建 `local/sub2api-extra:degradation-detector-fp-20261215`，只替换上列五个运行文件，保留 `local/sub2api-extra:degradation-detector-before-fp-20261215` 回滚镜像。通过现有通道限流机制暂缓 Fingerpoint 出队至 20:52，20:50:33 确认所有在途任务结束后，用原 Compose 配置单独重建该容器。上线前断网只读预演及上线后复核第 699 条均采用第 2 轮，首位候选为 `gpt-5.6-luna`，原始响应 SHA-256 一致。第 706 条定时检测三轮均采纳全部样本，候选与请求的 `gpt-6.3-astra` 相符。健康检查和页面资源正常。未改生产配置、主站、数据库结构或计费，未手动发起付费检测，未推送镜像。

上线后 20:52:10 排队任务 708 自动开始，三轮各 3 个样本均完成评分并保存，通道临时限流已失效。主站和降智检测容器均健康。生产使用服务器本地镜像，远端同名标签未更新。

## 2026-12-15 运营中心供应商分组日内旧快照重试与全天核对

12 月 14 日 xigong 的 UltraFast 分组日内最后成功快照为 6,325 笔、50.34316841。归档时账号日汇总限流，分组读取失败回退到日内快照。按 Key、分组查询上游和本地逐笔汇总均为 7,195 笔、58.97719080，差 870 笔、8.63402239。原分组后台跳过旧快照，后续金额增长也可能被误判为归档冲突。

- `operations-center/src/services/supplier-group-service.js` 保留供应商取数时间，区分日内小计与已核实的历史值，兼容无时间戳且账号覆盖和各 Key 金额完整的旧快照。昨天的旧快照触发后台重试，持续失败时按 1、2、4、8、15 分钟退避，间隔随归档保存。复用已完整的主站数据和已确认的账号日汇总，失败不降级其他已核验供应商。仅在完整核验 Key 身份、分组、金额和请求数，且与可用的账号汇总一致后更新日内小计。真实冲突保留原值，历史页继续只读，跨日不再补查。
- `provider-monitor/src/services/group-daily-cost-service.js` 对比日内逐笔累加和归档汇总时容许受限浮点尾差，绝对容差上限 0.000000001，仍拒绝真实金额下降。
- `operations-center/tests/supplier-groups.test.js` 复现日内缓存、限流和恢复，覆盖已核验账号保护、部分返回、指纹及分组变化、金额和请求数回退、汇总不符、重启退避和跨日停止。`provider-monitor/tests/group-daily-cost.test.js` 覆盖 79.48738393000002 与 79.48738393 的浮点差异和下降 0.00000001 的拒绝归档。同步 `operations-center/docs/supplier-group-costs.md`。

按用户随后明确提出的部署及核验要求，先备份运营中心分组归档库并核验 SQLite 完整性，再以两个在用镜像为基础，用临时 Dockerfile 分别替换对应的单个服务文件，通过原 Compose 配置只重建这两个服务。已保留两个服务的 `local/sub2api-extra:<服务名>-before-cost-20261215` 回滚镜像及各自的 `-cost-20261215` 修复镜像。供应商监控启动读库期间一度未通过健康检查，随后恢复。线上单独运行供应商监控原有昨日归档读取流程，核对发现 xigong 全部目录 Key 的 20,034 笔合计 253.53265113，上游另有分组 16 的 13 笔 0.08263412 未被目录覆盖。

据此在同一运营中心服务和测试文件中补充分组小计恢复与残差保护，更新上列文档并再次仅更新运营中心。所有返回 Key 通过全天核验、供应商账号金额与笔数均有正向残差时，只更新已知小计，保留覆盖缺口、退避重试和差额 / 收益率禁算。北京时间 20:28 自动补查后，使用运营中心实际历史报表读取路径核验账号 493 为 7,195 笔、58.97719080，待核对 0.08263412，日利润归档中 xigong 仍为 20,047 笔、253.61528525。两个服务和主站均健康。未直接改写账务数据，未修改生产 Compose 或拉取、推送远端镜像。

本地运营中心分组、成本消费、日利润、核算和监控客户端专项 136 项及 `npm run check` 通过，供应商监控日汇总与分组专项 51 项通过。未改依赖、数据库结构、主站或扣费逻辑。

## 2026-12-15 降智检测隔离 HTTPS 连接失败与 IPv4 回查

当 IPv6 连接立即返回 `ENETUNREACH` 时，同步地址回调可能在 Node.js 安装 TLS 错误监听前触发连接失败。未处理的 `TLSSocket` 错误会导致进程退出，同时中断多个分组的在途检测。

- `degradation-detector/src/pinned-https.js`、`src/review-http.js` 新增共用的固定地址连接选项，异步返回已校验地址，避免立即失败的连接早于 TLS 错误监听。保留全量公网校验及 IPv4 优先。仅有 IPv6 解析且本机没有可用 IPv6 接口时，域名在建连前单独回查一次 IPv4 并重新校验，不重新提交 POST。保留 IPv6 可用环境和远端目标的独立地址校验，取消时停止等待解析。
- `src/provider-http.js`、`src/fingerpoint-http.js`、`src/detection-runner.js` 统一 TestLLM 事件流、Fingerpoint 下载和模型请求、旧版远程产物下载的连接处理。远程产物下载独立建连，避免复用未按本次解析结果建立的连接。
- `src/provider-detection.js`、`src/provider-store.js` 按生成、提交、查询阶段提示网络不可达。实际重启中断本地题目生成时提示核对上游模型记录，分类提交中断仍提示核对第三方任务。保留未知结果不重发和已知任务只续查的规则，不改历史记录。同步 `degradation-detector/README.md`。
- `tests/pinned-https.test.js`、`tests/provider-detection.test.js`、`tests/provider-pelican.test.js` 覆盖双栈地址选择、IPv4 回查和取消、混合受限地址拦截、真实 HTTPS 和 Undici 监听器下的即时连接失败、并发分组隔离、生成与分类阶段提示及重启不重发。

本地 Node.js 24.13.0 全量测试 292 项通过，`npm run check` 检查 86 个文件。另用与线上相同版本的 Node.js 22.24.0 复测网络和生成恢复专项 15 项，按每轮 30 个并发模拟 10 轮 IPv4 与 IPv6 立即连接失败，300 个错误均由对应请求接收。没有调用真实模型或第三方检测，未改配置、依赖或数据库结构，未部署。

## 2026-12-15 Provider Monitor 低负载优化与生产只读诊断

生产只读排查发现，基座日志达到单日采集上限后，账号同步每轮都重读整个回看窗口，重复写入样本、扫描历史账本和重建汇总，单轮耗时可能超过调度周期。另观察到 IPv6 连接立即返回 `ENETUNREACH` 后出现未处理的 `TLSSocket` 错误和容器重启。

- `provider-monitor/src/services/account-monitor-service.js` 在上轮截断后，按上次覆盖结束前 2 小时至本次结束涉及的自然日重新取数。持续截断时每隔 6 小时重查整个窗口，扩大覆盖范围或缺少可信同步记录时也重查。单日仍限 50,000 条，保留窗口内截断状态并清除过期标记。截断日不推断上游缺失，重新出现时恢复来源状态并保留首次缺失时间。复用账号集合和估值上下文，跳过未变样本及账本的改写，取消重复全表扫描。新增日志使用已有汇总触发器，更正时重算受影响的账号，每个自然日的明细、归属与累计结果在同一事务提交。
- `provider-monitor/src/services/accounting-context.js` 在没有映射历史时跳过启动归属扫描。同步按账号和变化的 `source_log_id` 每批最多 400 条读取，金额更正时重算原 Key 汇总，跨账号调整时清理旧归属。映射管理继续支持按账号全量刷新。
- `provider-monitor/src/http/pinned-dispatcher.js` 对已校验的双栈地址优先使用 IPv4，保留 IPv6。异步返回固定地址，给 TLS 注册错误监听器的时间，连接失败仍由原请求处理。
- `provider-monitor/tests/account-monitor.test.js` 固定模拟用量时间，覆盖重复同步、跨午夜、周期重查、窗口伸缩、过期截断标记、跨日超时重试、充值倍率冻结、金额更正及转移到无映射账号。
- `provider-monitor/tests/http-timeouts.test.js` 通过 HTTP 客户端模拟双栈和仅 IPv6 地址的 TLS 立即连接失败，检查回调时机、地址顺序和请求错误。

本地复核时复现后一天超时导致前一天累计金额落后于明细、过期日期继续标记截断两种情况。修正后账号监控、历史归属和 HTTP 专项 28 项及完整 `provider-monitor` 测试 392 项全部通过。临时库 1,001 条模拟用量复测，重复写入样本 0 条，截断、上游缺失和恢复后汇总一致。未改配置、数据库结构、主站转发或计费规则。生产 CPU、同步耗时和重启情况需上线后复核。

## 2026-12-13 运营中心隔离归档回收并核对 S3 整卷回执

- `operations-center/src/services/conversation-reclaim-worker.js`、`conversation-push-worker.js`、`conversation-push-service.js`、`src/conversation-push-cleanup-store.js`：将推送后台的增量回收和 WAL checkpoint 放入单独的低优先级子进程。一次只派发一项，复查读取租约和资源许可，重放已确认分片期间不启动新回收。按空闲页规模缩小单批上限，约 2,000 万空闲页时单批最多 3 页；子进程启动限时 5 秒、执行限时 1.5 秒，超时只结束回收进程，失败至少退避 30 秒。原有清理送达校验和主站保护不变。
- `src/conversation-jsonl-store.js`、`src/services/conversation-jsonl-transport.js`：优先处理已传齐分片的待确认卷。Complete 返回 404 时，完整重放并校验分片、字节和成员后，按原目标、原对象 key 核对远端长度和 SHA-256 或标准组合 ETag；对象头不可读时支持限一条的精确前缀查询。证据不足或冲突保留断点及原文，不按送达计费或清理。对旧版仅记录 HTTP 400 且有部分有效断点的未完成失败卷增加一次升级恢复，保留原有 UploadId 和分片；明确的 S3 错误按白名单分类，仅临时请求超时允许重试。
- `public/conversation-push-ui.js`、`public/index.html`：增加 S3 超时、分片、摘要、请求及回执核对提示并更新资源版本。`package.json` 加入回收子进程语法检查。`docs/conversation-jsonl-push.md`、`docs/conversation-space-recovery.md` 更新恢复和退避规则。
- `tests/conversation-push-cleanup.test.js`、`tests/conversation-jsonl.test.js`、`tests/conversation-jsonl-throughput.test.js`、`tests/conversation-s3-fixture.js`：覆盖真实 SQLite 子进程、租约与超时回收、分片重放让行、旧 400 断点恢复、S3 错误脱敏、回执丢失后对象头和列表对账、权限不足及校验冲突时禁止重传、计费或清理。

本地验证：运营中心 `npm run check` 通过，对话日志全套 652 项测试通过。仅使用临时数据库和本机 S3 模拟接收器验证改动，未部署服务器。

## 2026-12-12 运营中心对话日志按物理压力补卷、旧原文计长与低负载回收

- `operations-center/src/conversation-log-store.js`、`src/services/conversation-jsonl-priority.js`：统一保存、处理和容量状态检查。仅当确认可复用空闲页足够时才放宽编码前的估算，不抵消 WAL、待截断空间或最终写入检查。按物理占用和计入容量两者中较高值安排优先补卷，保留物理容量、磁盘预留、普通队列配额、10 GB 上限及既有封卷规则。
- `src/conversation-push-store.js`、`src/conversation-jsonl-store.js`：待汇总的旧 v4 原文在正常读取、解密后，符合既有精确行长条件时直接按字节计算，不再为计长完整序列化。入卷事务复核任务、副本和指纹，没有其他连接提交变更才补记行长。沿用既有索引和失效触发器，已入卷成员、旧版输出、冻结副本和确认分片不重建，不批量回扫历史。
- `src/services/conversation-push-pressure.js`、`conversation-push-worker.js`、`conversation-push-service.js`、`conversation-jsonl-service.js`、`conversation-jsonl-transport.js`：仅 I/O 暂停且未达到立即暂停线、其他资源健康且前台许可时，最多每秒接收一条已有精确行长的队首任务并允许发送内存中已读记录。新正文、整卷确认和后续清理仍须普通许可。物理占用达到 95%、空闲页至少 64 MiB、连续三次采样健康且 CPU 低于 65% 后可每 500ms 回收一小批，仍不超过 1024 页。`src/conversation-push-cleanup-store.js` 识别 WAL 读锁与未完成检查点，遇锁或回收超过 50ms 时 30 秒内不再提速。
- `tests/conversation-clear.test.js`、`conversation-jsonl-planning.test.js`、`conversation-jsonl-priority.test.js`、`conversation-jsonl-resume.test.js`、`conversation-jsonl-scheduling.test.js`、`conversation-push-cleanup.test.js`、`conversation-push-pressure.test.js`：覆盖物理容量和空闲页、旧任务按需补记、升级断点和计费、分片与整卷确认分离、压力分级、加速退避及真实读事务阻挡 WAL。同步 `docs/conversation-jsonl-push.md`、`docs/conversation-logs.md`、`docs/conversation-space-recovery.md`。

- `src/services/conversation-jsonl-format.js` 对已验证的 UTF-8 原文按 64 KiB 分块计数，借用单字节映射和运行时 JSON 转义计算长度，不改变传输编码。`tests/conversation-jsonl-planning.test.js` 增补多字节字符跨块验证。

验证：对话日志全套 646 项和 `npm run check` 通过，最后调整分块计长后复测接收、优先调度、计长和断点恢复 89 项及 `npm run check:conversation-jsonl` 通过。本地同一批 6 条未索引原文两条路径均得到 49,920,960 字节，首次计长耗时未呈现稳定降幅，后续命中行长可以免去入卷正文读取。未部署服务器。

## 2026-12-12 降智检测升级 Fingerpoint SDK 至 0.2.2

- `degradation-detector/package.json`、`package-lock.json`、`README.md`：将官方 `lmfpd-sdk` 从 `0.2.0` 固定升级至 `0.2.2` 并同步说明，其他依赖不变。SDK 仍随服务镜像发布，参考数据独立更新。
- `degradation-detector/src/fingerpoint-data.js`：启动时依据镜像内 SDK 和已缓存的发布版本重新判断是否可升级，避免新镜像继续提示升级至已装版本。复用在线检查的版本比较逻辑，保留未检查和格式不兼容状态；不额外访问网络，不修改历史检测记录。
- `degradation-detector/tests/fingerpoint-data.test.js`：模拟与当前 SDK 一致的发布版本、旧镜像遗留的升级提示及后续新补丁，验证启动时不发请求、仅 SDK 有更新时无待应用的参考数据。

本地验证：指纹专项 25 项、降智检测全量 287 项测试及 84 个 JavaScript 文件语法检查均通过。使用临时目录和内存数据库下载并校验官方 2026-12-11 参考包，SDK 0.2.2 加载成功，三份合成回答离线评分返回全部 84 个候选。未请求真实模型，未部署服务器。

## 2026-12-12 第三方降智检测队列与可配置并发

- `degradation-detector/src/provider-queue.json`、`src/provider-config.js`、`src/provider-store.js`：集中配置全局并发（默认 5）、平台并发（默认 2）、手动优先（默认开）、后台刷新间隔（默认 5 秒）和校验范围。复用三方配置存储，老库缺省补全、旧客户端保存保留新字段；任务表幂等新增可空 `prioritized_at`，保留历史、任务快照、原始来源、专用 Key 和下次计划。
- `src/provider-detection.js`、`src/provider-store.js`：第三方调度独立于原有检测并发限制，按全局与“检测平台 + AI 模型平台”两级额度补位；下调不抢占，恢复中的任务优先，手动请求可提升现有定时任务且不重复提交。定时批次与事务批量各合并调度，按轻量列遍历活动队列，避免前 100 条被同一平台占满而阻塞其他平台，沿用第三方限流。
- `src/provider-routes.js`、`admin/provider-config.js`、`admin/provider-config.css`、`README.md`：管理页提供队列设置、有效并发、等待时长与分组明细，支持按题型提优先级。`/api/admin/provider-queue` 仅返回有权管理的分组和平台的任务状态，空队列跳过主站分组查询。轮询保留表单草稿，隐藏页面暂停刷新。
- `tests/provider-hierarchy.test.js`、`tests/provider-server.test.js`、`scripts/provider-browser-check.cjs`：覆盖旧库升级与旧客户端、运行中调整并发、批次调度、重启恢复、手动优先与关闭后顺序、长队列、权限过滤和编辑中刷新。

本地验证：降智检测 `npm test` 286 项全部通过，`node scripts/check.cjs` 检查 84 个文件，`node scripts/provider-browser-check.cjs` 桌面、手机、320px 窄屏和深色模式通过，无外部请求或页面报错。未部署服务器，未修改线上配置。

## 2026-12-12 运营中心对话日志优先补齐大卷与分段回收

- `operations-center/src/services/conversation-jsonl-priority.js`、`src/conversation-jsonl-store.js`、`src/conversation-push-store.js`：计入容量达到保存上限的 60% / 75% / 85% / 95% 时，优先补齐预计最接近满卷的兼容自动任务，每 2 / 4 / 8 / 10 次保留一次按创建顺序处理。只在内存中按页读取轻量元数据，每页至多 256 条、每轮至多 10,000 条，旧数据估算仅供排序。队列名额不足时在原自动扫描页内优先入队，按序推进游标并沿用任务 ID 去重。跨日封卷按目标、指纹、日期批量检查待办、延迟重试和未扫描记录。10 GB 上限和既有尾卷规则不变，不因容量压力提前封卷。
- `src/app.js`、`src/conversation-log-store.js`、`src/conversation-jsonl-store.js`、`src/services/conversation-jsonl-service.js`：仅开关日志保存时逐版核对策略，保留在途上传；涉及排除、脱敏等变化仍执行原安全复核。已确认分片的优先流式卷在资源许可时可等待追加约 90 秒，仍向就绪上传让位。无需重建队列、重排成员、删除旧分片或迁移数据库，沿用对象 key、UploadId、ETag、完整送达校验、计费和成功后清理条件。
- `src/services/conversation-push-service.js`：把补卷优先级传给自动扫描；增量回收累计可工作时间，物理占用低于 80% 时每 30 秒最多 128 页，达到 80% / 85% / 95% 后分别每 10 / 5 / 2 秒最多 1024 页。继续避让前台、正文租约、计费和资源保护，恢复后不密集补跑，不修改保存容量或 I/O 阈值。
- `tests/conversation-jsonl-priority.test.js`、`tests/conversation-jsonl-resume.test.js`、`tests/conversation-logs.test.js`、`tests/conversation-push-cleanup.test.js`：覆盖新旧队列混排、优先级与普通队列配额、延迟任务跨页、游标和去重、过期提示、跨日尾卷、在途分片切换保存开关、策略回滚及分档回收。同步 `package.json` 的 JSONL 语法检查及 `docs/conversation-jsonl-push.md`、`docs/conversation-logs.md`、`docs/conversation-space-recovery.md`。

本地临时归档对照：12 个模型交错排队 10,000 条，其中 5,000 条没有行长索引。目标卷已有 1 条，测试缩小卷上限至 201 行。按创建顺序需处理 2,400 条才能补满目标卷，模拟 98% 压力时为 257 条；仅衡量调度，不代表生产 S3 吞吐量。对话日志测试 639 项全部通过，含 v1 至 v4 断点续传和旧库混合入卷；运营中心 `npm run check` 和 `git diff --check` 通过。未部署服务器。

## 2026-12-10 新手手册增加无限画布（Infinite Canvas）说明

在保持新手手册现有全部章节文案与结构不变的前提下，于「图片与视频（`#media`）」章节增补可视化节点画布使用与配置指引：

- `operations-center/public/documents/yunhop-guide/index.html`、`style.css`：在 `#media` 原有三张能力卡片下方新增 `#infinite-canvas` 专题卡（`INFINITE CANVAS · 节点创作工作台`），顶部提供开源项目链接与 `https://canvas.yunhop.cc` 直达按钮；左侧列出三步接入说明（桌面端访问 `https://canvas.yunhop.cc`、渠道接口填 `https://yunhop.cc` 与本人 API 密钥、拉取模型并核对分组权限），下方配两块进阶能力说明（**WebDAV 同步与导出**跨设备同步本地工程、**Canvas Agent / MCP** 本机桥接 Codex CLI 与 Claude Code 等助手协同编排画布节点）；右侧参数速查卡提供入口链接、`#canvas-base-address` 一键复制、OpenAI `/v1/models` 与 Gemini `/v1beta/models` 拉取说明及按域名隔离的本地存储提示。补充明暗双主题与 320px–920px 响应式布局，同步收录搜索关键词。
- `operations-center/public/documents/yunhop-guide/ai-reference.md`：在 `## 想看图、生图或做视频时` 补充 `https://canvas.yunhop.cc` 入口、`https://yunhop.cc` 接口地址、WebDAV 同步与 Canvas Agent / MCP 协同要点，供 AI 读取对接时参照。
- `operations-center/scripts/documents-browser-check.cjs`：扩展浏览器回归检查，覆盖搜索“无限画布”跳转定位、复制 `#canvas-base-address` 与即时高亮态及全视口无溢出验证。

验证：`npm run check:documents`、`node --test tests/public-documents.test.js`（5 项全部通过）、`git diff --check` 及 Chromium 桌面 1440px、手机 390px、窄屏 320px、深色 1440px 四套视口全流程回归通过，零页面错误与零外部请求，并逐张核对截图；未部署服务器，其他未提交工作区改动保持原样。

## 2026-12-10 对话日志按新归档原文的精确行长汇总 JSONL

- `operations-center/src/services/conversation-jsonl-format.js`、`src/conversation-log-store.js` 在归档接收进程的写事务前，按实际 UTF-8 字节、JSON 转义和换行计算 v4 原文行长。覆盖请求和响应合计 16 MiB 以内、未压缩且无帧的 JSON / SSE。小型辅助表与归档记录在同一事务写入，按记录 ID、指纹和输出版本匹配。重处理保留原文时沿用该行长，更新原文或相关格式字段时自动失效，删除正文时同步移除。
- `src/conversation-push-store.js`、`src/conversation-jsonl-store.js` 在入卷阶段复用精确行长和原有元数据快照，继续执行内存准入、读盘许可与写事务内复核。没有匹配行长、已有冻结副本、其他输出版本等情况走原有读正文路径。辅助表按需创建，历史队列及已入卷成员由原游标和分片断点继续处理。
- `tests/conversation-jsonl-planning.test.js`、`conversation-jsonl-resume.test.js`、`conversation-jsonl-throughput.test.js` 覆盖转义与 UTF-8 分块、行长有效期、旧数据回退、新旧任务混合入卷，以及旧库带活动租约和已确认分片的升级、完整送达计费和清理。`scripts/conversation-jsonl-plan-perf.cjs` 增加缺少行长的旧数据对照。`docs/conversation-jsonl-push.md` 更新适用条件和升级说明。

本地临时归档的三轮交替对照中，每组 6 条、共 47.61 MiB，旧路径入卷中位数为 203.15 ms，命中行长时为 23.95 ms，入卷期间完整正文读取次数由 6 次降至 0 次。该计时覆盖本地入卷阶段。

验证通过对话日志全套 628 项测试、运营中心 `npm run check` 及 `git diff --check`。本机 S3 接收器确认已上传部分分片的开放卷可追加新日志，恢复时沿用原 UploadId，已确认的首片只发送一次。混合新旧记录的整卷逐字节匹配，完整送达后仅计费一次并清理正文。

## 2026-12-09 运营中心后台磁盘 I/O 保护支持在线调整

- `operations-center/src/services/conversation-push-policy.js`、`src/conversation-push-store.js`、`src/services/conversation-push-service.js`、`src/app.js` 新增独立的 I/O 配置。归档 SQLite 保存一行规则和版本号。管理员使用会话和 CSRF 令牌保存，写锁竞争时异步退避，并发旧版本返回 409。升级时自动建立默认配置。
- `src/services/conversation-push-pressure.js`、`conversation-push-worker.js` 和 `conversation-push-supervisor.js` 每秒采样时读取规则。默认 I/O 等待首次达到 15% 降速，连续两次达到 15% 或一次达到 25% 暂停，连续两次低于 8% 且 CPU、steal 和内存均健康时恢复。工作进程通过心跳报告当前读盘状态、I/O 等待占比及生效版本。
- `src/conversation-jsonl-store.js` 和 `src/services/conversation-jsonl-service.js` 在汇总和读取上传正文前检查读盘额度。降速时，汇总、两路 JSONL 上传和逐条推送合计每 100 毫秒最多开始一次本地正文读取。暂停或改阈值后沿用原上传租约、UploadId 和已确认分片。
- `public/conversation-push-ui.js` 和 `public/conversation-logs.css` 在推送平台页提供独立保存、填入推荐值和重新载入，推送任务页显示当前采样状态。`operations-center/docs/conversation-jsonl-push.md` 记录配置入口、参数、采样及恢复条件。
- `tests/conversation-push-pressure.test.js`、`conversation-jsonl-scheduling.test.js`、`conversation-jsonl-throughput.test.js`、`conversation-push.test.js` 覆盖阈值边界、连续采样、跨连接热更新、读盘间隔、权限、写入冲突和完整送达后的计费清理。`scripts/conversation-push-browser-check.cjs` 覆盖四种视口和主题组合下的设置、草稿、冲突、任务状态及刷新。
- `tests/conversation-jsonl-resume.test.js` 从实际取得竞争写锁时开始计算两秒退出期限，单独约束前置分片传输时间，使忙锁退出测试能在并行运行时核验同一行为。

本地通过 349 项推送、JSONL、清理、计费和传输回归，其中 151 项 JSONL 测试另经并行复测全部通过。使用临时归档库与本机 S3 接收器确认，大卷暂停期间修改恢复线后，后台沿用原分片完成上传，校验 SHA-256，通过完整送达回执计费一次。SQLite 锁忙重试会重新检查读盘额度。`npm run check:conversation-push`、管理 API 语法检查，以及桌面、390px 手机、320px 窄屏与系统深色偏好四套 Chromium 推送页回归均通过。

## 2026-12-08 重构运营中心公开文档与新手手册 UI 及布局

在保持新手手册与公开文档中心全部正文文案、链接、DOM 锚点、AI 随包附件及严格 CSP 策略不变的前提下，围绕 YunHop 午夜蓝 × 清冽青碧品牌色系与工作台式交互结构完成了整体 UI 与布局重构（先通过独立本地 Demo 多轮确认布局与配图后同步至正式目录）：

- `operations-center/public/documents/yunhop-guide/index.html`、`style.css`、`guide.js`、`assets/lucide.css`：
  - 顶栏重构为单行毛玻璃居中搜索栏（支持 `Ctrl K` / `⌘K` / `/` 快捷键）、原生 `<progress>` 阅读进度条、明暗双主题切换（跟随系统 `prefers-color-scheme`、`?theme=dark|light` 与 `localStorage` 记忆）及控制台入口；保留左侧 4 组轻盈分组目录与全视口正文面包屑。
  - 首屏 Hero 与三项接入准备重构为开放式双栏视觉与三联 Bento 卡片，所有复制按钮具备即时对勾高亮状态与胶囊提示双重反馈。
  - 01–03 章节重构为**交互式三步向导工作台**（支持与左侧目录双向联动、步骤推进按钮及“分步向导 / 展开全部”模式切换），第 02 步采用左操作步骤 + 右字段对照卡片双栏同屏对照。
  - 04 CC Switch 章节采用上方 2×2 步骤卡片网格 + 全宽通栏高清界面图（支持原地 `<dialog>` 灯箱放大）+ 下方双标签补充卡；05 AI 读取对接重构为 Prompt 编辑器卡片与右侧资料下载卡片栈；06 常用 AI 软件设置重构为 **Master-Detail 主从分栏工作台**（左分组软件列表 + 右宽敞详情区，窄屏自动切为横滑胶囊）。
  - 接口速查重构为左端点表 + 右侧 Bash / PowerShell 双 Tab 暗色终端窗口；图片与视频升级为三栏视觉卡片；常见问题重构为顶部错误码筛选胶囊 + 2 列直出排错卡片网格。搜索弹窗支持 `↑` / `↓` 键盘循环导航、所属板块标签、匹配词高亮及跨工作台自动定位展开。补充同源 Lucide Base64 图标，零外部请求、零内联样式。
- `operations-center/public/documents/index.html`、`documents.css`、`documents.js`：同步升级公开文档目录页的视觉语言、悬浮入口卡片与跨页共享明暗主题切换，保留 `/vendor/lucide.js` 脚本契约以兼容线上 Nginx `sub_filter`。
- `operations-center/scripts/documents-browser-check.cjs`：覆盖四视口布局、顶栏零重叠、明暗切换、三步向导与左侧目录联动、客户端 Tabs、CC Switch 宽图灯箱与双标签、Master-Detail 软件切换、搜索弹窗键盘导航与定位、双 Tab 终端切换、FAQ 错误码筛选、移动抽屉目录、全部链接 200、全图解码与严格 CSP 回归。

验证：`npm run check:documents`、`node --test tests/public-documents.test.js`（5 项全部通过）、`git diff --check` 及 Chromium 四视口（桌面 1440px、手机 390px、窄屏 320px、深色 1440px）全流程回归通过，零页面错误与零外部请求，并逐张核对渲染截图。既有未提交改动完整保留，未部署服务器。

## 2026-12-08 对话推送大卷续传减少重复读盘

- `operations-center/src/conversation-jsonl-store.js`、`src/services/conversation-jsonl-service.js` 与 `conversation-jsonl-transport.js` 按已校验的分片数调度冷续传。同一推送进程一次只校验一个卷的已传前缀，其他槽位可领取没有前缀的就绪卷。最后一个旧分片通过字节数和 SHA-256 校验就释放读盘机会。旧卷继续使用原成员、对象 key、UploadId 和分片回执。
- `src/services/conversation-jsonl-flow.js` 和 JSONL 服务只将可以工作的尾部轮询计入流式空闲时间。压力暂停后保留读取位置，有空槽时保留热卷，满槽才为其他就绪任务让位。I/O 等待达到 15% 时暂停，低于 8% 且其他指标连续两次健康时恢复。
- `src/services/conversation-push-worker.js`、`conversation-push-supervisor.js`、`conversation-push-service.js` 通过现有心跳与任务状态接口提供当前校验卷及分片计数，计数只保存在进程内存中。`public/conversation-push-ui.js` 分别展示本轮校验进度、远端已确认字节和主机繁忙原因。`operations-center/docs/conversation-jsonl-push.md` 同步后台调度说明。
- `operations-center/tests/conversation-jsonl-throughput.test.js` 用真实临时 SQLite 和本机 S3 接收器复现并验证并行冷读、空槽误让位、长时间 I/O 暂停耗尽尾部等待三种情况。`scripts/conversation-push-browser-check.cjs` 验证 I/O 暂缓、校验计数及远端已确认进度的独立显示。

本地通过 295 项专项测试，其中 JSONL、压力、计费及清理 234 项，推送与自动调度 61 项。覆盖 v1 至 v4 旧卷恢复、逐分片核验、一次计费和完整送达后清理。`npm run check:conversation-push` 和推送页桌面、手机、320px 窄屏与深色四套浏览器检查通过。

## 2026-12-08 作品墙滚动时复用已显示的画面

- `degradation-detector/src/artwork-preview.js`、`src/provider-routes.js` 为自由创作和鹈鹕的作品墙预览增加静帧。作品进入视口并完成绘制后，预览在原沙箱内生成最大 320 × 200 像素的画面，向结果页传递像素。复杂作品或浏览器限制读取像素时沿用实时预览。
- `degradation-detector/public/provider-results.js`、`public/provider-results.css` 将静帧保存在对应作品卡中，校验消息来源和尺寸。拖动滚动条及作品重新进入视口时用静帧覆盖重绘间隙，停稳后继续显示同一个实时预览。作品卡移除时一同释放画面。
- `degradation-detector/scripts/provider-browser-check.cjs` 覆盖两种作品墙滑到行尾再返回、静帧像素、轮询后画面和动画状态、删除后的清理，以及包含 Canvas、CSS 和图片的长作品底部。`tests/provider-server.test.js` 校验作品墙和详情预览各自的响应以及沙箱和缓存策略。

降智检测 280 项测试、84 份 JavaScript 语法检查及 Chrome 桌面、手机、320px 窄屏和深色四套浏览器回归通过。两种作品墙在各视口往返滚动时，对已访问作品的重复预览请求均为零。

## 2026-12-07 降智检测结果页增加第三方直连说明

- `degradation-detector/public/provider-results.html` 在「降智检测」标题旁展示确认的文案，加粗「本站不预置提示词」，并指向平台栏已有的「检测官网」入口。文案描述第三方直连流程，对应鹈鹕的「满血 AI 出题」设置。
- `degradation-detector/public/provider-results.css` 将说明排列在标题右侧，随可用宽度换行。窄屏将说明移到标题和更新时间下方，用整行展示。

Chrome 在 320px 至 1920px 的 16 种视口验证了换行和控件位置，并复核了深色模式及两个平台的官网链接。15 项第三方服务接口测试和 84 份 JavaScript 语法检查通过。

## 2026-12-07 清理已退役的本地 Demo

按用户确认的清单核对正式页面、服务、打包和测试入口后，共删除 144 个文件。先核对自由创作 Demo 的 Node 启动脚本及监听归属，停止 PID 66824 并确认本机端口 50336 已释放。

- 删除 53 个本地设计稿文件，涉及 `operations-center-demo/`、`usage-leaderboard-demo/`、`crab-bicycle/` 及 `usage-leaderboard/docs/` 下的 `admin-settings-demo*`、`admin-settings-live-*.png`、`admin-settings-verified-*.png`。
- 删除运营中心、降智检测、供应商监控和充值中心的 41 张 `data-preview/` 截图，以及 `provider-monitor/data/` 的 15 张验收截图。另删除 `degradation-detector/data/demo.{stdout,stderr}.log`、`video-adapter/data/demo/{stdout,stderr}.log`、供应商监控余额预览和 Bark 定时预览的四份标准输出和错误日志。
- 退役运营中心的 `scripts/conversation-logs-demo/` 和 `scripts/domain-access-demo/`，每套包含 `README.md`、`index.html`、`demo.css`、`demo.js`、`fixture.js` 及同级对应的 `-preview.cjs`、`-browser-check.cjs`。正式对话日志与域名访问页面分别通过 `conversation-logs-live-*` 和 `domain-access-live-*` 预览和验收。
- 删除 `activity-center/public/demo/compensation-lottery.{html,css,js}` 和 `activity-center/scripts/compensation-demo.cjs`，本地旧演示地址 `/demo/compensation-lottery.html` 随之退役。正式抽奖和补偿管理使用活动中心页面与 `/api/admin/compensation/view`。
- 删除未跟踪的 `degradation-detector/scripts/provider-creative-demo/` 九个文件（`index.html`、`demo.js`、`demo.css`、`candy-demo.js`、`artwork.html`、`artwork.css`、`artworks.js`、`preview.cjs`、`browser-check.cjs`）。正式自由创作使用检测服务的 `/results`、`/admin/config`、作品接口和 `scripts/provider-preview.cjs`。

本地共通过 548 项测试（降智检测 280、活动中心 71、用量排行榜 81，运营中心专项 84、供应商监控专项 22、充值中心专项 10）。浏览器回归通过正式自由创作与活动中心各四种布局、域名访问五种布局。使用模拟管理员核对活动中心正式补偿页返回 200，旧 Demo 返回 404。

对话日志原版浏览器检查因等待旧文案“归档已达容量上限”超时。用 Git 基线 `d1beb7a` 与工作区的正式前端分别验证，两者都正确显示“对话日志实际占用已达容量上限，已暂停新采集”。仅在内存中对齐该测试预期后，原流程在桌面、手机、窄屏和深色四种布局全部通过。

## 2026-12-07 新版满血 AI 鹈鹕支持自定义题目和平台出题

- `degradation-detector/admin/provider-config.js`、`provider-config.css` 在满血 AI 公共设置中增加“鹈鹕出题方式”。自定义题目使用多行输入，保存原文和换行。切换到平台出题时收起输入框，保留题面草稿，并提示真实分组 Key 的接收方。管理员通过既有保存按钮提交设置。
- `src/provider-config.js`、`src/provider-store.js` 在已有配置 JSON 中保存模式和题目。旧设置读取为原本的本地生成模式和原题面，沿用原任务版本判断。仅鹈鹕的生效模式或题面参与配置变更检查。直连任务快照仅记录出题方式及执行所需的已有参数。
- `src/provider-detection.js` 复用 Responses 生成与 HTML 分类流程执行自定义题目。满血 AI 出题复用已有的远端作品任务提交、编号续查、结果过滤和作品文件存储，提交 `benchmark=pelican`、上游地址、分组 Key、模型、思考等级及可选档位。已对照满血 AI 公开 API 文档核对入参。旧远程任务沿用原快照，自由创作保留其既有超时补测策略。
- `src/provider-results.js`、`public/provider-results.js` 记录并展示两种模式的实际来源，直连任务展示平台返回的题面、作品及相应的参考判定。`degradation-detector/README.md` 同步设置入口、凭据流向、官方支持的思考等级与升级行为。
- `tests/provider-pelican.test.js`、`tests/provider-server.test.js` 与 `scripts/provider-browser-check.cjs` 覆盖提示词原样发送、直连请求字段白名单、作品和题面来源、旧配置及任务版本、Key 保留、历史详情、切换保存及窄屏布局。

验证通过 89 份 JavaScript 语法检查、降智服务全量 280 项测试及桌面、手机、320px 窄屏、深色四套浏览器流程。检测请求使用模拟上游与临时 SQLite。两种模式的管理控件已在本地预览中复核。

## 2026-12-07 充值页增加付款金额提醒

- 在 `recharge-center/public/index.html` 的充值账户信息上方加入已确认的“充值提醒”，加粗同额订单可能上调的金额范围和按页面应付金额付款的要求。
- `recharge-center/public/app.js` 按付款模式控制新提醒和付款须知中的差额提示，仅个人转账自动匹配与静态码账务流水匹配模式显示。`recharge-center/public/styles.css` 沿用警示样式，金额范围整体换行，进入付款阶段后收起页首提醒。
- `recharge-center/tests/frontend-ui.test.js` 扩展现有付款提示用例，检查提醒位于账户信息之前、两处重点加粗，以及四种付款模式的可见性。

验证通过充值中心 165 项测试和语法检查。使用本机模拟订单验证下单、取消和返回充值页，并在 1440px 桌面、390px 嵌入页及 320px 深色嵌入页复核文案、金额换行与显示位置。

## 2026-12-06 作品墙显示分组倍率

用户要求在自由创作与鹈鹕结果页的分组名称右侧显示对应分组倍率，验证后提交 GitHub。

- `degradation-detector/public/provider-results.js`：沿用结果接口已有的 `rate_multiplier`，在两类作品墙的分组标题旁显示 `× 倍率`；0 倍率正常显示，旧数据缺失倍率时显示“倍率未取得”。轮询只更新标题文本，继续复用作品、iframe 和横向滚动位置。
- `degradation-detector/public/provider-results.css`：增加标题与倍率的紧凑布局，窄屏 / 长分组名可换行，并保留右侧作品数和历史按钮空间。
- `degradation-detector/scripts/provider-browser-check.cjs`：扩展已有作品墙轮询检查，覆盖两题型的倍率显示、0 / null / 缺失值、动态变化、长名称与窄屏布局，验证更新不重载已有作品；补齐原有降低保留上限检查的异步确认框等待，避免查询影响数量尚未返回时过早断言。

验证：89 份 JavaScript 语法检查、14 项第三方服务接口回归全部通过；修正测试异步等待后，Chrome 1440px、390px、320px、深色四套完整前后台流程通过，页面错误和外部请求均为零。倍率 / 名称变化与实际轮询期间已有作品预览重复请求为零，横向滚动位置保留；已查看桌面、窄屏长名称和深色截图。接口回归包括历史配置与结果兼容、作品清理隔离及原有检测功能。本次没有新增配置、后端逻辑或数据迁移；不部署服务器，既有无关改动保留。

## 2026-12-06 修复自由创作参考判定与超时缺失作品

用户反馈线上自由创作均为“无法判定”，且 Pro稳定分组没有作品，授权分析、修复后提交 GitHub。本轮只读连接生产，确认当前六组共 6 条自由创作：5 项原始 `normal / 参考` 且作品文件存在；分组 39（当前名 GPT 不降智Pro稳定）的 #596 在满血 AI 端约 320 秒后明确超时失败，没有返回作品。配置均为 `gpt-6.2-sol / high / 1800s`，没有分组覆盖或清理误删证据。未发起生产检测、修改配置 / 数据、部署或重启。

- `degradation-detector/src/provider-results.js`：区分自由创作 `reference` 与真正的 unknown，读取旧参考记录时适配，不改写原始历史、快照或作品；参考不参与可靠通过 / 降智计数。允许保存脱敏的远程自由创作尝试记录。
- `degradation-detector/src/provider-detection.js`：仅官方已确认、匹配编号的无作品超时失败在原总时限内冷却 30 秒后补测一次，沿用参数、新幂等键，持久保存失败编号 / 补测计数 / 等待及提交状态，沿用恢复禁用开关。未知提交、查询错误、过期、鉴权失败、取消与已取得判定不补测；配置变化 / 停机及重启仍受原保护。保存满血 AI 脱敏失败诊断，修正不支持思考等级的错误说明。
- `degradation-detector/public/provider-results.js`、`public/provider-results.css`、`public/provider-results.html`：展示原始“正常 / 疑似降智”等分类与“仅供参考”，详情明确标注参考；增加仅自由创作可用的参考筛选，切换题型清除该专用筛选。作品行保留历史入口，最新无作品任务展示状态与说明，空行可以打开失败详情；继续复用已有 iframe 和横向滚动。
- `degradation-detector/tests/provider-creative.test.js`、`tests/provider-server.test.js`：覆盖真实返回形状、旧参考历史只读兼容、一次补测上限 / 禁用 / 总时限、已知任务恢复、配置取消、未知补测提交的重启保护、无补测边界、诊断脱敏和管理员权限；原作品清理隔离、鹈鹕与其他检测回归保留。
- `degradation-detector/scripts/provider-browser-check.cjs`：新增历史参考判定 / 筛选 / 详情、切换糖果、无作品超时和已有作品保留、失败详情与补测进度的四布局检查，继续验证实际轮询不重载 iframe。
- `degradation-detector/README.md`、`docs/provider-creative-audit-20261206.md`（新增）：记录证据、参考语义、补测与用量、旧失败记录处理和升级边界。无新增必填配置、依赖或数据库迁移；原数据卷 / 凭据主密钥继续沿用。

验证：89 份 JavaScript 语法检查、完整 275 项测试全部通过（零失败 / 跳过）；Chrome 1440px、390px、320px、深色四套完整流程通过，页面错误和外部请求均为零，已检查桌面 / 窄屏超时空行与参考详情截图。新旧记录、原作品文件、清理隔离、共用 Key、计划和各检测功能回归通过；未变化作品在轮询期间重复预览请求为零。生产最终复核配置 revision 34、6 条自由创作 / 5 份完整文件、活动任务 0、容器 healthy，启动时间 / 重启计数不变，SSH 已退出。测试使用虚构数据 / 模拟上游，不以本地成功承诺第三方永不超时。仅提交本节与本轮检测文件，其他任务台账、Provider Monitor 测试及未跟踪文件保留。

## 2026-12-06 修复作品墙轮询重复加载

用户反馈鹈鹕结果页持续刷新预览，要求自由创作一并修复。原因是结果页每 5 秒轮询后用 `innerHTML` 重建整面作品墙，导致 iframe 被销毁、作品重复请求和滚动位置重置。

- `degradation-detector/public/provider-results.js`：按分组 ID 和作品 ID 保留已有作品节点，轮询只增删变化的作品。判定 / 模型等元数据变化时保留相同来源的预览 iframe 和其运行状态；维护新到旧顺序并恢复横向滚动位置。平台页签在内容未变化时复用节点。空结果、筛选及题型 / 平台切换仍正常渲染，轮询鉴权和历史详情能力保留。
- `degradation-detector/scripts/provider-browser-check.cjs`：新增自由创作与鹈鹕的真实浏览器回归，覆盖手动刷新、实际自动轮询、判定更新、新作品插入与最旧作品清理。检查已有 DOM / iframe 文档状态、预览请求次数、横向滚动和新增作品顺序。改动前测试明确复现旧作品节点被销毁。

验证：89 份 JavaScript 语法检查和 13 项第三方服务接口回归全部通过；Chrome 1440px、390px、320px、深色四套完整前后台流程全部通过，页面错误和外部请求均为零。上述场景中未变化作品的预览重新请求数为零。此次只改前端渲染与浏览器测试，无配置或数据迁移；本机正式页面预览使用临时数据和模拟上游，不部署服务器。其它任务的未提交文件保留。

## 2026-12-06 统一分组检测 Key

用户要求取消降智检测的分项 Key，让同一分组全部检测模式共用一个 Key，验证后提交 GitHub。本次统一自由创作、鹈鹕、糖果和 TestLLM 的分组凭据，模型、思考等级、独立参数与计划仍分别配置。

- `degradation-detector/src/provider-config.js`、`src/provider-store.js`：新增按分组和内部平台绑定的共用凭据上下文及 `degradation_provider_group_keys` 表。启动时优先沿用已启用模式的旧 Key，同等条件依次选择糖果、鹈鹕、自由创作、TestLLM，迁移后清除配置中的分项密文。历史与在途任务的凭据快照保持原样，已有任务编号继续查询；新任务和自动计划统一读取分组凭据。迁移幂等，清除后重启不会恢复旧 Key。
- `degradation-detector/src/provider-detection.js`、`src/provider-routes.js`：任一模式的 Key 更新 / 清除同步到同分组所有模式，包括请求未包含的模式；新启用模式直接继承。旧客户端仍可提交单项字段，但同次提交不同 Key 或设置 / 清除冲突会原子拒绝。按全部模式校验有效凭据与跨分组重复 Key，权限、CSRF、版本检查与响应脱敏保留。
- `degradation-detector/admin/provider-config.js`：只保留一个分组 Key 输入及共用状态，移除分项 Key 折叠区和部分配置状态。草稿、保存、重置及立即检测按钮统一读取分组 Key，满血 AI / TestLLM 页签之间共享同一草稿。
- `degradation-detector/tests/provider-group-key.test.js`（新增）：覆盖全部模式实际请求用 Key、新模式继承、跨模式更新 / 清除、留空保留、跨分组和平台隔离、旧客户端冲突、旧分项凭据迁移及已知任务恢复。`tests/provider-creative.test.js`、`tests/provider-detection.test.js`、`tests/provider-hierarchy.test.js`、`tests/provider-server.test.js`：更新原有虚构凭据及 API 状态检查，保留历史 / 调度 / 恢复专项。
- `degradation-detector/scripts/provider-preview.cjs`、`scripts/provider-browser-check.cjs`：演示使用分组共用 Key；浏览器检查单一输入、缺 Key 时各题型禁用、跨第三方更新同步及其它分组不受影响。
- `degradation-detector/README.md`：更新配置方式、自动迁移顺序、共用范围与升级说明。继续沿用数据卷和凭据主密钥，无新增环境变量；升级前备份完整数据目录，原有自定义检测、模型身份与指纹凭据不参与合并。

验证：89 份 JavaScript 语法检查、完整 256 项测试（零失败 / 跳过）、Chrome 1440px / 390px / 320px / 深色四套流程全部通过，页面错误和外部请求均为零，并核对桌面及窄屏配置截图。本机正式页面预览已更新，仅使用临时数据与模拟上游。不包含其它任务的未提交文件，不连接生产、不部署服务器。

## 2026-12-06 满血 AI 自由创作与作品墙

用户确认 Demo 后实现正式功能。满血 AI 官方文档确认 `POST /api/v1/tests` 接受 `benchmark=creative`、上游地址、专用 Key、模型和可选思考等级、服务档位，通过 `GET /api/v1/tests/{id}` 获取作品和评估。官方创作接受 low、medium、high。其他模型的分类仅供参考。此次用模拟上游验证提交和查询契约。

- `degradation-detector/admin/provider-config.js`、`src/provider-config.js`、`src/provider-detection.js`：在现有三级配置中加入默认关闭的自由创作，支持各题型独立模型和思考等级、分组继承和覆盖、专用 Key、单项检测、共用平台并发与原有计划。沿用鹈鹕流式生成与中断恢复。
- `degradation-detector/public/provider-results.html`、`public/provider-results.js`、`public/provider-results.css`、`src/provider-results.js`、`src/provider-routes.js`：启用题型按自由创作、鹈鹕、糖果顺序切换。满血 AI 与 TestLLM 各自使用内部平台页签，单平台时隐藏。作品按分组横向浏览，保留签名预览、提示词与源码。保留糖果的原始卡片、柱图和状态颜色。
- `degradation-detector/src/provider-store.js`、`src/maintenance.js`：自动补齐 SQLite 列和索引，分批迁移历史鹈鹕 HTML。作品默认每内部平台、分组、题型各保留 20 件。降低上限前在满血 AI 设置中显示受影响数量，确认保存后清理超额正文和文件，保留检测摘要。旧数据库页由原有闲时维护回收。
- `degradation-detector/tests/provider-creative.test.js`（新增）、`tests/provider-detection.test.js`、`tests/provider-hierarchy.test.js`、`tests/provider-pelican.test.js`、`tests/provider-server.test.js`：验证旧配置和 SQLite 数据、独立参数、请求契约、流中断恢复、权限、签名预览及作品保留隔离。
- `degradation-detector/scripts/provider-preview.cjs`、`scripts/provider-browser-check.cjs`：使用模拟结果预览正式前后台，覆盖题型和平台切换、鼠标滚动条与移动触摸操作、作品详情、糖果绿柱和图标、配置及保留限制。
- `degradation-detector/README.md`：记录官方接口、作品保留规则、兼容与升级步骤，以及使用路径白名单时要放行的管理 API。

验证通过 88 份 JavaScript 语法检查和全部 251 项测试。Chrome 在 1440px、390px、320px 和深色四套界面流程通过，记录零页面错误和零外部请求。升级沿用数据卷和原凭据密钥，建议首次启动前备份整个数据目录。已有配置、Key 和计划自动兼容。启用自由创作需要在目标 AI 平台启用题型、配置默认模型和思考等级，并为目标分组启用该题型和配置专用 Key。SQLite 自动迁移，无新增环境变量。服务器部署另行安排。

## 2026-12-06：满血 AI 自由创作前后台 Demo（待确认）

按本轮需求从本机归档恢复并调整隔离的自由创作 Demo。重新核对满血 AI 当前公开接口文档（https://manxue.ai/api）：`POST /api/v1/tests` 使用 `benchmark=creative`，须提交上游公网 HTTPS `base_url`、上游 `api_key` 和上游支持的 `model`。生成使用上游 Responses API，可选 `reasoning_effort` 与 `service_tier`（`priority`、`ultrafast`），不提交 HTML。根据返回的任务 ID 查询 `GET /api/v1/tests/{id}`，读取 `status/phase`、`result/assessment`。分类为 `normal`、`degraded` 或 `unknown`，官方分类器按 `gpt-6-astra` 训练，其他模型的评估仅供参考。官方直连的自由创作和鹈鹕列出 `low/medium/high`，糖果列出六档。仅核对公开文档，未提交真实检测任务。现有鹈鹕的本地生成与 HTML 分类路径保留给正式开发时复核。

- `degradation-detector/scripts/provider-creative-demo/index.html`、`demo.js`、`demo.css`：交互式结果和三级配置。满血 AI 题型按自由创作、鹈鹕、糖果排列，按已启用内部平台和题型展示。作品墙按分组横向滚动、最新在前，详情保留预览、提示词及源码，并沿用正式结果弹窗的宽度和视口边距。后台按题型维护共享和分组覆盖的模型、六档思考等级与手动输入，标注官方接口限制。启用且配置演示 Key 的分组显示各题型独立检测按钮。Key 仅模拟配置状态。TestLLM 可独立切换启用的内部平台并操作示例配置。
- 保留上限设在满血 AI 第三方平台层，默认 20，不预设最大值。按内部平台、分组、题型独立计数。新增只淘汰该行最旧记录，降低上限会先显示待删除数量，确认后从浏览器保存的数据中移除超额作品记录及其源码。糖果历史独立。正式磁盘清理范围拟为作品源码及预览数据，检测摘要独立保留，物理空间回收、真实历史存储与恢复任务的兼容仍待正式验证。
- 同目录 `candy-demo.js`：保留原糖果卡片结构、正式样式和历史详情渲染器。模拟检测记录保存当次模型和思考等级。在当前页原地切换，未改变正式糖果页。
- 同目录 `artwork.html`、`artwork.css`、`artworks.js`、`preview.cjs`：恢复 Canvas 示例及隔离 iframe。预览仅监听本机，提供固定资源和健康检查，拒绝写请求，浏览器不连接外部服务。
- 同目录 `browser-check.cjs`：Chromium 通过 1440px、390px、320px、深色四套流程，覆盖真实鼠标拖动滚动条和触摸横滑、作品 Canvas 像素、历史鹈鹕详情、弹窗自适应、糖果的 24 根柱及绿色通过样式、切换时图标保留和无整页导航。配置测试覆盖独立覆盖、手动思考等级、逐题型演示检测、降低上限前取消、确认清理以及单行淘汰隔离。

本机预览：`http://127.0.0.1:50336/results` 和 `http://127.0.0.1:50336/admin/config`。本轮交付截止 Demo 确认。正式代码、历史迁移及流中断恢复验证、GitHub 提交和服务器部署留到各自的后续阶段。

## 2026-12-06：仅撤销满血 AI 自由创作实现与专用 Demo

用户最终更正范围：只撤销满血 AI 自由创作模式的 Demo 和代码，保留此前已经发布的糖果 / 鹈鹕 / TestLLM 多第三方检测及原有 Demo。本次按该更正恢复刚才临时扩大回退范围涉及的 54 份已跟踪文件，不保留对 `398e751` 的回退。已直接查询 GitHub `refs/heads/main`，其提交与本地 HEAD / origin/main 均为 `5668b9b3b70c1c1359c7fc0405d9d2294566fb57`，备注为 `docs(operations-center): remove v1 from guide base address`。

- `degradation-detector` 的 README、前台 / 后台、配置、调度、检测执行、作品预览 / 维护、恢复逻辑、预览脚本与测试全部恢复到上述 GitHub 版本；本次没有新增实现或测试。自由创作正式实现及新增 `tests/provider-creative.test.js` 已撤销，未进入 GitHub。
- 仅移出 `degradation-detector/scripts/provider-creative-demo/` 的九份文件（`index.html`、`demo.css`、`demo.js`、`candy-demo.js`、`preview.cjs`、`browser-check.cjs`、`artworks.js`、`artwork.html`、`artwork.css`），并核对身份后停止 loopback 62757 / 62758 两项预览进程。`multi-provider-demo/`、`provider-hierarchy-demo/` 和原有正式预览 / 浏览器检查脚本均已恢复保留。
- `.github/workflows/docker-publish.yml` 恢复至 GitHub 原值，保留既有检测服务测试 job；模型检测菜单图标与说明保持原样。既有未跟踪 `docs/provider-anomaly-audit-20261120.md` 已恢复，11 月 19 日已跟踪审计报告随远端版本保留。

检测模块最近一次变更仍为 `074016112f5516e0b95f18d797ef70b2f5ba399c`，备注为 `fix(degradation-detector): honor TestLLM test options in result columns`（根据后台生效的检测选项显示 / 隐藏 TestLLM 结果列）。`5668b9b` 之后没有待发布的自由创作代码，也无需提交回退或部署服务器来完成本地撤销。

自由创作正式实现的备份位于 `C:/Users/Apricity/AppData/Local/Temp/sub2api-creative-rollback-3022a38b4f15403997f6a3c159dfe9dd/`；专用 Demo 及操作前文件备份位于 `C:/Users/Apricity/AppData/Local/Temp/sub2api-conversation-rollback-20261206-6b40979022b44009abfb71182e932582/`，均在仓库外。`.env`、数据库、凭据、作品及数据目录未修改；Provider Monitor 测试、运营中心既有未跟踪文件与其他任务台账保留。此前自由创作 / Demo 维护记录作为历史保留，最终状态以本节为准。本轮未提交 / 推送 GitHub，未连接或改动服务器。

验证：检测模块与 GitHub `origin/main` 及模块最近提交 `0740161` 的逐文件 Git 差异均为零，工作流与远端一致；82 份 JavaScript 语法检查、完整 242 项测试（零失败 / 跳过）及差异空白检查通过。确认自由创作 Demo / 新增测试不存在，两个专用预览端口不再监听；两套原有 Demo 存在。12 份无关文件哈希与操作前一致，恢复的未跟踪审计文档与原备份哈希一致。最终降智模块仅保留该既有未跟踪审计文档，没有待提交的源码差异；测试日志位于本机临时目录 `sub2api-creative-only-rollback-tests-20261206.log`。

## 2026-12-06：为 Demo 页面增加左右留白

用户希望整体布局左右稍微留白。本轮只调整隔离 Demo 的横向页边距，移动端断点保持原设置。

- `degradation-detector/scripts/provider-creative-demo/demo.css`：桌面主要布局左右 padding 从 18px 增至 32px。
- 同目录 `browser-check.cjs`：增加桌面 32px、390px 手机 10px、320px 窄屏 8px 的响应式留白断言。

验证：运行中的 `127.0.0.1:62758` 四布局浏览器回归通过；未修改正式检测功能或服务器配置。

## 2026-12-06：修复预览服务中的糖果结果空白

用户反馈点击糖果检测后结果为空，且上方模型平台 / 检测模式图标消失。本机运行的两个 loopback 预览进程仍使用旧路由表，没有提供页面已引用的 `/candy-demo.js`，浏览器因此在切换题型时对未加载的 `CandyDemo.render` 抛出异常；页面主体已替换但后续 Lucide 图标渲染未执行。

- `degradation-detector/scripts/provider-creative-demo/browser-check.cjs`：增加可选 loopback 预览地址测试，验证演示脚本资源均能加载，并覆盖糖果切换前后平台 / 题型图标仍完整、24 根柱形及原有绿色通过 / 红色未通过样式与尺寸。
- 重启前先核对 PID、Node 路径、命令行和端口所有权，只重启 `preview.cjs 62757` / `preview.cjs 62758` 两个隔离 Demo 进程；未影响正式检测服务。

验证：在运行中的 `127.0.0.1:62758` 执行四布局浏览器回归通过，`npm run check`、`git diff --check` 通过；当前前台预览已停留在糖果柱状图，确认点击后结果、图标均在原页正确显示。仅更新 Demo 测试和预览进程，无正式源码修改、部署或提交。

## 2026-12-06：修正降智检测结果 Demo 的原地切换与平台 Tab

用户明确要求鹈鹕 / 糖果结果在现有 Demo 页内原地切换，不跳转到旧版预览；启用的 ChatGPT、Claude 等内部 AI 平台仅有一个时隐藏平台 Tab，并移除结果区重复的「满血 AI」/「TestLLM」标题。本轮只改隔离 Demo，正式检测逻辑保持不变。

- `degradation-detector/scripts/provider-creative-demo/demo.js`：移除糖果结果的整页导航，按选中检测题型在同一结果页渲染作品墙或糖果页面；保留平台题型 Tab、同步可直达的结果查询参数；按检测平台启用状态筛选内部 AI 平台，多个平台才显示 Tab；结果只保留内部 AI 平台名，不重复显示第三方平台标题。
- 同目录 `candy-demo.js`：重建 Demo 的只读虚构糖果结果适配，复用正式糖果页面的结果卡、绿 / 红 24 次检测柱、筛选、分平台标题、详情历史弹窗与基础视觉样式；不连接真实检测接口或保存 Key。
- 同目录 `index.html`：加载既有正式页面共享样式，使结果卡与分平台标题复用原展示样式。
- 同目录 `browser-check.cjs`：回归糖果 / 鹈鹕原地切换、鹈鹕直达链接、糖果历史详情、仅一个启用内部平台时隐藏 Tab，以及多个平台恢复 Tab；覆盖桌面、手机、窄屏和深色布局。

验证：`node scripts/provider-creative-demo/browser-check.cjs` 四布局通过，无运行时 / 控制台错误、外部请求或服务端写入；确认鹈鹕画布实际渲染、糖果绿 / 红柱显示、切换后 URL 仍为 Demo `/results`。没有修改正式结果页、检测 API 或服务器配置；未提交或部署。

## 2026-12-06：精简作品墙结果页标题

用户要求移除「检测结果按模型平台归区 · ChatGPT · 8 件作品」这行文案。本轮只修改隔离 Demo，不改正式检测功能。

- `degradation-detector/scripts/provider-creative-demo/demo.js`：移除结果标题下的平台 / 分组数副标题及其仅供该文案使用的计数逻辑。
- 同目录 `browser-check.cjs`：增加副标题不存在的回归断言。

验证：`npm run check` 及四布局 Demo 浏览器回归通过；仅影响 Demo，未提交或部署。

## 2026-12-05：按反馈调整自由创作作品墙 Demo

用户要求原糖果检测结果展示保持不变；新作品墙每行上方显示分组名，每件作品下方显示模型、思考强度和生成时间，分组名不得在作品卡片重复；后续要求删去作品墙说明文案，并用横向滚动条浏览作品而非翻页。本轮只调整隔离 Demo，不修改正式检测 API、存储、任务或现有糖果检测源码，不部署、提交或推送。

- `degradation-detector/scripts/provider-creative-demo/demo.js`、`demo.css`：将分组名明确置于整行作品墙标题；作品卡片在图像下展示作品标题 / 判定、检测模型、思考强度及时间，不显示分组名。移除说明文字及左右翻页箭头，作品轨道改为可直接横向滚动的列表并显示滚动条。
- 同目录 `preview.cjs`、`candy-demo.js`：糖果结果预览复用原 `provider-results.html`、`provider-results.js`、`provider-results.css`、模型结果渲染器和正式通用样式，仅以浏览器内虚构数据替代读取 API；写请求拒绝，不连接第三方。保留 `?mode=candy&baseline=1` 用于检查未插入新作品墙 Tab 的原始糖果结果页；常规 Demo 按自由创作、鹈鹕、糖果顺序导航。
- 同目录 `browser-check.cjs`：覆盖原糖果两 Tab 基线、普通 Demo 三 Tab 顺序、原结果卡与绿 / 红检测柱、作品行标题 / 卡片元数据位置、文案 / 翻页控件移除、横向溢出与滚动位置变化及作品详情；桌面、手机、窄屏和深色模式继续回归。

验证：浏览器回归四种布局全部通过；无 JS / 控制台错误、外部请求或网络写入；检查横向轨道可溢出并实际滚动，CSS 滚动条高度为 10px；糖果页面实际复用正式原页面结构和样式。桌面作品墙 / 糖果结果 / 原糖果页截图保存在 `C:/Users/Apricity/AppData/Local/Temp/sub2api-creative-wall-wfl14I/`。新的隔离预览监听 `127.0.0.1:62758`，结果 `/results`、配置 `/admin/config`；等待用户确认 Demo 后再开发正式功能。

## 2026-12-05：满血 AI 自由创作作品墙 Demo，等待确认

用户要求确认满血 AI 存在自由创作模式，并先制作独立 Demo，确认后再开发正式检测功能。查阅满血 AI 官方接口文档 `https://manxue.ai/api`：确认 `creative` 为 `POST /api/v1/tests` 的 `benchmark` 模式，生成请求统一使用上游 Responses API；支持模型、low / medium / high / xhigh / max / ultra 思考等级及可选服务档位，结果含作品和分类评估。仅查阅公开文档；不发起 API / 模型请求。本轮只做交互原型，不修改正式检测 API、数据库、任务执行、保留清理、配置存储或线上数据；不部署、提交或推送。

- `degradation-detector/scripts/provider-creative-demo/index.html`、`demo.css`、`demo.js`：加入满血 AI / TestLLM 检测平台页签、Sub2API ChatGPT / Claude / Gemini 平台区域、每第三方单次填写接口地址、题型分项共享配置及按题型独立覆盖模型 / 思考等级 / 分组 Key 状态。满血 AI 结果按 AI 平台分区，并依次展示自由创作、鹈鹕、糖果检测 Tab；自由创作和鹈鹕为分组横向作品墙，糖果保留绿 / 红检测柱；详情展示作品、提示词及虚构 HTML 源码。收窄桌面 / 手机页边距。
- 同目录 `artworks.js`、`artwork.html`、`artwork.css`：以本地 Canvas 绘制多种虚构自由创作平面作品和鹈鹕骑行作品，并隔离于带 `sandbox="allow-scripts"` 的预览 iframe；不加载外部图像或执行真实生成作品。
- 同目录 `preview.cjs`：只提供固定静态页面 / 资源、健康检查和 loopback 预览；CSP 禁止连接外部服务，所有写请求返回 405。不读取生产 `.env`、数据库或 Key。
- 同目录 `browser-check.cjs`：增加 Chromium 的桌面 1440px、390px 手机、320px 窄屏与深色四布局回归，覆盖三类 Tab 顺序、画布非空、详情页、分平台分组、题型独立配置及思考等级手动输入、作品保留确认 / 清理及新作品触顶淘汰、第三方与真实凭据隔离。

作品保留原型：后台每个 AI 平台共享上限，默认每分组、每种作品 20 件；新作品超额时仅保留最近生成的上限数量；降低配置需先确认并移除该分组 / 题型最旧作品。正式版的真实文件清理尚未设计或实施，需在用户确认 Demo 后结合当前作品 / 检测存储核定删除范围与恢复边界。

验证：独立浏览器回归四布局全部通过；无浏览器脚本 / 控制台错误、外部请求、真实 Key 写入或网络写操作；验证 Canvas 有真实非空像素，并检查输入内容不进入 localStorage。截图目录为本机临时路径 `C:/Users/Apricity/AppData/Local/Temp/sub2api-creative-wall-PXZYsw/`；不调用模型 / 第三方服务，不重复运行正式服务完整测试，因为没有触及正式源码。

独立静态预览当前监听 `127.0.0.1:62757`，前台 `/results`，后台 `/admin/config`，用于用户确认后再开发。仅新增上述 Demo 文件和本节维护记录；不提交 GitHub、不部署服务器；既有 Provider Monitor 测试、审计文档、Nginx 维护副本、教程图标及其他未提交记录 / 修改均保留。

## 2026-12-05：移除新手手册接入准备地址的 /v1

用户要求仅将截图所示“接入准备 → 接口地址”一处的 `/v1` 去掉，并提交 GitHub。

- `operations-center/public/documents/yunhop-guide/index.html`：将 `#base-address` 从 `https://yunhop.cc/v1` 改为 `https://yunhop.cc`；复制按钮继续读取该节点，因此显示及复制内容同步更新。软件专用配置、完整 API 请求路径及 AI 参考附件保持原样。
- `operations-center/scripts/documents-browser-check.cjs`：同步既有剪贴板断言，要求复制结果为无 `/v1` 的站点根地址；不新增测试或修改运行时脚本。

验证：`npm run check:documents` 和差异空白检查通过；既有浏览器脚本在桌面 1440px、手机 390px / 320px 及深色偏好四套流程通过，实际核对复制内容、目录 / 手册、搜索、图片、链接及 CSP，并查看桌面手册截图；不调用外部或模型服务。此次仅改静态地址及其既有断言，不重复执行全量业务测试。

本轮仅提交上述两份文件及本节台账；既有图标、Nginx 维护副本、生产补价台账、Provider Monitor 测试修改和未跟踪审计文档保持原样，不纳入本次提交。不连接服务器、不部署，由用户后续更新运营中心。

## 2026-12-04：生成与 Sub2API 菜单风格一致的新手教程图标

用户要求参考 Sub2API 图标风格生成新手教程 icon。只读参考本机主站 `frontend/src/components/icons/Icon.vue` 的现有书本路径和默认样式，采用原生矢量方式制作“打开的手册 + 向前箭头”，无需图像生成 API 或新增依赖。

- `operations-center/public/documents/yunhop-guide/assets/tutorial-icon.svg`（新增）：24x24 viewBox、1.5 线宽、圆角端点 / 接合、无填充透明背景，使用 `currentColor` 随 Sub2API 菜单颜色和明暗主题变化；保持与主站原书本图标相同轮廓，增加简短正文线及右向引导箭头，可用于自定义模块 SVG 图标。
- 同目录 `tutorial-icon.png`（新增）：从该 SVG 导出 512x512 透明底 PNG，作为上传 / 图片引用版本，固定灰色线条；SVG 为可随主题变色的首选文件。

验证：Chromium 实际渲染浅色 / 深色两套背景及 20 / 24 / 32 / 96px 四种尺寸，检查图形边界、继承颜色及无页面错误，并查看预览图；PNG 通过浏览器解码及透明 / 不透明像素检查。仅新增图标文件和本节维护记录，不增加运营中心文档入口、不改主站或现有手册页面、不部署或提交 GitHub，既有 Nginx 维护副本和所有无关修改保持原样。

## 2026-12-04：主站公开文档路径代理到运营中心

用户授权直接修改服务器 Nginx，并明确只改 Nginx，运营中心由用户后续自行更新。本轮仅在生产主站共用的 `aihub.fo2.us.ci yunhop.cc www.yunhop.cc` server 中增加文档代理；不发布静态文件、不拉取镜像、不更新或重启任何应用容器。

- `/etc/nginx/conf.d/migrated-services.conf`：在现有主站 server 中仅增加 `include /etc/nginx/snippets/sub2api-documents.conf;` 一行，其余内容逐字节保留；旧域名迁移提示、直连、维护开关、主站 API、画布及监控配置不改。
- `/etc/nginx/snippets/sub2api-documents.conf`（新增）、`operations-center/integrations/nginx-documents.conf.example`（本地同内容维护副本）：`/documents` 相对跳转至 `/documents/`；`/documents/` 代理到 `http://127.0.0.1:9872`，不加 URI 尾缀，保留完整文档及附件路径。仅将 `/documents/vendor/lucide.js` 映射到上游 `/vendor/lucide.js`，并通过 HTML `sub_filter` 调整目录页单一绝对图标依赖，不占用主站全局 `/vendor/`。沿用外部 HTTPS 转发头；关闭文档访问日志和缓存，清除误带的 Token 查询参数，不向运营中心转发主站 Cookie / Authorization 或回传 Set-Cookie。

变更前生成 root 私有备份 `/root/sub2api-deploy/backups/documents-nginx-20261204T112843Z.d5qHIs/`（0700），保留 `migrated-services.conf.before`、Nginx `.conf` / MIME 配置哈希清单、27 项既有只读路由签名、所有容器 ID / 启动时间 / 重启计数和 Nginx 主进程状态。候选配置在隔离配置树通过 `nginx -t -c`，安装前核对生产文件和运行状态未并发变化，以原属主 / 0644 原子安装并恢复 SELinux 标签，线上 `nginx -t` 通过后仅执行 `systemctl reload nginx`。

验证：27 项既有路由的状态 / 类型 / 跳转签名与变更前一致，其他 Nginx 文件哈希、全部容器 ID / 启动时间 / 重启计数及 Nginx 主进程 PID 均不变。源站 8443 HTTPS 使用 Cloudflare Origin CA 验证成功；`/documents` 返回相对 302，误带 Token 返回无查询参数的相对 303；图标代理字节与运营中心原资源一致。公网 `https://yunhop.cc/documents/yunhop-guide/` 及 `https://aihub.fo2.us.ci/documents/yunhop-guide/` 已通过 Cloudflare 到达运营中心，返回 `Cache-Control: no-store` / `DYNAMIC`。`www.yunhop.cc` 的源站配置同步覆盖，但当前公网未解析，未改 DNS。

当前线上旧运营中心镜像仍缺少 `public/documents/`，上述手册路径暂时返回旧管理员页面；HTTP 200 仅证明代理接通，不作为手册正文、资源或缺失文件 404 已上线的证据。用户自行更新运营中心至包含 `d7355d0` 文档变更的镜像后，完整手册路径及附件才生效；本轮不代为更新。没有修改应用源码、测试或运营中心文档入口；仅保留本节及配置维护副本为本地变更，未新增 GitHub 提交或推送，既有补价台账、Provider Monitor 测试修改及八份未跟踪审计文档保持原样。

## 2026-12-04：移除运营中心界面的文档入口

用户要求运营中心不展示文档入口，后续自行在 Sub2API 主站配置独立模块，并要求先提交 GitHub。本节取代上一节的右上角入口约定；只移除界面入口，保留专用公开文档目录、手册内容、附件及 `/documents/` 静态访问路径，不代为修改主站配置或部署服务器。

- `operations-center/public/index.html`：移除右上角“文档中心”书本链接，不新增其他菜单或替代入口；其余管理员导航、账号及退出控件保持不变。
- `operations-center/tests/public-documents.test.js`：将原入口存在断言改为运营中心页面不含文档链接 / Tab / 文档中心标记，继续核对公开附件进入镜像；其余公开路由、资源完整性、鉴权和 SSO 隔离回归保留。
- `operations-center/README.md`、`operations-center/public/documents/README.md`：同步主站后续独立配置模块的展示方式，明确公开 URL 不附加管理员会话或 Token。

验证：公开文档 / 服务器 / 导航 / 多域名专项 **21 项全部通过，零失败 / 零跳过**；`npm run check:documents` 及差异空白检查通过。既有文档浏览器脚本以桌面 1440px、390px / 320px 手机及深色偏好四套流程通过，确认公开手册、目录、搜索、复制、图片与附件链接仍可用；不调用外部服务或模型。本轮未修改运行时 JS / 路由，未重复执行全量 1,091 项测试，不把上一轮全量结果当作本轮执行。

本轮仅提交上述四份文件及本节台账，保留既有生产补价台账、Provider Monitor 测试修改和八份未跟踪审计文档；不修改文档路由、手册文件、计费 / 余额、服务器或主站配置。沿用原 GitHub CI / GHCR 流程，镜像构建结果须按本次提交 SHA 单独核对；不部署。

## 2026-12-04：集成 YunHop 新手手册与公开文档目录

用户要求将桌面 `yunhop-guide.zip` 集成到运营中心，建立专用文档目录并提交 GitHub，由用户后续更新服务器。本轮仅修改本地运营中心及本台账，不连接生产、不部署，不修改主站、计费、余额、数据卷或现有内部文档。

- `operations-center/public/documents/yunhop-guide/`（新增）：导入完整静态手册、搜索 / 复制脚本、样式、图片、许可证和四份 AI 参考资料；导入时不执行包内脚本，不发模型请求。保留原相对路径，将顶部面包屑指向上级文档中心；截图复核后给控制台链接加不换行 / 不收缩约束，390px 及以下省略“进入”两字，避免 320px 手机页头按钮换行。
- `operations-center/public/documents/index.html`、`documents.css`、`documents.js`、`README.md`（新增）：建立公开文档目录和手册入口，各文档使用独立稳定子目录；说明与工程内部 `operations-center/docs/` 的区别及禁止发布真实凭据 / 内部审计。图标复用现有 Lucide，无新依赖。
- `operations-center/src/app.js`：新增独立 `/documents/` 静态路由，支持目录首页及无尾斜杠跳转，未知文件返回 404 而非管理员首页。挂载于管理员 SSO 之前，误带 `token` / `access_token` 时只清除查询参数，不验证 / 创建管理员会话；继承原严格 CSP 与安全头，HTML 不缓存、资源每次重新校验，不改变管理员 API 的鉴权 / CSRF。
- `operations-center/public/index.html`、`operations-center/README.md`：右上角增加无会话参数、独立标签页的文档链接，说明公共入口和后续更新方式；不改现有业务导航与主站首页。
- `operations-center/.dockerignore`：仅为 `public/documents/` 添加例外，防止 Markdown AI 附件被原有 `*.md` 排除；沿用既有 Dockerfile 的 `COPY public`，无新增环境变量或迁移。
- `operations-center/tests/public-documents.test.js`（新增）：覆盖公开目录 / 手册首页、尾斜杠、全部资源字节和缓存 / CSP、Markdown / JSON 附件、缺失 / 隐藏 / 内部文件 404、只读与管理员 API 隔离，以及凭据参数清理不执行 SSO。
- `operations-center/scripts/documents-preview.cjs`、`documents-browser-check.cjs`（新增）、`package.json`：增加不读 `.env`、不连接生产、不启动后台任务的 loopback 隔离预览，以及桌面 / 手机 / 窄屏 / 深色偏好的目录、教程、搜索、复制、键盘 Tab、移动目录、插图和本地链接回归；新 JS / 测试 / 脚本纳入原语法检查，无新依赖。

验证：公开文档 / 服务器 / 导航 / 多域名专项 **21 项通过**；最终源码运营中心串行全量 **1,091 项全部通过，零失败 / 零跳过**（约 1,191 秒），`npm run check`（含前后置检查）和暂存差异空白检查通过。桌面 1440px、390px / 320px 手机及浏览器深色偏好四套真实 Playwright 流程通过，核对搜索、剪贴板、键盘 Tab、移动目录、全部相对链接、图片解码、面包屑返回、严格 CSP 和无页面横向溢出 / 页头控件重叠；已查看桌面、320px 教程 / 软件章节 / 目录截图。仅有 loopback 静态请求，无外部或模型请求；独立本地预览不加载生产配置。原包 17 份文件中 15 份逐字节 SHA-256 一致，仅上述 HTML 面包屑 / 窄屏文字与 CSS 布局作接入调整。

本机 Docker 服务未启动，因此未执行镜像构建，不将静态配置断言等同于已构建镜像。GitHub 提交范围仅本轮 30 份文件，沿用现有 CI / GHCR 流程；镜像构建结果须按完整提交 SHA 单独核对，由用户后续自行更新运营中心。既有 Provider Monitor 测试修改、生产补价台账及八份未跟踪审计文档不纳入本次提交，原样保留；不连接服务器、不部署或修改线上配置。

## 2026-12-03：生产 v4 基础价表补齐 Fable 5.1 缺价

用户明确授权直接修改服务器计费库并完成自动补记。本轮仅修正运营中心归档库的计费元数据，不部署、不重启、不修改源码或测试，不执行主站余额 / 资金写入，不调整采集、上传、清理、配额或推送策略。

- 只读核对确认：v4 是 `s3` 平台的原基础快照 `f5fdda52-f306-4865-9b16-dc49f6707a19`，适用于北京时间 2026-11-29 20:00 之前；全部 4 项缺价均为此时段的 `claude-fable-5.1`，共 34,405 字节。之后的 v3 已含该模型 `30000` 元/TB，保持不变；带连字符的 `claude-fable-5-1` 是独立模型，不覆盖或重命名。
- 修改前生成 285,709 字节的计费元数据备份，涵盖价表、补记任务、用量、审计和结算表，不复制约 80 GB 正文库。服务器备份为 `/app/data/maintenance-backups/v4-fable-51-3503f0dd-e6c0-4886-b742-b5f525212656/before.json`，目录 / 文件权限为 `0700` / `0600`，另存提交及验证回执，无密钥或口令。
- 在短写事务内仅为该 v4 增加精确模型名及 `80000` 元/TB 单价，保留原 book ID、v4 标识及全部其他模型；全局价表 CAS 从 3 增至 4，并原子调用现有 `pricing.request({platform:'s3',model:'claude-fable-5.1'})`。未初始化 / 迁移生产库、未手改凭证金额、未同步执行全量重算。后台任务 `3c634367-54b4-49a1-abbb-7a3ce030204d` 冻结完整送达时段价格并由原 worker 自动推进。该基础价段已经结束，新送达仍使用未修改的 v3；历史导入与缺价补记使用原有历史路径及新任务价段快照，不依赖旧基础价的运行时缓存。

验证：北京时间 21:15:35 创建、21:15:53 自动完成，核对 219 份历史文件，补入新凭证 0 份，仅更新 4 份原未定价凭证，按每份整数微元舍入合计新增 `0.002752` 元。21:16:53 只读复核全平台 208 份均已计价，待定价和所有空单价均为 **0**，已送达未入账和重复投递凭证也均为 0。逐字段比对确认其余 204 份凭证、其他模型 / 价段、原审计 / 结算数据及推送策略不变；7 份该模型凭证均按完整送达时间匹配正确价段及金额。主站与运营中心均健康，启动时间 / 重启计数未变。仅更新本台账，不提交 / 推送 GitHub；Provider Monitor 既有测试修改及八份未跟踪说明保持原样。

## 2026-12-03：避免持续上传使历史计价长期等待

用户要求在保持主站优先的前提下优化历史重算，验证后提交 GitHub。此前生产只读采样显示：北京时间 14:09 创建的任务到 16:40 仍未执行首批，两路 JSONL 上传持续推进；调度以任意活跃上传为由暂停全部计价，形成长期等待。本轮只修改运营中心，不连接生产、不部署，不修改主站、余额、线上价格、上传配额或既有任务。

- `operations-center/src/services/conversation-push-service.js`：缺价补记及追溯重算不再以普通 / JSONL 活跃上传为暂停条件，在原推送进程的事件循环间隙执行原有有界元数据批次；连接测试继续暂缓并给出独立 `test` 原因。保留停止 / 前台 / 资源准入、每条重新检查、100 条 / 约 8ms 软预算、至少一秒持久节流、1ms 写锁等待及与送达清理轮转；原回执裁剪 / 旧凭证补入仍等待上传空闲，物理回收门禁不变。没有读取正文、取消 / 重排上传、修改租约或变更计费 / 审计 / 结算事务。
- `public/conversation-push-ui.js`、`conversation-settlements-ui.js`、`index.html`：区分尚未开始、历史文件核对、计费、连接测试、前台 / 资源让行和写锁忙重试；分列历史文件核对 / 计费凭证检查数及最近更新时间，继续使用北京时间。结算区警示改为“尚未核对完成”，不把等待统一误写为正在计算；只更新两份改动 JS 的静态缓存版本，无新增轮询或报表查询。
- `tests/conversation-storage-pricing.test.js`：先以旧实现复现上传期间首批无法执行，再验证活跃普通投递和 JSONL 同时存在时计价推进、不取消上传、仍遵守前台 / 测试让行、节流 / 批内检查；扩展清理轮转回归，确认重算完成前后都不把旧维护任务提前准入上传期间。
- `tests/conversation-storage-repricing.test.js`：新增真实低优先级 worker 与 loopback S3 的双路开放流式上传回归；保持两个首分片请求在途直到历史计价完成，覆盖 SQLite 真写锁竞争 / 自动恢复、前台撤销后停止进度 / 恢复、采集可写、历史金额与审计、已结算当前估值 / 原快照 / 实收隔离。最终以原上传身份完成两卷，核对正文原始字节 / 长度 / 摘要、新价、仅一次计费及完整确认前不清理；未送达的前台记录继续保留。
- `scripts/conversation-rates-browser-check.cjs`：增加等待 / 前台 / 历史核对 / 写锁忙 / 计价状态、分阶段计数和北京时间更新显示验证；仅拦截本地只读展示响应，不改变持久任务。`README.md`、`docs/conversation-storage-rates.md`、`docs/conversation-jsonl-push.md` 同步准入、保留的保护及显示语义。

验证：相关六份专项 **117 项全部通过**；最终源码运营中心串行全量 **1,086 项全部通过，零失败 / 零跳过**（约 855 秒），`npm run check`（含前后置检查）及差异空白检查通过。分时定价、既有结算和既有推送三套浏览器脚本均以桌面 1440px、390px / 320px 手机及浏览器深色偏好通过；分时脚本在美国浏览器时区核对北京时间及新增状态，已查看桌面 / 320px 的等待进度和结算警示截图。新增真实双路流式上传用例在专项及全量均通过，完整覆盖写锁快退、许可撤销 / 恢复、前台可写、计费 / 审计 / 实收隔离、原始字节、仅一次计费及确认后清理。7 份源码 / 测试 / 脚本与全量执行前 SHA-256 逐份一致，Provider Monitor 既有测试及八份未跟踪说明的 SHA-256 也逐份一致。

所有测试使用本地虚构日志 / 凭据及 loopback 接收器，不调用生产或真实模型 / Bucket，不把本地回归等同于生产 P95 或严格零资源开销承诺。本轮 GitHub 提交范围仅上述 11 份文件，保留 Provider Monitor 既有测试修改及八份既有未跟踪说明，不纳入提交。沿用现有 CI / GHCR 构建流程，不连接服务器、不部署、不修改线上配置；远端 CI / 镜像结果须按完整提交 SHA 单独核对。

## 2026-12-03：按完整送达时段追溯重算历史存储费用

用户纠正上一轮需求：12 月 3 日补录 11 月 29 日 20:00 起的价格，已计价历史也须按完整送达时间所在价段重算，而非保留旧金额。本节取代上一节的“已有金额冻结”现行语义，旧节保留为历史决策。仅修改运营中心；已结算批次也更新当前系统估值及差额，实收、原结算快照、区间 / 容量 / 凭证归属不改。无正文 / 上传 / 清理 / 主站余额修改，不连接生产、不部署。保留既有 Provider Monitor 测试及八份未跟踪说明。

- `operations-center/src/conversation-storage-repricing-store.js`（新增）、`src/conversation-push-store.js`：增加逐价表的永久重算概要、逐凭证原 / 新单价及金额审计、已结算批次当前估值三表和平台 / 送达时间 / ID 索引。任务仅核对所保存价表的左闭右开时段，以提交时刻 / 持久账本边界限界，100 条有界元数据索引游标处理同毫秒并列；计价 / 审计 / 结算估值 / 游标同事务。BigInt 微元计算、明确零价、缺模型置未知，不以零冒充缺价；关闭计费仍修正已计价凭证，但不启用原来和当前均关闭的未定价凭证。原审计不因后续任务被替换而丢失。
- `src/conversation-storage-rates-store.js`、`conversation-storage-pricing-store.js`：保存已生效价表与持久重算任务原子提交，HTTP 不同步重写历史；未来价表直接在新送达时匹配，无无谓历史任务。同一生效点通过 `replaces` 显式更正，旧价表标记替代、金额审计保留；CAS / UUID 规范化幂等、容量限制及故障回滚不变。原补记表迁移任务类型 / 范围 / 时间并列游标，旧任务默认保持缺价补记语义；自动追溯不可中途停止 / 覆盖，期间禁止继续改价，防止留下混合价段。沿用原低优先级进程、约 8ms / 最多 100 条、至少一秒间隔、1ms 写锁快退与前台 / 推送让行；历史 JSONL 仅有界核对完整成功元数据，不读正文。升级本身只迁移 schema / 索引，不自动重写旧金额。
- `src/conversation-storage-settlement-store.js`：已结算系统金额以独立增量估值展示，原 `system_micros`、模型 / 容量快照、认领金额、实收及实收更正历史不覆盖。缺价批次的当前金额 / 差额返回 `null`，另列已知金额和缺价数；补齐价表后恢复。原模型明细标记 `modelsBasis=original_settlement`。重算期间禁止该平台新预览 / 确认，仍允许更正实收；结算预览加入价表版本防旧预览复用，即使同金额改价也失效。创建 / 幂等重试及新估值读取保持整数微元精度。
- `src/services/conversation-push-service.js`、`src/app.js`：价表保存后只唤醒原后台，不更新推送策略版本、不使租约失效；新增管理员只读 `GET /api/conversation-logs/push/billing/rates/repricing/:id`，按价表 / 任务 UUID 分页审计，沿用 no-store、鉴权及原写操作 CSRF / 限流 / 维护门禁。审计不返回正文、对象 key、摘要或凭据，无主站资金写入。
- `public/conversation-rates-ui.js`、`conversation-push-ui.js`、`conversation-settlements-ui.js`、`conversation-logs.css`、`index.html`：增加同时间点更正（锁定生效时间）、历史追溯确认、替代状态和原 / 新金额审计分页；显示受影响完整送达时段、重算进度 / 缺价 / 实收不变，自动追溯无停止按钮。计费送达明细、价段和任务冻结时间统一显式北京时间，不随美国浏览器时区偏移；手动补记文案收敛为当前筛选仅补缺价。进度状态转换刷新价表和结算，重算中禁新结算；已结算显示当前及原始系统金额、未知不伪装零。沿用无框布局 / Lucide 图标、转义 / 读请求取消，补齐窄屏审计滚动和小字样式，同步三份 JS 与 CSS 静态版本。
- `tests/conversation-storage-repricing.test.js`（新增）：14 项覆盖用户 12 月 3 日补录 11 月 29 日 20 点例子、边界 / 乱序时段 / 跨平台、同点更正与幂等、已结算估值 / 原始快照 / 实收隔离、缺价 / 零价 / 恢复、350 份并列时间索引 / SQLite 真锁忙 / 优先级 / 节奏 / 重开 / 审计分页、批次与价表 / 任务原子回滚、防取消覆盖 / 旧预览、关闭计费、超 JS 安全整数的微元精度、旧任务 schema 迁移、251 份可信历史文件，以及真实低优先级 worker 强杀续办和前台采集。最终复核真实 SQL 计划，避免独立时间下界使 SQLite 每批从价段头重扫；首批包含时点、续批排除上次时间 / ID，测试截取实际执行 SQL，要求二元游标均进入索引搜索，而非仅检查“使用了索引”。
- `tests/conversation-storage-rates.test.js`：原冻结金额预期改为受影响价段重算、较早批次不变；补充审计 GET 的管理员 / 采集 Token 隔离、no-store、无正文 / 凭据、参数 / 404、维护中只读。两处采集夹具改用固定测试时钟，避免真实当前时间晚于夹具时钟而被拒收；真实 loopback Complete 用例显式断言接收成功，继续核对字节 / 回执 / 仅一次计费。
- `scripts/conversation-rates-browser-check.cjs`、`package.json`：新增模块 / 测试语法检查；真实页面验证丢回包相同 UUID 仅创建一个重算、旧金额自动更正、同点更正 / 锁时间、已结算当前 / 原始 / 实收、不可停止及结算门禁、审计 / 转义 / 无溢出；保留复制 / 未来撤销 / 自动生效不丢草稿 / 补记停止解锁 / 分页与刷新。`README.md`、`docs/conversation-storage-rates.md`、`conversation-settlements.md`、`conversation-jsonl-push.md` 同步现行语义、备份 / 降级边界及两类任务区别。

验证：相关四份专项 **54 项通过**；最终源码运营中心串行全量 **1,085 项全部通过，零失败 / 零跳过**（约 561 秒），`npm run check`（含前后置检查）及 `git diff --check` 通过。新分时价表、既有结算和既有推送三套浏览器脚本均以桌面 1440px、390px / 320px 手机及浏览器深色偏好通过；最终分时脚本另在美国浏览器时区验证价表、送达明细和任务时段均为北京时间。已查看桌面 / 窄屏审计、表单及重算门禁截图。真实 SQL 计划验证二元游标索引定位，真实独立 worker 退出后自动续办；原有 loopback 上传 / 失败续办 / 清理 / 缺价任务停止和退出隔离继续通过。16 份源码 / 配置 / 测试与全量执行前 SHA-256 逐份一致；Provider Monitor 既有测试及八份未跟踪说明也逐份一致，不纳入提交。

所有验证仅使用本地虚构数据及 loopback 接收器，不连接生产、真实模型或 Bucket；不把本地回归等同于生产性能或远端 CI / 镜像成功。按用户授权仅提交并推送本轮 21 份功能、测试和说明至 `origin/main`，沿用现有 CI / GHCR 流程；完整远端 SHA 须单独核对，不部署、不改线上开关 / 配额。

## 2026-12-03：按确认送达时间使用不同模型价表

用户要求支持买方按时间调整各模型价格，验证后提交 GitHub。现有实现只有当前平台价表和已计价凭证冻结，不支持生效时间。用户明确选择按完整确认送达时间、保留已有历史金额。本轮只在运营中心增加独立分时价表，时段左闭右开，已有金额及已结算批次不改写。不修改正文、采集 / 汇总 / 上传调度、清理门禁、主站余额或服务器配置，不部署。

- `operations-center/src/conversation-storage-rates-store.js`（新增）、`src/conversation-push-store.js`、`src/services/conversation-push-policy.js`：归档库新增独立价表 / CAS 版本两表，共用原模型单价验证；平台独立完整价表，含秒及显式时区，首次启用原子冻结基础快照。未列模型不回退旧价，显式零价有效；生效表不可覆盖 / 撤销，未来表可撤销且保留审计。UUID / 规范化摘要保证回包丢失、重开及撤销后重试幂等；同秒冲突、全局 CAS、1ms 写锁快退和整笔回滚。每表 200 模型、每平台 512 活跃表及全局 20,000 活跃定价行上限；正常送达走索引与最多 32 表缓存，不读正文。
- `src/conversation-storage-billing-store.js`：旧凭证仅增加默认价表 ID / 生效时间两列，旧金额及正文密文不变。成功凭证按完整送达时间匹配价表并冻结来源，报表按价表区分来源、保留整数 TB / 微元舍入和唯一投递防重。
- `src/conversation-storage-pricing-store.js`：缺价补记提交时冻结完整时间表，按各凭证送达时间匹配，只更新未定价记录；同一时段缺模型不跨表补价。保留旧单价快照任务兼容、原历史 JSONL 成功校验、索引游标 / 100 条 / 8ms / 一秒 / 1ms 写锁、优先级和持久恢复；任务进行时禁止新增 / 撤销价表。
- `src/services/conversation-push-service.js`、`src/app.js`：管理员查询 / 新增 / 撤销接口，沿用 CSRF、限流、no-store、压缩维护门禁。新增价表 POST 在鉴权后单独使用 256 KiB 有界解析，容纳 200 个多字节模型名，其他接口限制不变。保存价表不更新推送策略版本、不使在途租约失效，无上传重排 / 重发、无主站账单或余额写入。
- `public/conversation-rates-ui.js`（新增）、`public/conversation-push-ui.js`、`public/conversation-platforms-ui.js`、`public/conversation-logs.css`、`public/index.html`：存储计费内新增分时价表的当前状态、秒级北京时间、全模型编辑 / 确认、复制 / 明细 / 未来撤销、分页、失败重试、版本冲突、转义和离页取消；定期刷新生效状态不清空未保存表单。补价停止后自动解锁，账单显示北京时间生效点，平台页明确基础价与分时价的优先关系，静态资源版本同步。新增布局沿用原无框页面和图标按钮。
- `tests/conversation-storage-rates.test.js`（新增）：17 项覆盖边界 / 时区、完整价表 / 跨平台 / 零价 / 缺价、基础冻结、未来撤销 / 生效保护、CAS / 幂等 / 故障回滚、真实 SQLite 写锁快退、分页 / 容量、350 份时段补价、251 份历史 JSONL 导入中断重开、旧单价任务、旧 schema / 原密文、历史结算不变、真实 loopback Complete 在途调价与仅一次计费，以及 HTTP 鉴权 / CSRF / 维护 / 大多字节价表。`tests/conversation-storage-pricing.test.js` 仅把强杀后台后最终完成的等待上限由 25 秒增至 60 秒，已有断言和生产节奏不改；原 25 秒在串行回归曾触发一次超时、单独复跑通过，不据此提高补价频率。
- `scripts/conversation-rates-browser-check.cjs`（新增）、`package.json`：加入语法和浏览器入口，真实本地页面验证模型重复拒绝、完整时段 / 零价 / 旧金额、复制 / 明细 / 未来撤销、POST 已提交但回包丢失后相同 UUID 重试、补价解锁、未来自动生效及表单保留、分页写后恢复 / 刷新、转义和无页面横向溢出；覆盖桌面 1440px、390px / 320px 手机及浏览器深色偏好，并以美国浏览器时区验证北京时间口径。`README.md`、`docs/conversation-jsonl-push.md`、`docs/conversation-settlements.md`、`docs/conversation-storage-rates.md`（新增）同步语义、限制、数据卷备份和降级边界。

验证：相关四份测试 **52 项全部通过**；最终源码执行运营中心串行全量 **1,071 项全部通过，零失败 / 零跳过**（约 731 秒），`npm run check`（含前后置检查）通过。新分时价表、既有人工结算及既有推送三套浏览器脚本均以桌面 1440px、390px / 320px 手机和浏览器深色偏好完整通过，新脚本另在美国浏览器时区核对北京时间；已查看最终桌面 / 窄屏表单截图。覆盖同 UUID 断网重试、自动生效不丢草稿、分页、补价停止后解锁，以及既有多平台真实 loopback 上传 / 失败续办 / 清理 / 后台补价取消续办和退出隔离。16 份源码 / 配置 / 测试在全量运行前后 SHA-256 逐份一致；Provider Monitor 既有测试及八份未跟踪说明也逐份一致，不纳入本轮提交。

本轮只用本地虚构数据和 loopback 接收器，不连接生产、真实模型或真实 Bucket；不把本地回归等同于生产性能或远端 CI / 镜像构建成功。按用户授权仅提交并推送本轮功能、测试和说明至 `origin/main`，沿用现有 CI / GHCR 流程，不部署、不修改线上开关或资源。远端结果须按完整提交 SHA 单独核对。

## 2026-12-03：减少汇总锁忙空等并及时利用归档空闲窗口

用户要求在不影响主站用户使用的前提下继续优化。先只读核对生产：已运行上一轮优化；北京时间 08:18–08:25 约 6.5 分钟内新增约 1,752 条、汇总 1,002 条、清理 980 条；末次物理占用约 75.08 GB，空闲页仅约 25 MB。约 34.04 GB 尚未入队、11.69 GB 待汇总、17.22 GB 等待整卷确认、11.60 GB 已送达待清理。队头 200 条只读复核均符合清理条件。该短窗是诊断而非持续吞吐承诺；未读取或输出正文 / 凭据，未初始化或修改生产库、配置、队列、开关和资源。

- `operations-center/src/services/conversation-jsonl-service.js`：汇总 SQLite 锁忙从固定一秒改为 25–250ms 有界指数退避，仍保留按实际耗时约 35% 的软占用目标、1ms 写锁、逐条让行和压力保护；空队列 / 内存暂缓 / 前台阻止仍约一秒。正式后台流式卷追平后保留现有有界缓冲 / hash / 游标最多约 30 秒，直接 tick 默认仍 5 秒；从实际到达尾部而不是前缀重放开始计空闲，不新增明文缓存或长读事务。封卷优先；槽位全满且其他开放卷满足原领取条件时让位。真正冷恢复仍逐字节复核前缀。
- `operations-center/src/conversation-jsonl-store.js`：复用只读候选选择供领取和空闲让位判断，保留目标、退避、冷恢复新增量、封卷优先及原 UploadId / 分片 / 成员。没有 schema、文件大小、定时间隔、并发、限速或服务器配额变更。
- `operations-center/src/services/conversation-archive-service.js`、`conversation-push-supervisor.js`、`conversation-push-worker.js`、`src/server.js`：接收 / 处理开始和结束时及时刷新既有优先级，繁忙立即撤回清理许可，空闲恢复时通知推送进程；保留 250ms 周期刷新、失联过期及全部原门禁，通知失败不影响归档回执。只发送布尔许可，无正文工作转回主 HTTP 进程。
- `operations-center/src/services/conversation-push-service.js`：恢复许可后合并为一个维护唤醒，仍遵守至少 200ms 清理间隔及当下优先级；正式清理循环预算由 40ms 收紧为 8ms，保持每批条数 / 字节限制、单条超限前进、1ms 写锁快退、原校验和原子回执 / 防重。停止清除新增唤醒。补价、物理回收与所有原文确认门禁不放宽，不能抢占已开始的单条 SQL / IO。
- `operations-center/tests/conversation-jsonl-scheduling.test.js`、`conversation-jsonl-throughput.test.js`、`conversation-push-cleanup.test.js`、`conversation-archive-worker.test.js`：增加 / 更新真实 SQLite 锁忙退避与预算、唤醒合并 / 冷却 / 撤销 / 停止、优先级异常关闭、接收通知失败隔离，以及真实 loopback 热态跨旧五秒间隔续传和其他模型让位的回归。`operations-center/docs/conversation-jsonl-push.md`、`operations-center/README.md` 同步调度和资源边界。

验证：本地 Node v24.13.0 以最终源码重跑相关四份测试文件，**121 项全部通过**；随后运营中心串行全量 **1054 项全部通过，零失败 / 零跳过**（较此前新增 8 项，约 835 秒）。`npm run check`（含前后置检查）及 `git diff --check` 通过。覆盖真实 SQLite 锁忙与快退、优先级撤销 / 恢复、维护唤醒冷却 / 停止、五秒以上间隔热态续传、慢前缀后的尾部等待、多模型让位、v1–v4 冷恢复，以及逐字节正文 / 顺序 / 长度 / 摘要、原 key / UploadId / 分片、仅一次计费和 Complete 后清理 / 重启不重发。11 份源码 / 测试在全量复跑前后 SHA-256 一致；Provider Monitor 既有测试及八份未跟踪说明也逐份一致。

本轮验证只使用本地虚构数据和 loopback 接收器；不调用真实模型、不接真实 Bucket、不改主站、不直接扣余额。无界面修改，未执行浏览器回归；未用生产负载验证本轮吞吐，不承诺共享主机严格零资源影响或生产倍率。10 GB 上限与零定时封卷保留，低流量未封卷尾部仍需等待正常封卷 / 完整确认，逻辑清理与物理缩库仍是两件事。未提交、推送或部署；保留上述无关修改。

用户随后授权提交 GitHub。本次仅提交并推送上述优化、测试和配套说明共 14 份文件至 `origin/main`；提交前再次逐份核对 11 份源码 / 测试与全量 1054 项通过时的 SHA-256 一致，Provider Monitor 既有测试及八份未跟踪说明也保持不变、不纳入提交。沿用现有 GitHub 测试及 GHCR 镜像构建流程，不连接服务器、不改变线上配置 / 资源、不部署；远端 CI / 镜像结果须按本次完整 SHA 单独核对，不把本地通过等同于远端构建或生产验收。

## 2026-12-02：对话数据人工分段结算与验收质量只读排查

用户反馈截止 11 月 29 日通过率 16.8%，要求分析思考/签名缺失及轮数不足，并将存储计费改为支持不定期人工结算。用户明确截止点是 **2026-11-29 北京时间 20:00**，暂未提供验收规则或不合格样例。仅修改运营中心；服务器仅只读核查，不修改配置/正文/账本，不执行模型请求、推送、补价、重启或部署；不擅自把 284U 登记为已收人民币。

- `operations-center/src/conversation-storage-settlement-store.js`（新增）、`src/conversation-push-store.js`：原归档库增加结算批次、凭证唯一归属及金额更正历史三表；按平台和完整送达时间左闭右开分段，截止点精确到秒，系统金额冻结，人民币实结单独记录、差额只对照不相加。拒绝倒序/交叉、未来、缺价和过期预览；预览后新凭证/补价需要重验；提交 UUID 幂等、批次/凭证/更正同事务，SQLite 写锁 1ms 快退。前期迟到凭证明确计入后续批次，不改旧批次。允许凭证已清空的历史人工记实结但提示系统基数不完整，不反推 GB。更正只替换实际金额/备注、版本 CAS 防覆盖，不重划区间或重复累计。
- `src/services/conversation-push-service.js`、`src/app.js`：结算查询、预览、创建和更正接口，沿用管理员认证、CSRF、推送限流、no-store 与压缩维护门禁；无主站资金或现金流水写入。现有单价、按模型/送达报表、推送及清理规则保留。
- `public/conversation-settlements-ui.js`（新增）、`public/conversation-push-ui.js`、`public/conversation-logs.css`、`public/index.html`：存储计费上方增加分段录入、北京时间截止点、预览/确认、平台筛选、累计实结/系统/待结算、差额、迟到标记、分页与更正；接口失败保留相同提交标识，离开取消查询；独立显示旧系统容量估值，静态资源版本更新。
- `src/services/conversation-quality.js`、`scripts/conversation-quality-audit.cjs`（新增）：有界、只读原文结构诊断，不接入采集/推送热路径。区分用户轮与工具结果、Claude 真思考/签名、GPT reasoning 密文/摘要、链式上下文和终态，输出仅模型聚合，不输出正文/签名内容/用户/请求 ID，不生成猜测通过率，不补造内容。脚本跳过大正文并间隔读盘，不初始化/迁移库。
- `tests/conversation-storage-settlement.test.js`、`tests/conversation-quality.test.js`、`scripts/conversation-settlements-browser-check.cjs`（新增）：覆盖秒级边界、日志日与送达时区、跨平台、幂等/并发、迟到、冻结、补价/零值/缺价、失败回滚、更正/版本、重开、分页合计、HTTP 鉴权/CSRF 与本地桌面/手机流程；`package.json` 增加新模块/测试/脚本语法检查及浏览器入口。`README.md`、`docs/conversation-jsonl-push.md`、`docs/conversation-settlements.md`（新增）同步口径、备份/恢复与验收边界。

生产只读发现：当前保存/推送均原文，后台检查关闭、推送包含传输未确认，最近 2,000 条元数据中 525 条 `read_error`；不能直接把这些当作验收拒绝或断言脱敏丢失签名。只读近期 80 条原文样本跳过 1 条超过存储上限：GPT 存在加密 reasoning/摘要而非可读思维链，Claude 部分有签名但没有返回可见思考；有单轮请求。后续各抽 20 条 Opus5.5/Fable5.1/GPT6.2：Opus18条启用思考且返回有签名但无标准非空thinking；Fable16条至多一轮；GPT6.2全部触及诊断预算不判定思考，独立终态全部完成且9条保留read_error。两次样本可能重叠，不相加或外推11-29通过率。新增 `operations-center/docs/conversation-acceptance-audit-20261202.md` 记录匿名聚合、代码依据、可改善方向及 GB/TB/汇率舍入边界；不修改真实正文、不补造内容或强制筛选。

末轮界面复核：`public/conversation-settlements-ui.js` 将分页可用性纳入统一控件状态，避免创建或更正后的刷新仍把翻页按钮留在忙碌禁用状态；从“全部平台”点更正时同步重新启用金额/备注控件，截止时间仍锁定。`scripts/conversation-settlements-browser-check.cjs` 增加全部平台更正/取消，以及 21 批真实临时账本的创建后下一页、更正后上一页及合计回归。既有 `scripts/conversation-push-browser-check.cjs` 在 605 份凭证取消后续办场景两次触发原 20 秒等待上限；8ms 小批和低优先级调度允许合法进展超过该预算，只将这一处测试等待改为 120 秒，不变更任何完成/条数/金额断言或生产补价节奏。先以仅内存放宽等待的诊断核对继续完成，再用保存后的脚本复跑；结果见下。

验证（北京时间 12 月 3 日完成）：主实现通过运营中心全量 **1046 项，零失败 / 零跳过**；末轮仅调整界面控件状态及浏览器等待预算后，结算 / 质量专项 **20 项全部通过**，`npm run check`（含前后置检查）及 `git diff --check` 通过。新结算脚本在 1440px 桌面、390px / 320px 手机及深色模式全部通过，覆盖秒级截止、预览、确认、零金额、更正、全部平台更正入口、提交已落库但回包丢失后的重试、刷新持久化、21 批分页、转义与无横向页面溢出；已查看桌面和窄屏截图。保存后的既有推送浏览器脚本也以四种布局完整通过，保留多平台真实 loopback S3 / JSONL / Webhook、断点、重试、清理、原价不变、605 份后台补价取消 / 离页续办及退出检查。除前述有界生产只读核查外，测试和预览均只用本地虚构数据与 loopback 接收器，不把本地通过等同于生产验收比例提升。未提交、推送、部署或登记真实结算金额，保留 Provider Monitor 既有测试修改及八份既有未跟踪说明。

用户随后要求确认仅优化计费、不影响采集推送及主站使用后提交 GitHub。提交前逐项核对：运行时业务变更仅为运营中心分段结算的三张独立表、管理员接口和界面；只读质量诊断仅由手工脚本或测试引用，未接入服务启动、采集、推送或主站请求链路。没有增加质量门禁、改变筛选、修改请求 / 响应正文、汇总 / 上传调度、断点、送达清理或原单价凭证，也没有主站代码或余额写入。本次仅提交上述功能、只读诊断、测试和配套说明，保留 Provider Monitor 测试及八份既有未跟踪说明；沿用现有 GitHub 测试与镜像构建流程，不连接服务器或执行部署。共享宿主资源不保证零开销，本地代码核查 / 回归不冒充生产负载验收。

提交前再次验证：本地 Node v24.13.0 以现有串行命令重跑运营中心全量 **1046 项全部通过，零失败 / 零跳过**（约 519 秒），`npm run check`（含前后置检查）及暂存差异空白检查通过。覆盖原文 / SSE / WS 字节保全、真实 loopback 多平台上传、旧卷断点恢复、并发写锁、失败不计费 / 不清理、主站计费契约和管理员隔离。除本台账追加外，19 份待提交文件在复跑前后 SHA-256 一致；Provider Monitor 既有测试与八份未跟踪说明的 SHA-256 也逐份一致，均不纳入提交。GitHub CI / 镜像结果需按推送后的完整 SHA 单独核对，不将本地回归等同于远端 CI 或生产部署成功。

## 2026-12-02：加快 JSONL 汇总并合并大文件冷续传

用户授权优化汇总速度，尽量减少持续保存时的数据积压。本轮只修改运营中心，保持 10 GB 文件上限、零定时上传间隔、两路上传、队列 / 限速 / 内存配额、完整性 / 防重 / 计费及确认后清理规则；不部署、不改生产配置或重排历史。

- `operations-center/src/services/conversation-jsonl-service.js`：正式后台增加独立的自适应汇总计时器，两路网络繁忙时仍能继续短批；最多 20 条、记录边界约 50ms，每条让出事件循环，按本轮耗时安排约 35% 的软占用目标和至少 25ms 退让。空队列 / 内存暂缓 / 写锁竞争退回约一秒节奏，频繁唤醒共用冷却，不放大元数据巡检；汇总也使用 1ms 写锁等待，停止清理新计时器。开放流追平成员后优先让出槽位给已到期封卷任务，不提前封卷或取消正在发送的分片。单条及系统 IO 仍不能抢占，保留无后台计时器的直接 tick 调用原有有界批处理语义。
- `operations-center/src/services/conversation-jsonl-checkpoint.js`、`src/conversation-jsonl-store.js`：开放卷冷恢复按已确认前缀约八分之一、8 MiB 向上取整、最小 8 MiB / 最大 1 GiB 的新增量领取，降低重复解密 / 序列化大前缀的频率。封卷优先且绕过新增量门槛，原退避生效，其他模型不被未达门槛卷阻塞；每次真正恢复仍完整校验前缀和最终摘要，不新增明文缓存、持久 hash、读取事务或 schema。
- `operations-center/src/services/conversation-push-pressure.js`（新增）、`conversation-push-worker.js`、`conversation-push-supervisor.js`：Linux 低优先级 worker 每秒共用只读 CPU / I/O / steal / 宿主与保守容器内存采样，压力高或探针不可用时暂停后续后台步骤，连续两次健康采样再恢复；原优先级、内存准入、租约和心跳保留，不反复取消在途分片。管理员状态增加固定 `backgroundPause` 原因码，无新配置，不把压力伪装成网络失败；非 Linux 保留其他保护。
- `operations-center/tests/conversation-jsonl-scheduling.test.js`、`conversation-push-pressure.test.js`（新增）、`tests/conversation-jsonl-throughput.test.js`：补充确定性预算 / 唤醒风暴 / 停止 / 真实 SQLite 写锁与元数据巡检、真实计时器持续汇总、压力及恢复 / 探针失败 / 干净缓存、十进制 10 GB 冷回放估算、阈值 / 到期 / 其他模型 / 封卷，以及真实 loopback multipart 的前缀 / 摘要 / 同 key / 不重发分片 / 计费 / 清理 / 重启回归；保留既有 v1–v4 恢复断言。
- `operations-center/package.json`：新源码和测试纳入语法检查；`operations-center/docs/conversation-jsonl-push.md`、`docs/conversation-logs.md`、`docs/conversation-reliability.md`、`operations-center/README.md`：同步短批预算、资源阈值、冷续传等待及旧卷续办边界。没有主站改动或服务器资源配置变更。

验证：以最终源码重新执行运营中心全量 **1025 项全部通过，零失败 / 零跳过**（本轮新增 23 项）；`npm run check`（含前后置检查）及 `git diff --check` 通过。覆盖真实 SQLite 写锁快退、自适应计时器 / 停止 / 压力恢复、旧格式 v1–v4 原断点恢复，以及 loopback S3 的原 key / UploadId / 分片、整卷摘要 / 顺序、计费仅一次、确认后清理与重启不重发。两路槽位持续占用时，真实计时器在本机约 950ms 汇总 80 条虚构小日志；该用例不模拟生产正文大小。

本地同数据 A/B：与 `74db746a27d455265f33c6f374f0a34ca62a7d8e` 的旧调度对照，两版共用当前存储实现、真实临时 SQLite、相同 32 条 1 MiB 虚构请求和两路被占用的上传槽位，禁止外部网络。交替新旧执行顺序的四组中，旧版耗时 2.068–3.065s，新版 0.725–0.823s，汇总吞吐比中位数 **2.83 倍**；只衡量汇总，不冒充端到端上传速度。十进制 10 GB 冷恢复估算由 1193 次 / 约 5.96 TB 前缀回放降为 48 次 / 约 86.6 GB，明确属于合成估算而非实测服务器读盘。资源不足和未封卷尾部仍可能保留积压，不承诺生产倍率、零积压或主站 P95 不变。

本轮只使用本地虚构正文和 loopback 接收器，没有界面改动，未执行浏览器回归或连接生产。保留 Provider Monitor 既有未提交修改和八份未跟踪文档，未提交 / 推送 / 部署，服务器尚未更新本轮优化。

用户随后要求再次确认汇总完整性，确认无问题后提交 GitHub。本轮复核汇总短事务、唯一成员 / 连续序号、正文重放与 Complete 门禁，不改变输出格式或完整性检查；在 `operations-center/tests/conversation-jsonl-throughput.test.js` 补充真实双路 multipart、46 条跨批次成员的端到端回归，覆盖暂停期间继续保存、恢复汇总、关闭重开后原 key / UploadId / 分片 / 成员不变、逐条请求及响应原始字节、顺序 / 总长度 / 摘要、无漏记 / 重复、仅确认后计费清理及再重启不重发。

复核验证：新增端到端单项及提交前运营中心全量 **1026 项全部通过，零失败 / 零跳过**；`npm run check`（含前后置检查）通过。未发现新调度导致遗漏、截断、成员重复或提前确认的问题，本次不再修改生产源码，只追加完整性回归和本记录。按用户授权仅提交并推送上述运营中心优化、测试及配套说明至 `origin/main`，保留 Provider Monitor 修改和八份未跟踪说明；沿用原 GitHub 测试 / GHCR 构建流程，结果须按本次完整 SHA 核对，本地通过不等同于 CI 或生产部署验收。不连接生产、不修改资源配置、不部署服务器，低流量未封卷尾部仍按原规则等待。

## 2026-12-02：手动压缩对话归档数据库并保留小步自动回收

用户要求评估自动归还磁盘空间的资源影响，并在影响较大时增加手动按钮。完整 VACUUM 会重写有效页面并锁住归档写入，不自动执行；保留原有低频增量回收。只修改运营中心，不部署、不连接生产执行压缩、不修改生产策略。

- `operations-center/src/services/conversation-compaction.js`、`conversation-compaction-service.js`、`conversation-compaction-worker.js`：增加管理员显式确认的独立低优先级压缩进程和单例持久状态。保存及推送均关闭、无推送 / 检查 / 历史维护 / 读取租约和在途操作、磁盘临时空间估算加预留通过后才接受；子进程再次复核版本 / 条件，检查数据库完整性、原位事务式 VACUUM 及 checkpoint，不替换 / 删除数据库或密钥，不改正文、凭证、防重和计费记录。进程堆 / SQLite cache 有界，支持停止、超时、低空间中止和重启后标记中断，不自动重跑重操作。
- `operations-center/src/server.js`、`src/app.js`、`services/conversation-archive-service.js`：接入维护优先级门禁，压缩期间暂停归档后台写入 / 读取任务派发，拒绝采集写入和策略等变更；启动 / 停止接口沿用管理员认证、CSRF 和限流，停进程后才恢复调度，主站及其他业务模块不重启。
- `operations-center/public/conversation-compaction-ui.js`、`conversation-logs-ui.js`、`conversation-logs.css`、`index.html`：在采集状态增加压缩入口、前置条件、确认、任务阶段 / 回收结果、停止和轮询，维护中刷新仍可查看状态和停止，更新相关静态资源版本；使用既有按钮 / Lucide / 布局，不虚构百分比或承诺零影响。
- `operations-center/package.json`、`tests/conversation-compaction.test.js`、`tests/conversation-compaction-worker-fixture.cjs`：纳入新模块语法检查及真实 SQLite / 子进程 / 管理接口回归。`operations-center/scripts/conversation-logs-live-preview.cjs`：本地虚构数据预览接入相同维护门禁；`scripts/conversation-compaction-browser-check.cjs`：桌面 / 手机 / 深色模式实际确认、停止和压缩回归。
- `operations-center/docs/conversation-space-recovery.md`（新增）、`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md`、`operations-center/README.md`：记录自动 / 手动释放、容量仍按物理占用判断、显式关闭 / 恢复开关的流程、资源估算和停止 / 故障边界；同步既有自动回收压力分支的实际页数，不改自动回收频率或配额。

验证：新增压缩专项 **23 项全部通过**，运营中心全量 **1002 项全部通过，零失败 / 零跳过**；`npm run check`（含前后置检查）与 `git diff --check` 通过。真实 SQLite 实测回收超过 7 MiB 的空闲页，逐表核对原密文、密钥、策略、送达 / 防重 / 计费记录不变，重新开启后新日志继续上传且已送达记录不重复发送；覆盖各项门禁、策略竞争、读取锁、写锁快退、真实 VACUUM 取消的提交 / 回滚边界、子进程取消 / 超时 / 低空间回滚与重启不重跑。浏览器在 1440px 桌面、390px / 320px 手机和深色模式通过确认 / 停止、维护中刷新继续控制、真实压缩、结果持久化及无溢出验证。仅使用本地虚构数据，未连接生产或真实 Bucket；保留 Provider Monitor 既有未提交测试与八份未跟踪说明。验证阶段未提交或部署；用户随后明确授权提交 GitHub，本轮仅提交并推送上述空间回收改动，不部署服务器，也未执行生产压缩。

## 2026-12-01：后台检查长期关闭时清理已送达的旧待处理原文

用户要求修复后台检查关闭后旧 `processing_pending` 持续阻塞成功后清理的问题，并在验证完成后授权提交并推送 GitHub。本轮只修改运营中心，不修改主站、生产数据 / 配置、后台检查开关或自动保存状态；不部署服务器。

- `operations-center/src/conversation-push-cleanup-store.js`：在原短事务和精简元数据路径内，只有当前保存策略明确为“仅原文且后台检查关闭”、当前推送来源与所有已有任务实际来源均为原文、原文仍存在时，允许旧待处理记录继续执行既有送达后清理校验。活跃处理领取仍保留原 30 秒窗口；检查重新开启、旧策略省略检查字段、请求脱敏后回退原文或实际副本为脱敏均不放行。保持全部既有任务 / 目标、版本、批次、JSONL Complete / 摘要 / 字节、读取租约与工作优先级门禁，原清理事务连同待处理任务一起删除并保留回执 / 防重指纹；不直接改待处理标记，不重新入队或重发，旧清理队列到期即可自动复核，无需 schema / 数据迁移。
- `operations-center/tests/conversation-push-cleanup.test.js`：补充真实 SQLite 的旧原文 / 双副本待办、采集关闭、长期关闭检查下新旧数据、重启续办、旧格式回执、检查恢复 / 旧策略默认、脱敏请求与实际副本、送达 / 版本 / 目标 / 开关拒绝、多平台及整批门禁、读取租约 / 处理领取、迟到发布不复活、失败事务回滚，以及 loopback S3 Complete 回执丢失 / 整卷状态校验和真实独立推送 worker 自动清理、不重复发送等回归。
- `operations-center/docs/conversation-jsonl-push.md`、`docs/conversation-reliability.md`、`docs/conversation-logs.md`、`operations-center/README.md`：同步暂停检查时原文成功后清理的例外、旧数据自动续办、脱敏 / 读取 / 处理保护和逻辑删除不等于物理缩库的边界。不开启新配置，也不改上传阈值、断点和限速。

验证：先用新增回归复现原实现的 4 个暂停 / 重启失败，再修改清理门禁。修复后清理专项 **53 项全部通过**（新增 26 项）；运营中心全量 **979 项全部通过，零失败 / 零跳过**，包含既有旧 schema v1–v4 断点续传和一次性失败恢复回归。`npm run check`（含前后置检查）及 `git diff --check` 通过。真实独立推送 worker 在自动保存与检查均关闭时清理原已送达待办，未产生额外发送；迟到发布不复活正文，回执、指纹和清理次数仅保留一次。保留 Provider Monitor 未提交修改和既有未跟踪文档；未执行浏览器回归（未修改界面），不连接生产或使用真实存储凭据，不把本地回归等同于生产验收。

## 2026-12-01：将上游 0.2.26 兼容分支合入 main

用户现在要求把独立兼容分支全部同步到运营中心 main、验证提交后删除本轮新建分支。将 `codex/compat-upstream-v0.2.26-20261201` 的 `b5a9ad55c731d15539b9a2ee56ee25a115af2c43` 合入 main `98b083e6dd4562a24580a009c8f1b3537a50fa37`，保留两个父提交和原有 JSONL 维护，不重写历史。此前“保存在独立分支、不推进 main”是上一轮的保存选择，本轮明确将其合入 main。

- `operations-center/src/services/conversation-models.js`、`conversation-sensitive.js`、`operations-center/tests/conversation-models.test.js`、`conversation-gemini-chat-signature.test.js` 及 `operations-center/docs/conversation-logs.md`：完整保留兼容提交的源码、测试和说明，与下方原兼容台账逐项对应。
- `CUSTOMIZATIONS.md`：解决唯一的同位置追加冲突，完整保留 JSONL 优化和 Kimi / AI Studio 兼容两份历史记录，新增本轮合并记录。main 的 JSONL 源码、断点 / 恢复测试、配置和文档保持原样；不回退优化、不改采集 / 加密 / 脱敏版本 / 推送门禁或计费契约。

验证：合并后的 main 在本机通过运营中心全量 **953 项**（零失败、零跳过）、模型 / AI Studio 定向 **14 项**、`npm run check`、四份兼容源码 / 测试的显式语法检查及 `git diff --check`。覆盖加密原文保存、签名脱敏与原文回退、实际 loopback Webhook / S3 JSONL 送达，以及 JSONL 空转、断点续传和旧卷恢复。兼容分支的五份非台账文件与原提交逐个 blob 一致；main 原有九份非台账 JSONL 源码 / 配置 / 测试 / 文档也逐个 blob 一致。日志保留在公共 Git 目录的 `merge-compat-main-20261201-154946` 中，不把本地回归等同于生产验证。

提交 main 后删除本轮新建的兼容分支并清理其临时工作树，真实 node_modules 依赖目录保留；不删除其他任务已有的分支 / 工作树。Provider Monitor 未提交测试和八份未跟踪说明保留并逐份核对 SHA-256，不纳入本次提交。不推送、发布、部署或访问生产数据；主站 dev 保持上一轮提交不变。

## 2026-12-01：减少 JSONL 空转读盘并兼容旧失败卷自动续传

用户授权优化日志汇总 / 上传、验证旧版本升级后自动续传，并提交 GitHub。本轮只修改运营中心；未部署服务器、未调整生产配置、未重置自动游标或重新安排历史批次。此前只读采样显示开放卷仅新增不足 8 MiB 时仍反复回放已确认前缀，且开放卷忽略重试时间，造成大量无效本地读取；临时分片故障也会迫使整卷重读。

- `operations-center/src/conversation-jsonl-store.js`：开放卷按未确认字节达到 8 MiB 且 `next_at` 到期才领取，保留封卷优先；复用文件 / 租约预编译查询。增加持久 `retry_version`，新卷及新领取标记当前版本，旧暂时性 failed 卷在当前平台 / 全局启用、目标 / 副本 / 成员和可靠断点有效时，每轮最多 20 份按游标核对并仅自动恢复一次。重用原卷 / 任务 / 格式 / key / UploadId / 分片，不重发已送达历史；存在同日同模型后续卷时先封旧卷为 pending，避免开放卷唯一索引冲突或混入新成员。手动重试同样复用此安全封卷路径，并同步清理文件与成员的旧错误 / 次数。
- `operations-center/src/services/conversation-jsonl-checkpoint.js`（新增）：提取统一的分片顺序、长度、摘要、ETag 和累计计数校验，供实际续传与旧卷恢复复用，不以元数据替代正文校验。
- `operations-center/src/services/conversation-jsonl-transport.js`：新 UploadPart 在超时 / 网络 / HTTP 408、429、5xx 时保留当前有界缓冲区，最多发送 3 次，250 / 500ms 退避；保留取消、租约、策略、限速和优先级核验，不重读已确认前缀。永久错误和 Create / Complete 不盲目原地重试，成功回执后的持久化错误不触发重发。文件读取从每个序列化小块移至每条 / 分片 / 完成边界，保留最终全量校验。
- `operations-center/tests/conversation-jsonl-throughput.test.js`（新增）：真实 SQLite / 本机 S3 SDK 回归覆盖尾部不空转、退避与模型调度、暂时故障及回包丢失只重试当前分片、取消、读取次数、v1–v4 旧 schema 关闭重开 / 固定 key / 分片 / 密文、旧失败卷与新卷并存、一次性预算、送达后清理及不安全情况拒绝自动恢复。
- `operations-center/tests/conversation-jsonl-resume.test.js`、`tests/conversation-jsonl.test.js`：保留真实重启、SDK 截止 / 取消、心跳恢复和字节一致断言，更新为有限分片原地重试后的请求次数；回包丢失可在同一轮覆盖未确认分片。
- `operations-center/package.json`：把新增校验模块与吞吐回归纳入语法检查；`operations-center/docs/conversation-jsonl-push.md`、`operations-center/README.md`：记录调度 / 重试 / 一次性升级恢复、安全边界和不变的部署配置。

恢复不授权提前计费或清理：仍需完整 Complete 成功回执、字节 / 摘要 / 成员复核及全部目标送达。403 / 404、内容错误、损坏或不可靠断点、正文缺失、目标变更、排除、关闭的平台 / 全局推送不自动重开；已取消或已送达不重发。采集、后台检查、10 GB 上限、限速、超时、清理开关及容器配额保持原值。并行维护的模型 / 签名兼容和 Provider Monitor 变更不纳入本次提交。

验证：以 `7caf930` 干净副本仅叠加本轮 7 份源码 / 配置 / 测试文件，JSONL 专项 **124 项全部通过**；工作区运营中心全量 **953 项全部通过**（包含并行维护的模型 / 签名测试）；`npm run check`、最终 JSONL 语法检查及 `git diff --check` 通过。旧 schema v1–v4 实测沿用同一个 UploadId、key 和已确认首分片，完成后只入账 / 清理一次；临时分片失败在同轮恢复、不重读确认前缀；开放尾卷多次调度零正文读取。仅使用虚构正文和本机接收器，不将本地验证等同于生产部署成功。本轮提交并推送 GitHub，不部署服务器。

## 2026-12-01：兼容主站上游 0.2.26 的 Kimi 模型和 AI Studio 签名

配合主站 dev 合并上游 `f53641e53c8da5efd959595c1eac696bdc0a3a57`，本轮只调整运营中心日志模型匹配和已知协议签名识别；保持原始采集、AES-GCM 保存、摘要 / 回执、完成门禁、后台检查开关、推送队列 / 断点 / 原文回退及计费契约，不修改配置、schema、历史数据库或生产数据。不推送远端或部署。

- `operations-center/src/services/conversation-models.js`、`operations-center/tests/conversation-models.test.js`：与主站同步识别官方裸名 `k3`、`k3-256k`、`k3.1-pro`、`k3.1-pro-highspeed` 及已知 `kimi/`、`moonshot/`、`moonshotai/` 命名空间；仅比较时规范化，标准 / 高速精确选择仍区分，未知裸名 / 前缀不自动放行，用户排除仍优先，保存的原始模型字段和正文字节不变。
- `operations-center/src/services/conversation-sensitive.js`：仅在确切 assistant Chat function tool call 路径识别 `extra_content.google.thought_signature`，覆盖请求、完整响应、带合法索引的 SSE / WS delta。上游注入的公开固定值 `skip_thought_signature_validator` 原样保护且不误报为不透明内容，使实际文本脱敏和脱敏推送正常；真实签名原样保留 `OPAQUE_SIGNATURE`，沿用用户已选择的原文回退。错位、无效结构和工具内嵌 JSON 仍关闭放行，自定义规则不能改写协议签名。
- `operations-center/tests/conversation-gemini-chat-signature.test.js`（新增）：覆盖词法 / 数字拼写、请求 / JSON / SSE / WS、真实签名、伪造路径拒绝、自定义规则冲突、临时 SQLite 加密原文先落盘及原字节 / 密文不变，再处理并通过 loopback Webhook 与 S3 JSONL 接收器验证实际输出和原文回退。
- `operations-center/docs/conversation-logs.md`：说明新增别名、签名固定值与真实签名的区别，以及主站 / 运营中心配套升级要求。

本次为新增协议位置的兼容，不变更脱敏引擎版本 7 或已有策略哈希：此前该位置无法成功生成脱敏副本，不需要使全库已有有效副本 / 待推送任务失效。已有有效副本保持原密文和当前状态；旧失败记录可在保留原文时手动重新处理，不自动扫描或改写历史。用户选择独立兼容分支 `codex/compat-upstream-v0.2.26-20261201`，基于 `7caf930122cc52d0475a8dbbadee9e8e0a9afe3c`，不混入并行 JSONL / Provider Monitor 改动，也不推进运营中心 main。

验证：隔离的相同源码快照通过运营中心全量 **921 项**、模型 / AI Studio 定向 **14 项**、全部既有语法检查及新增测试文件语法检查；兼容工作树的运行源码 / 测试 SHA-256 与通过回归的快照逐文件一致。覆盖真实临时 SQLite、原文密文不变、公开占位符使用脱敏副本、真实签名原文回退，以及 loopback Webhook / S3 SDK JSONL 送达。首次快照置于 `.git` 下使 Express 的默认隐藏目录保护拒绝 HTML；移至普通隔离路径后相关 9 项及全量重跑均通过，未改变生产静态文件安全策略。未连接生产、使用真实存储凭据、推送或部署。

## 2026-11-30：修正旧归档迁移回归夹具

本轮只修改运营中心迁移回归测试：模拟移除旧表列前先移除依赖新后台检查字段的部分索引，保持旧加密记录、密钥、策略和历史恢复场景的测试意图；未修改生产 schema、配置、服务器数据或部署流程。

- `operations-center/tests/conversation-reprocessing.test.js`：旧 schema 模拟先删除 `cl_disabled_records`，再删除后台处理列，避免 SQLite 因索引依赖拒绝迁移夹具。

验证：迁移回归通过；运营中心全量 **912 项通过**；`git diff --check` 通过。

## 2026-11-30：增加后台完整性检查开关

用户要求在运营中心手动关闭完整性检查以降低后台资源消耗，同时保留原文采集和推送。此轮只修改运营中心，不改主站采集链路、服务器配置或生产数据；检查关闭仅允许“仅原文”模式，避免生成未经检查的脱敏副本。

- `operations-center/src/conversation-log-store.js`：策略增加 `backgroundCheckEnabled`（默认开启）；关闭时新记录仍以 AES-GCM 保存完整原文、不进入 `cl_processing`，标记 `PROCESSING_DISABLED`，重新开启后按顺序重新入队；已有待处理任务暂停且不删除正文。旧客户端省略该字段时沿用当前保存值，避免意外重新开启；状态与失败筛选不把“已关闭”伪装成处理失败；为关闭期间的历史行增加部分索引，恢复时避免每条重新扫描全库。手动重处理原文模式只刷新检查证据，不意外生成脱敏副本。
- `operations-center/src/services/conversation-archive-service.js`、`operations-center/src/services/conversation-archive-worker.js`：关闭时暂停正文检查队列，但保留期仍以单条、低优先级步进清理，避免开关关闭导致归档无限增长；历史读取 / 导出 / 修复不再被暂停队列永久阻塞，管理员手动重新处理仍可执行，重新开启后自动恢复持久队列。
- `operations-center/src/services/conversation-push-worker.js`：原文来源的逐条推送不再等待脱敏检查队列，检查关闭或队列积压时仍可送达；脱敏来源继续等待检查，JSONL 原有独立低优先级门控不变。
- `operations-center/public/conversation-logs-ui.js`、`operations-center/public/index.html`：保存策略增加“后台完整性检查”开关；双副本 / 仅脱敏自动锁定开启，关闭时明确说明未检查不等于已确认完整，并显示 `PROCESSING_DISABLED` 状态。
- `operations-center/docs/conversation-logs.md`、`operations-center/docs/conversation-jsonl-push.md`、`operations-center/docs/conversation-reliability.md`、`operations-center/README.md`：记录开关限制、队列暂停 / 恢复、原文推送边界和资源影响。
- `operations-center/tests/conversation-reception.test.js`、`operations-center/tests/conversation-archive-worker.test.js`：覆盖关闭后原文接收、暂停 / 恢复、策略限制与手动路径；既有完整对话回归继续通过。

关闭检查主要节省脱敏 / 完成证据解析的后台 CPU、临时 Buffer 与 SQLite 状态写入：通常接近移除一个低优先级处理 worker 的有效工作，单条高峰可减少几十到数百 MiB 临时内存；不会减少原文磁盘占用、推送网络流量或 worker 的基础进程开销，也不能给出固定百分比。正常用户请求仍不等待检查；原文推送可继续，脱敏推送仍需检查结果。验证：此前运营中心全量测试 **911 项通过**，本轮新增接收 / worker 定向测试 **32 项通过**，语法检查和 `git diff --check` 已执行；未提交 GitHub、未构建镜像、未更新服务器。

## 2026-11-30：原文推送绕过脱敏处理积压的自动入队阻塞

用户反馈大量“原文已保存、待处理”的完整采集没有进入实时汇总 / 推送队列。本轮只修改运营中心自动推送门禁、回归测试和说明文档；未修改主站采集协议、服务器配置或生产数据。

- `operations-center/src/conversation-push-store.js`：自动扫描在 `source=original` 且原文副本已保存、采集范围满足当前 `complete / reason` 门禁时，不再因 `processing_pending` 阻塞游标；脱敏来源仍等待处理完成。原文版本不依赖脱敏时间戳，处理完成后不会使已入队原文任务失效。
- `operations-center/tests/conversation-push-schedule.test.js`、`operations-center/tests/conversation-push.test.js`、`operations-center/tests/conversation-reception.test.js`：覆盖原文待处理时实时入队，以及脱敏来源继续让行的回归边界。
- `operations-center/docs/conversation-jsonl-push.md`、`operations-center/docs/conversation-reliability.md`：说明原文推送与脱敏处理分离、送达后清理仍等待处理完成。

该路径只读取紧凑元数据并改变运营中心推送队列，不读取或修改主站请求正文链路；后台处理仍继续生成脱敏副本，确认送达后的本地清理不会删除仍处于 `processing_pending` 的记录。验证：推送与调度定向回归通过；完整对话测试 **437 项全部通过**；本轮未提交 GitHub、未构建镜像、未更新服务器。

## 2026-11-28：将供应商分组设置收拢到消费毛利

用户要求移除成本分析中独立的“供应商分组消费”Tab，把收益率和分组明细保留在每日供应商账号消费抽屉，并将供应商简称、上游超出主站消费提醒及收益率低于阈值提醒统一放到“消费毛利”页。提醒策略继续按供应商分组报表全局生效，不增加供应商级别开关；供应商简称保留，因为它实际参与主站账号名称匹配。

- `operations-center/public/cost-accounting-ui.js`：移除独立分组 Tab 和动态模块挂载；在消费与毛利趋势标题旁增加设置入口，读取 / 保存全局供应商设置，说明简称匹配用途，并保留每日供应商账号消费分组明细的收益率列及低阈值高亮。
- `operations-center/public/index.html`、`public/cost-accounting.css`：移除独立供应商分组脚本加载，更新静态资源版本，补充设置按钮布局并清理独立模块专用选择器。
- `operations-center/src/app.js`、`src/services/supplier-group-service.js`：增加只读设置接口和服务读取方法，沿用既有全局提醒计算与管理员 / CSRF 保存约束。
- `operations-center/tests/*`、`docs/supplier-group-costs.md`：同步前端结构、设置接口、入口及全局提醒说明。

验证：完成运营中心成本分析前端、供应商分组专项测试、语法检查及 `git diff --check` 后提交 GitHub。本轮未部署服务器。

## 2026-11-27：供应商共享 Key 的消费汇总与列表提示

用户反馈 tuoke 存在多个主站账号绑定同一个上游供应商分组 Key，导致分组消费难以核对。本轮只修改运营中心，保留供应商上游金额按 Key 计一次、主站账号消费按不同账号全部累加的计费对账口径；未修改主站、Provider Monitor 或部署配置。

- `operations-center/src/services/supplier-group-matcher.js`：规范化历史 / 上游 Key 行，合并同一身份与上游分组的完全重复行并记录重复次数；对共享 Key 的账号、分组记录共享数量，按账号 ID 去重后计算主站合计、请求数和本地分组合计。
- `operations-center/src/services/supplier-group-service.js`：归档前规范化上下游快照，供应商已知消费小计复用相同去重规则；接口列表和本地分组明细按账号 ID 去重，并公开共享 Key 的账号数量 / 分组数量，避免同一账号重复展示或重复汇总。
- `operations-center/public/supplier-group-ui.js`、`public/cost-accounting-ui.js`、`public/cost-accounting.css`：在供应商分组列表、消费毛利抽屉和账号展开详情中提示共享 Key 的账号数，并明确上游消费只计一次；保留收益率和异常状态展示。
- `operations-center/tests/supplier-groups.test.js`、`tests/frontend-layout.test.js`：覆盖同一 Key 多账号的主站合计、共享字段、列表去重，以及重复上游行只计一次；增加前端共享 Key 文案回归。

验证：供应商分组共享 Key 专项测试、前端结构测试、目标文件语法检查和 `git diff --check` 通过后提交 GitHub。本轮未部署服务器。

## 2026-11-27：持续写入期间渐进释放 SQLite 可复用页

用户确认日志持续写入时“完全空闲”窗口很少，要求在尽量不影响主站用户的情况下自动释放物理文件中的可复用页。本轮只修改运营中心推送后台、清理测试和说明文档；未修改主站采集协议、服务器配置或生产数据。

- `operations-center/src/services/conversation-push-service.js`：推送 / JSONL 网络等待期间，在没有正文读取租约、前台工作或定价任务时也执行有界 `incremental_vacuum`；普通批次最多 128 页（约 512 KiB），物理占用达到日志容量 80% 时最多 1024 页（约 4 MiB），SQLite 忙时跳过并下次重试。保留独立低优先级和主站请求让行，不执行全库 `VACUUM`。
- `operations-center/src/conversation-push-cleanup-store.js`：增量回收遇到 SQLite BUSY / LOCKED 时返回可重试结果，不把前台写入竞争误报为推送清理失败。
- `operations-center/tests/conversation-push-cleanup.test.js`：覆盖持续推送 / 开放 JSONL 文件期间的回收、容量压力批量提升、正文读取租约和前台优先级让行。
- `operations-center/docs/conversation-logs.md`、`operations-center/docs/conversation-reliability.md`：记录回收触发条件、批量上限、影响边界和不执行全量压缩的约束。

增量回收只在事件循环间隙执行，单次最多 4 MiB，可能产生有限磁盘 I/O / SQLite 写锁竞争；不读取正文、不改变日志字节、不影响上传断点。可复用页是否能立即归还操作系统仍取决于 SQLite 空页位置，无法承诺一次回收释放全部空间。

验证：推送 / 推送调度 / 存储计费 / 送达清理专项 **98 项通过**；本轮未提交 GitHub、未构建镜像、未更新服务器。

## 2026-11-27：容量上限改按对话日志物理占用判断

用户确认整机空间由外部监控负责，要求运营中心的日志容量上限只按对话日志自身的实际物理占用判断。本轮只修改运营中心本地源码、页面、测试和说明文档；未部署服务器、未修改服务器配置、未修改主站代码。

- `operations-center/src/conversation-log-store.js`：默认容量使用 `archive.sqlite`、WAL 和 SHM 的物理文件合计 `physicalBytes`，新增 `storage.capacityBytes` / `capacityBasis` 供状态接口和页面明确阈值口径；`quotaBytes` 继续保留为扣除 SQLite 可复用页后的参考统计，不再作为默认容量上限判定。
- `operations-center/public/conversation-logs-ui.js`、`operations-center/scripts/conversation-logs-live-browser-check.cjs`、`operations-center/public/index.html`：采集状态和策略页面改为显示“实际占用（阈值）”，同时保留“计入容量（参考）”；容量构成说明改为主库文件 + WAL + SHM 的实际占用公式，更新静态资源缓存版本和视口回归断言。
- `operations-center/docs/conversation-logs.md`：说明物理占用是日志容量上限口径，计入容量只用于参考；磁盘预留仍是独立的整机写入应急保护，不与日志容量上限混用。

实际占用变化可能受 SQLite 可复用页、WAL 和 checkpoint 影响；清理记录后文件不一定立即缩小，因此达到物理上限后不会因为可复用页增加而自动降低阈值占用。新增判断只读取已有文件 stat，默认不读取正文；外部整机监控可按可用空间动态调整日志容量上限。

验证：容量 / 对话日志 / 接收核心测试 **48 项通过**，JSONL、推送清理和重处理专项 **85 项通过**，相关语法检查和 `git diff --check` 通过；浏览器回归脚本因当前工作区未安装 `playwright` 未执行。未提交 GitHub，未构建镜像，未部署服务器。

## 2026-11-27：在对话日志页面展示计入容量构成

用户要求说明“计入容量”由哪些部分组成，并在运营中心页面显示各部分占用大小。本轮只修改运营中心本地源码、静态资源版本、测试和说明文档；未部署服务器、未修改服务器配置、未修改主站代码。

- `operations-center/src/conversation-log-store.js`：在现有数据库 / WAL / SHM 统计基础上增加主库有效页 `databaseChargedBytes` 及 `storage.breakdown`，明确可复用 SQLite 页从主库文件占用中扣除，保留原容量判定与兼容字段。
- `operations-center/public/conversation-logs-ui.js`、`operations-center/public/conversation-logs.css`、`operations-center/public/index.html`：采集状态页增加“计入容量构成”区域，展示主库有效页、WAL、SHM、计入容量合计、主库文件实际占用和可复用空间，并更新静态资源缓存版本；原有容量上限、文件占用和磁盘可用指标保留。
- `operations-center/tests/conversation-clear.test.js`、`operations-center/scripts/conversation-logs-live-browser-check.cjs`：覆盖分项字段、物理占用与计入容量公式、状态接口投影，以及桌面 / 移动视口上的分项显示。
- `operations-center/docs/conversation-logs.md`：补充容量构成公式和页面显示口径。

公式：`计入容量 = 主库有效页 + WAL 文件 + SHM 文件`；`主库有效页 = archive.sqlite 文件大小 - SQLite 可复用页`。`文件占用 = 主库文件 + WAL + SHM`，因此可复用页只保留在物理文件占用中，不计入容量上限。新增计算仅复用已有 stat / PRAGMA 结果，不读取正文，不增加采集或推送路径上的工作。

验证：`conversation-clear.test.js` 与对话日志核心测试共 **29 项通过**，运营中心相关语法检查和 `git diff --check` 通过；浏览器回归脚本因当前工作区未安装 `playwright` 未执行。未提交 GitHub，未构建镜像，未部署服务器。

## 2026-11-27：显示历史未推送占用并补安排 11 月 25 日历史日志

用户要求分析 11 月 25 日数据未推送原因、在运营中心显示历史未推送数据占用，并连接服务器把历史未推数据安排到对应日期目录。本轮只修改运营中心源码与回归测试；未更新镜像、未修改服务器配置或主站代码。只读核对服务器 `216.227.169.198` 后确认 11 月 25 日保留 5,566 条、归档计入约 10.22 GiB，全部没有推送任务；其到达序号为 1–5,566，而自动游标已推进至 83,333，原因是自动策略启用 / 重置游标时仅跟踪启用后的新到达记录，历史记录不会自动回扫。现有 11 月 25 日已送达文件属于此前其他记录，不代表这 5,566 条已送达。

- `operations-center/src/conversation-push-store.js`：增加轻量 `historicalBacklog()` 统计，按当前启用目标、当前用户 / 模型规则和副本可用性统计当前日期之前尚未确认送达的条数、归档占用字节、已入队 / 未安排 / 失败分类及日期边界；仅读取 `cl_record_metadata`、任务和送达凭证，不读取正文 BLOB，不改变自动游标。
- `operations-center/src/conversation-push-cleanup-store.js`：增加送达凭证按 `record_id,destination` 的索引，避免历史未送达状态刷新对大表逐行扫描。
- `operations-center/public/conversation-push-ui.js`：在历史推送准备状态旁展示历史未送达条数和归档占用，索引准备期间显示准备中。
- `operations-center/tests/conversation-push.test.js`：覆盖自动游标跳过的历史日志统计、字节占用、未安排到入队状态变化。
- `operations-center/docs/conversation-jsonl-push.md`：补充历史未送达统计含义及按日期 / 模型分批预览、确认、入队和失败续传的手动流程。

服务器操作：通过既有运营中心容器的本地数据库连接，仅按 `2026-11-25` 日期和当前启用 S3 目标执行一次预览 / 幂等批次入队，预览匹配 5,566 条、排除 0、不可用 0、重复 0，批次 `9b1a0b2e-6f69-4b44-a525-112520260001` 已创建 5,566 个任务；当前容器后台已开始生成 `2026-11-25` 下按模型分组的 JSONL 文件，未停止现有 11 月 27 日任务、未删除日志、未重启容器、未改变推送策略或桶配置。服务器当前旧镜像尚未包含本轮“历史未推送占用”展示代码，需后续更新运营中心镜像后页面才会显示该字段。

验证：语法检查通过；`conversation-push.test.js` **42 项通过**，`conversation-push-schedule.test.js` **18 项通过**。本轮未提交 / 推送 GitHub，未部署本地源码；服务器补推为真实生产队列操作，后续应持续观察批次状态和对应日期 JSONL 文件的完整送达。

## 2026-11-26：运营中心补充供应商分组消费残差核对

用户要求在只改动运营中心的前提下修复供应商分组消费统计遗漏。本轮未修改 Provider Monitor、主站、数据库 schema 或资金记录，未连接生产、部署或提交 GitHub。运营中心复用既有 `daily-costs` 账号日汇总和 `group-daily-costs` Key 分组明细：当供应商账号总额高于已知 Key 分组金额时，按供应商生成“上游分组待核对”残差，并保留可按名称定位的主站待核对账号；不伪造真实分组名、不把残差计入正式差额，旧快照缺少账号汇总字段时保持原行为。账号汇总缺失、过期、低于已知金额或与完整 Key 金额矛盾时保持未知。

- `operations-center/src/provider-monitor-client.js`：日账号汇总读取器沿用既有集成 Token / SSO，并传递取消信号。
- `operations-center/src/services/supplier-group-service.js`：校验同日供应商账号汇总，保存可选的非敏感快照字段，计算已知 Key 分组与账号总额的正向残差，向供应商汇总和待核对行投影状态、请求数和原因；历史快照与旧接口保持兼容。
- `operations-center/public/supplier-group-ui.js`、`operations-center/public/cost-accounting-ui.js`、`operations-center/public/cost-accounting.css`、`operations-center/public/index.html`：在供应商分组页和消费毛利日明细中展示供应商账号总额、已知 Key 小计及“上游分组待核对”金额，明确该金额不参与差额；更新静态资源版本并保持移动布局。
- `operations-center/tests/provider-monitor-client.test.js`、`operations-center/tests/supplier-group-fixture.js`、`operations-center/tests/supplier-groups.test.js`、`operations-center/scripts/provider-group-browser-check.cjs`：覆盖取消传播、正向残差、无残差、负差额保护、账号分页 / 主站金额不重复和旧兼容路径，并同步分组明细视口回归文案。
- `operations-center/docs/supplier-group-costs.md`：记录账号汇总残差口径及仅需升级运营中心的边界。

验证：运营中心供应商分组专项 **30 项测试通过**，Provider Monitor 客户端专项 **9 项测试通过**，成本分析前端专项 **20 项测试通过**，供应商分组和消费毛利分组明细浏览器回归各 **5 个视口通过**（桌面、宽屏 / 嵌入、手机、窄屏、深色）。保留其他会话的未提交改动和未跟踪审计文档。

## 2026-11-26：补偿机会全体发放改为已注册用户快照

用户要求补偿机会选择“所有用户”时只发送给发放时已经注册的用户，新注册用户不应自动获得旧批次机会。本轮仅修改活动中心，不修改主站、运营中心或 Provider Monitor，不部署服务器。

- `activity-center/src/recharge-source.js`：通过既有 SELECT-only PostgreSQL 连接读取 `public.users` 的活动用户 ID，按批次创建时间 / 当前发放时间截取 `status='active'`、未删除且已注册的用户列表；读取失败时拒绝创建或迁移快照，不生成不完整批次。
- `activity-center/src/lottery.js`、`activity-center/src/app.js`：管理员创建全体补偿批次前获取用户快照；服务启动 / 用户查询 / 抽奖前为旧的全体批次补齐按历史创建时间截取的用户快照，后续新注册用户不会被加入。
- `activity-center/src/store.js`：SQLite schema 6 增加全体批次快照完成标记；全体与指定用户统一从 `compensation_grant_users` 快照读取并消费，移除按首次抽奖动态加入全体用户的逻辑，保留既有已用次数和历史批次。
- `activity-center/views/compensation.html`、`activity-center/public/compensation-admin.js`、`activity-center/public/index.html`、`activity-center/public/demo/compensation-lottery.html`、`activity-center/public/demo/compensation-lottery.js`：管理员文案明确为“所有已注册用户 / 发放时快照”，更新缓存版本；Demo 同步语义。
- `activity-center/tests/compensation.test.js`、`activity-center/tests/http.test.js`、`activity-center/tests/source.test.js`、`activity-center/tests/fixtures.js`、`activity-center/tests/rules.test.js`、`activity-center/tests/lottery.test.js`、`activity-center/scripts/preview.cjs`、`activity-center/README.md`：覆盖新用户不继承旧全体批次、旧批次迁移快照、接口发放、活跃 / 删除 / 创建时间过滤、schema 6 和只读用户表字段要求。

验证：活动中心 `npm run check`、全量 **71 项测试**和 Chrome 桌面 / 手机 / 窄屏 / 深色浏览器回归全部通过；未连接生产、未修改数据库权限、未提交 GitHub 或部署。生产只读账号需要额外具备 `public.users(id,status,deleted_at,created_at)` 的 SELECT 权限。

## 2026-11-26：只读核对 51 GiB 计入容量与 JSONL 文件列表差额

用户问汇总中 / 待上传 / 上传中之和为什么小于计入容量。北京时间 13:47–13:48 再次只读连接 `216.227.169.198`，在 `operations-center/docs/conversation-throughput-audit-20261126.md` 补充精确组成；未修改产品源码、配置、测试、任务或生产数据，不部署或提交。沿用 nice 19 / 96 MiB / 限时 readonly / query_only、低页缓存和无 PTY SSH，密码不入文件 / 输出；以短只读事务聚合轻量元数据，不读正文，不构造 Store 或迁移，连接已关闭。保留其他会话改动。

13:47 计入 51.1488 GiB = 汇总中本地归档 17.3671 + 上传中本地归档 12.0708 + 已送达待清理 11.2430 + 未入队 10.2289 + 少量待汇总 0.0008 + 数据库页面 / WAL 等 0.2382 GiB。同批汇总 / 上传文件列表 JSONL 只有 22.6150 GiB，对应本地 Base64 / 加密归档 29.4379 GiB；差约 6.82 GiB，全部 original，无双副本。未入队主要为 25 日固定 5,566 条 / 10.2186 GiB；最新 30 文件已包含全部活跃卷，没有列表截取遗漏。上传已确认 1.0703 GiB，但对象尚未完整确认，整卷原日志不能提前删除。

约 44.8 秒复核清理 33 条 / 94.44 MB，待清理 5,034→5,001，上传确认增至 1.1797 GiB，均在推进；同期新增使总容量仍升至 51.1694 GiB。运行 revision 仍为 `1f1be97`、healthy，启动 / 重启计数保持。已核对两处前端均按 GiB，真实原因是本地 / 输出口径和未列入三个阶段的数据，不是单位换算或已证明保存异常。仅分析文档及台账，建议后续拆开展示未入队、送达待清理和本地 / 输出口径；未开发、改服务器或重跑无关业务测试。

## 2026-11-26：只读区分汇总积压、等待满卷和上传后清理延迟

用户认为汇总慢使上传延后并持续积累，要求结合资源分析并给出方案。本轮北京时间 12:29–12:36 只读连接 `216.227.169.198`，新增 `operations-center/docs/conversation-throughput-audit-20261126.md`；不配置、封卷、补发、重试、上传测试、删除、重启或部署，无产品源码、配置或测试改动。诊断使用 nice 19 / 96 MiB / 限时只读 SQLite，仅轻量元数据及非敏感策略字段，不读取对话正文，不构造 Store / 初始化 / 迁移；SSH 无 PTY、使用既有 host key、密码不入文件和输出，连接均已关闭。保留其他会话的供应商分组修复、独立测试及审计文档。

当前运营中心实际 `1f1be97`、6 GiB / 2 CPU、推送堆默认 2 GiB，已包含 100ms 汇总、轻量元数据和原地重试；自动实时、30 MiB/s、单模型 10 GB、间隔 0、80 GiB 满额停止。12:31–12:32 约 70 秒新增保存 44 条、buffered 增加 45 条，待汇总均 0；瞬时未扫描 2→1 条，12 个开放卷 / 27 个送达，无待上传 / 进行中 / 失败文件或清理积压。12:35 最大开放卷为 9.338 / 9.290 GB，正在按各模型等满额；另有 25 日自动开启前 5,566 条 / 10.22 GiB 从未入队，不会被实时提速自动补发。此前送达的 24,263 条均已清理，累计约 63.57 GiB；归档计入约 45 / 80 GiB，内部 Base64 / 加密与外发 JSONL 约 1.30 倍口径，差额不是全部未汇总。

当前 host 可用内存约 11.9 GiB、磁盘约 123.6 GiB，采样容器约 0.315 核、推送约 0.146 核，IO wait 多为 0–3%，无 OOM；6 GiB cgroup 主要为可回收文件缓存，不是堆耗尽。历史最近 10 GB 文件 09:22:52 封卷、10:05:39 送达（包含排队 / 准备 / 网络等约 42.8 分钟），对应 4,920 条逐步清理至 11:10:43（约 65 分钟），故后续应优先分阶段观测及优化清理回收，不能只加汇总预算。该上传在当前容器重建前完成，未取得新镜像实际传输基准，不能把总时长当纯网络吞吐。

方案：分开展示阶段与未入队历史、用户显式按模型补安排历史、按已确认文件优化后台短事务清理与空闲调度、增加网络 / 让行 / SQLite / 准备计时后再评估 48 MiB/s。保留最终 10 GB 可进一步开发开放卷 Multipart 预传、满卷再 Complete，但未完成前本地不能删，不能单独解决多模型尾卷占用；长期可评估后台无损压缩加密归档，当前未实施。先保留现有资源和规则，不自动更改用户明确的满额条件。收尾主站及运营中心 healthy、运营中心正确 9872 `/healthz` HTTP 200，启动时间 / 重启计数保持；不把健康接口当真实对话压测。不为分析文档重跑业务测试，未提交 GitHub 或部署。

## 2026-11-26：修复供应商分组消费兼容与已知金额展示

用户要求按最合理方式修复上一轮生产只读诊断的缺失消费。本轮仅修改本地现有 provider-monitor 采集和 operations-center 成本分析模块；不直接扣余额，不改变消费毛利来源，不重新连接、修改或部署生产，不提交或推送 GitHub。保留其他会话的维护章节、独立 `provider-monitor/tests/daily-cost.test.js` 和未跟踪审计文档。本次需配套更新两个组件，无新增依赖、环境变量、数据库表或迁移。

| 文件 | 本轮改动及保留约定 |
| --- | --- |
| `provider-monitor/src/adapters/sub2api.js` | 对用量顶层 group_id 缺失、发生时 group_name 存在的上游，仅按涉及 Key 的同日实际分组统计与 Key 日汇总严格核验，再按名称精确唯一恢复分组身份；拒绝同名歧义、缺统计或不覆盖。账号 / Key / 组金额与请求仍来自原固定 ID 截点，新增消费留到下次，不用当前嵌套 api_key.group_id。最多 500 Key、3 并发，原分页、截点增量、6 秒 / 8.5 秒预算、取消及迟到保护不变；正常 ID 不新增 HTTP。 |
| `provider-monitor/src/services/group-daily-cost-service.js` | 严格核验的历史零金额零请求允许保留金额 0、未知分组 null 和 Key complete=false，财务覆盖与估值完整独立判断，不让闲置 Key 阻断已核验组；不按当前目录补历史分组、不给真实缺口补零，已观察正用量不能因空统计变成确认零。已知历史金额仍冻结，完整归档不反复查询。 |
| `operations-center/src/services/supplier-group-matcher.js` | 未定位分组的 Key 仍用于身份核验，对应账号进入原待分组列表，不生成虚构上游组、不重复统计；非零主站待分组用量继续阻断可能受影响的差额。分组携带陈旧和归档冲突标记，冲突金额不参与完整比较。 |
| `operations-center/src/services/supplier-group-service.js` | 从原快照投影分组 / 供应商 knownKeyCount，区分已知零与空小计；供应商小计覆盖全部在用分组页。部分历史归档遇不同已知金额、请求或分组时冻结旧值并标 archive_conflict / 原因，单纯读取缺失不误报冲突，重新一致可恢复；不覆盖完整历史，不重拉旧日。 |
| `operations-center/public/supplier-group-ui.js`、`public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/index.html` | 两处列表、账号下钻与七日对比显示已有金额及“已知小计” / “上次已知小计”，全未知不显示伪零；完整合计和差额仍保持未知。新增历史归档冲突状态及原因，样式沿用现有表格，更新静态资源版本。供应商全天金额与在用分组小计范围不变。 |
| `provider-monitor/tests/group-daily-cost.test.js`、`operations-center/tests/supplier-groups.test.js` | 覆盖缺日志分组 ID 按真实统计匹配、当前 Key 分组错误仍正确归属、同 Key 当日多组、名称歧义 / 缺统计 / 不覆盖拒绝、固定截点 / 增量及并发 / 超时保护；历史零身份未知、真实金额 / 请求缺口、全未知 / 已知零、小计、主站多账号跨组、历史冻结 / 冲突恢复 / 只读回归。 |
| `operations-center/scripts/provider-group-browser-check.cjs`、`scripts/supplier-group-browser-check.cjs` | 在原五视口回归中增加部分金额、全未知、确认零、历史冲突、账号 / 七日下钻和表尾完整小计检查，隔离模拟数据，不连接生产。 |
| `operations-center/docs/supplier-group-costs.md`、`docs/cost-accounting.md`、`docs/supplier-group-cost-unavailable-audit-20261126.md`、`provider-monitor/README.md`、本台账 | 同步兼容读取、财务 / 归属完整性、小计、冲突与两组件配套更新边界。旧归档不自动补历史关系、改金额或生成冲突证据。 |

验证：Provider Monitor 全量 **385 项通过**；随后补充 500 Key 上限用例并完善无效行错误处理，最终分组专项 **26 项通过**。运营中心分组 / 核算 / 界面专项 **65 项通过**，最终 `npm run check` 和 `git diff --check` 通过；两处分组列表各 **5 组**及原核算 **4 组**浏览器回归全部通过，含已知小计、全未知、确认零、冲突、下钻、分页、历史只读与取消保护。额外检查桌面 / 320px 实际视口，无横向溢出或裁切；截图和隔离验收脚本位于会话可视化目录 `supplier-group-cost-fix`，模拟预览 `http://127.0.0.1:19887/preview` 已启动。未运行运营中心无关模块的全量测试、Docker / Linux 构建或生产验收；既有独立 Provider Monitor 测试 hash 仍为 `0fa91265bd5c576f8ce53debb11c399d3768312d`。没有提交、推送、生产数据修复、部署或资金操作。

用户随后明确要求提交 GitHub，本次仅提交上述供应商分组兼容采集、已知金额展示、历史零消费 / 冲突处理及相关测试、文档和本节及诊断维护记录，推送 `origin/main`。提交前沿用既有测试模式，将新兼容读取的短超时用例与同步凭据解密开销隔离，继续核验上游取消及迟到不落库；分组专项复核通过。其他维护章节、独立 Provider Monitor CI 测试及无关未跟踪审计文件保留本地。推送前核对远端同步和暂存范围，沿用现有 GitHub 自动测试与 GHCR 双架构构建发布，以本次完整 SHA 核对结果；不连接、修改或部署服务器。更新时需要同时更新 operations-center 与 provider-monitor，缺失历史不自动补零或重算。

发布后本地复核：提交 `5f56886d843a892d8239aab0dcf86f4f3780ee95` 已推送 `origin/main`，17 个相关文件，远端 main 与本地提交一致。工作流 `45755530993` 的完整 SHA 相符，7 组测试、16 项双架构构建与 8 项镜像发布共 **31 项全部成功**；日志确认运营中心全量 **882 项**、Provider Monitor 全量 **386 项**通过，均无失败 / 取消 / 跳过。匿名只读核验 GHCR 两组件唯一标签、索引 / amd64 / arm64 清单与配置内容摘要，镜像 revision 均为本次完整 SHA；`operations-center-sha-5f56886`、`operations-center-main`、`operations-center-latest` 同指 `sha256:f841bce96ab89ceae64a549326a2ce463be1b211eb3a347af916c7a9b043fc08`，`provider-monitor-sha-5f56886`、`provider-monitor-main`、`provider-monitor-latest` 同指 `sha256:2fa294bb483b5d7701880e7f768deff2c6e2923045866ba6c68ecf87182f64bb`。没有连接或部署服务器；本段仅保留本地发布复核记录，不为记录重复触发构建。独立 Provider Monitor 测试 hash 与其他未提交审计文件保持。

## 2026-11-26：只读分析分组明细供应商消费暂不可用

用户更新服务器后要求分析分组明细的上游消费缺失。北京时间 10:26 至 10:34 只读检查 `216.227.169.198`，新增 `operations-center/docs/supplier-group-cost-unavailable-audit-20261126.md`。两组件实际均为 `1f1be976f22ce669a0836d0f263f05e9f59e6ea7`、健康 HTTP 200、重启计数 0，SSH 已关闭。诊断数据库使用 readonly / query_only，仅复用已有会话执行有界 GET，禁止登录、刷新、凭据回写及采集落库；无生产数据、配置、余额或容器改动，未开发修复、提交 GitHub 或部署，保留其他会话修改。

11 月 25 日 apiclub / lingsu / ailzd 已保存部分分组金额，但供应商 `accountCovered=false` 或 stale 使其所有正式分组金额为空；例如 Kimi 分组已知 CNY 43.72492451、lingsu 满血CCMax 760.25012616，日详情只展示正式字段，未展示已知小计。历史零请求 Key 缺当日归属观察也会连带阻断完整性；lingsu、ailzd 则另有真实未覆盖用量。jinitaimei 的监控历史归档完整合计 21.33818316，运营中心冻结旧值 20.94434322，与新金额冲突使 `accountCovered=false`，四个分组全被隐藏且缺专门冲突原因。11 月 26 日其余 8 家当日正常，ailzd 的 64 条正数用量记录顶层 `group_id` 全为空，183ms 复现新明细适配器 SCHEMA_MISMATCH；同会话今日 snapshot-v2 / stats 仍成功核验分组 34 的 61 次请求、原始 13.35510352 USD，证实是读取路径兼容问题。建议分离已知金额展示与完整比较、独立处理历史零用量归属、增加有界兼容分组读取及历史冲突原因，不强行补零或倒推旧日。本轮只改审计文档及本台账，不为分析重跑产品测试。

## 2026-11-26：实现消费毛利每日供应商分组明细入口

用户确认上一轮 Demo 并要求开始开发。本轮在既有 operations-center 成本分析模块实现“消费毛利 → 每日明细 → 供应商账号消费”的分组明细快捷入口；复用原供应商分组报表和历史归档，不修改匹配、采集、资金计费或余额，不连接生产、提交 GitHub 或部署。保留其他维护章节、独立 `provider-monitor/tests/daily-cost.test.js` 修改和未跟踪审计文档。

- `operations-center/public/cost-accounting-ui.js`：供应商行刷新旁增加“分组明细”，同一侧栏按日期和供应商展示主站对应账号及消费、上游供应商分组、主站消费合计、供应商分组消费。账号可展开主站分组拆分，同 Key 多账号及跨主站分组消费累加，上游分组只计一次；每组预览 10 个账号，完整账号和未定位分组账号支持独立分页。顶部保留供应商账号全天消费，主站总额包含名称已唯一定位的待分组账号，表尾仅汇总全部在用分组；来源缺失、全天归属待核对及历史无归档保留状态和未知金额。返回 / Escape 逐级返回，保留日期、分组页码及账号展开；取消在途请求并拒绝迟到响应，原供应商刷新完成也不能覆盖后来打开的明细。
- `operations-center/src/services/supplier-group-service.js`：报表供应商汇总新增全量 `groupMain` / `groupUpstream`，与含待分组账号的原 `main` / `upstream` 口径分离；来源不完整时保留未知，不按当前页计算。新增 `view=pending` 对未定位分组账号分页并脱敏，当前已匹配但全天历史待核验的账号仍留在已关联分组，不重复加入。仅扩展已有结果投影，历史只读原快照，无新采集、schema 或配置。
- `operations-center/public/cost-accounting.css`、`public/index.html`：增加四列表、待核对账号、全量合计及手机重排样式，供应商侧栏宽度 920px，320px 无横向阅读；沿用原图标和主题，更新 CSS 与核算脚本资源版本。
- `operations-center/scripts/accounting-preview.cjs`、`supplier-group-preview.cjs`：隔离预览支持与分组样本一致的供应商 ID / 名称 / 日消费及历史种子，保留未知金额，默认核算预览行为不变。新 `scripts/provider-group-browser-check.cjs` 使用真实本地服务、PGlite / SQLite 和模拟上游，覆盖新入口、跨组累加、多账号、分组 / 账号 / 待核对分页、分页不截断合计、返回 / 关闭 / Escape、历史缺失 / 只读、503 重试、请求取消及布局。
- `operations-center/tests/supplier-groups.test.js`：增加真实数据库回归，核验已关联与待分组金额分离、13 个待分组账号完整分页、不重复统计历史待核验的已匹配账号、供应商隔离、凭据不泄露及历史不重读主站 / 上游。`operations-center/package.json` 增加新浏览器检查命令和语法门禁；无新依赖或锁文件变化。
- `operations-center/docs/cost-accounting.md`、`docs/supplier-group-costs.md`、本台账：记录入口、全量汇总与待分组范围、接口扩展、历史边界和验证方式。本次只需升级 operations-center；首次接入原分组采集仍遵循原 provider-monitor 配套要求。

验证：供应商分组 / 核算界面专项 **34 项**、`npm run check` 均通过；新入口桌面 / 嵌入 / 390px / 320px / 深色 **5 组**，原核算 **4 组**和供应商分组页 **5 组**浏览器回归全部通过。额外打开当前本地预览复核桌面 / 320px 实际视口截图，主站合计 47、上游合计 23，账号拆分清晰且无裁切；截图保留在会话可视化目录 `profit-provider-implementation`。隔离模拟预览为 `http://127.0.0.1:19886/preview`（PID 70692），HTTP 200，不请求生产。未运行无关模块全量测试、提交或部署。

用户随后明确要求提交 GitHub。本次仅提交上述入口、报表投影、配套预览 / 测试 / 文档与本节及对应 Demo 维护记录，推送 `origin/main`；其他维护章节、Provider Monitor 独立测试及未跟踪审计文档保留本地。推送前核对远端同步和暂存范围，按最终完整提交 SHA 核对 GitHub 自动测试和镜像构建 / 发布；不连接或部署服务器。

发布后本地复核：提交 `1f1be976f22ce669a0836d0f263f05e9f59e6ea7` 已推送 `origin/main`，共 12 个相关文件，远端 main 与提交一致。GitHub 工作流 `45740594877` 的完整 SHA 相符、整体 Success，7 组测试均成功，镜像构建 / 发布完成。匿名只读核对 GHCR 唯一标签 `operations-center-sha-1f1be97`，校验索引、amd64 / arm64 清单和配置内容摘要，两架构 revision 均为本次完整 SHA；`operations-center-main` 和 `operations-center-latest` 同指 `sha256:7740571e0c561f3bfeda46e18109f6d2daeed93aef40760940a44550fc5aed5f`。没有连接或更新服务器；本段只保留本地发布复核记录，不为记录再次触发构建。独立 Provider Monitor 测试 hash 仍为 `0fa91265bd5c576f8ce53debb11c399d3768312d`，其他会话改动保留。

## 2026-11-26：消费毛利每日供应商列表的分组明细入口 Demo

用户要求在“消费毛利 → 每日供应商消费”的已打开列表中，为每家供应商增加按钮，查看其上游分组消费及对应主站账号的全部当日消费，明确先输出 Demo、确认后再开发。本轮仅在会话可视化目录生成 `profit-provider-groups-demo.html`、本机预览和交互核验脚本 / 截图，并更新本台账；未修改运营中心、Provider Monitor 的正式源码、接口、配置、数据库或产品测试，未连接生产、提交 GitHub 或部署。演示金额和关联样本均为示例，不代表生产数据；保留其他会话改动和独立审计文档。

- 沿用现有消费毛利日明细的简洁样式，在供应商行末原刷新按钮旁增加“分组明细”。同一明细区域切换供应商分组，返回后保留日期及供应商列表，关闭后返回每日明细；刷新仅在 Demo 内展示历史归档反馈。
- 明细按主站在用的上游分组排列，桌面第一列为对应主站账号及各账号消费，第二列为供应商分组，后两列为主站消费合计、供应商分组消费。主站按账号汇总跨主站分组的全部消费，同一 Key 的多个账号累加、上游分组金额只计一次；账号可展开查看主站分组拆分，不暴露 Key。
- 演示当前分组已知但全天归属待核对、未定位分组的账号及历史分组归档缺失：待核对账号单列且不混入已关联分组合计，旧日无快照时分组和账号明细保持不可用。使用整数分计算金额；交互状态在本地保存，恢复状态不反写。

验证：脚本语法、桌面 / 嵌入 / 390px / 320px / 深色偏好五种布局通过。核验按钮跳转、返回 / 关闭 / Escape、同 Key 多账号及跨主站分组累加、上游仅计一次、待核对小计、历史缺失、账号展开状态和恢复不回写；0 页面脚本错误、0 业务接口请求，无文本裁切、整页溢出或按钮重叠。已复核桌面、窄屏、待核对及深色截图。正式开发继续等待用户确认本次 Demo。

## 2026-11-26：分离当前分组与全天归属、减少解密并统一今日统计截点

用户要求继续修复此前只读诊断中的三项故障。本轮仅在本地改造、测试；使用服务器现有会话执行只读 GET 核验真实接口，不写生产数据库、配置或凭据，不部署、不提交 / 推送 GitHub，不操作用户余额。保留既有维护记录、独立 `provider-monitor/tests/daily-cost.test.js` 修改及未跟踪审计文件。

- `operations-center/src/services/supplier-group-matcher.js`、`supplier-group-service.js`：名称与完整 Key 唯一核验即可展示对应账号及当前上游分组，独立返回全天 `historyVerified`；既有 changed 标记保持，未知全天身份的账号消费按当前关联只展示一次，受影响组 / 供应商不核定差额，身份变化不能使其他可能受影响组误计差额。核对列表同时包含未关联和全天归属待核对账号，原历史快照仍只读。
- `operations-center/public/supplier-group-ui.js`、`public/index.html`：显示“全天归属待核对”及当前已关联状态，保留账号第一列、上游分组第二列与未知差额，更新脚本资源版本。
- `provider-monitor/src/repositories/provider-repository.js`：每个活动上下文只缓存一份密文对应的解密结果，每次核验仍读取当前配置及密文，返回独立凭据副本；外部替换 / 删除使在途读取失败，自动刷新仍走原 epoch / 并发协调，不新增进程级明文缓存。
- `provider-monitor/src/adapters/sub2api.js`、`services/group-daily-cost-service.js`：今日 Sub2API 使用完整用量明细固定最新记录 ID / 当时条数，账号、Key 与实际分组来自同一批记录；新增请求留到下次刷新，不再将不同时间的实时总额强行比较。已核验截点保存到原快照 JSON，后续验证边界后仅累加新增，重启可继续，不重新扫描全天或重复累计。严格校验来源、排序、分页、原边界 / 终点锚点、条数、金额 / 日期 / 账号和目录覆盖；每次最多 20,000 条新增明细、按原响应体预算每页最多 500 条，后续最多三页并发；首次无截点时适用全天上限，已有截点的日累计可超过此值。原超时、迟到 / 跨日 / 配置失效、历史只补未知及已知值冻结保持，不因同一批明细的数学加总跳过目录覆盖检查。
- `operations-center/tests/supplier-groups.test.js`、`scripts/supplier-group-browser-check.cjs`、`provider-monitor/tests/group-daily-cost.test.js`、`balance-monitor.test.js`：覆盖已有 changed=1 仍展示唯一当前分组、账号跨组累加 / 历史差额未知、凭据只解密一次但外部变更和刷新保护保持、实时追加记录的共同截点、缺页 / 重复 / 锚点变更 / 无效字段 / 上限、响应体预算和三页并发，以及 42 个目录 Key 仅三次 HTTP 的完整采集。增加截点序列化 / 恢复、无新增头部复用、旧边界删除拒绝 / 原快照不被修改、日累计超过 20,000 条仍只读新增和 SQLite 原行覆盖防重回归。
- `operations-center/docs/supplier-group-costs.md`、`docs/supplier-group-link-audit-20261126.md`、`provider-monitor/README.md`、本台账：记录新状态、今日统计截点、接口要求与上限，以及真实只读验证。需更新运营中心及供应商监控，无新增配置、依赖或 schema；此前未归档历史不能按当前关系重建。

验证：Provider Monitor 完整 **379 项**（0 失败 / 取消 / 跳过，约 74 秒），运营中心分组 / 成本界面 **33 项**、`npm run check`、分组桌面 / 宽屏 / 390px / 320px / 深色偏好 **5 组**、原核算 **4 组**浏览器及最终 diff --check 通过；已复核无 Toast 遮挡的桌面 / 窄屏截图。截图在会话可视化目录 `supplier-group-fixes`，本机隔离预览为 `http://127.0.0.1:19885/preview`（PID 72264），不连接生产。真实只读适配器验收：tuokeapi 4,013 条 / 1,270ms，增量 2 请求 / 155ms 得到新增 1 条；lingsu 85 条 / 164ms、apiclub 96 条 / 279ms，无新增时各 1 请求 / 约 80ms 复用截点。一次共用两轮六秒预算的 tuokeapi 探测超时，分开验证单次预算后均完成；这些是适配器样本，不代表整个页面或稳定 SLA。详见审计文档。收尾两个实际 `/healthz` 均 200、仍为 f9c424b、重启计数 0；没有替换服务器文件或写生产快照，SSH 均关闭。独立 `daily-cost.test.js` hash 仍为 `0fa91265bd5c576f8ce53debb11c399d3768312d`，原维护和未跟踪文件保留。连接脚本一次 sudo 输入错误曾回显登录密码，已修正并告知用户更换，未写入文件或仓库。未提交 GitHub、构建镜像或部署。

用户随后明确要求提交 GitHub。本次仅提交上述供应商分组展示、凭据解密和固定截点增量采集修复及相关测试 / 文档，推送 `origin/main`；其他维护章节、独立 Provider Monitor 测试及未跟踪审计文档保留本地。按最终完整提交 SHA 核对 GitHub 测试和镜像工作流；本次不连接或部署服务器。

## 2026-11-26：修复供应商账号缺失并改为账号优先列表

用户要求连接服务器分析关联账号缺失，并将供应商下列表第一列改为主站账号、第二列改为上游分组，仅保留主站在用分组。本轮只读诊断 216.227.169.198，核对两个服务实际 revision 为 `5371db2c86be725a696dd9b547ec7d9128ec4ac0`。真实目录存在完整指纹，但 apiclub / lingsu 的分组采集在 6 秒截止时仍未完成，旧代码丢弃目录；另有泛用 updated_at 引起身份稳定性否决。详见新增 `operations-center/docs/supplier-group-link-audit-20261126.md`，没有保存密码、完整 Key 或 Token，没有修改生产配置、数据库、余额或容器，未提交 GitHub 或部署。

- `provider-monitor/src/services/group-daily-cost-service.js`：抽出有界目录读取。今日分组消费失败且无旧快照时，返回目录已有的 Key 指纹 / 当前分组，消费和请求数保持未知，不保存成功快照；历史 / 昨日归档 / 跨日均不使用当前目录兜底，既有期限、上限及迟到保护保持。
- `operations-center/src/services/supplier-group-matcher.js`：名称候选唯一时独立保留供应商归属，Key 仍须唯一核验分组；停止自动半名 / 分词片段匹配，保留全名、去 API 后缀及手工简称，避免未经 Key 核验的模糊名称被直接归属。
- `operations-center/src/supplier-group-store.js`：已可信观察且名称 / Key 不变时，不因其他字段更新时间变动新标身份变化；初次依据不足、真实轮换、已记录变化和历史保护不放宽。
- `operations-center/src/services/supplier-group-service.js`：分组按有关联账号过滤后再分页 / 汇总，保留零消费账号；名称已定位而分组待核验的账号按供应商单列 `pendingProviders`，预览最多 10 个，通过原 mapping 查询分页。供应商主站总额含全部在用组及待核对账号，上游缺失或有待核对账号则上游总额 / 差额未知，保留已知小计；历史只从原快照投影，不重新按当前关系匹配。
- `operations-center/public/supplier-group-ui.js`、`public/cost-accounting.css`、`public/index.html`：交换前两列，移动端也先展示账号；增加待核对账号行、展开原因与分页入口，合计注明在用范围，递增静态资源版本。
- `operations-center/tests/supplier-groups.test.js`、`scripts/supplier-group-browser-check.cjs`、`provider-monitor/tests/group-daily-cost.test.js`：覆盖无上游 Key 仍显示名称关联账号、未用分组不参与合计 / 分页、零消费保留、多主站分组累加、待核对账号预览 / 分页、普通更新时间不误判及真实身份变动仍拦截、今日目录兜底不补历史 / 不写成功快照；浏览器检查列顺序与供应商来源缺失布局。
- `operations-center/docs/supplier-group-costs.md`、`operations-center/README.md`、本台账：更新匹配、在用范围、未知金额、接口和配套更新要求。无新增依赖、环境变量或 schema；需要更新运营中心与供应商监控才生效，保留其他会话改动。

验证：运营中心供应商分组 **18 项**、Provider Monitor 分组 **12 项**专项通过；运营中心 `npm run check` 及最终前端语法检查、分组桌面 / 宽屏 / 390px / 320px / 深色偏好 **5 组**浏览器、原消费毛利 / 现金收支 **4 组**浏览器回归及 `git diff --check` 通过，未运行无关全量测试。截图保留于本会话可视化目录 `supplier-accounts-first`，已复核桌面及窄屏；本机隔离预览 `http://127.0.0.1:19884/preview`（PID 69752），使用虚构数据，不请求生产。收尾只读确认两组件健康 HTTP 200、重启计数均 0、revision 保持原值，SSH 已关闭。原 Provider Monitor 独立测试工作文件 hash 仍为 `0fa91265bd5c576f8ce53debb11c399d3768312d`，其他未提交文档及维护章节保留。未提交 GitHub 或部署。

用户随后明确要求提交 GitHub。本次仅提交上述供应商账号关联、账号优先列表、相关测试 / 文档和本节台账，推送 `origin/main`；其他维护章节、Provider Monitor 独立测试与未跟踪审计文档保留本地。推送前核对远端同步与暂存范围，按最终完整提交 SHA 核对 GitHub 自动测试和镜像构建状态，不连接或部署服务器。

用户再次要求连接服务器分析供应商归属已显示、上游分组仍缺失的问题。北京时间 01:12 至 01:17 只读复查，确认两组件均已运行 `f9c424b6c40e60db27fdc2f023103792ebc8b49d`。更新 `operations-center/docs/supplier-group-link-audit-20261126.md`：tuokeapi #360 / #368 已唯一匹配分组 26、lingsu #356 已匹配分组 20，却被既有 `changed=1` / `stable=false` 拦截；分组展示与历史消费可信度尚未解耦。另复现 lingsu 102 次重复凭据解密耗 4,703ms、导致 6 秒超时；tuokeapi 分组 / 汇总两次实时查询间新增 1 次请求，触发严格相等校验并将有效消费置为未知。单独 GET 均能返回兼容的分组及消费。未改产品源码、配置、测试、服务器数据或容器，仅补诊断文档和本台账；未提交或部署，不因只读诊断重跑产品测试。收尾健康均 HTTP 200、重启计数 0，SSH 已关闭，其他会话改动保留。

## 2026-11-25：供应商分组消费改为简版账号对照表

用户确认简版 Demo 并要求将主站 Key 消费改为账号名称与消费后，进一步要求改造正式代码。本轮仅修改现有运营中心成本分析模块；不修改上游监控、匹配 / 归档 / 计费契约、余额、环境变量或数据库 schema，不连接生产、提交 GitHub 或部署。保留原 Provider Monitor 独立测试及其他维护记录、未跟踪审计文档。

- `operations-center/public/supplier-group-ui.js`：首页按供应商分别展示五列对照表（上游分组、主站对应账号消费、主站合计、上游分组消费、差额），直接列出账号名称与消费，展开查看按实际请求归集的主站分组明细。去掉首页全局指标和二级 Tab；关联核对 / 简称设置改为工具入口，分组下钻统一按账号分页，保留主站分组 / 七日历史。跨主站分组累加、同 Key 多账号分别列出、上游消费只计一次；自动 / 手动刷新保留账号展开状态，失败同时隐藏分组及供应商合计差额。
- `operations-center/public/cost-accounting.css`、`public/index.html`：新增账号列表、供应商合计与窄屏重排样式，局部覆盖现有主题，不影响原核算页面；递增 CSS 和分组脚本版本。手机保留账号消费标签和各金额含义，不依赖横向滚动读取对照表。
- `operations-center/src/services/supplier-group-service.js`：报表增加每组最多 10 个账号的脱敏预览和截断标记、完整供应商合计，分组分页按供应商连续排列。新增 `view=accounts` 读取分组下所有 Key 对应的账号并独立分页，`view=local` 同时返回账号名称，原 Key 查询兼容。预览和分页均不截断统计金额；上游不完整时供应商合计保持未知并保留已取得小计，任何组不可比 / 快照陈旧时不计算供应商合计差额，主站不完整时账号及其拆分金额也保持未知。使用原只读结果和历史快照，无新增采集或资金写入。
- `operations-center/tests/supplier-groups.test.js`：扩充真实 PGlite / SQLite 回归，核对同 Key 多账号、账号跨组消费、账号分页与名称、供应商跨页完整合计、超 10 账号预览上限、来源不完整及陈旧快照的未知值、完整 Key / 指纹不泄露。
- `operations-center/scripts/supplier-group-browser-check.cjs`：更新为按供应商 / 账号的正式页面交互，检查五列表、已知零、缺失、账号展开及刷新保持、账号 / 主站分组 / 七日下钻、关联核对、设置与筛选、历史只读；增加读取失败时两级差额隐藏验证，保留五视口布局和凭据保护检查。
- `operations-center/docs/supplier-group-costs.md`、`operations-center/README.md`、`CUSTOMIZATIONS.md`：更新账号展示、分页 / 合计、接口兼容和升级范围。本次只需更新 operations-center；首次启用供应商分组能力仍沿用原两组件配套要求，无新必填配置或迁移。

验证：供应商分组专项 **14 项**、`npm run check`、分组浏览器桌面 / 宽屏 / 390px / 320px / 系统深色偏好 **5 组**和原消费毛利 / 现金收支浏览器 **4 组**回归通过；分组截图已复核，无页面脚本错误或整页横向溢出。最后细化部分上游分组已取得金额也进入已知小计、完整合计与差额仍保持未知后，14 项专项和分组语法门禁复核通过，`git diff --check` 通过。原主站 ID 1 排除、停用 / 删除账号历史、只读资金来源、历史不重拉上游及认证 / CSRF 回归保持通过。截图保留于会话可视化目录 `supplier-accounts-implementation`；本机预览 `http://127.0.0.1:19883/preview` 使用隔离临时数据，不调用真实供应商或主站。未运行无关模块的完整测试，未提交或部署。

用户随后明确要求提交 GitHub。本次仅提交上述账号消费展示改造、配套接口 / 测试 / 文档与本节台账，推送 `origin/main`；维护台账中的其他章节、Provider Monitor 独立测试和未跟踪审计文档保留本地。推送前核对远端同步状态，按本次完整提交 SHA 核对 GitHub 自动测试与镜像构建；不连接或部署服务器。

## 2026-11-25：减少 JSONL 汇总重复正文遍历及积压排序

用户继续反馈汇总慢并要求优化。本轮在上一轮未提交的后台汇总 / 续传优化上继续，仅修改运营中心；没有连接或部署生产、修改服务器参数、提交 GitHub 或变更主站采集 / 推理。保留按模型 / 日期 10 GB 滚动、原定时上传和跨日规则、单路网络、限速、内存 / 前台优先、完整内容及成功后清理门槛；不自动安排未入队历史。保留其他模块、独立审计及上一轮未提交改动。

- `operations-center/src/conversation-push-store.js`：内存准入在同一 SQLite 查询快照内，从正文记录头读取 BLOB 长度、从轻量元数据读取副本存在及处理状态，避免为正文后方字段反复遍历大溢出页。索引行缺失时回退旧读法，大小 / 原文回退预留、GC、认证解密及排除检查不放松。增加显式紧凑元数据准备选项，只对 v3 / v4 JSONL 使用，正文仍完整读取并按原规则解码；v1 / v2 保持完整元数据。传输诊断继续留在原归档、详情及旧格式中，v3 / v4 外发的原三 / 两字段与冻结快照重放字节保持，无明文缓存。
- `operations-center/src/conversation-jsonl-store.js`：规划和重放均使用上述紧凑准备，减少元数据读取导致的额外正文遍历；新增仅含 pending 的 `cl_push_jsonl_pending(created_at,id,destination,next_at)` 小索引，有序寻找首个到期 / 目标匹配任务，不再每选一条排序整个积压。原顺序、到期 / 平台过滤、事务内复核及封卷字节计数保持。启动自动创建索引，不回写历史正文或增加服务器配置。
- `operations-center/src/services/conversation-jsonl-service.js`：上传期间每秒一次的汇总轮次软预算由 50ms 调为 100ms，每轮仍最多 20 条、逐条让出并检查前台；单条已开始的解密 / SQLite 操作仍不能抢占，不承诺严格 CPU 或延迟上限。无活动上传时沿用既有有界规划，网络并发、限速及容器配额不变。
- `operations-center/tests/conversation-jsonl-planning.test.js`：新增 7 项回归，核对大正文规划及重放各只读取当前副本一次、正文输出 / 字节计数不变、v1–v4 兼容和原诊断保留、旧索引缺失回退、内存 / 排除保护；真实 SQLite 建立 2,000 条未来 / 其他目标积压，检查到期任务仍按原顺序选择，查询计划使用部分索引且无临时排序。
- `operations-center/scripts/conversation-jsonl-plan-perf.cjs`、`operations-center/package.json`：提供 `npm run bench:conversation-jsonl`，仅对本机虚构临时归档的 6 条 / 约 47.6 MiB JSONL 测量规划及正文 / 元数据读取，结束清理，完全不请求模型、生产或 Bucket。新增语法门禁纳入 `npm run check`；无依赖 / 锁文件改动。
- `operations-center/docs/conversation-jsonl-push.md`、`CUSTOMIZATIONS.md`：更新 100ms 调度、元数据 / 索引优化、自动升级及基准边界。

本机相同样本首次基线约 402.3ms（118.3 MiB/s），优化后两次约 278.1 / 295.0ms（171.2 / 161.4 MiB/s），耗时约减少 27%–31%。其中内存准入读取约 60.8ms 降为 0.15–0.16ms，原额外正文元数据查询约 60.0ms 消除；实际选定正文仍完整读取 / 认证解密并生成同样的 JSONL。这是本机缓存及无并发竞争条件的少量样本，不代表冷盘、生产吞吐或承诺固定提升。当前服务器 6 GiB / 2 CPU、2 GiB 推送堆及既有限速无需为本次改动调整，升级运营中心后后续汇总自动生效。

验证：新规划及原推送 / 多平台专项 **60 项**、`npm run check`、运营中心标准串行全量 **870 项（0 失败 / 取消 / 跳过，约 591 秒，比上一轮 863 项新增 7 项）**及最终 `git diff --check` 通过。新测试确认大正文规划 / 重放各完整读取当前副本一次、输出及计数字节一致、缺失索引回退和内存 / 排除门禁有效；真实 SQLite 查询计划使用有序部分索引且无临时排序。既有续传、取消、成功后清理及多目标兼容回归均通过。检查及全量日志在本机 Temp 的 `sub2api-jsonl-planning-check-20261125.log`、`sub2api-jsonl-planning-tests-20261125.log`。未实测生产吞吐，未改运行中的推送任务和服务器；仅本地修改验证完成，未提交 GitHub 或部署。

用户随后明确要求提交 GitHub。本次提交上述规划优化及下一节后台汇总 / 续传优化、相关测试、基准和使用文档，推送 `origin/main`；维护台账仅暂存对应两节，保留独立生产审计、其他模块测试及未跟踪文件。沿用现有 GitHub 测试和 GHCR 双架构镜像发布流程，以本次完整提交 SHA 核对结果；不连接或部署服务器，也不修改主站。

发布后本地复核：提交 `beecb17166878493a05d4420e58bdb43bab9aba1` 已推送 `origin/main`，共 12 个相关文件。GitHub 工作流 `45607979929` 的完整 SHA 与提交一致，7 组测试、16 项 amd64 / arm64 构建及 8 项镜像发布共 **31 项全部成功**。匿名只读核对 GHCR 唯一标签 `operations-center-sha-beecb17`，校验索引、双架构清单及配置的内容摘要，两架构 revision 均为本次完整 SHA；`operations-center-main` 和 `operations-center-latest` 同指 `sha256:b8412df191a0bb1fbb4e433a79d4a69d2971498ed44a622fa55a81e8f5eae954`，远端 main 也仍为该提交。未连接或更新服务器；本段只作本地发布复核记录，不为记录重复提交或构建。其他未提交维护记录、Provider Monitor 独立测试及审计文件保留。

## 2026-11-25：上传期间持续有界汇总与 SQLite 检查点原地重试

用户要求后续汇总 / 上传自动提速，并明确选择每个模型仍按 10 GB 滚动、不增加不足阈值的定时提前上传。本轮仅改运营中心，不修改主站采集或推理链路；沿用现有按日期 / 模型分卷、单路网络、限速、优先级与完成后清理契约，不自动补安排此前未入队的历史。没有连接生产、修改服务器配置、部署或提交 GitHub，保留其他模块与独立审计记录。

- `operations-center/src/services/conversation-jsonl-service.js`：拆出防重入汇总步骤；活动上传期间每秒最多启动一次、每轮最多 20 条，并在记录间检查约 50ms 预算及让出事件循环。既有无活动上传的每轮 20 条规划行为保留，单条读取不能抢占。当前卷保持冻结，新日志汇总到后续开放卷；汇总短锁只延后汇总。上传范围内临时设置同步 SQLite 忙锁等待为 1ms，异步等待本地操作；退出时恢复原值，不改变普通单条交付的等待策略。上传 ID、分片回执、成员准备、续租等默认原地重试最多 5 秒，最终状态落库最多 15 秒；取消后的失败落库仍允许保留可续传状态，孤立新上传 ID 在能确认未持久化时清理。
- `operations-center/src/services/conversation-jsonl-flow.js`、`conversation-jsonl-transport.js`：新增仅针对 SQLite BUSY / LOCKED 的 20–250ms 异步有限退避，支持取消和守卫；优先级、内存等待与全部 JSONL 网络守卫正确等待异步结果。S3 成功后本地遇锁只重试当前落库，不重发 Create、分片或 Complete；继续保留超时、迟到结果保护、8 MiB 分片、整卷 SHA-256 和原始内容校验。
- `operations-center/src/conversation-jsonl-store.js`：频繁守卫一次查询最新策略版本号及必要租约字段，省去反复策略解密；相同上传 ID / 分片回执幂等，不清空进度或接受冲突 / 旧租约。读取成员及准备当前正文遇短锁原地恢复，规划读取遇忙锁不误记为副本不可用或耗尽尝试；本地资源等待独立 5 秒后重试，不继承历史网络指数退避，真实网络失败仍保留原上限和退避。
- `operations-center/src/services/conversation-push-service.js`：JSONL 上传期间继续自动扫描新日志，最多每秒一次、每轮原有最多 50 条元数据；Webhook / 逐条 S3 正文继续等待 JSONL，前台准入、处理队列门控和完成后清理要求保持。
- `operations-center/tests/conversation-jsonl-resume.test.js`：将原忙锁整轮退出回归更新为同轮成功 / 首记录只规划及发送各一次；新增真实第二 SQLite 连接短锁覆盖创建 ID、分片、续租、最终状态，检查事件循环心跳、S3 各动作只执行一次、正文及摘要、计费一次。新增持续锁 / 取消后保留和恢复、实际网络挂起期间自动扫描及新卷汇总 / 节流 / 前台让行 / 不提前封卷、本地独立退避、异步取消 / 截止 / 失效、回执幂等冲突、版本检查免解密及规划读锁不耗重试覆盖。只用临时本地数据和 loopback S3，不连接真实桶。
- `operations-center/docs/conversation-jsonl-push.md`、`CUSTOMIZATIONS.md`：记录自动调度、锁等待及升级边界。无新增数据库 schema、环境变量、依赖、服务器必填配置或资源调整；当前 6 GiB 容器 / 2 CPU、2 GiB 推送堆和 30 MiB/s 可先保留。

验证：JSONL / 推送 / 日期调度 / 清理专项 **164 项**、`npm run check`、运营中心标准串行全量 **863 项（0 失败 / 取消 / 跳过，约 597 秒，比原 851 项增加 12 项）**及 `git diff --check` 通过。真实本地 HTTP / SDK 和第二 SQLite 连接验证忙锁后同轮完成、每片及 Complete 仅一次、正文与 SHA-256 一致、计费一次，取消及超期不清理，后续自动汇总不改变当前卷或提前封卷；沿用的真实子进程崩溃 / 失去心跳与旧格式续传回归通过。检查和全量日志位于本机 Temp 的 `sub2api-jsonl-throughput-check-20261125.log`、`sub2api-jsonl-throughput-tests-20261125.log`。没有实测生产吞吐或实际传输 10 GB；优化减少串行空等和重复读盘，不能承诺固定提速倍数、任意网络永不失败或严格零资源影响。原未满阈值的当日卷仍等待既有封卷条件；既有 failed 历史继续需管理员核对重试，不借升级自动重发。仅本地完成，未提交 GitHub 或部署。

## 2026-11-25：晚间排查 24 GiB 归档与 12 GB JSONL 差额

用户要求结合服务器资源分析日志已保存约 24 GiB、待汇总上传仅 10 GB 多及速度问题。北京时间 18:35 至 18:40 只读连接 `216.227.169.198`，新增 `operations-center/docs/conversation-upload-sizing-audit-20261125-evening.md` 记录轻量元数据、进度、资源与建议；诊断脚本位于本机 Temp，使用 nice 19 / 96 MiB 堆、限时 readonly SQLite，无正文读取或解密、迁移、S3 请求或写库。

18:37 共 11,223 条 / 24.61 GiB，其中 **5,566 条 / 10.22 GiB** 保存于 14:59:16–16:09:04、自动推送启用前，无推送任务；其余 5,657 条 / 14.39 GiB 本地原文已汇总为 11.90 GB JSONL。当前全部 original、无脱敏副本，不能用双副本解释；另有内部 Base64 与解码 JSONL 的计量差异。9 卷全部 open，最大仅约 6.39 GB；单模型 10 GB 上限、间隔 0 导致尚未触发任何实际网络上传，非本轮证明上传链路卡住。18:40 的新增 85 条已全部安排，未入队历史仍为固定 5,566 条，自动未扫描 / 待日期 / 待处理队列为 0，仅有 1 条瞬时待汇总，无持续积压。

资源为 4 核 / 约 15.36 GiB，host 可用约 12.4 GiB，磁盘可用约 156.9 GB；运营中心 6 GiB / 2 CPU，推送堆默认 2 GiB。约 193 秒推送 CPU 均值为单核 8.52%、容器约 0.226 核，新增汇总 103 条；内存主要是文件缓存，无 OOM，IO wait 存在瞬时峰值。建议优先按 25 日 / 模型分批补安排历史（全日已超单批 10,000 条，现有任务去重），如允许小于 10 GB 的尾卷则定时 10–30 分钟提前上传；当前先保留资源与 30 MiB/s，实际上传测量后再考虑 48 MiB/s。严格满 10 GB 才上传时，扩容不会缩短等待。后续仅运营中心可改进历史未入队 / 等待封卷的展示与忙锁原地恢复，本轮未改产品代码、测试、服务器配置、开关、任务、容器或主站，未提交 GitHub / 部署；健康接口均 HTTP 200，不把健康探测当成真实对话性能压测。

## 2026-11-25：供应商分组每日消费正式实现

用户在确认前述 Demo 后明确要求“开始开发”。本轮在现有运营中心成本分析内实现分组消费监控，配套扩展 Provider Monitor 只读取数接口；不修改主站计费契约、不扣余额、不连接生产、不提交 / 推送或部署。保留原有 Provider Monitor CI 测试修改及独立审计文档和台账。

| 文件 | 变更与维护要求 |
| --- | --- |
| `provider-monitor/src/security/cost-key-identity.js`、`src/services/sync-service.js`、`src/adapters/sub2api.js` | 普通目录同步在脱敏前生成完整 Key 的 SHA-256 匹配指纹，统一 Bearer / sk- 前缀，拒绝短值和脱敏字符串；配置 Key 来源也保存指纹，不落原文。Sub2API 新增按 Key / 日的真实上游分组查询，与 Key 汇总核验金额和请求数，不用当前分组估算有消费的历史。 |
| `provider-monitor/src/adapters/one-api-family.js` | New API 消费日志按精确 token_id 归集实际 group；严格单位、时间边界、唯一日志 ID、分页数量 / 总数和上限，缺失、重复、变化或截断保持未知，其他类型不回退估算。 |
| `provider-monitor/src/services/group-daily-cost-service.js`、`src/services/daily-cost-service.js`、`src/server.js` | 复用充值倍率 / 汇率估值；新增独立日分组快照表及集成 / 管理员查询接口。单供应商 6 秒、整份 8.5 秒，供应商 / Key 各最多 3 并发，截止时间覆盖排队和凭据协调；校验账号总量覆盖、重复上游账号、配置 / 日期变化和迟到写入。仅今日实时和 01:00 后昨天初始归档可拉取，完整归档不重查，部分归档只补未知 Key，已知历史成本不被零覆盖；历史零分组需当日观察。 |
| `operations-center/src/services/supplier-group-source.js` | 只读可重复读事务读取账号、完整 Key 指纹及按 account_id / group_id 汇总的 actual_cost，排除 ID 1；保留使用过的停用 / 已删账号，不乘 account_groups。与所有重叠原生日桶核对完整性，超限不截断，原始 Key 不返回和不落盘。 |
| `operations-center/src/services/supplier-group-matcher.js` | 全名、名称片段和可配置简称形成候选，再以完整 Key 唯一确定供应商 / 上游分组。上游 Key 只计一次，主站实际用量逐条归集；未关联 Key、歧义、身份变化和潜在漏关联阻止相关组计算差额。主站零和来源未知区分，不分摊抽奖 / 其他费用，不将差额认定漏记或经营净利润。 |
| `operations-center/src/supplier-group-store.js`、`src/services/supplier-group-service.js` | 新增持久 SQLite 归档、日身份观察、简称 / 提醒设置和管理员审计。今日缓存 / 后台每分钟采集，01:00 初始归档昨天、同日补缺；历史页面只读归档，归档冻结已知上游关系和金额同时允许主站补齐。新设置只重算今日关系，历史关系不倒推。分页、七日下钻、45 秒期限、取消 / 单次在途合并、切源 / 跨日 / 停止及观察与结果原子提交保护。 |
| `operations-center/src/provider-monitor-client.js`、`src/server.js`、`src/app.js` | 集成 Token / 管理员 SSO 读取，初始化 / 后台 / 退出生命周期接入。新增管理员 GET 报表和 CSRF / 限流保护的 PUT 设置，错误脱敏、no-store，模块初始化失败独立显示不可用。 |
| `operations-center/public/supplier-group-ui.js`、`public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/index.html` | 成本分析增加供应商分组消费 Tab；独立日期 / 供应商筛选、已知和可比小计、分组表、Key 下多账号、主站分组拆分、七日历史、关联核对依据、简称 / 提醒设置。复用原风格与图标，窄屏表内滚动；离开取消在途读取，失败隐藏本次差额，静态版本更新。 |
| `operations-center/tests/supplier-group-fixture.js`、`tests/supplier-groups.test.js`、`provider-monitor/tests/group-daily-cost.test.js` | 真实 PGlite / SQLite 与适配器专项：同 Key 多账号和跨组防重、停用 / 已删、名称片段 / 歧义、指纹保密、零 / 缺失、实际分页、DST、归档重试保留、设置审计、认证 / CSRF、截止时间 / 迟到写入及切源 / 跨日事务回滚。 |
| `operations-center/scripts/supplier-group-preview.cjs`、`scripts/supplier-group-browser-check.cjs`、`scripts/accounting-preview.cjs`、`scripts/accounting-browser-check.cjs`、`package.json` | 新增完全隔离本地示例及五视口浏览器交互 / 布局检查；原核算示例支持注入分组模块，原两 Tab 断言更新为三个，同步过期的现金历史四指标断言到已上线含抽奖字段的五指标，不改变原抽奖业务。语法门禁纳入新文件，无依赖或锁文件变更。 |
| `operations-center/docs/supplier-group-costs.md`、`docs/cost-accounting.md`、`README.md`、`provider-monitor/README.md`、`CUSTOMIZATIONS.md` | 记录匹配、金额、历史、来源上限、上游能力和两组件配套要求；上线后需完成一次正常目录同步，缺少完整 Key 或历史观察时保持待核对，无新配置或主站迁移。 |

验证：运营中心全量 **851 项**、Provider Monitor 全量 **370 项**通过；最后细化历史零归属、分页字段及孤立用量保护后，相关运营中心专项 **12 项**、监控及适配器专项 **34 项**复核通过。`npm run check` 与变更模块语法检查、最终 `git diff --check` 通过。新增桌面 / 宽屏 / 390px / 320px / 深色五组浏览器检查及原核算桌面 / 手机 / 窄屏 / 深色四组回归通过，覆盖查询、跨组明细、历史只读 / 缺失、匹配核对、设置保存、提醒阈值、现金 CRUD、图表与布局；截图复核后调整手机筛选换行并隐藏分组模式无关的期间筛选，0 页面脚本错误、无整页横向溢出。

本地模拟预览已启动于 `http://127.0.0.1:19882/preview`，进入成本分析的供应商分组消费；所有演示使用模拟供应商和临时本地数据，不调用真实供应商、主站资金接口或生产服务器。原型及正式实现截图继续保留在会话可视化目录。尚未进行 Docker / Linux 环境验证、GitHub 提交或生产部署；启用需运营中心和 Provider Monitor 配套更新及一次正常目录同步。

用户随后明确要求提交 GitHub。本次提交并推送上述供应商分组消费实现、测试、文档和相关 Demo / 实现台账至 `origin/main`；推送前 fetch 确认本地与远端同步。独立 Provider Monitor CI 时序测试、生产维护 / 发布复核台账及其他未跟踪审计文档保留本地，不纳入提交。沿用现有 GitHub 测试与 GHCR 双架构镜像工作流，构建 / 发布状态须按本次完整 SHA 核对；本次不部署服务器或执行真实消费。

## 2026-11-25：供应商分组每日消费对比 Demo，等待确认

用户要求在成本分析内按供应商的上游分组，汇总同一 Key 对应的多个主站账号及跨主站分组的每日消费，先出 Demo、确认后再开发。本轮仅制作会话内独立交互原型并记录台账，沿用运营中心绿色导航、紧凑表格与浅色 / 深色样式；没有修改正式运营中心源码、接口、配置、数据库、业务测试或部署入口，保留其他会话未提交改动。

- 会话目录 `C:/Users/Apricity/.codex/visualizations/2026/11/25/01a211a2-1564-79d2-9613-351205fccc4d/` 的 `supplier-group-consumption-demo.html`：使用 3 个虚构供应商、6 个上游分组、8 个上游 Key、14 个主站账号和 7 天数据；11 个账号已关联，3 个账号待核对，另有 1 个上游 Key 无主站账号。支持日期 / 供应商选择、分组消费与差额、提醒门槛、Key 下全部账号、实际请求所属主站分组拆分、每日历史对比及名称 / Key 匹配依据。
- 原型先用供应商全名或已确认简称形成名称候选，再用完整 Key 的精确身份交叉确定唯一供应商 / 上游分组；尾号只作展示。名称缺失、简称歧义和 Key 未匹配独立展示，不强行归组。上游 Key 只计一次，主站按原始用量记录归集；覆盖同 Key 多账号、同账号跨组、停用账号当日消费，以及账号换 Key 前后的当日关联快照。
- 对比暂沿用现有主站用户计费消费口径，上游使用当日折算的实际消费；差额为主站对应消费减上游实际消费，不直接认定漏记或经营净利润，不在分组内摊抽奖及其他费用。缺失不当零，未关联 Key 的分组保留已知金额但不进入可比组差额；已知小计、可比分组范围和真实零消费分别展示。历史只读归档及不以当前分组倒推历史的约束在口径中明确。
- `supplier-group-consumption-preview.html` 为技能生成的本地验证包装；`supplier-group-demo-check.cjs`、`supplier-group-verification.json` 及截图只在该会话目录，不加入产品构建或业务测试。演示交互仅保存不含凭据的日期、筛选、明细视图和提醒门槛，不调用业务接口。

验证：原型脚本通过 Node 编译；Chrome / Playwright 在 1440px 桌面、1060px 嵌入、390px / 320px 手机及深色五布局通过汇总金额、同 Key 多账号去重、跨组拆分、历史换 Key 快照、停用账号、来源缺失、真实零值、未关联 Key、提醒开关 / 非法金额、匹配核对、日期边界及键盘切 Tab 检查，0 页面脚本错误、0 业务接口请求、无整页横向溢出。桌面、手机与深色截图复核；未运行无关产品全量测试、连接生产、发起真实消费、修改资金、提交 GitHub 或部署。正式采集、持久化与生产接入继续等待用户确认。

## 2026-11-25：排查上传停滞并按用户要求清空历史日志和任务

先按用户要求只读检查 `216.227.169.198` 的运营中心。北京时间 14:10:47 至 14:16:59 两个未完成卷没有新增已确认分片，推送进程却读取约 21.34 GiB 逻辑数据；明确保存的 `ARCHIVE_BUSY`、忙锁整轮退出和续传重读前缀是主要阻碍。14:19:31 额外观察到归档策略 v7 及推送策略 v10 均已关闭，该开关变更不是诊断操作，后续 `DELIVERY_INVALIDATED` 不能全部归咎于数据库争用。`operations-center/docs/conversation-upload-audit-20261125.md` 记录证据、边界及仅改运营中心的优化方向；尚未实施新优化源码。

用户随后明确要求历史不再推送、停止在传任务、清空全部本地对话日志及历史推送任务、保留配置。北京时间约 14:29，仅短暂停止并恢复运营中心，使用已有相同镜像的低资源辅助进程，按已核对 schema 创建空归档；保留全部加密配置历史、原密钥、其他设置及 13 条独立存储计费账本。不复制约 80 GiB 的正文库；只保留约 344 KiB 的配置 / 计费快照。两项已登记未完成 S3 分片上传均 Abort HTTP 204，不删除桶内已完成对象。清空 20,213 条对话、19,868 个任务、23 个 JSONL 文件记录及关联元数据 / 回执 / 索引 / 队列，并删除三份已核对的过期推送恢复快照，实际释放约 80 GiB。详见 `operations-center/docs/conversation-clear-20261125.md`。

独立复核：全部对话与推送任务 / 文件 / 分片 / 回执为 0，配置密文及密钥摘要一致，存储计费账本逐字段保留，SQLite `quick_check=ok`、外键错误 0。归档 v7 及推送 v10 保持关闭，未修改任何保存 / 推送参数；主站容器 ID、PID、启动时间和重启计数均未变，主站与运营中心健康检查 HTTP 200、容器 healthy。磁盘剩余约 183.8 GB；活动归档含 WAL / SHM 约 0.42 MiB。未改主站、产品源码、测试、部署配置、财务数据库或余额；未更新镜像、提交 GitHub或为文档重复运行产品测试。临时诊断及清理脚本在本机 Temp 目录；服务器仅保留不含正文 / 任务的配置快照与无凭据报告，保留其他会话改动。

用户后续明确授权清空桶内数据及已推送计费数据。北京时间 14:45 至 14:48，核对当前 S3 桶 `incoming-xuzong-14-20261119` 为 68 个对象 / 约 128 GB，并对全部对象发起删除；批量 HTTP 200 内的 68 个逐项结果全部为 `AccessDenied`，**未删除任何已完成文件**。版本设置 / 历史版本枚举也被 403 拒绝，桶清空仍需桶提供方开放删除及版本清理权限，未尝试绕过拒绝。已成功 Abort 7 个残留分片上传，复核未完成上传为 0。独立清空活动归档和前次小型配置快照中的各 13 条存储计费账本，计费条数 / 字节 / 金额均归零；价格规则、全部配置密文历史、密钥、主站用量 / 余额及其他财务数据保持。操作使用短事务及有限忙锁退避，没有重启主站或运营中心，两个健康接口 HTTP 200；未更新源码、镜像或配置。上述文档新增后续授权、逐项失败证据、已完成部分及权限阻塞记录；未提交 GitHub。

## 2026-11-25：补全 JSONL 卡住恢复与本地资源等待保护

用户同意继续优化上传跟不上采集的问题。本轮在此前未提交的独立 JSONL 准入和过期租约恢复基础上，仅修改运营中心；使用本地虚构正文、临时 SQLite、loopback S3 和真实子进程验证，不连接生产、不请求真实 Bucket、不修改服务器配置、不提交 GitHub 或部署。保留活动中心、Provider Monitor 及其他未提交审计记录；不改主站采集、推理、用户资金和计费契约。

- `operations-center/src/services/conversation-jsonl-flow.js`、`conversation-jsonl-transport.js`：网络等待增加独立取消截止，SDK 不响应取消 / 超时也能释放上传占用，并消费迟到的成功 / 失败。响应正文改用可取消的限长流管道，取消时销毁连接；保留原 8 MiB 分片、发送限速、签名、校验和超时预算。
- `operations-center/src/services/conversation-jsonl-service.js`：每 30 秒复核过期 / 失效租约及 120 秒无检查点的活动上传；正常前缀校验、内存和采集优先等待持续更新检查点。取消后仍占用超过 5 秒要求重建推送子进程，迟到 Complete 成功必须再次核验租约和取消。区分本地 SQLite 忙锁、内存不足、真实条件变更与副本不可用，不再把全部本地失败笼统显示为条件变化。
- `operations-center/src/services/conversation-push-worker.js`、`conversation-push-supervisor.js`：状态心跳携带取消超时重建请求；主进程在该请求或 60 秒心跳失效时仅终止推送子进程，等待退出后沿现有 5 秒退避重启，忽略旧进程迟到状态，不产生重叠上传进程。测试允许注入本地 worker 文件，生产默认入口不变。
- `operations-center/src/conversation-jsonl-store.js`：恢复失活 / 过期租约时保留 UploadId、成员、已确认分片、原对象路径，原子退回未结算的本地尝试并同步成员次数。内存不足、本地忙锁、后台卡住恢复和管理取消等待不耗尽网络重试次数；真实网络错误 / 超时继续遵守上限，既有 failed 历史仍需管理员确认重试，不自动重发。
- `operations-center/public/conversation-push-ui.js`、`public/index.html`：区分归档暂忙、上传后台失去响应和恢复暂缓，更新脚本版本；仅错误文案，不改变列表滚动、管理操作或文件目录格式。
- `operations-center/tests/conversation-jsonl-resume.test.js`、`tests/conversation-jsonl.test.js`、`tests/conversation-push-worker-fixture.cjs`：增加 SDK 不响应取消 / 超时 / watchdog、真实 HTTP 正文不结束、Complete 未确认不计费 / 清理、迟到成功不得标记送达、SQLite 分片回执忙锁以及真实无响应子进程重建续传回归。核对完整正文与 SHA-256、原 UploadId、已确认首片不重传、成功后才清理和网络尝试预算；保留旧格式 / 丢回执 / 前缀校验 / 优先级等待回归。
- `operations-center/docs/conversation-jsonl-push.md`：记录强制截止、两级恢复、资源等待与重试边界。此前同轮累计的 `src/server.js`、`services/conversation-push-service.js` 独立 JSONL 门控及其验证仍见 11 月 24 日对应记录，未覆盖或撤回。

验证：`npm run check`、新 worker 替身语法检查、运营中心标准串行全量 **822 项测试（0 失败 / 取消 / 跳过，约 323 秒，比原 814 项增加 8 项恢复回归）**及 `git diff --check` 均通过。真实 loopback S3 / SQLite / 子进程回归确认原 UploadId、首片仅传一次、最终正文及 SHA-256 一致、未确认不计费 / 清理，确认送达后正常清理；采集优先等待不会被无检查点 watchdog 误判。检查与测试日志在本机临时目录 `sub2api-jsonl-recovery-check-20261125.log`、`sub2api-jsonl-recovery-tests-20261125.log`。本轮无需新增环境变量、数据库 schema 或服务器资源调整，现有 6 GiB 容器 / 2 CPU、2 GiB 推送堆、30 MiB/s 限速可先保留。恢复只避免后台永久占用和重试误耗，不保证公网网络永不失败、固定生产提速倍数或严格零资源成本；未知 Complete 仍不能授权删除，恢复需重读前缀校验。仅本地修改验证完成，未提交 GitHub、连接或部署服务器。

用户随后要求提交 GitHub。本次仅提交上述运营中心改动，以及 11 月 24 日独立 JSONL 准入 / 租约恢复两节对应维护记录，推送 `origin/main`；其他模块改动和未提交审计记录继续保留本地。按最终完整 SHA 核对自动测试、双架构镜像构建和发布；不连接或部署服务器。

发布后本地复核：提交 `dd43ad4a72781c3fe3bdc56973fa667af65d0071` 已推送 `origin/main`，共 15 个相关文件。GitHub 工作流 `45529350739` 对应该完整 SHA，7 组测试、16 项 amd64 / arm64 构建及 8 项镜像发布共 **31 项全部成功**。GHCR 唯一标签 `operations-center-sha-dd43ad4` 的索引摘要为 `sha256:0bf3157faf21f9458c7522454e3a8d8c50e8f14cdc19e25fd633ce3a9acf28a8`；已校验索引、两架构清单和配置内容摘要，两架构镜像的完整 revision 均与提交一致，`operations-center-main` 与 `operations-center-latest` 指向同一索引摘要，远端 main 仍为该提交。未连接或更新服务器；本段为发布后的本地记录，不为纯记录再次触发镜像构建。

## 2026-11-25：修复充值抽奖规则保存按钮空值报错

用户反馈后台配置概率后保存提示 `Cannot set properties of null (setting 'disabled')`。原因是把 CSS 选择器传给了只接受元素 ID 的 `$` 帮助函数，无法获取保存按钮；异常发生在 POST 请求之前，本次操作未写入配置。

- `activity-center/public/app.js`：从提交事件的当前表单内用 `querySelector` 获取保存按钮，保留提交期间禁用、结束恢复和原有概率 / 门槛校验。
- `activity-center/public/index.html`：更新前端脚本版本，避免旧缓存继续执行错误的保存逻辑。
- `activity-center/scripts/browser-check.cjs`：增加桌面、手机、窄屏和深色模式下的真实保存、概率及门槛持久化、刷新后读回、概率总和不足 / 超过 100% 时不发送请求，以及保存失败后按钮恢复和再次保存成功的回归。

验证：修复前新增浏览器回归在保存步骤失败；修复后 `npm run check`、完整 **69 项测试**和 Chrome 桌面 / 手机 / 窄屏 / 深色模式浏览器回归全部通过，实际保存请求成功且刷新后读回值与数据库一致。仅本地修复，未提交 GitHub、连接生产、修改服务器配置或部署；保留其他模块改动。

用户随后要求提交 GitHub，本次只提交上述三个活动中心文件及本节台账并推送 `origin/main`，其他运营中心 / Provider Monitor 改动和维护记录继续保留本地；不部署服务器。

## 2026-11-24：持续归档时放行已封卷 JSONL 上传并恢复线上运营中心

用户要求连接服务器确认积压推送并优化代码。本轮先只重启 `sub2api-operations-center`，没有重启主站、删除数据、改写 SQLite 正文或更换推送目标；重启后保留原数据卷、UploadId 和已确认分片。线上仍运行 `operations-center-main` revision `9971508ffb915f1936651f6df2809dadcfd307bc`，该旧镜像尚未包含本节源码改动。

只读核对确认归档卷约 80 GiB，推送表有 10 GiB 分卷在续传（已确认分片约 0.7–1.1 GiB）、一份此前 `NETWORK_FAILED` 的失败分卷和多个当日开放分卷；重启没有清理任何历史。运营中心健康检查恢复 HTTP 200，主站容器未重启。重启后同一 `gpt-6.1-sol` 上传的已确认字节继续增长，未重传已确认前缀。当前 4 CPU / 15 GiB 主机上运营中心曾达到单核满载，cgroup `memory.events` 有 memory-max 压力但无 OOM kill；瓶颈是单核归档 / 序列化、SQLite / 文件缓存和旧版归档空闲门控的叠加。未使用管理员资金接口或直接修改推送状态。

随后按用户授权在线提高了运营中心容器资源，没有重启进程：`docker update --memory 6g --memory-swap 8g --cpus 2.0 sub2api-operations-center`。容器 PID 未变，运营中心 `/healthz` 和主站 `127.0.0.1:9000` 均保持可用；并将 `/root/sub2api-extra/.env` 的 `OPERATIONS_CENTER_MEMORY_LIMIT` 设为 `6g`、Compose 的 `cpus` 持久设为 `2.0`，先保存了带时间戳的配置备份。宿主无 Swap，因此 8 GiB 是 cgroup 上限而非实际 Swap 扩容；该调整只影响运营中心，未重启主站。

- `operations-center/src/services/conversation-push-service.js`：增加独立 `canJsonlWork` 门控，普通单条交付、计费和清理沿用归档优先，已封卷 JSONL 上传可在持续归档时低优先级运行。
- `operations-center/src/services/conversation-push-worker.js`：子进程把 `cl_processing` 队列门控只用于普通交付；JSONL 续传沿用父进程前台 / 交互优先信号，保留单 worker、分片、租约和取消检查。
- `operations-center/tests/conversation-jsonl-resume.test.js`：增加归档处理持续时 JSONL 仍可完整送达的回归。
- `operations-center/docs/conversation-jsonl-push.md`：说明两类门控、数据完整性边界和生产调度语义。

验证：JSONL 续传专项 27 项、运营中心完整测试 **814 项（0 失败）**、`npm run check` 和 `git diff --check` 均通过。源码改动尚未提交 GitHub 或部署；服务器只完成上述可恢复重启和在线资源调整。根据当前资源，保留 2 GiB 推送堆；上传限速先从 32 MiB/s 观察 10 分钟，再按主站延迟和出口利用率提高到 48–64 MiB/s，不直接使用 125 MB/s 标称出口速度。旧镜像中的历史 `NETWORK_FAILED` 文件仍需在运营中心点击重试，当前代码不会自动重发已经明确失败的历史文件。

## 2026-11-24：恢复 JSONL 过期租约并允许持续采集时后台上传

用户要求连接服务器恢复积压推送并优化运营中心。本轮按用户授权只重启 `sub2api-operations-center`，保留主站和数据卷；重启后确认过期的 `gpt-6.1-sol` 分卷被恢复为可续传状态，其中已有分片继续保留，但当前任务仍因旧版归档空闲门控暂停。未复制 80 GiB 数据卷、未手工修改 SQLite 正文、未更新服务器镜像或推送策略。

- `operations-center/src/conversation-jsonl-store.js`、`operations-center/src/services/conversation-jsonl-service.js`：增加每 30 秒检查过期租约的恢复路径；失活请求先取消，过期 `running` 文件重新排队，保留 UploadId、已确认分片和正文成员，防止工作进程卡住后永久占用队列。
- `operations-center/src/server.js`：将 JSONL 推送准入与归档处理完全空闲条件拆开。持续采集 / 脱敏时允许低优先级上传；历史读取、导出、修复或人工清理占用时仍让行，送达后本地清理额外等待归档写入空闲。
- `operations-center/tests/conversation-jsonl-resume.test.js`：覆盖过期租约续传状态保留和活动上传中止后重新排队。
- `operations-center/docs/conversation-jsonl-push.md`：记录租约 watchdog、持续采集上传准入及 1Gbps 出口下 32–64 MiB/s 的限速建议。

验证：JSONL 续传专项 27 项、运营中心完整测试 **814 项（0 失败）**、`npm run check` 和 `git diff --check` 均通过；本轮源码改动不自动部署服务器，容器限额已在线调整并持久化，上传限速仍按生产观测逐步调高。

## 2026-11-24：充值抽奖规则后台配置

用户要求不要把 1 元、2 元中奖率继续写死，改为允许管理员配置活动累计有效充值门槛和基础概率；默认值继续使用当前充值抽奖配置。仅修改活动中心，不修改主站或运营中心，不改变补偿抽奖的独立概率方案。

- `activity-center/src/prizes.js`、`activity-center/src/store.js`：抽奖采样读取活动当前规则；SQLite schema 5 增加管理员规则 JSON、规则变更审计和每笔充值奖励的门槛快照，旧 schema 自动补入当前默认规则，规则修改不改写历史审计结果。
- `activity-center/src/app.js`、`activity-center/views/ledger.html`、`activity-center/public/app.js`、`activity-center/public/styles.css`、`activity-center/public/index.html`：增加仅管理员可访问的充值抽奖规则 API 和账本配置表单，可编辑基础概率与累计有效充值门槛，校验概率总和、门槛顺序和 CSRF；普通用户接口继续隐藏规则。
- `activity-center/tests/rules.test.js`、`activity-center/tests/http.test.js`、`activity-center/tests/audit.test.js`、`activity-center/tests/lottery.test.js`、`activity-center/scripts/preview.cjs`、`activity-center/scripts/browser-check.cjs`：覆盖默认值、配置持久化、历史门槛快照、迁移、管理员权限、输入校验和页面布局。
- `activity-center/README.md`：记录默认配置、管理员配置入口、schema 5 和历史快照语义。

默认基础概率为 0.5 / 1 / 2 / 3 / 5 / 10 / 20 / 50 元对应 52% / 20% / 10% / 5% / 2% / 5% / 4% / 2%；默认累计有效充值门槛为 0 / 0 / 0 / 0 / 0 / 1,000 / 2,000 / 5,000 元。验证：`npm run check`、活动中心全量 **69 项测试**和 Chrome 桌面 / 手机 / 窄屏 / 深色浏览器回归全部通过；未连接生产、未部署服务器、未提交 GitHub。

## 2026-11-24：开发补偿抽奖机会管理

用户确认 Demo 后要求开始开发“给全体或指定用户额外发放抽奖机会，并使用独立概率规则”。本轮仅修改活动中心，不修改主站或运营中心；充值机会的累计兑换口径、充值概率和现有奖励账本保持兼容。补偿机会优先消耗，独立概率方案在发放批次创建时保存快照，普通用户仍只看到合并后的可用次数，不看到来源、概率、批次、有效期或门槛。

- `activity-center/src/prizes.js`、`activity-center/src/reward-credit.js`：抽离独立基点概率采样；补偿奖励备注由服务端自动生成并加入 `source=compensation; grant=...`，仍使用普通 `balance` 固定码和“补贴”识别。
- `activity-center/src/store.js`：SQLite schema 4 增加概率方案、补偿发放批次、指定用户分配、补偿来源 / 方案快照和管理员操作审计；支持全体 / 多用户发放、有效期、停用、补偿优先消耗、独立概率与补偿门槛审计豁免；旧 schema 自动迁移并保留原充值次数 / 奖励。
- `activity-center/src/lottery.js`、`activity-center/src/app.js`：补偿机会在已有抽奖接口中合并可用次数，只有充值机会不足以覆盖本次抽奖时才读取充值来源；新增管理员补偿配置、概率方案、批次、停用和审计接口，沿用管理员鉴权、CSRF 和限流。
- `activity-center/views/compensation.html`、`activity-center/public/compensation-admin.js`、`activity-center/public/app.js`、`activity-center/public/index.html`、`activity-center/public/styles.css`、`activity-center/views/ledger.html`：新增管理员“补偿机会”页面、全体 / 指定用户批量配置、独立概率编辑、发放记录、操作审计及奖励来源筛选；用户页继续隐藏黑盒条件。
- `activity-center/tests/compensation.test.js`、`activity-center/tests/http.test.js`、`activity-center/tests/lottery.test.js`：覆盖多人 / 全体发放、补偿优先、充值源不可用时的补偿抽奖、独立概率、过期 / 停用、门槛豁免、备注、权限、CSRF 和 schema 迁移。
- `activity-center/README.md`、`activity-center/public/demo/compensation-lottery.html`：记录正式配置语义、普通余额 + 补贴备注契约，并修正 Demo 的入账方式文案。

验证：活动中心 `npm run check`、标准串行单元 / HTTP 全量测试及隔离预览的管理员发放、用户次数合并、黑盒条件隐藏检查通过；未连接生产、未部署服务器、未提交 GitHub。

## 2026-11-24：补偿抽奖机会配置 Demo

用户要求先演示“后台给指定用户或所有用户额外发放抽奖机会”的配置方案，确认后再开发。本轮新增独立静态 Demo，不接入活动中心接口、不写入数据库、不改变充值抽奖、概率、奖励入账或运营中心逻辑；用户视图仅展示转盘和可用次数，管理员视图展示对象范围、独立概率方案、有效期、记账类型、原因和发放记录。

- `activity-center/public/demo/compensation-lottery.html`：新增管理员配置与用户抽奖预览，可切换全体 / 指定用户、填写额外次数、有效期、独立概率方案和补偿原因，并展示审计记录样例。
- `activity-center/public/demo/compensation-lottery.css`：沿用活动中心现有颜色、排版和响应式布局，补偿概率表与用户转盘适配桌面和窄屏。
- `activity-center/public/demo/compensation-lottery.js`：仅提供本地预览交互，包含对象切换、用户标签、概率总和校验和保存 / 发放预览提示，不调用真实接口。
- `activity-center/scripts/compensation-demo.cjs`：提供仅监听 `127.0.0.1` 的静态预览服务，便于本地查看 Demo，不连接生产服务。

验证：运行 `node --check activity-center/public/demo/compensation-lottery.js` 与活动中心 `npm run check`；浏览器核对管理员配置、指定用户切换、概率总和校验和用户视图不展示概率 / 解锁条件。等待用户确认后再进入正式后端与管理接口开发。

## 2026-11-23：只读复核升级后汇总、跨日尾卷及 8 GiB 归档容量

用户自行更新服务器后要求分析先前问题是否仍在、为何占用仍为 8 GiB 多。本轮只读 SSH 核对实际镜像、轻量元数据、页 / 进程 IO 统计和健康接口，不部署、改配置、封卷、推送历史或清理生产数据；保留全部其他未提交记录与审计报告。

- `operations-center/docs/conversation-storage-audit-20261123-postupgrade.md`：记录 10:14–10:18 的多快照复核，确认实际版本 `9971508`、原 pending 积压已为 0、昨日 2,407,739 字节尾卷于升级后确认送达并清理、46 秒新增 17 条均已汇总、已送达清理队列为 0。解释 10:17:50 的 8.76 GiB 配额由今日未封卷正文 7.77 GiB、未安排推送旧历史 0.82 GiB 与其他开销 0.17 GiB 构成，9 份 JSONL 合计 3.71 GB 且最大单卷仅 2.40 GB，间隔 0 仍等待单模型满 10 GB 或跨日 / 显式提前上传。区分本地双副本与导出单副本、可复用页与物理占用；列出提前上传的配置选择但不代操作，不把采样当作全部正文或严格零性能影响证明。

验证：只读连接使用小缓存与限时低优先级进程，短快照完成即关闭；未读取正文、输出凭据、请求接收方 Bucket、初始化 / 迁移存储或强制 VACUUM / checkpoint。运营中心及主站 healthy，实际健康端口 GET 均为 HTTP 200，运营中心重启 0 / 无 OOM；全部 SSH 连接及诊断进程已退出。仅本地审计文档及维护记录变更，无源码 / 配置 / 测试改动，未提交 GitHub 或部署。

## 2026-11-23：修复物理缩库挤占推送与跨日尾卷被新日期积压阻塞

用户确认修复前述只读核对发现的两处问题。本轮仅修改运营中心并使用本机虚构数据、临时 SQLite 与 loopback S3 验证；不连接或更新服务器，不改主站、上传目标 / 速率 / 文件大小、既有数据卷或用户策略，保留其他维护记录与审计报告。

- `operations-center/src/services/conversation-push-service.js`：物理收缩等待后台队列与文件空闲 30 秒，汇总 / 上传 / 自动安排及采集、读取优先，缩小单次页数并节流；已完整送达记录的逻辑删除仍正常推进，空闲页可直接复用。
- `operations-center/src/conversation-jsonl-store.js`、`operations-center/src/conversation-push-store.js`：跨日封卷只检查相同平台 / 目标、模型及归档日期的待汇总和自动安排数据，保留同日未完成成员的等待；基于配置时区的日历边界处理夏令时，仅查询紧凑元数据与现有索引，不扫描正文或改变上传分片。
- `operations-center/tests/conversation-push-cleanup.test.js`、`operations-center/tests/conversation-push-schedule.test.js`：新增空闲回收准入、积压时逻辑清理继续、实时及隔日跨日分组 / 未安排迟到记录、时区边界和实际 S3 正文一致性的回归。
- `operations-center/docs/conversation-jsonl-push.md`：更新跨日等待与物理收缩调度、可复用容量和升级边界说明。

验证：完整 `npm run check`、标准串行全量 **808 项测试（0 失败 / 跳过，约 301 秒，新增 9 项回归）**及 `git diff --check` 通过。真实 loopback S3 验证今天仍有待汇总任务时昨天尾卷可完整上传，未扫描到的迟到旧日期记录及同日延迟任务仍等待，发送的请求 ID 与正文逐字一致；既有 126 条隔日单卷、8 MiB 分片、断线续传、已确认进度及上传期间清理其他送达记录回归保持。真实 SQLite 验证积压时逻辑删除释放计入容量，物理回收等待空闲并遵守每 30 秒 128 页节流；读取租约、采集优先及补计费会重置空闲窗口。物理文件可暂时保持较大，空闲页仍可复用；共享 IO 与单次不可抢占 SQL 仍有成本，不承诺严格零影响或生产提速倍数。检查 / 全量测试日志为本机临时目录 `sub2api-push-idle-check-20261123.log`、`sub2api-push-idle-tests-20261123.log`。无新增依赖、数据库迁移或必填服务器配置；未提交 GitHub 或部署。

用户随后明确要求提交 GitHub。本次仅提交上述六个运营中心文件及本节到 `origin/main`，保留其他未提交维护记录与审计报告；前述未提交说明为实现阶段状态。按最终完整 SHA 核对自动测试、双架构构建与镜像发布，不连接或更新服务器。

发布后本地复核：提交 `9971508ffb915f1936651f6df2809dadcfd307bc` 已推送 `origin/main`，共 7 个相关文件。GitHub 工作流 `45097108793` 对应该完整 SHA，7 组测试、16 项 amd64 / arm64 构建及 8 项多架构镜像发布共 **31 项全部成功**。GHCR 唯一标签 `operations-center-sha-9971508` 的索引摘要为 `sha256:08695940187c6a3166de4854e9d8ba847c8260dc94ffa95dc9ed31b5d76763e3`；已逐层校验索引 / 镜像清单 / 配置内容摘要，两个 Linux 架构镜像配置的完整 revision 均与提交一致，`operations-center-latest` 指向同一索引摘要，远端 main 仍为本次提交。未连接或更新服务器；本段为发布后的本地记录，不为纯记录再次触发镜像构建。

## 2026-11-23：只读核对 JSONL 文件较小但本地归档超过 7 GiB

用户要求连接服务器解释推送任务文件大小与对话日志容量的差额。本轮使用既有 SSH 主机指纹和限时只读 SQLite 连接，只查询紧凑元数据、页统计、推送状态、进程及健康信息，不读取或导出对话正文，不请求接收方 S3，不修改生产配置 / 数据、部署、重启、清理或强制 checkpoint；全部 SSH 连接结束后关闭。保留其他未提交维护记录及降智检测审计报告。

- `operations-center/docs/conversation-storage-audit-20261123.md`：记录北京时间 09:08–09:12 的容量拆分、1,022 条待汇总、原文及脱敏双副本成本、2,705 条未安排推送的旧历史、已送达清理正常及 SQLite 物理收缩与汇总竞争的疑点。区分实测证据和未通过运行时追踪确认的因果关系，列出仅运营中心的后续优化方向；不把历史累计已送达文件大小计作当前本地待传大小。

验证：只读查询均限时并使用小缓存与只读连接，未初始化业务存储或迁移；主站和运营中心容器身份、启动时间、重启计数保持，均 healthy，运营中心 `/healthz` 为 HTTP 200 / 约 1.5ms。健康采样不能证明全量用户请求严格零影响。仅本地审计文档与维护记录变更，无源码 / 配置 / 测试改动，未提交 GitHub 或部署。

## 2026-11-23：修复推送任务自动刷新重置列表滚动位置

用户反馈对话日志 → 推送任务的 JSONL 文件列表向下滚动后自动回到顶部。确认页面每 5 秒轮询后重建整个 `.clp-table`，丢失纵向及横向滚动位置；推送记录同样受影响。本轮只调整运营中心前端，保留现有轮询与上传 / 汇总 / 清理逻辑，不连接或更新服务器，保留其他未提交维护记录及审计报告。

- `operations-center/public/conversation-push-ui.js`：复用文件及任务表的滚动容器与表头，更新行时保留两个方向的滚动位置；推送记录切换页码或状态筛选时回到新结果顶部。
- `operations-center/public/index.html`：递增推送前端静态资源版本。
- `operations-center/scripts/conversation-push-browser-check.cjs`：增加实际定时轮询下的长列表、横纵滚动及进度刷新回归，覆盖手动刷新、结果收缩 / 清空 / 恢复和翻页 / 筛选重置；支持 `--scroll-only` 运行专项浏览器检查。

验证：先使用正式页面与本机虚构响应在旧前端复现，第一次真实 5 秒轮询后纵向位置由 240px 变为 0，专项回归如预期失败。修复后 Chrome / Playwright 的 1440px 桌面、390px 手机、320px 窄屏及深色四布局全部通过：两个连续自动轮询及手动刷新保持两个列表的滚动容器和横纵位置，同时已确认上传字节继续增长；翻页 / 筛选重置、结果收缩、清空及重新出现均正常，0 页面脚本错误、0 外部请求。桌面与手机滚动中截图已视觉复核，截图目录 `sub2api-push-browser-RDQo0i`。完整 `npm run check`、页面结构 6 项测试及 `git diff --check` 通过。仅前端展示改动，不改采集 / 推送服务、主站、数据库或服务器配置；未提交 GitHub 或部署。

用户随后明确要求提交 GitHub。本次仅提交上述三个运营中心文件及本节到 `origin/main`，保留其他未提交维护记录及审计报告；前述未提交说明为实现阶段状态。按最终完整 SHA 核对自动测试、双架构构建与镜像发布，不更新服务器。

发布后本地复核：提交 `abfb3e79a4c9ddd220a9a312fb1828731a51005a` 已推送 `origin/main`，共 4 个相关文件。GitHub 工作流 `45086896011` 对应该完整 SHA，7 组测试、16 项 amd64 / arm64 构建及 8 项多架构镜像发布共 **31 项全部成功**。GHCR 唯一标签 `operations-center-sha-abfb3e7` 的索引摘要为 `sha256:43a555d875be73704d0dd6d79809e2a24d038b4471108ab6c335a0873d80a642`，两个 Linux 架构镜像配置的完整 revision 均与提交一致，`operations-center-latest` 指向同一摘要。未连接或更新服务器；本段仅为发布后的本地记录，不为纯记录再次触发镜像构建。

## 2026-11-22：优化已送达对话日志的后台清理积压

用户要求在生产只读排查后优化约 37.5 GiB 已送达正文的清理积压。本轮只修改运营中心并在本机临时数据库、虚构正文和 loopback S3 验证，不改主站、推送目标 / 速率 / 定时策略、服务器资源限额或生产数据，不部署或重启服务器；保留其他会话维护记录及未跟踪审计报告。

- `operations-center/src/conversation-push-cleanup-store.js`：复用已有到期队列 `(next_at,record_id)` 索引，核验改读精简元数据，元数据缺失 / 旧指纹保留正文等待索引补齐。增加按 64 条 / 4 MiB / 10ms 循环预算的小批次，共用短事务与一次提交，写锁最多等待 1ms 并恢复原超时；首条超预算仍可单条推进，每条之间复核采集许可。保留全部平台 / 手动批次成功、完整 JSONL / SHA / 已确认字节、内容版本及读取租约的删除门槛；延期候选不阻塞同轮其他可清理记录，删除未生效或失败回滚整批正文 / 回执 / 清理计数。增量回收允许受限页数，不引入全量 VACUUM。
- `operations-center/src/services/conversation-push-service.js`：增加随启停管理的 200ms 清理调度，允许在其他文件上传期间清理此前已完整送达记录，采集 / 读取优先仍然生效；大条按已删字节延长下一轮间隔，防止绕过 IO 预算，清理错误至少退避 1 秒。后台补计费与普通维护继续至少 1 秒间隔。增量回收仅在无上传、采集、读取的窗口最多每秒 1,024 页，已释放页面先供新归档复用；没有放宽未完成文件的删除条件或更改上传 ID / 分片。
- `operations-center/tests/conversation-push-cleanup.test.js`：新增队列索引与延期候选、小批次字节 / 条数 / 优先级 / 读取保护、超大单条推进、整批失败回滚、删除被忽略、元数据待准备、真实双连接写锁让行及实际 S3 上传中清理其他已送达文件的回归。`operations-center/tests/conversation-storage-pricing.test.js` 的清理调度替身适配批次接口，保留补计费与清理交替验证。
- `operations-center/docs/conversation-jsonl-push.md`：更新清理调度、回收、资源成本及升级边界；单次 SQL / 磁盘操作 / 提交仍不可抢占，不承诺严格零影响或固定生产清理速度。无新增必填配置或依赖。

验证：`npm run check`、最终推送服务语法检查、标准串行全量 **799 项测试（0 失败 / 跳过，约 444 秒，其中新增清理回归 8 项）**和 `git diff --check` 通过。真实 loopback S3 验证清理旧文件时，另一文件的正文、上传 ID、分片及最终接收字节完整保持。基于同一 SQLite 快照的交叉顺序本地基准（1,000 条、66.08 MiB 虚构正文，已有索引保持一致）中，旧实现两次耗时 11.39 / 11.67 秒、1,000 次有删除的事务；新实现两次耗时 5.20 / 5.29 秒、113 次有删除的事务，约为原清理内核吞吐的 2.2 倍。该基准不含生产 200ms 调度节流、采集让行或真实服务器 IO，不承诺生产倍数或固定清空时间；单次提交仍可超出循环预算。语法 / 全量日志为本机临时目录 `sub2api-delivered-cleanup-check-20261122.log` 和 `sub2api-delivered-cleanup-tests-20261122.log`。本轮未提交 GitHub、构建镜像或部署服务器，无需新增服务器配置。

用户随后明确要求提交 GitHub。本次仅提交上述五个运营中心文件和本节到 `origin/main`，其他未提交维护记录及降智检测审计报告保留本地；前述未提交说明为实现阶段状态。推送后按完整 SHA 核对自动测试、双架构构建和镜像发布，不更新服务器。

发布后本地复核：提交 `6785d10d3eaa6f446dfca99e207eca292edf75cb` 已推送 `origin/main`，共 6 个相关文件。GitHub 工作流 `45014240748` 对应该完整 SHA，7 组测试、16 项 amd64 / arm64 构建及 8 项多架构镜像发布共 **31 项全部成功**。GHCR 唯一标签 `operations-center-sha-6785d10` 的索引摘要为 `sha256:616a922e78efacb7d87aa2356271b719eddda89ca966b0163f8a07a94a75ef69`，两个 Linux 架构镜像配置的完整 revision 均与提交一致，`operations-center-latest` 指向同一摘要。未连接或更新服务器；本段仅为发布后的本地记录，不为纯记录再次触发镜像构建。

## 2026-11-22：运营中心分组请求巡检与账号倍率监控正式开发

用户确认前述 Demo 并明确要求开始开发、完成后提交 GitHub。本轮在现有运营中心新增“分组监控”，不另建子服务，不修改主站账号、倍率、余额或计费契约；生成请求使用普通主站网关并按专用 Key 原生计费用量。全部本地验证使用虚构数据、临时数据库与 loopback 网关，不连接生产、不部署；保留其他会话未提交维护记录及降智检测审计报告，仅提交本功能和本会话 Demo 记录。

- `operations-center/src/services/group-monitor-source.js`：使用现有只读 PostgreSQL 连接，在只读可重复读事务和 5 秒查询限时内取得全部未删除分组与账号关联；上限 5,000 组 / 50,000 关联，超限拒绝整个快照，源读取失败不自动解除旧异常。按实际数据库与主站地址隔离范围，采集中目标切换不覆盖原快照。保存及每次检测前只读验证专用 Key 的分组归属、启用、有效期及所属用户状态。
- `src/group-monitor-store.js`、`src/services/group-monitor-service.js`：独立 SQLite 持久化检测参数、自动巡检策略、任务、请求及倍率异常；复用 `settings.key` 的 AES-256-GCM 并绑定范围与分组保存 Key，不回显凭据。默认关闭自动请求；每分钟独立十进制核验全部启用账号，严格大于分组默认文本倍率才异常，相等与 0 正确处理；缺失 / 无效倍率保留待核验，共享账号逐组比较，分组停用仍检查启用账号。保留持续异常首次发现及复核时间、恢复历史与再次触发的新记录；清理 30 天前历史，未解除异常保留。参数版本变化使旧成功仅保留历史；并发 / 停止 / 重启中断受控，损坏 Key 仅阻断本组，存储失败等待全部并发退出后中断，不留下后台未处理拒绝。
- `src/services/group-monitor-probe.js`：支持 Messages、Responses、Chat Completions 与 Gemini GenerateContent；只请求配置主站，不接受任意目标，不跟随重定向或重试生成 POST，超时 1–120 秒、并发最多 5、输出 16–512 Token、读取上限 256 KiB。HTTP 成功且收到对应协议有效生成文本才通过，不保存生成 / 错误正文，记录 HTTP / 耗时 / 模型 / 协议及格式受限请求 ID。
- `src/server.js`、`src/app.js`：初始化、启停及关闭独立监控模块，监控初始化失败隔离于其他模块；新增管理会话鉴权的报表 / 分组 / 异常详情 / 配置 / 扫描 / 请求 / 停止接口，全部变更受 CSRF 和每分钟 30 次限流保护。请求结果与 Key 隔离于不同主站范围，无新增主站写入或资金接口。
- `public/group-monitor-ui.js`、`public/group-monitor.css`、`public/index.html`、`public/app.js`：新增“分组监控”主 Tab 及“分组请求 / 倍率异常”子页，提供汇总、平台 / 状态 / 文本筛选、分页、最近请求、完整账号详情、共享账号跨组比较、持续 / 待核验 / 已恢复记录、模型 / 协议 / 专用 Key、巡检设置、单组重测、全量巡检与停止。沿用现有设计，适配桌面和手机；输入关闭即清空，离开 / 退出取消页面请求，后台巡检继续；保存失败恢复原按钮禁用状态，缺少配置的组不能误重测。递增静态版本。
- `tests/group-monitor-fixture.js`、`tests/group-monitor.test.js`：真实 PostgreSQL 兼容 SQL、独立 SQLite 与本机 HTTP 网关的隔离用例，覆盖全量账号、倍率边界、共享账号、异常持续 / 解除 / 复发、源失败 / 切换、密钥加密 / 归属 / 有效期、四协议实际 HTTP、空 / 畸形响应、版本更新 / 重开、超时 / 取消 / 并发、损坏 Key / 存储失败、自动调度及会话鉴权 / CSRF / 无敏感输出。`tests/frontend-layout.test.js` 更新主导航数量与新 Tab 断言。
- `scripts/group-monitor-preview.cjs`、`scripts/group-monitor-browser-check.cjs`、`package.json`：新增隔离正式页面预览与五布局真实浏览器全流程检查，挂入现有语法检查；预览不读取 `.env`，专用端口占用时递增。`README.md`、`docs/group-monitor.md` 记录接入、计费、比较语义、权限、持久化、升级和 API；无新增依赖、必填环境变量或主站迁移。此处未带前缀的路径均位于 `operations-center/`。

验证：运营中心完整 `npm run check`、标准串行全量 **791 项测试（0 失败 / 跳过，约 366 秒，其中新增监控 18 项）**及 `git diff --check` 通过。Chrome / Playwright 在 1440px、1060px、390px、320px 与系统深色五布局通过全部操作检查，0 页面脚本错误、0 外部请求、无整页横向溢出，桌面请求 / 异常及手机布局已视觉复核；最终截图 `sub2api-group-monitor-ui-cyH8Kx`，日志位于本机临时目录 `sub2api-group-monitor-{check,tests,browser}-20261122.log`。正式页面的隔离预览为 `http://127.0.0.1:19922/preview`，未读取 `.env`，healthz 200。GitHub 发布按最终完整 SHA 核对测试、双架构构建与镜像发布，不部署服务器。

发布后本地复核：提交 `cbbd3e85685e32663ad0547f83cbc01aed36eea4` 已推送 `origin/main`，共 19 个相关文件。GitHub 工作流 `44996511000` 对应该完整 SHA，7 组测试、16 项 amd64 / arm64 构建及 8 项多架构镜像发布共 **31 项全部成功**。GHCR 唯一标签 `operations-center-sha-cbbd3e8` 的索引摘要为 `sha256:eddcec5f15a9d709d5cda057a261125502d797e072dc496d7caa5315ba6a5c05`，两个 Linux 架构镜像配置的完整 revision 均与提交一致。未连接或部署服务器；本段为发布后的本地记录，不为纯记录再次触发镜像构建。

## 2026-11-22：运营中心分组监控交互 Demo，等待确认

用户要求在运营中心增加分组请求可用性与启用上游账号倍率监控 Tab，先出 Demo，确认后再正式开发。本轮只制作会话内独立原型与维护记录，沿用现有运营中心导航、绿色主色和紧凑表格；不改正式运营中心源码、后端接口、配置、数据库、业务测试或部署入口。保留其他会话维护记录与未跟踪审计报告，未连接生产、发起真实模型请求、修改账号 / 分组倍率、扣费、提交或部署。

- 会话预览目录 `C:/Users/Apricity/.codex/visualizations/2026/11/22/01a201e0-83e8-7a00-a21c-b5a8515ef84a/group-monitor-demo.html`：新增“分组监控”Tab 的完整交互预览，使用 12 个分组、19 个去重账号和 21 个分组关联的虚构数据。请求页提供汇总、搜索 / 平台 / 状态筛选、分页、最近十次结果、HTTP / 耗时、全量巡检 / 停止 / 单组重测、全部账号详情及分组模型 / 专用凭据设置；区分正常、失败、待检测、未配置、无启用账号与分组停用，单组路由通过不代表所有账号均通过。
- 倍率页按每一组的启用账号严格比较账号倍率是否大于分组倍率，初始 5 条异常、1 项缺失倍率待核验和 1 条已恢复示例记录；显示账号 / 分组 ID、两端倍率、差值 / 超出比例、发现 / 复核时间、共享账号跨组比较和全部账号入口。倍率相等不告警，停用账号排除，已停用分组中的启用账号继续核验；倍率缺失不记为正常。请求成功或重测恢复不会自动消除倍率异常。
- 同文件包含自动巡检开关 / 间隔、超时与并发设置及校验，模拟进度 / 停止 / 503 恢复 / 401 持续失败，状态仅保存非敏感演示参数；凭据输入在保存 / 关闭后清空，不进入会话快照。`group-monitor-preview.html` 为技能生成的本地检查包装，`group-monitor-check.cjs` 为原型专用浏览器验证脚本，截图及 `group-monitor-verification.json` 均保留在同一会话目录，不加入业务构建或正式测试。

验证：原型内脚本通过 Node 语法编译；Chrome / Playwright 在 1440px 桌面、1060px 嵌入宽度、390px / 320px 手机与深色 1060px 五布局通过筛选、分页、异常 / 待核验 / 恢复详情、账号跨组比较、设置校验、缺失参数补齐、凭据不持久化、单组重测、全量巡检及停止流程，0 页面脚本错误、0 业务请求、无整页横向溢出。修复手机账号详情表格撑宽网格的问题；桌面、手机与深色最终截图复核后保留。`git diff --check` 通过。仅为示例演示，正式采集、探测、持久化与生产接入继续等待用户确认。

## 2026-11-21：运维监控 Demo 增加完整网页配置

用户要求把监控系统运行依赖的参数全部放到前台管理，不采用人工配置文件方式。沿用“先 Demo、用户确认后再正式开发”的范围：本轮只更新会话预览与维护记录，不新增正式监控后端、探针、配置文件、数据库或部署入口，不连接服务器或执行真实容器 / 通知操作；保留其他会话改动。正式方案采用首次启动页面初始化、内置数据库持久化、后续页面管理，端口 / HTTPS / 数据目录变更通过页面应用；当前仅演示该交互，不声称已具备正式持久化和访问控制。

- 会话预览目录 `C:/Users/Apricity/.codex/visualizations/2026/11/17/01a1e6d4-c163-7030-a001-d1031cc20af9/host-watch-demo.html`：将原告警页扩为八组系统设置，涵盖服务器 / 探针接入与凭据、Docker Socket / 容器监控和重启名单 / systemd / 磁盘 / HTTP 健康检查、巡检与告警规则、备份结果路径和期限、飞书 / 企业微信 / Bark / SMTP / Webhook、账号与登录限制 / 操作确认和冷却、监听端口 / HTTPS / 反代 / 时区 / 并发、数据目录 / 容量 / 留存 / 监控数据备份。增加新服务器、演示连接检查、接入凭据生成、草稿保留 / 撤销、跨参数校验、待应用及模拟应用流程；默认展示系统设置，手机使用分类下拉选择。
- 设置保存与现有演示联动：停用监控移除相应实时告警，逐容器和全局权限同时限制列表 / 详情 / 执行入口，备份检查开关和磁盘阈值更新展示，重启确认、必填备注、冷却及并发上限生效；所有变更仍仅针对模拟数据。显示名称按文本转义，凭据 / 私钥仅在当前输入草稿内使用，保存后隐藏；会话状态只保存是否设置等非敏感信息，URL 身份 / 查询内容从快照剔除，快照受 16 KiB 限额保护。
- 同目录 `host-watch-check.cjs`：适配双脚本与设置导航，保留原容器状态 / 详情 / 重启成功、健康失败、数据库确认、离线、分页、告警、配置流程。新增 `host-watch-config-check.cjs`，验证八组设置的草稿、校验、权限联动、五类通知字段、凭据不进入会话 / 审计、服务应用和新增服务器；技能重新生成 `host-watch-preview.html`，配置页面截图及 `host-watch-config-verification.json` 留存同目录。

验证：两个脚本通过 Node 语法编译；原 Chrome / Playwright 完整流程在桌面、嵌入宽度、390px、320px 与深色五种布局全部通过；新增配置流程在 1440px、390px、320px 和深色 1060px 四布局全部通过，覆盖每组设置，0 脚本错误、0 业务 / 控制请求、无横向溢出，快照约 7.2–7.4 KiB。桌面服务器接入、手机监控对象和深色服务设置截图已视觉复核。未提交、发布或部署；正式开发继续等待用户确认。

## 2026-11-21：独立运维监控交互 Demo，等待用户确认

用户要求先展示可查看服务器容器状态、支持手动重启的系统监控 Demo，确认后才开始正式开发。本轮只制作虚构数据的独立交互预览，不新增生产监控模块、宿主机探针、Docker 控制接口、业务依赖或部署配置；未连接服务器、执行真实重启、发送通知、提交或部署。保留其他会话的未提交维护记录和审计报告。

- 会话预览目录 `C:/Users/Apricity/.codex/visualizations/2026/11/17/01a1e6d4-c163-7030-a001-d1031cc20af9/` 的 `host-watch-demo.html`：新增独立运维监控界面，使用 16 个示例容器、两个示例服务器、CPU / 内存 / 磁盘 / 备份状态；支持容器搜索、状态筛选、分页、详情 / 示例日志、重启确认与备注、执行阶段、成功恢复和启动成功但健康检查失败两种结果、数据库容器名称确认、离线操作禁用、告警确认 / 维护静默及演示阈值 / 通知设置。交互状态仅在预览内保存，不发起业务或服务器控制请求；状态回显按快照去重，操作记录按 ID 合并，避免回显重复记录。
- 同目录 `host-watch-preview.html` 为技能渲染器生成的浏览器检查包装；`host-watch-check.cjs` 为本轮本地 UI 检查，使用正式 Chrome / Playwright 验证桌面、嵌入宽度、390px / 320px 手机和深色布局，以及重启成功 / 取消 / 健康失败 / 数据库确认 / 告警 / 配置 / 离线流程。截图和验证结果留在同一会话目录；不加入业务测试或正式构建。

验证：脚本通过 Node 语法编译；正式 Chrome / Playwright 在 1440px、1060px、390px、320px 与深色五种场景通过完整演示流程，0 脚本错误、0 业务 / 控制请求、无横向溢出；`host-watch-verification.json` 留存结果。桌面、深色、手机完整页面及手机重启确认已视觉复核，`git diff --check` 通过。预览运行时按需加载的许可静态图标资源与业务请求分开核验。正式开发须等待用户确认本 Demo；不将演示视作真实服务器监控或重启能力的验收。

## 2026-11-21：TestLLM 结果列表按生效检测选项显隐

用户要求 TestLLM 结果列表的推理、缓存、签名列对应后台检测勾选显隐。本轮按各分组当前生效配置展示，保留三方 → AI 平台 → 分组的继承 / 独立覆盖规则，以及后台推理检测必选的既有契约；不改执行器、历史快照、弹窗尺寸、凭据或数据结构，不部署。

- `degradation-detector/src/provider-routes.js`：只读结果接口为 TestLLM 分组增加 `test_options`，仅下发推理必选及生效缓存 / 思考签名布尔状态，不暴露上游、专用 Key 或完整管理配置；参数与计划使用同一份配置快照。
- `degradation-detector/public/provider-results.js`、`provider-results.css`：各 AI 平台表格根据筛选后分组的启用项并集渲染表头和单元格；单组未启用项显示“未启用”，全部未启用则移除整列，旧报告不影响显隐。将原混合列中的推理耗时移入推理列，签名单独受开关控制，列减少时相应收窄表格最小宽度；兼容旧接口缺少开关字段时沿用原全列展示。
- `degradation-detector/tests/provider-server.test.js`：覆盖旧类别默认、AI 平台继承、同平台独立覆盖、后台取消后仍保留旧报告、只读无写入、访问范围及敏感字段隔离。
- `degradation-detector/scripts/provider-browser-check.cjs`：四布局增加各平台独立列集、同平台混合选项 / 未启用占位、搜索与状态筛选重算、表头 / 单元格对齐，以及真实管理页取消两项后仅显示推理列的回归；保留原历史、按钮、弹窗与权限检查。
- `degradation-detector/README.md`：说明列表显隐、必选推理、分组覆盖和旧历史兼容规则，无新增环境变量或迁移。

验证：`npm run check`（82 个 JS）、标准串行完整 **242 项测试（0 失败 / 跳过，约 17 秒）**、`git diff --check` 及正式 Chrome / Playwright 的 1440px、390px、320px 与深色四布局全部通过，无脚本错误、外部请求或页面横向溢出。截图目录 `sub2api-provider-browser-muABKN`，桌面仅推理 / 混合选项、窄屏仅推理及深色混合选项已视觉复核；测试 / 浏览器日志位于本机临时目录 `sub2api-testllm-options-{tests,browser}-20261121.log`。沿用既有文件内容哈希刷新静态缓存；新增只读结果页回归使用独立浏览器上下文，避免演示登录覆盖管理页 Cookie。全部验证使用本机临时库与虚构记录，未连接生产或发起真实检测；本轮未提交 GitHub 或部署，保留其他未提交维护节及审计报告。

用户随后明确要求提交 GitHub。本次仅提交上述 6 个相关文件和本节到 `origin/main`，排除其他维护记录及未跟踪的审计报告；前述未提交说明为实现阶段状态。推送后按完整提交 SHA 核对 GitHub 自动测试、双架构构建与镜像发布，不部署服务器。

发布后本地复核：提交 `074016112f5516e0b95f18d797ef70b2f5ba399c` 已推送 `origin/main`；GitHub 工作流 `44887469341` 对应该完整 SHA，7 组测试、16 项 amd64 / arm64 构建及 8 项镜像发布共 **31 项全部成功**。GHCR 唯一标签 `degradation-detector-sha-0740161` 的索引摘要为 `sha256:180d3c0f7b59f56d2ae430456143ea4880c6eea09155bb669723b321f7d271fd`，两个 Linux 架构镜像配置的完整 revision 均与提交一致。未连接或部署服务器；本段仅作发布后的本地记录，不为纯记录再次触发镜像构建。

## 2026-11-21：抽奖次数上方增加简短说明

用户要求在“可用抽奖次数”上方增加“每累计充值 50 元获得 1 次抽奖机会，奖励即时到账”，文字右对齐。本轮仅调整活动中心展示，不改概率、充值统计、抽奖或奖励入账逻辑，保留其他未提交记录；不部署服务器。

- `activity-center/public/index.html`：在次数标签前增加指定原文，递增样式资源版本以加载新版布局。
- `activity-center/public/styles.css`：说明采用现有辅助文字颜色及 12px 字号，右对齐并允许换行；手机端说明占满整行，原统计区下移一行，避免与说明重叠。

验证：`npm run check`、相关 `git diff --check` 通过。Chrome / Playwright 在 1440px 桌面、390px 手机、320px 窄屏与深色四种布局核对原文、右对齐、说明位于次数标签和统计区上方、次数标签与数字不重叠及无页面横向溢出；无页面脚本错误，桌面 / 窄屏截图已视觉复核，截图目录为临时 `sub2api-lottery-rule-Fh97Ks`。本地隔离预览 `http://127.0.0.1:61877/?token=preview-user` 使用虚构记录，不连接生产或真实入账；本轮未提交 GitHub 或部署。

用户随后明确要求提交 GitHub。本次仅提交上述两个页面文件及本节到 `origin/main`，保留其他未提交维护记录和降智检测审计报告；前述未提交说明为实现阶段状态，不部署服务器。

## 2026-11-21：只读确认下一次隔日推送与二十日重推范围

用户询问结合服务器现有配置的下一次推送时间 / 数据范围，以及重推此前取消的二十日数据的步骤。本轮仅 SSH 只读核对策略、轻量候选 / 历史元数据与取消文件，通过只读 SQLite 连接调用既有预览逻辑计算二十日范围；未调用入队 / 重试 / 封卷 / 改价 / 配置写接口，未读取正文、发送推送或部署，已退出 SSH。

北京时间 01:30 快照：服务器仍为 `cc8e2b8`、healthy / 重启 0 / 无 OOM。策略 v11：推送和自动均开，`previous_day`、`Asia/Shanghai`，仅 S3 JSONL 启用，单卷 10,000,000,000 字节、2 MiB/s、定时间隔 0；脱敏优先可回退原文、包含传输未确认记录，成功后清理开启，S3 计费开启。归档策略 v9：7 天保留、9 个已配置模型、关闭 Kimi 扩展、排除 1 个用户；不输出排除用户 ID 或平台凭据。

自动在 v7（11 月 21 日 00:16:53.885）重新开启为隔日模式；当前自动候选 316 条，日志日期均为 11 月 21 日（发生时间 00:16:46.678–01:29:30.513），已到日期 0、未扫描到达 0、无待发 / 在传文件或任务。归档接收时间与日志发生时间有差异，不能把策略开启时刻硬当成日志发生时间下界。按当前日界，下一次已有候选可从 **11 月 22 日 00:00 后**安排，覆盖开启后进入自动范围且日志日期早于该日界的记录；十一月二十一日后续新归档继续纳入，迟到更早日期沿原规则复核。自动开启前的存量历史仍需手动安排，原已取消二十日历史不会因跨日自行重启；开始 / 完成时间受采集让行、队列、限速和网络影响。

二十日按开始 / 结束日期均为 `2026-11-20`、目标 S3、无其他筛选的只读预览：**3,574 条匹配 / 可推送、0 排除 / 不可用 / 重复，新增 3,574 项**，可在 10,000 条单批内一次安排。该范围覆盖当前二十日全部保留数据，包含原取消部分及其后当天的新增数据；原 5 份取消文件仍为 741 条、1,281,590,231 字节，上传字节 / 分片 / 上传 ID 均 0。按当前副本策略预览有 **3,142 条原文回退**（2,590 条检查未覆盖、552 条处理失败），确认推送时需核对该实际来源。用户可在“对话日志 → 推送策略 → 推送任务 → 历史批量推送”选择上述日期 / S3，清空其他筛选，预览后勾选确认并加入队列；手动历史批次随即由后台处理，无需等到二十二日，当前成功后清理及计费规则照常生效。本段只记录只读核查和操作说明，不提交 / 推送纯记录。

## 2026-11-21：再次复核按钮操作与推送并修复平台启停同步

用户要求再次检查按钮操作和推送。本轮以临时数据库 / 虚构日志 / loopback S3 与 Webhook 执行回归，服务器仅只读核对运行版本、轻量任务 / 容量凭证、日志错误计数和健康状态，不触发生产推送或改价，不部署。

- `operations-center/public/conversation-platforms-ui.js`：真实浏览器复现当前平台编辑区保持打开时，列表取消“启用”虽显示关闭，但保存读取编辑区旧值后仍启用。列表启停现在同步同一平台的编辑框，保留其他平台及所有未保存字段，不改变后端任务、已有副本、清理或计费契约。
- `operations-center/public/index.html`：递增平台脚本的静态资源版本，升级后加载本轮按钮修复。
- `operations-center/scripts/conversation-push-browser-check.cjs`：四布局增加当前编辑平台的列表停用 / 保存 / 再启用持久验证，以及关闭 / 重开保留草稿、放弃更改、添加 / 删除模型价格、移除未保存平台、任务 / 计费翻页、50 项批次取消保留正文与取消后单项重试的按钮回归；继续原实际接收、失败重试、全部平台完成后清理和自动补记验证。批次按钮验证仅在临时环境停止推送子进程后冻结队列，不触发生产操作。回归结果在本节后续补充。

新增连续按钮用例使测试在同一 IP / 一分钟内超过原有 30 次变更限流，停止补记收到 429，已通过 HTTP 响应确认；测试现在在长补记和批次按钮组之前按已有请求计数预留额度并等待窗口，不修改 / 绕过生产限流。停止补记额外断言 HTTP 200 及 cancelled 状态，避免只凭页面文字判断成功。

扩展回归另补齐计费筛选和明细切换的异步等待：原检查的“80000” / “已计费”也会匹配刷新前的总表 / 表头，窄屏出现旧行数尚未更新的测试竞争；改为等待精确模型的两行结果和送达时间列后再断言，不改变页面或后端查询逻辑。

生产北京时间 00:58–00:59：仍运行 `cc8e2b8`、healthy / 重启 0 / 无 OOM，推送与两个采集子进程正常；主站 / 运营中心健康 GET 均 200（约 1–2 ms）。9 个相关源码 / 页面文件与本地发布版逐字节一致（两份 Windows CRLF 文件按 LF 归一核对）。当前策略 v11、S3 价表 v3 已改用完整 Fable 模型名，补记任务完成 3 份 / 713,640,972 字节 / 71.316951 元；全部 13 份 / 7,812 条 / 16,260,231,601 字节已计费，合计 722.707815 元、0 待定价 / 未启用，大小 / 模型 / 平台 / 摘要核对 0 差异及重复。5 份手动取消文件保持，没有失败 / 待发 / 在传文件；隔日推送待调度 182 条、已到日期 0，符合 Asia/Shanghai 当前日期规则。近 30 分钟可用日志内无 BUSY / LOCKED / 分片 / 网络 / 后台不可用错误；不把空闲状态当成新版本生产上传验收。

最终验证：`npm run check`、推送 / 多平台 / JSONL / 续传 / 隔日调度 / 送达清理 / 后台补记完整专项 **147 项（0 失败 / 跳过，约 107 秒）**及 `git diff --check` 通过。最终 Chrome / Playwright 在 1440px、390px、320px 与深色四布局全部通过新增按钮和原推送全流程，无脚本错误、外部请求或页面横向溢出；截图 `sub2api-push-browser-Ituxy4`，320px 补记进度 / 停止按钮已视觉复核。日志为本机临时目录 `sub2api-push-buttons-recheck-tests-20261121.log`、`sub2api-push-buttons-check-20261121.log` 和 `sub2api-push-buttons-final-browser-20261121.log`。按此前 GitHub 提交授权仅发布本节、平台脚本、静态版本与浏览器用例；其他未提交维护记录和降智检测审计报告保留。本轮生产只读检查已结束并退出 SSH，新按钮修复尚未部署。

发布后本地复核：提交 `508ae721379ca6c87f569f07e16ffd920b0bafe5` 已推送 `origin/main`；GitHub 工作流 `44782083190` 的 7 组测试、16 项双架构构建与 8 项镜像发布整体成功（5 分 8 秒）。唯一标签 `operations-center-sha-508ae72` 索引摘要为 `sha256:283d4291286d30105965cea82aa63d8cd2f34db24f67e7e396c5336b70ad44f9`，Linux amd64 / arm64 镜像配置的完整 revision 均与本次提交一致。未部署服务器；此段为发布后本地记录，不再为纯记录触发镜像构建。

## 2026-11-21：只读核查 Fable 历史存储计费状态

用户要求连接服务器分析统计计费是否计算错误，以及 `claude-fable-5` / `claude-fable-5-2` 为何提示未启用计费。本轮仅通过 SSH 和运营中心容器内只读 SQLite 连接核对轻量送达 / 容量凭证、推送策略的计费字段及后台补记状态，不读取对话正文，不输出平台凭据，不调用写接口或操作真实 Bucket；未修改源码、生产定价 / 数据 / 配置，未补价、推送、重启或部署。

北京时间 00:36–00:38 核查：服务器已由用户更新到 `cc8e2b85eca165d2d72612e03a2382e7285fecf6`，运营中心 healthy / 重启 0 / 无 OOM，主站与运营中心健康 GET 均 200（约 1–3 ms）。当前策略 v9 的 S3 推送和计费均启用；计费在 v7（00:16:53）启用、价表 v2，但价目是 `fable-5` / `fable-5-2`，没有实际送达模型 `claude-fable-5` / `claude-fable-5-2` 的精确名称。00:17:36 发起的 v8 冻结价表补记已于 00:17:38 完成，扫描并补价 10 份；因上述名称不匹配保留 3 份未定价，非超过 500 条或后台卡住。页面状态取自凭证的历史 `billing_enabled`，这 3 份仍保存旧状态 false，故显示“未启用计费”，不代表当前 S3 计费开关关闭；本轮仅说明该文案含义，不改历史凭证或默认为模型建立别名。

完整成功送达为 13 份、7,812 条、16,260,231,601 字节，逐份大小 / 条数 / 模型 / 平台 / 已确认字节 / HTTP / SHA 与容量凭证核对 0 差异、0 重复。独立按 1 TB = 10^12 字节、逐文件四舍五入到微元复算，10 份已计费合计 **651.390864 元**，0 金额差异。未定价 `claude-fable-5` 为 1 份 / 3 条 / 1,178,679 字节（0.000001178679 TB），`claude-fable-5-2` 为 2 份 / 1,576 条 / 712,462,293 字节（0.000712462293 TB）。若按用户原定 60,000 / 100,000 元每 TB 配置对应精确模型名并再次显式补记，预计分别补入 0.070721 / 71.246230 元，合计增加 **71.316951 元**，总计 **722.707815 元**；此为核算预估，未执行生产补记。5 份取消文件未计入容量 / 费用，当前无推送任务。SSH 已退出。

## 2026-11-21：提交后核查推送全链路并修复其余并发竞态

用户明确要求提交 GitHub 后继续确认其他操作，尤其保证推送可靠性。先将上一节保存策略修复推送为 `846a04b3cf03b769a4e0bc4a73fb12e533bcc612`，随后审查并增加真实双连接竞争及 loopback S3 验证；手动入队、自动扫描、单条任务领取、分片回执和历史容量补录五个路径复现 WAL 读快照升级失败，分片请求已成功但本地保存失败会使文件回到等待。本轮据此修复实际问题，不仅依赖旧用例通过判断正常。

- `operations-center/src/conversation-push-store.js`：配置与手动入队共用短写事务，先取得写锁再读版本 / 预览 / 队列，单次等待 1 ms 并恢复原设置；自动扫描和领取同样使用 `IMMEDIATE`，游标、任务和租约保持原子性。保留同批次幂等、预览 HMAC、队列上限、处理 / 排除和内容版本校验。
- `src/services/conversation-push-service.js`、`src/app.js`、`scripts/conversation-multi-push-preview.cjs`：保存与手动入队共用有界异步锁重试，HTTP 和演示等待实际结果后继续；入队持续繁忙返回明确的 `CONVERSATION_PUSH_QUEUE_BUSY` / 503，不阻塞主事件循环，不自动重新生成批次 ID 或越过预览检查。只有提交后才通知工作进程，其他操作和资金契约保持。
- `src/conversation-jsonl-store.js`：初始化在读取旧结构前获取写锁；保存已确认分片改为 `IMMEDIATE`，上传租约、ID、顺序、ETag / SHA-256 与累计字节仍同事务提交。没有重建对象 key、清空已有上传或改变源正文。
- `src/conversation-storage-billing-store.js`：历史可信容量回填在读取价格版本前获取写锁，保持有限 16 项及防重、历史不猜单价的原规则；没有待补项时立即返回，不空抢写锁，报表保持只读快照。
- `tests/conversation-push.test.js`、`tests/conversation-jsonl-resume.test.js`：新增上述竞争、初始化、手动批次忙锁异步等待 / 防重，以及真实分片上传时保存配置后保留原上传 ID / 已确认首片不重传、字节 / 摘要一致并仅记一份费用凭证；HTTP 检查完整 202 批次回包，原鉴权 / CSRF 和合成诊断数据回归保留。验证空回填在另一连接持写锁时也可立即返回。

验证：`npm run check`、标准串行完整 **773 项测试（0 失败 / 跳过，约 291 秒）**和 `git diff --check` 通过。正式 Chrome / Playwright 在 1440px、390px、320px 与深色四布局全部通过多 S3 / Webhook 实际接收、失败副本 / 重试 / 全部送达后清理、独立定价 / 历史费用保持、自动补记 / 停止 / 页面离开后继续、调度 / 续传、权限 / 草稿和退出；无脚本错误、外部请求或页面横向溢出，截图目录 `sub2api-push-browser-7Wgxtl`，桌面送达 / 清理和窄屏上传状态已视觉复核。语法、全量、浏览器日志为本机临时目录 `sub2api-push-audit-{check,tests,browser}-20261121.log`。测试均使用临时库、虚构数据和 loopback；未放宽内容、内存、采集优先、成功回执或计费校验。

生产北京时间 11 月 21 日 00:12 的只读快照及随后健康复核：运营中心仍为 `79c7eca`、healthy / 重启 0 / 无 OOM，主站和运营中心健康 GET 均 200（约 1–3 ms）。S3 共 13 个已送达文件、7,812 条、16,260,231,601 字节，每份已确认字节等于文件大小、HTTP 200 且保存摘要；13 份容量凭证合计和逐份 SHA / 字节全部吻合，尚未定价。另有 5 个已取消文件保持，没有待发 / 在传 / 失败文件；自动推送关闭、送达后清理开启，已按原规则清理 7,812 条。近 20 分钟无新推送异常日志。未改生产数据 / 配置、重启 / 部署、发送真实 Bucket 诊断或下载正文，SSH 已退出；此为持久回执核查，不冒充新版本实际生产投递验收。

本轮继续按用户授权提交相关修复 / 测试及本节，不纳入此前无关部署维护记录和降智检测审计报告。GitHub 构建 / 镜像发布按最终完整 SHA 核对，生产升级仍须明确请求。

发布后本地复核：最终提交 `cc8e2b85eca165d2d72612e03a2382e7285fecf6` 已推送 `origin/main`；GitHub 工作流 `44773157907` 整体成功，完成自动测试、amd64 / arm64 构建及镜像发布。GHCR 唯一标签 `operations-center-sha-cc8e2b8` 的索引摘要为 `sha256:0a9f398bdf23b20fe73a5962972235964c7279dbcbc80f634da4e86c9ae3b1e4`，两个 Linux 架构镜像配置中的完整 revision 均与该提交一致。未更新服务器；此段仅作为发布后本地维护记录，不再为纯记录单独触发镜像构建。

## 2026-11-21：排查并修复保存推送策略的并发写锁冲突

用户反馈自行升级后保存推送策略提示服务不可用，要求连接服务器排查。生产仅只读核对：运营中心实际镜像 revision 为 `79c7ecaf28358c42846f4c2c8a3ef038d29583be`，容器 healthy、无 OOM 或重启，数据磁盘剩余约 79 GiB；日志在 UTC 15:49:52 / 15:49:55 两次记录 `ConversationPushStore.configure` 插入策略时 `SQLITE_BUSY: database is locked`。当前策略仍 revision 6，自动推送关闭，自动补计费任务不存在。未修改生产策略 / 数据 / 配置、发送诊断推送或重启 / 部署，SSH 已退出；不读取或输出对话正文及平台凭据。

- `operations-center/src/conversation-push-store.js`：策略保存从延迟事务改为 `IMMEDIATE`，在读取版本前取得写锁，避免 WAL 读快照升级失败；单次锁等待降为 1 ms，成功 / 异常均恢复原连接设置。保留版本 CAS、加密、平台未完成任务保护和自动游标语义。
- `src/services/conversation-push-service.js`、`src/app.js`：保存策略异步等待短暂写锁，最多约 1.5 秒、重试间隔 50 ms；只重试 SQLite BUSY / LOCKED，版本冲突及参数错误直接返回，持续繁忙返回明确的 `CONVERSATION_PUSH_POLICY_BUSY` / 503。只有成功提交才通知推送工作进程；HTTP 等待 Promise，不把未完成任务返回为空对象，等待期间释放事件循环。不调整后台补计费、上传、清理或主站资金契约。
- `scripts/conversation-multi-push-preview.cjs`：演示初始化等待异步保存完成后再安排虚构推送。
- `tests/conversation-push.test.js`：增加真实双连接写入竞争、保存期间版本更新胜出 / 仅提交后通知、持续繁忙不改配置 / 定时器可运行，以及鉴权 HTTP 保存等待时 healthz 正常 / 解锁后返回完整新版本 / 不泄露凭据验证。旧代码在新竞争用例稳定复现 `SQLITE_BUSY_SNAPSHOT`。所有写入验证仅针对本机临时数据库和虚构数据。

验证：4 项并发 / HTTP 定向测试、`npm run check`、标准串行完整 **765 项测试（0 失败 / 跳过，约 265 秒）**及 `git diff --check` 通过，覆盖原多平台投递、JSONL 续传、送达后清理、存储费用防重和自动补记恢复。无前端布局或数据库结构变更。语法与全量日志位于本机临时目录的 `sub2api-push-policy-lock-check-20261120.log` 和 `sub2api-push-policy-lock-tests-20261121.log`；本地测试不等同生产保存验收。

用户随后明确要求提交 GitHub，并在提交后全面核查其他操作及推送可靠性。本次仅提交本节和对应五个运营中心源码 / 演示 / 测试文件，核对该完整 SHA 的自动测试、双架构构建与镜像发布；此前无关维护记录及降智检测审计报告继续保留本地。提交后结合代码、隔离接收器和生产只读状态继续核查，发现问题继续修正和验证；生产部署仍遵循 `AGENTS.md` 的明确用户授权要求，不将源码发布当作生产验收。

## 2026-11-20：未计费存储凭证自动分批补记

用户随后明确要求提交 GitHub。本次仅提交本节及下节多平台推送 / 存储计费对应的运营中心源码、配置、测试、页面和文档到 `origin/main`，并核对该提交的自动测试、双架构构建与镜像发布；保留此前无关部署记录和降智检测只读审计节 / 报告。以下未提交说明是功能实现阶段的状态，源码发布结果以本次最终回复为准；不连接或部署服务器。

用户要求把原每次 500 项的手动补价改成一次提交后自动补完，并优先保证日常使用。本轮仅修改运营中心，继续保留前轮多平台 / 计费实现和无关本地改动；不连接生产、不提交 / 推送、不部署，不涉及主站余额或用户用量扣费。

- 新增 `operations-center/src/conversation-storage-pricing-store.js`，更新 `src/conversation-storage-billing-store.js`、`conversation-push-store.js`：以单行持久任务冻结筛选 / 单价 / 价格版本 / 历史边界，先有界核对历史可信 JSONL 容量，再自动补价；跳过未启用计费 / 缺价模型，已计费记录不可重算。同筛选重提复用活动任务，不同筛选返回冲突；支持停止、重启继续及停止后只补剩余。价格、费用、游标和节流时间同事务，竞争进程不能重复计费或加速执行。查询沿用部分平台 / 模型索引及 rowid 游标，日期在有界批内筛选，不做全量 COUNT / OFFSET / 剩余记录排序；价表解码在写锁前完成并缓存，不读正文或重新发送。
- `src/services/conversation-push-service.js`、`conversation-push-worker.js`、`conversation-push-supervisor.js`：复用原低优先级推送子进程，每批最多检查 100 条、循环预算约 8 ms、至少间隔 1 秒，写锁等待 1 ms、忙时退让；批内继续核对采集优先。采集、交互读取、导出、修复及当前上传优先，补记与本地送达清理交替，避免长期阻塞清理。补记不在 HTTP 请求里执行，页面关闭不停止任务；返回暂停原因 / 工作进程状态，保留原上传和自动重启机制。单次磁盘操作 / 提交不受循环预算硬限制，共享 CPU / IO 不能承诺严格零影响。
- `src/app.js`：提交接口改为 `202 {job}`，增加管理员轻量进度查询和按任务 ID 停止接口；所有写入仍受 CSRF / 限流保护，忙锁快速 503，不等待历史补记完成。未增加外部计费写入或余额修改。
- `public/conversation-push-ui.js`、`conversation-logs.css`、`index.html`：改为一次自动补记当前筛选全部记录，显示任务范围、提交时单价、已补记条数 / 容量 / 金额、等待原因和停止操作；保留未保存定价保护。运行中每 5 秒只查单条任务进度，汇总最多 30 秒刷新，完成后立即刷新；离开 / 重新进入可继续查询，停止保留已完成费用。更新静态资源版本，适配桌面 / 手机 / 深色。
- 新增 `tests/conversation-storage-pricing.test.js`，更新 `tests/conversation-multi-push.test.js`、`scripts/conversation-push-browser-check.cjs`、`package.json`：覆盖超过 500 项自动完成、缺价不阻塞、价表 / 日期 / 容量边界快照、索引计划、写锁快速退让 / PRAGMA 恢复、采集与推送让行、清理交替、停止与陈旧 ID、事务回滚、SQLite 重开和真实子进程退出后自动恢复；浏览器增加进度 / 停止 / 离开页面后补完以及原多平台回归。`README.md`、`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md` 同步行为、权限、恢复和性能边界，无新增依赖或生产配置。

追加性能复核：补记批次内关闭自动 WAL 检查点后，若任务期间没有其他写入，WAL 可能持续增长。因此在批次事务结束、空闲准入仍有效时，每 5 秒及任务完成尝试非阻塞 `PASSIVE` 检查点，允许复用已提交页面；不等待长期读事务退出。新增 5,000 项任务的 WAL 复用与持有旧读快照时继续补记验证。首次浏览器回归在旧推送阶段遇到本机 `NETWORK_FAILED`，原 20 秒等待早于既有 30 秒退避；仅将推送状态等待窗口调至 70 秒以覆盖已有重试，重跑四布局通过，不修改生产传输策略。

验证：`npm run check`、标准串行全量 **761 项测试（0 失败 / 跳过，约 386 秒）**通过；最终 WAL 补强后，多平台 / 计费 / 续传 / 清理 **58 项定向回归（0 失败 / 跳过，约 96 秒）**全部通过，包含新增 WAL 复用与旧读快照用例。正式 Chrome / Playwright 在 1440px、390px、320px 及深色四布局通过原推送流程和本次自动分批、进度、停止、重新提交、离开后继续与权限 / 草稿回归；无页面脚本错误、外部请求或横向溢出。手机和 320px 补记进度截图已视觉复核，截图目录 `sub2api-push-browser-gCOwhn`。`git diff --check` 通过。全部使用临时数据库、虚构内容与本机接收器，不将本地验证等同生产实测。

最新隔离预览为 `http://127.0.0.1:20024/preview`（进程 51448，后台已加载最终代码），仅监听本机，healthz 200、推送后台就绪，9 份实际本机成功送达的示例费用凭证；原 20023 预览保留。语法、全量及最终定向日志位于本机临时目录的 `sub2api-storage-pricing-{check,tests,final-tests}-20261120.log`。未提交 / 推送 GitHub，未连接 / 部署服务器，保留全部无关改动。

GitHub 发布复核：按用户后续明确授权，提交 `79c7ecaf28358c42846f4c2c8a3ef038d29583be` 已推送 `origin/main`，共 25 个相关文件。工作流 `44760962433` 对应该完整 SHA，7 组自动测试、16 项 amd64 / arm64 构建及 8 项多架构镜像发布共 **31 项全部成功**。未连接或部署服务器；此前部署记录和降智检测审计节 / 报告保持未提交。本段为发布后本地维护记录，不再单独触发镜像构建。

## 2026-11-20：多平台对话推送与按模型存储计费

用户已确认独立交互 Demo 并要求开始正式开发。本轮仅修改运营中心，保留原 S3 / Webhook 标识、旧 JSONL 文件 key / 上传 ID / 已确认分片及无关未提交记录。增加可独立配置的推送平台、各平台模型单价、成功送达后的容量计费与列表合计；人民币、1 TB = 10^12 字节，重试幂等，历史已计费单价固定。只有全部选定目标确认送达后才允许清理；费用凭证独立于正文保留。不直接扣减余额，不提交主站用户扣费，不连接生产或自动部署。

- `operations-center/src/services/conversation-push-policy.js`、`src/conversation-push-store.js`：兼容原两个目标，最多增加 18 个有稳定 ID 的 S3 / Webhook 平台，凭据独立加密 / 留空保留 / 显式清除，不回显。自动向启用平台扇出，手动可选多个；停用只阻止后续入队，已有任务继续等待完成，未成功的平台不可删除。模型精确匹配、每平台最多 200 项非负人民币 / TB 单价、4 位小数，服务端递增价格版本；改名或改价不改变投递身份，旧客户端省略附加平台不会删除现有配置。
- `src/conversation-jsonl-store.js`、`services/conversation-jsonl-service.js`、`conversation-push-transport.js`、`conversation-push-service.js`、`conversation-push-supervisor.js`：文件按平台独立分组 / 上传 / 重试，增加默认 `s3` 的兼容字段，迁移开放卷唯一索引；相同存储地址仍保留不同平台的任务和文件，不改变原对象 key、格式、副本或已确认分片。传输返回真实序列化长度 / SHA-256，连接测试继续只发送虚构诊断且不计费。保留串行、低优先级与采集让行，隔日日界继续统一使用原 S3 的时区，平台时区独立决定文件分组。
- 新增 `src/conversation-storage-billing-store.js`：在原 SQLite 内保存无正文 / 凭据、独立于正文外键的费用凭证；仅完整成功 2xx / Complete 和精确已确认长度入账，状态与记账同事务，稳定 ID 防重。整数计算到微元并按文件四舍五入，容量精确显示到 12 位 TB 小数；成功时冻结单价和版本，后续改价不重算。旧成功 JSONL 每轮最多 16 份补入可信容量，不猜历史单价；显式按当前配置 / 筛选每次最多 500 项补价，不可定价记录不阻挡后续匹配。模型汇总最多 1,000 行、明细 20 行分页，事务快照内提供准确总计及独立平台总计，截断展示不截断合计。
- `src/conversation-push-cleanup-store.js`：所有已安排平台任务均须完整成功，手动批次等待整批成功，再逐条核对当前内容后清理；停用不会绕过，移除已成功平台不遗留永久等待。保留原 S3 / Webhook 当前启用目标复核、读取租约、短事务及渐进空间回收；为批次未完成判断增加部分索引，避免已完成大批反复扫描。正文及临时回执淘汰不删除费用凭证。
- `src/app.js`：新增管理员存储计费查询与 CSRF / 限流保护的补价接口；只有推送策略 PUT 在鉴权后采用 4 MiB JSON 上限以容纳多平台价表，其他既有默认限制保留。未新增主站扣费、余额修改或外部计费写入。
- 新增 `public/conversation-platforms-ui.js`，更新 `public/conversation-push-ui.js`、`conversation-logs.css`、`index.html`：正式页面拆分推送平台 / 推送任务 / 存储计费；支持新增 / 编辑 / 停用 / 测试 / 删除平台、自定义模型价格、平台金额、汇总 / 明细 / 筛选 / 分页和补价。保留历史预览确认、JSONL 进度、内存 / 采集暂停、重试及清理统计。编辑器切换和后台刷新保留未保存凭据 / 清除选择，离开即清空；未保存定价时禁止补价，所有用户字段转义，静态版本更新。
- 新增 `tests/conversation-multi-push.test.js`（12 项），更新 `scripts/conversation-push-browser-check.cjs`，新增 `scripts/conversation-multi-push-preview.cjs`，并更新 `package.json` 检查 / 预览脚本。覆盖独立真实 loopback S3 / Webhook、同地址隔离与重开、Complete 失败、分片续传、防重计费、停用 / 删除门禁、整批清理、费用保留、精确金额 / 零价 / 缺价 / 补价、价格快照、分页与管理员 / 采集 Token / CSRF / 大价表限制；浏览器保留旧流程并覆盖多平台和费用操作。`README.md`、`docs/conversation-jsonl-push.md`、`docs/conversation-logs.md` 同步入口、计量口径、兼容、历史补价和恢复边界；无需新增依赖、主站配置或部署环境变量。

验证：`npm run check`、标准串行完整 **750 项测试（0 失败 / 跳过，约 429 秒）**通过；最终容量精度与已完成平台移除补充后，12 项新功能测试、26 项多平台 / 清理定向回归通过。最终正式 Chrome / Playwright 在 1440px、390px、320px 和深色四布局验证新旧推送、失败重试 / 清理、价格与凭证、权限 / 草稿 / 退出及未保存定价时禁止补价，全部通过，无脚本错误、外部请求或页面横向溢出；小屏表格使用内部横向滚动。截图位于本机临时目录 `sub2api-push-browser-L0C2KB`，桌面及 320px 的 TB 精度、分段切换和计费列表已视觉复核，`git diff --check` 通过。仅使用虚构内容与 loopback，不将本地通过等同生产存储实测。

已启动正式页面的隔离本地预览 `http://127.0.0.1:20023/preview`（进程 56676），仅监听本机，healthz 200；两套本地 S3 与一个 Webhook 已产生 9 份实际成功送达的示例计费凭证，自动推送和送达后清理默认关闭。未提交 / 推送 GitHub，未连接 / 部署服务器，保留此前无关维护记录与降智检测审计报告。

## 2026-11-20：优化推送内存判断并恢复十九日续传

用户明确要求连接服务器优化内存、恢复 19 日推送，必要时继续优化代码。本轮仅修改运营中心及相关测试 / 说明，保留此前未提交的部署复核、降智检测只读审计节与报告，不改主站。生产只恢复 2026-11-19 的原任务；2026-11-20 保持取消 / 未安排，自动推送保持关闭，不改变目标、副本、限速、配额或确认送达后清理开关。

- `operations-center/src/services/conversation-memory.js`、`conversation-push-worker.js`：仅独立推送进程在原半数干净非活跃缓存之外，计入四分之一干净活跃文件缓存；排除共享 / 脏页 / 回写，合计不超过真实干净文件缓存，不计匿名内存，继续受宿主可用量、容器上限、32 MiB 预留及独立 V8 堆约束。其他采集、脱敏、读取与导出保留原保守判断，不提高 4 GiB 容器或 2 GiB 推送堆，不全机清缓存。
- `src/conversation-push-store.js`、`services/conversation-envelope.js`：直出解压复用推送当前准入预算，避免第二次使用不匹配的缓存估算；解压超限仍明确重试，绝不截断或改变在途文件的输出表示，v1–v4 格式保持。
- `services/conversation-jsonl-flow.js`、`src/conversation-jsonl-store.js`：单条临时内存不足先在原上传内等待最多 30 秒，指数延长检查间隔，等待中持续核对租约 / 取消、采集优先及成员有效性；不读取下一条、不跳行，不立即重新读取已发送前缀。持续不足沿原 pending / buffered 退避，保留上传 ID、分片 / 摘要和网络次数。重新 claim 时同步清除文件与成员的上次错误，避免已恢复仍显示旧内存 / 网络失败。
- `public/conversation-push-ui.js`、`public/index.html`：新增当前内存等待说明及静态版本。`tests/conversation-compatibility.test.js`、`conversation-envelope.test.js`、`conversation-jsonl-resume.test.js` 增加推送专用缓存预算、宿主 / 堆 / 脏页保护、解压预算、原位置等待 / 原字节 / 已确认分片不重传、有界等待 / 取消 / 非内存错误、重试清除旧错误与进度保持验证。`scripts/conversation-push-browser-check.cjs` 增加四布局内存等待状态与原进度保持检查；`docs/conversation-jsonl-push.md` 同步限制及恢复行为。
- 发布前追加检查：`src/conversation-jsonl-store.js` 的整卷有效性校验改用同事务维护的完整轻量元数据索引，避免为读取正文后的指纹 / 状态反复遍历大 BLOB 溢出页。旧历史索引未准备时保持原源表校验，不取消原文件；副本存在性按索引 0/1 解释，保留版本、完整性、排除、处理 / 回退和指纹门禁。`tests/conversation-jsonl-resume.test.js` 增加完整校验不访问正文表、索引未完备安全回退及正文删除检测，沿用原内容变更 / 排除 / 续传回归；`docs/conversation-jsonl-push.md` 同步范围。
  追加验证：`npm run check:conversation-jsonl` 与 JSONL / 断点续传 / 送达后清理 **68 项定向测试全部通过（0 失败 / 跳过，约 68 秒）**。首次新用例误用列表摘要缺少 target_hash，已改用完整文件状态后重跑全部定向测试通过；最终源码的全量测试继续由该追加提交的 GitHub 工作流验证，前述四布局未改动。

生产先在受限数据目录 `push-recovery-20261120T0904Z/state.json` 保存十九日文件、分片和轻量任务状态，不读取 / 输出正文或 S3 凭据；调用现有文件重试契约恢复 gpt-6.2-sol 的网络失败，保留 214 个已确认分片和 1,795,162,112 字节，未重新预览或创建批次。其余十九日文件沿原队列继续。原运行代码备份到 `/root/sub2api-push-memory-20261120T0910Z/base/`，本地增量补丁在原镜像文件上应用与语法检查通过；容器 rootfs 为只读，尝试复制候选到 `/tmp` 被 Docker 拒绝，未替换任何运行源码或重启进程，因此改为发布镜像并仅重建运营中心，不采用宿主挂载绕过。保留数据卷 / 密钥 / 原上传进度，重启期间接收与页面有短暂窗口；主站不重启。

验证：59 项定向测试、`npm run check`、标准串行完整 **738 项测试（0 失败 / 跳过，约 316 秒）**及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过。包含原 v1–v4 字节 / 分片续传、内存恢复与取消、并发采集、历史清理和调度回归；无页面脚本错误、外部请求或溢出。截图 `sub2api-push-browser-j1zckE`，窄屏内存等待页已视觉复核；全量及浏览器日志在本机临时目录 `sub2api-push-memory-{tests,ui}-20261120.log`。仅使用虚构数据与 loopback，不将测试通过或分片增长等同生产整卷送达。本轮沿用既有 GitHub 发布授权仅提交本节对应运营中心改动并核对构建，未提交的其他维护节 / 报告保留；实际部署与恢复结果按后续记录补充。

生产复核（北京时间 17:35–17:38，本地部署记录）：最终提交 `cf19637284f118d2d2b77abe901ec1a9de26624a`（含 `e8f9666` 的内存 / 等待修复）已推送 `origin/main`；GitHub 工作流 `44711064967` 的完整自动测试、双架构构建和镜像发布共 31 项全部通过。先拉取唯一 SHA 标签、核对镜像完整 revision，并在只读 / 无网络 / 128 MiB 临时容器验证原生 SQLite 及推送模块；仅重建运营中心，最终容器 `5d53f2ffd4b5`，4 GiB / 1 核，推送子进程仍 `--max-old-space-size=2048 --expose-gc`，原文 / 脱敏接收进程配额不变。原运营中心镜像另保留 `sub2api-operations-center:before-memory-20261120` 回滚标签，Compose / 插值配置与私有备份逐字节一致。

部署前另存 `push-recovery-20261120T0904Z/before-deploy-final.json`。部署后逐一核对 727 个未完成文件的已确认分片 ETag / 字节 / 摘要、旧上传 ID，以及所有十九日文件的 key / 总字节 / 条数 / 日期 / 模型 / 格式版本，均保持，进度不回退；采集与推送策略的加密版本 / 内容也逐字节保持。17:38:54 gpt-6.2-sol 从原 214 分片增长到 234 分片，累计 1,962,934,272 字节，新增 160 MiB，当前错误为空；gpt-6.1-sol 保留 513 分片 / 4,303,355,904 字节等待，原 ABORTED 来自本次正常停止；Fable 的旧内存提示保留在等待文件上，轮到 claim 时清除。十九日为 1 个上传中、5 个等待、1 个已送达，无 failed；二十日未完成文件为 0。策略仍 revision 6、enabled=true、automatic=false、deleteAfterPush=true、10,000,000,000 字节滚动和 2 MiB/s，不重建批次或发送诊断数据，不将续传等同整卷完成。

主站容器 ID `271ca9514388`、启动时间和重启次数均保持；主站 / 运营中心 healthy，健康 GET 均 200。新运营中心重启次数 0，OOM / OOM kill / cgroup max 事件均 0；观察时推送进程 RSS 约 190 MiB、峰值约 375 MiB，不将文件缓存等同堆泄漏，也不承诺共享 IO / CPU 严格零影响。SSH 已退出；本段部署记录保留本地，未为纯记录再次触发镜像发布。

## 2026-11-20：停止当日待发任务并发布隔日推送配置

用户本轮明确要求连接服务器检查正在推送任务，只保留 19 日继续推送，20 日留待自行升级后于次日触发，并提交最新源码到 GitHub。本轮未部署镜像、修改主站、重启容器或调整推送目标 / 自动开关 / 配额 / 保留期 / 送达后清理策略；此前功能实现时的“未连接 / 未提交”描述为上轮状态。

北京时间 16:33–16:41 按日志发生日期只读核对：生产仍运行 `18aab6c`；策略 revision 6 的自动推送已经关闭、送达后清理已经开启，均由现场既有配置决定。本轮保持原值。20 日 5 个卷仅汇总了 741 条，另有 1 条待入卷，上传字节 / 分片 / UploadId / 送达凭证均为 0；19 日 7 个卷共 5,695 条，其中 433 条已送达，余 6 个卷继续原队列 / 续传。18 日既已确认送达的文件和凭证不操作。

先将 20 日涉及的文件、742 个从未尝试的任务和轻量成员索引备份到服务器受限目录 `/root/sub2api-push-day-hold-20261120T0837Z/`，不备份 / 读取正文，不输出 S3 凭据。校验策略版本、日期成员和零上传状态后，短事务取消该日 5 个卷和 742 个任务；随后按每轮最多 100 条移除这些从未上传的任务 / 成员引用，保留已取消文件记录，避免次日历史预览被旧取消任务的 ID 去重拦住。不触碰正式已送达任务或原始 / 脱敏正文；742 条对应归档逐条确认仍存在，结束时 20 日归档总数 1,170，未完成文件只剩 19 日。

19 日文件 ID、key、卷字节 / 条数和已有分片保持；检查期间 gpt-6.1-sol 已确认分片从 64 增至 120，约 960 MiB，另有后台内存暂缓的卷仍沿原退避和进度恢复，未擅自重建批次。主站与运营中心 health 均 200、容器 healthy，ID / 启动时间 / 重启次数与操作前一致，SSH 已退出。

发布沿用上节完成的隔日功能、12 项调度测试、全量 732 项测试及四布局浏览器验证，不因纯运维任务再次改动源码。仅提交该功能及本节台账；此前未提交的部署复核段、降智检测只读审计节与报告继续保留本地。提交 / 发布结果按本轮完整 SHA 核验，不部署服务器。自行更新后明天须用“历史批量推送”将开始 / 结束日期均设为 `2026-11-20` 再预览安排；自动推送开启前的历史仍需此显式步骤，随后可开启“推送前一天”管理后续新归档。

## 2026-11-20：自动推送可选择实时或前一天

用户要求评估按日推送并在自动推送开启后增加方式选择。日归档适合次日汇总，减少提前封卷，但需留足一天加上传 / 重试的容量与保留时间。本轮仅修改运营中心，保留既有未提交的部署复核台账、降智检测只读审计节和报告；不连接服务器、不修改生产配置、不操作真实 Bucket 或历史数据，不自动部署。

- `operations-center/src/services/conversation-push-policy.js`：新增 `automaticMode=realtime|previous_day`，旧策略默认实时，旧客户端省略字段保留当前选择，非法显式值拒绝；不将方式纳入目标身份或任务 ID，不改凭据与实际副本。
- `src/conversation-push-store.js`：复用现有 JSONL 归档时区，按日历零点计算可自动推送的日期，包含迟到更早日期；当天记录只持久保存轻量引用，不读取 / 缓存正文。每轮最多核对 50 条，保留原游标、队列容量、索引准备、处理等待、排除 / 完整性 / 原文回退和送达去重；等待引用跨重启与暂停保留，记录删除 / 到期自动移除。自动范围仍是开启后新归档，关闭期间记录和既有全库历史不自动补发。
- `src/conversation-jsonl-store.js`：隔日自然封卷等待已到日期的待调度积压，避免 50 条扫描批次提前切成小文件；手动历史 / 强制上传、定时、到期保护和 10 GB 滚动规则保留。切换方式沿用原文件 key、成员、上传 ID 和分片进度；保存策略仍可能触发既有中止 / 续传保护，不声称在途网络完全不中断。
- `src/services/conversation-push-service.js`：推送状态返回方式、时区、待自动核对和已到日期数量，仅读轻量索引；不把这些字段加入外发 Request / Response JSON。
- `public/conversation-push-ui.js`、`public/index.html`：开启自动推送后显示两种方式；保存、刷新、轮询保留已选值，关闭时保留选择。显示已保存日界与轻量等待统计；更新静态版本。
- 新增 `tests/conversation-push-schedule.test.js` 并加入 `package.json` 语法检查：覆盖兼容 / 参数校验、UTC / 北京 / 夏令时日界、迟到日志、重启与不读正文、切换去重、手动当日推送、停开 / 关闭期间忽略、容量满后恢复、处理 / 索引 / 排除 / 回退复核、无外键连接删除与到期，以及多轮 126 条真实 loopback JSONL 同卷 / 模型路径 / 正文字节、手动 JSONL 不被自动处理等待阻挡。
- `scripts/conversation-push-browser-check.cjs`：四布局核对默认实时、开关联动、隔日保存 / 刷新持久化、禁用时值保留、等待统计和轮询不覆盖草稿；保留原推送、清理、权限、无真实外网等回归。`README.md`、`docs/conversation-jsonl-push.md`、`docs/conversation-logs.md` 同步配置、自动历史范围、跨日 / 迟到、容量与恢复边界。无需新依赖、环境变量、主站代码或配额变更。

验证：初次 108 项推送 / JSONL / 续传 / 清理定向测试全通过，补充手动隔日兼容后 12 项调度测试全通过；`npm run check`、完整运营中心 **732 项测试（0 失败 / 跳过，约 361 秒）**及最终 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过。浏览器无脚本错误、外部请求或横向溢出，保留原推送 / 清理回归；截图 `sub2api-push-browser-oSYEsw`，桌面和 320px 隔日配置 / 等待统计已视觉复核。日志在本机临时目录 `sub2api-push-schedule-{check,tests,ui}-20261120.log`；`git diff --check` 通过。所有测试使用虚构数据或 loopback，不代表生产链路实测。

本地正式页面虚构数据预览为 `http://127.0.0.1:20022/preview`，仅监听 loopback，healthz 200，默认真实推送关闭。源码尚未提交 / 推送 GitHub，服务器未连接 / 更新，生产的推送方式、容量、保留期及送达后清理开关均未改动。

## 2026-11-20：扩容推送堆与运营中心容器并保留分片恢复

用户明确要求将推送堆上限调整为 2 GiB、运营中心容器限额调整为 4 GiB，并恢复当前内存不足的上传。本轮仅改运营中心及对应部署配置；保留此前未提交的降智检测只读审计节与报告。

- `operations-center/src/services/conversation-push-supervisor.js`：推送子进程 old-space 默认由 256 调整为 2048 MiB，支持独立的 `OPERATIONS_CENTER_PUSH_HEAP_MIB`（128–8192 整数，非法 / 未配置回退 2048），不向其他进程传播 Node 参数；原串行、低优先级、采集让行、堆 / 物理内存准入、8 MiB 分片、限速及持久化恢复逻辑保持。
- `operations-center/compose.yaml`、`.env.example`：容器内存默认改为 4g，增加推送堆环境变量示例；CPU 仍 1 核。`README.md`、`docs/conversation-jsonl-push.md` 同步配额、在线扩容 / 镜像生效边界、已有 failed 任务不自动重放、续传前缀校验、共享资源与重启采集窗口。
- `operations-center/tests/conversation-jsonl.test.js`：原三种推送的 20.1 MiB 正文 / 256 MiB 堆回归显式指定低配限制，保留字节一致验证；真实推送子进程及崩溃重建验证默认 2048 MiB 参数。继续使用原分片重开 / 内存恢复测试核对任务不丢、已确认分片不重复发送。

验证：`npm run check`、97 项推送 / JSONL / 分片重开 / 内存恢复 / 清理定向测试全部通过，0 失败 / 跳过。均为虚构正文及 loopback S3 接收器，不主动请求生产 Bucket。

生产已先备份 `/root/sub2api-extra/compose.services.env` 与原容器元数据到受限的 `/root/sub2api-ops-memory-20261120T0628Z/`，将该插值文件的内存改为 4g，并通过 `docker update --memory 4g --memory-swap 8g` 在线生效；容器 ID / 启动时间不变，healthz 200。宿主无 Swap，8g 不构成实际 Swap 后备。沿用本会话 GitHub 发布授权，仅提交本节源码 / 配置 / 测试 / 说明，自动构建通过后按本轮部署授权只更新运营中心，保留其他服务与未提交审计；生产续传结果以本轮最终回复为准。不修改主站、S3 策略、原批次、数据卷或归档正文。

部署复核：源码 `18aab6c` 已发布，GitHub 工作流 `44688621146` 的 31 项回归 / 双架构构建 / 发布任务全部成功；服务器仅更新运营中心为该完整 SHA。首次使用临时镜像变量时，现场 Compose 子项目仍选本机旧 latest，已查出并拉取 / 核对新版 latest 后再次仅重建运营中心；最终实际子进程为 `--max-old-space-size=2048`，容器 4 GiB / CPU 1 核，归档进程仍 256 MiB。主站容器 ID、启动时间及重启次数均与部署前一致，主站 `127.0.0.1:9000/health` 与运营中心 healthz 均 200，运营中心 healthy、无 OOM / 自动重启。只读快照核对原六个文件的标识 / key / 总字节 / 格式不变，未完成文件原上传 ID、已确认分片摘要与前缀均保留；Fable 452 条对应的 205,482,776 字节文件已自动续传并确认完成，原内存提示清除；14:45 再查 gpt-6.1-sol 已从原 496 MiB / 62 分片增长到 600 MiB / 75 分片，其他文件继续按原 2 MiB/s 队列恢复，无需重新预览或重复建批。实时送达由原自动队列执行，未另发连接诊断或更改外部 Bucket。完整大文件尚在发送，不将进度增长等同全部送达；本段为部署后本地维护记录。

## 2026-11-20：修复对话历史推送预览同步读盘阻塞

用户随后明确要求提交 GitHub。本次仅提交本节对应的运营中心源码、测试、浏览器验证、文档与台账到 `origin/main`，并核对该提交的自动测试、双架构构建和镜像发布；此前未提交的降智检测只读审计节及报告保留本地。发布结果以本次完整 SHA 的工作流为准，不更新服务器。

用户要求连接服务器排查推送策略 `Failed to fetch` 及历史“预览批次”无反应。生产仅只读：确认运营中心主 HTTP 进程同步读取约 31 GiB 归档库时健康接口超时、主站健康正常，10,445 条历史超过单批 10,000 限制，推送任务 / 批次 / JSONL 文件均为 0；10:55 自行恢复 healthy、无重启 / OOM。未读取正文、输出凭据、测试真实 S3、修改配置 / 历史、重启或部署；证据和局限记录于新增 `operations-center/docs/conversation-push-diagnostics-20261120.md`。

- `operations-center/src/conversation-push-store.js`、`src/conversation-push-cleanup-store.js`：历史预览 / 入队、自动扫描、逐条任务校验和推送列表改查轻量索引；超限及时报错，索引未就绪明确 409，准备期暂停自动游标 / 已有任务且不隐藏任务，不改变版本、预览 HMAC、投递 ID、去重、脱敏回退、实际正文及送达后清理契约。
- `src/services/conversation-metadata.js`、`conversation-read-worker.js`：轻量表增补 fingerprint 及待补部分索引；结构迁移不读取旧 BLOB，原触发器维护新数据。原独立读取进程按每轮最多 32 条 / 50ms 的循环预算分步补齐旧指纹，沿用每秒调度、采集 / 交互优先、超时 / 抢占；源读取不持长写锁，条件更新保护并发更新 / 删除 / 同 ID 替换。推送就绪与列表就绪分别判断，列表 / 状态响应不再提前停止指纹准备。
- `public/conversation-push-ui.js`、`public/index.html`：预览按钮旁显示等待 / 成功 / 准备 / 失败，推送区展示历史准备进度；网络错误中文提示、恢复清除对应错误、首次状态失败后继续轮询，静态资源版本更新。`docs/conversation-jsonl-push.md` 同步单批上限、升级准备和原格式 / 去重保持说明，无新增环境变量、依赖或配额要求。
- `tests/conversation-push.test.js`、`tests/conversation-read.test.js`、`scripts/conversation-push-browser-check.cjs`：新增 10,001 条超限不访问原正文行、不创建任务、轻量预览 / 入队 / 扫描 / 列表与原投递 ID 一致、准备期游标 / 任务保留及子集可用、惰性升级 / 密文保持、并发更新 / 删除 / 替换、独立进程持续准备，以及四布局按钮加载 / 重试 / 中文网络错误 / 进度 / 恢复验证。

验证：51 项定向测试、`npm run check`、完整运营中心 **720 项测试（0 失败 / 跳过，约 231 秒）**及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过；`git diff --check` 通过。包括原 JSONL v1–v4 分片续传、送达后清理及并发采集回归。浏览器无页面脚本错误 / 外部请求 / 溢出，桌面及手机等待 / 错误回执使用虚构数据，截图 `sub2api-push-browser-X25H7w`，桌面与手机已视觉复核。日志在本机临时目录 `sub2api-push-preview-{check,tests,ui}-20261120.log`。

排查和实现阶段未提交 / 推送 GitHub；本次按上述后续授权发布源码，不更新服务器。后续仅需更新运营中心镜像，首次旧历史准备会有可让步的磁盘读取，不承诺严格零共享 IO。无需更新主站、内存配额、Nginx 或 S3 参数。保留此前未提交的降智检测只读审计台账及报告。

## 2026-11-20：还原检测详情弹窗原始尺寸

用户明确要求撤销此前尺寸调整、恢复原大小并提交 GitHub。本轮对照 `7302a55` 之前的正式样式还原，仅修改降智检测详情布局及对应验证 / 说明，保留自动重连、生成请求记录、完整作品适配和全部无关差异，不连接或部署服务器，不创建真实检测。

- `degradation-detector/public/provider-results.css`：还原弹窗桌面宽 `min(1080px, calc(100% - 32px))`、最大高 `calc(100dvh - 40px)`，移除固定 760px 高；主体还原最高 680px / 原视口约束，历史栏恢复 220px，手机恢复原 16px 宽度余量、原高度约束。作品恢复固定 320px 预览，移除占满详情区的尺寸样式；沿用无预览滚动条及完整作品等比例适配。
- `public/provider-results.js`：移除作品占满首屏的类和置顶操作，恢复先检测信息、后作品的原排列；保留恢复进度 / 管理员请求记录、原提示词 / 源码、历史删除与权限。
- `scripts/provider-browser-check.cjs`：尺寸断言恢复原弹窗 / 主体 / 预览高度与顺序，继续验证四布局、超高 / 动态作品、窗口变化、原预览隔离及历史交互。`README.md` 同步原始尺寸和排列，无新增配置、依赖或迁移。

验证：82 个 JavaScript 文件语法检查及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过，无页面脚本错误、外部或真实模型请求；原弹窗 / 主体 / 320px 预览尺寸和先信息后作品的顺序逐项通过，并继续通过超高 / 动态作品、1920px / 手机窗口变更、脚本运行、恢复记录及历史删除交互。截图 `sub2api-provider-browser-z4UGiD`，桌面与 320px 预览已视觉复核；本机日志为 `sub2api-dialog-original-check-20261120.log`、`sub2api-dialog-original-ui-20261120.log`。本轮仅调整前端布局，未重复上一轮已通过的 241 项后端测试。

按用户本轮明确授权，仅提交本节对应五个文件的改动，保留此前未提交的只读审计节和报告。提交 / 推送结果以最终回复为准，不部署服务器。

## 2026-11-20：新版鹈鹕兼容原有流中断恢复

用户要求按改造前的逻辑兼容流中断并自动重连。本轮仅改降智检测服务，保留上一轮未提交的只读排查记录及其他差异，不连接或部署服务器，不请求真实收费模型，不修改生产配置、Key 或历史。

- 新增 `degradation-detector/src/model-request-recovery.js`，从 `src/detection-runner.js` 提取原有限恢复调度，原有各协议校验及短重连行为保持。明确建连失败最多 5 次短重连；明确瞬时故障默认最多 2 次补测，未知结果最多 1 次且先冷却至少 30 秒，计入总上限。保留抖动、Retry-After、停止检查及有界总时限；安全重连复用会话，实际补测新建随机会话。
- `src/provider-pelican.js`：本地生成接入共享调度，兼容平面 / 嵌套 Responses 错误、ECONNRESET / HTTP2 / 缺完成标记等中断；已收到的 HTTP 错误不进入 5 次短重连。补测保持原模型 / 提示词 / 思考等级 / 档位与正文，生成新幂等标识；逐次独立收集作品和真实用量，不拼接残片或虚构累计 Token。保留公网固定 HTTPS、明确 completed、响应 / 作品上限；鉴权、余额 / 配额、参数、TLS、非法地址、格式、截断等错误不盲目补测。发布复核另补完成标记与 socket reset 的竞态保护及对应测试：已确认完整完成时保留作品，避免因完成后的断连再次付费推理；取消、超时、格式及容量检查仍生效。
- `src/provider-detection.js`、`src/provider-results.js`、`src/provider-routes.js`：恢复等待和每次尝试写入现有 response_json 的白名单进度，仅保存有界时间 / 状态 / 脱敏码，不保存 Key、会话、请求正文和原始错误。沿用原任务绝对截止时间，恢复不延长生成 / 分类总超时；停用、配置变更和关闭停止后续请求。错误说明保留实际补测次数，最终完整作品才原子保存并提交一次分类；重启不重放未知生成 / 分类 POST。普通详情只返回恢复进度，错误码 / 上游状态仅管理员可见。
- `src/review-http.js`：仅增加内部随机 session-id 参数及响应是否开始标记，Retry-After 兼容秒数 / HTTP 日期；没有对共享 POST 增加自动重放。`src/sub2api-client.js` 导出已有故障分类函数供生成复用。糖果、旧远程鹈鹕、TestLLM、模型身份和第三方分类保持原机制。
- `public/provider-results.js`：原详情中显示实际重连 / 补测与等待状态，管理员可展开“生成请求记录”；保持原平台分区、柱状历史和适中作品弹窗。`README.md` 同步恢复行为、可能额外用量、总时限及已有可选环境变量，无新增依赖、必填配置、数据表或迁移。
- 新增 `tests/provider-pelican-recovery.test.js`，更新 `tests/provider-pelican.test.js`、`tests/provider-server.test.js` 和 `scripts/provider-browser-check.cjs`：模拟线上两种断流、退避 / 次数 / opt-out / 超时 / 取消 / 停用、会话与幂等、参数不变 / 残片隔离、失败不分类及恢复后仅分类一次、重启保护、脱敏 / 权限与四布局详情回归。旧恢复测试原样保留。

验证：最终 82 个 JavaScript 文件语法检查、完整 **241 项测试（0 失败 / 跳过）**通过；包含原恢复逻辑、真实 loopback 流、新版生成恢复、完成后断连竞态及完整 HTTP 权限回归。正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过，无页面脚本错误、外部或真实模型请求；重连 / 补测次数、管理员请求记录、普通用户诊断隔离与原预览 / 历史操作均通过。截图 `sub2api-provider-browser-QfpHjo`，桌面管理详情和 320px 普通详情已视觉复核。语法、全量与浏览器日志分别为本机临时目录的 `sub2api-pelican-recovery-check-20261120.log`、`sub2api-pelican-recovery-tests-20261120.log`、`sub2api-pelican-recovery-ui-20261120.log`。最后的竞态修正只涉及生成后端，完整测试重跑通过，沿用已通过的页面回归。

沿用本会话已有 GitHub 提交授权，仅提交本节功能 / 测试 / 文档与台账，排除上一轮未提交的只读审计节和报告；源码提交 / 推送结果以最终回复为准。本轮所有验证使用虚构数据、模拟传输或 loopback，不代表生产链路实测；服务器生效需另行部署，已有失败历史不自动重放。

## 2026-11-20：只读排查不降智与 Pro Max 鹈鹕生成异常

用户要求连接服务器分析两个分组异常。本轮北京时间 01:23–01:30 只读核对，仅新增 `degradation-detector/docs/provider-anomaly-audit-20261120.md` 及本节，不修改源码、配置、测试、凭据或检测历史，不创建模型 / 第三方检测，不重启或部署，不提交 / 推送。

当前 #32 / 分组 79 和 #34 / 分组 86 都已采用新版 `local_html`、gpt-6.1-sol / high / 1,800 秒，失败发生在生成阶段，未提交分类。#32 对应主站错误 #319769 / 账号 360，上游 TCP 明确被对端重置；#34 检测器 71.051 秒记录 ECONNRESET，主站又持续约 157 秒后记录用量，定位为检测器读取回传链路中断，具体重置节点证据不足。同期 #33 / 分组 39 用相同模型 / high 成功生成并分类。报告记录网关 UUID、时间 / 用量及 HTTP 200 的证据限制，并说明当前入口经 Cloudflare、原直连域名无法解析、代理 1,860 秒超时与关闭缓冲已生效；没有断言固定 CDN 超时或将执行异常当作降智。

仅查询既有 SQLite / PostgreSQL、持久文件日志、有界代理配置 / 日志与无凭据健康 GET；数据库只读且查询限时，专用 Key 未解密或输出。结束时配置 revision 15、历史 23、活动 0，检测 healthz 200、两服务 healthy，SSH 已退出。记录生成诊断信息不足及后续上游 / 直连 HTTPS / 脱敏错误保留建议，未实施变更；无源码变更，不运行测试。

## 2026-11-20：恢复适中检测详情弹窗尺寸

用户要求弹窗基于原大小调整、不要占满屏幕，只需完整展示鹈鹕 HTML。本轮仅调整降智检测详情弹窗尺寸及对应回归，保留全部无关差异，不连接或部署服务器，不创建真实检测或修改生产配置 / 历史。

- `degradation-detector/public/provider-results.css`：恢复原版 1080px 最大宽度，限制最大高度 760px，小屏随视口收缩；桌面两侧至少 24px、手机至少 16px，上下各至少 48px 留白。保留已有作品首屏、等比例完整适配、无预览滚动条及下方详情访问行为，普通与管理历史共用。
- `scripts/provider-browser-check.cjs`：将近全屏断言替换为最大宽高及四周留白检查，补充 1920×1080 视口，继续验证桌面 / 手机 / 窄屏 / 深色、超大及动态变高作品、窗口调整、脚本与历史操作。
- `README.md`：同步适中尺寸与完整作品适配说明，无新依赖、环境变量或迁移。

验证：`npm run check`（80 个 JavaScript 文件）及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过，无页面脚本错误、外部或真实模型请求。继续通过 1200×1600 / 1900 超高页面、动态变化、1920×1080 / 1100×720 / 手机窗口调整、动画脚本、End / Home、普通 / 管理历史及删除交互。截图 `sub2api-provider-browser-4hRf2T`，桌面与 320px 完整预览已视觉复核。本轮未改后端，未重复上轮已通过的完整 230 项后端测试。

独立预览 `http://127.0.0.1:20009/results?demo=readonly&test=pelican`，临时虚构 SQLite、禁用真实外部请求，healthz 200；保留旧端口预览。沿用本会话已有 GitHub 提交授权，仅提交本节对应四个文件的改动，保留运营中心等其他任务差异；提交 / 推送结果以最终回复为准，不部署服务器。

## 2026-11-20：放大检测详情弹窗并完整适配鹈鹕作品

用户要求放大检测结果详情弹窗、去掉滚动条并完整展示鹈鹕页面。本轮仅调整降智检测结果预览与对应回归，保留全部无关差异，不连接或部署服务器，不创建真实检测或修改生产历史 / 配置。

- `degradation-detector/public/provider-results.css`、`provider-results.js`：弹窗放大至接近整个视口，鹈鹕作品置于详情首屏并占用可用区域，取消 320px 固定高度；按比例完整展示页面。历史、详情及源码区隐藏滚动条但保留滚轮 / 触摸 / 键盘访问，下方检测信息、提示词、源码及删除功能继续可用；普通和管理员共用。
- 新增 `src/artwork-preview.js`，调整 `src/provider-routes.js`：仅 `fit=1` 签名预览通过现有 Cheerio 解析后在 head 追加内部适配脚本，测量整体尺寸和负向居中溢出，随窗口、字体、图片、内容及尺寸变化重新适配；保持脚本与动画运行。原预览响应、保存的 HTML 与提示词不变，沿用现有身份 / 分组权限、签名、隔离 sandbox 和禁止外网的 CSP，不增加依赖或配置。
- `tests/provider-server.test.js`：核对管理员 / 普通用户适配响应、原作品保持、原 CSP 不变。`scripts/provider-browser-check.cjs`：四布局核对首屏完整作品、近全屏尺寸、无预览滚动条，覆盖 1200×1600 / 1900 超大且负向居中的页面、动态变高、窗口变更、脚本继续运行、原提示词 / 源码与管理员预览。
- `README.md`：说明预览完整适配、无滚动条和原作品不变的行为，无新环境变量、数据库迁移或服务器配额要求。

验证：80 个 JavaScript 文件语法检查、完整 **230 项测试（0 失败 / 跳过）**及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局均通过，无页面脚本错误、外网或真实模型请求。包括超大页面四角完整可见、负向居中、动态增高、窗口缩放、脚本运行、End / Home 键查看与返回、普通 / 管理员预览以及原提示词 / 源码和历史删除回归。最终截图 `sub2api-provider-browser-AEuCfd`，桌面预览、320px 完整作品和超高页面已视觉复核；全量与浏览器日志分别为 `sub2api-artwork-fit-tests-20261120.log`、`sub2api-artwork-fit-ui-20261120.log`。

独立正式页面预览 `http://127.0.0.1:20008/results?demo=readonly&test=pelican`，临时虚构 SQLite、真实上游请求禁用，healthz 200；保留旧端口预览。沿用本会话已有 GitHub 提交授权，仅提交本节对应改动与说明，保留运营中心等其他任务差异；提交 / 推送结果以最终回复为准，不部署服务器。

## 2026-11-20：确认送达后后台清理本地归档

用户随后明确要求提交 GitHub。本次仅提交本节对应的运营中心源码、测试、验证脚本、文档与维护台账到 `main`，并按本次提交核对自动测试、双架构构建及镜像发布结果；不连接或更新服务器，不触发真实推送或清理。下文未提交说明为实现完成时的状态，发布结果以本次最终回复为准。

用户要求确认外部推送成功后删除本地生成文件及已推送日志。本轮只修改运营中心；现有 JSONL 为流式分片，无 10 GB 明文暂存文件。新增显式送达后清理开关，旧配置默认关闭，不因镜像升级擅自删除历史；开启后后台处理已确认送达的合格历史及新日志。原文 / 脱敏正文都删除，只留有界轻量送达凭证。不连接或部署服务器，不执行真实数据删除或外部推送。

- `src/conversation-push-cleanup-store.js`：增加持久候选队列、送达凭证、后台清理及回收；同条全部已有任务和当前启用目标须确认 2xx，JSONL 须整卷 Complete 成功且摘要 / 字节进度完整，当前内容版本一致；失败 / 待发 / 取消 / 回执不明、正在处理或读取时保留。逐条短事务、有限批次及时间预算，SQLite 闲页渐进回收与零等待 checkpoint，不运行全量 VACUUM。凭证 / 幂等标记限期、分批清理，不保留请求 / 响应正文或用户资料。
- `services/conversation-local-retention.js`、`conversation-log-store.js`、`conversation-read-service.js`：增加正文读取 / 导出跨进程租约，成功 / 失败 / 取消释放，异常退出后到期；采集重放用轻量指纹继续幂等，不重新保存或发送已清理的相同数据。新数据与不同 ID 不受影响。
- `conversation-push-store.js`、`services/conversation-push-policy.js`、`conversation-push-service.js`、`conversation-push-worker.js`、`conversation-push-supervisor.js`、`server.js`、`scripts/conversation-logs-live-preview.cjs`：策略兼容旧客户端，送达记录与轻量凭证统一查询；清理在原独立低优先级推送进程运行，采集、下载、查看、历史维护优先，错误只重试本地清理，不重放已成功推送。

- `public/conversation-push-ui.js`、`public/index.html`：增加本地保留开关、删除范围说明、后台统计及送达凭证状态，静态版本更新；不再给已清理凭证展示已删除的用户身份。`package.json` 纳入新增模块和测试的语法检查。`tests/conversation-push-cleanup.test.js` 与 `scripts/conversation-push-browser-check.cjs` 覆盖策略兼容、真实分片回执、跨进程保护、空间回收、幂等及四布局交互；仅使用虚构数据与 loopback 接收器。`docs/conversation-jsonl-push.md`、`docs/conversation-logs.md` 同步开关、历史范围、失败 / 取消保护、凭证 30 天 / 约 10 万条有界保留和 SQLite 渐进回收边界。

验证：`npm run check` 通过；标准串行完整 **711 项测试全部通过，0 失败 / 跳过**，约 241 秒，包含新增 14 项送达清理测试。覆盖两份正文 / 索引删除、多目标失败 / 取消 / 缺回执保护、版本变更、旧记录 / 重启恢复、读取 / 导出租约、清理事务回滚、配额 / 物理空间回收、轻量凭证修剪、真实分片 Complete 回执丢失，以及独立子进程与并发采集。首次全量暴露的旧 v1 结构迁移依赖已通过改为查询时合并凭证解决，不创建持久视图，也未放宽旧分片回归断言；最终 v1–v4 原 key 与分片续传均通过。

正式 Chrome / Playwright 的 1440px、390px、320px 和深色四布局全部通过，无页面脚本错误、外部请求或页面溢出；覆盖默认关闭、保存开启、实际发送后删除、送达记录 / 批次统计保留及重复采集去重。截图 `sub2api-push-browser-TM6bqN`，桌面与 320px 已视觉复核。检查、最终全量和浏览器日志分别为 `sub2api-delivered-cleanup-check-20261120.log`、`sub2api-delivered-cleanup-tests-final-20261120.log`、`sub2api-delivered-cleanup-ui-20261120.log`，均在本机临时目录；测试只使用虚构正文和 loopback 接收器。

本轮未提交 / 推送 GitHub，未连接或更新服务器，也未操作真实历史或外部存储。后续仅更新运营中心镜像并在推送策略显式开启即可；无新增主站改动、依赖、环境变量或内存配额要求。共享磁盘 IO / SQLite 短写锁仍有成本，不承诺严格零影响；不会让主站推理同步等待清理。

## 2026-11-20：汇总发布整个工程的必要维护文件

用户明确要求将工程下必要文件一并提交 GitHub，不限于最近的鹈鹕改造。本轮据此汇总此前保留在本地的源码、配置、测试、文档与开发演示，提交并推送既有 `origin/main`；此前各节的“不提交”或“仅提交本功能”描述为当轮完成时的状态，本次以新的完整发布授权为准。保留已有实现与历史记录，不连接或部署服务器，不修改生产数据、凭据或资金。

发布范围包括：鹈鹕本服务生成 / HTML 分类及配套回归；运营中心在线宿主备份工具、校验器与测试；旧域名迁移提示页及安装 / 回滚工具；多域名原文件合并与画布 CORS 候选配置、对应废弃配置删除、结构清单和部署说明；对话日志演示 / 浏览器验证、订阅接入手册与脱敏审计文档；检测界面两套独立原型、模块菜单图标及完整维护台账。`original-files` 为经审核的可复现候选配置，`host-backup` 为工具源码与示例，均不是运行备份或业务数据。

`.gitignore` 增加 Python 字节码 / 缓存和未被工程引用的 `/crab-bicycle/` 独立动画草稿与截图，文件保留本地。已有环境变量、运行数据、密钥、数据库、日志与压缩归档忽略策略保持；提交前核对所选文件未带真实凭据、私钥或业务数据库。模板与测试中的虚构 Key / 无效 Bearer 仅用于本地测试。

`.gitattributes` 固定多域名已审核候选 `.conf` 的原始字节，防止跨平台检出改变 `validation.json` 中的安装校验散列；仅对原始 migrated-services.conf 的继承空白和统一差异文件的上下文空行豁免行末空白提示，保留原证据，不格式化生产候选。`original-files/README.md` 补充维护规则。

本地验证：沿用上节已通过的降智检测完整 230 项及正式页面四布局回归；新增入库的宿主备份 **12 项测试全部通过**，7 个 Python 语法检查、26 个所选 JavaScript 语法检查和 2 个 JSON 解析通过；运营中心 npm run check（含前后置检查）通过。多域名 7 份候选文件的字节散列逐项匹配审核清单，2 份废弃文件按清单删除。第三方原型、三层配置原型均通过 1440 / 390 / 320 / 深色四布局浏览器回归，对话日志独立演示通过桌面 / 宽屏 / 平板 / 手机 / 窄屏 / 深色六布局，无脚本错误、真实外网请求或业务写入。对应本机日志为 `sub2api-repository-sync-*-ui-20261120.log`，截图 `sub2api-multi-demo-check-ndAaah`、`sub2api-provider-hierarchy-tHC9h4`、`sub2api-conversation-demo-EzdY1L`。

GitHub 自动测试 / 双架构镜像结果按本次提交 SHA 核验，最终结果见本节后续记录与本轮回复。全部本地测试使用虚构数据或临时文件，不调用真实收费模型、外部推送或生产安装脚本；无需服务器更新或重启即可完成此次源码发布。

## 2026-11-20：鹈鹕改为本服务生成后提交 HTML 源码分类

用户要求采用更可控的兼容方案，保持原结果页并保留提示词与源码。本轮仅改降智检测服务，保留全部无关差异，不连接或部署服务器，不请求真实收费模型，不提交或推送。

- `degradation-detector/src/provider-config.js`、`provider-store.js`：新鹈鹕任务快照保存 `local_html` 执行方式及固定提示词，原文取自 2026-11-19 核对的满血 AI 公开鹈鹕结果。旧快照无标记时继续原远程鹈鹕流程，不改写历史或配置 revision，无新增表、依赖或环境变量。
- 新增 `src/provider-pelican.js`：使用分组专用 Key 单次请求所配上游的 Responses SSE，保留自定义 base 路径、模型、思考等级和服务档位，不追加输出 Token 限额、不自动降档。复用既有流解析器，支持大帧、UTF-8 分片、明确完成后提前结束和完成态 JSON；断流、不完整、失败、取消或未知结果均不自动重发、不送审，只记录真实用量。沿用 20 MiB 默认总响应限制及 1 MiB 作品准备限制，超限明确失败，不截断送审。
- `src/review-http.js`：复用原公网 DNS 固定连接、HTTPS、拒绝重定向、响应大小及 AbortSignal 约束，增加可注入的 SSE 读取入口、identity 编码和生成阶段诊断。`src/visual-review.js` 提取共用 HTML 分类请求体，固定占位上游 / Key，第三方不获得真实生成凭据；原视觉复核契约保持。
- `src/provider-detection.js`：执行“生成 → 原子保存提示词 / 作品 / 用量 → 分类”，分类模型字段固定为 `gpt-6-astra`、与被测模型独立。分类支持只返回任务编号，严格核对编号、`html` 基准及 normal / degraded 判定，仅合并分类 assessment。生成、分类共用原总超时；任何未知 POST 不重放，重启后已有作品不再生成、已知分类编号仅续查 GET。分类失败保留作品；模型端限流不误触发分类服务暂停；失败诊断脱敏。
- `src/provider-results.js`、`provider-routes.js`：摘要保留执行方式，详情保留实际提示词、完整作品与真实用量，兼容旧远程响应的嵌套提示词。诊断只通过管理员详情返回；普通详情不包含诊断，沿用当前分组权限、签名和 sandbox CSP。作品按原策略过期清理后，轻量历史仍保留正确的执行方式，不误标为旧远程流程。
- `public/provider-results.js`：沿用原模型平台分区、卡片、检测柱和历史弹窗，详情标注“本地生成 · HTML 源码分类”，保持提示词 / 源码展开与预览，管理历史新增脱敏诊断展开，不另建结果页或改变样式。
- `scripts/provider-preview.cjs`：新生成入口一并禁外网，演示保存提示词与执行方式。`scripts/provider-browser-check.cjs`：四布局核对提示词与源码原文、预览、分类失败仍保留作品、管理员诊断、普通用户隔离及旧远程结果兼容。
- 新增 `tests/provider-pelican.test.js`，更新 `provider-detection.test.js`、`provider-hierarchy.test.js`、`provider-server.test.js`：覆盖真实流解析与边界、上游请求参数、凭据隔离、先保存后分类、两种有效判定、ID-only 返回、错误 / 不匹配 / 无判定、取消 / DNS / 限流、跨重启不重复生成或提交、HTTP 权限 / 签名预览与载荷清理；全部生成与分类使用虚构传输，不接触真实模型。
- `README.md`：说明新流程、两段凭据边界、提示词快照、容量 / 超时和失败保留、旧历史兼容，以及 HTML 源码分类与官方完整鹈鹕流程不同的测试口径；与原自定义题目的自动补测机制分别说明。

验证：79 个 JavaScript 文件语法检查通过，完整 **230 项测试通过，0 失败 / 跳过**，全量日志 `sub2api-pelican-controlled-tests-20261120.log`。正式 Chrome / Playwright 的 1440px、390px、320px 与深色四布局全部通过，无页面脚本错误或外部请求，截图 `sub2api-provider-browser-StoXtE`，桌面提示词 / 作品预览与 320px 分类失败详情已视觉复核。所有验证使用临时虚构 SQLite 与模拟响应；不代表已完成生产上游实测。

独立正式页面预览 `http://127.0.0.1:20007/results?demo=readonly&test=pelican`，管理预览 `/admin/config?demo=1`，临时数据库、虚构数据、真实外部请求禁用；保留原端口预览。后续部署需用户请求，本轮不发布、不修改生产配置、Key 或历史。

## 2026-11-19：第三方检测结果恢复按模型平台分区

用户要求检测结果页保持原展示形式、按模型平台划分区域。本轮仅调整降智检测结果的布局与对应验证，不连接 / 部署服务器，不修改检测配置、Key、历史、任务或计费；保留全部无关差异。

- `degradation-detector/public/model-result-renderer.js`：沿用原平台分区组件，增加可选区域内容渲染函数，既有降智 / 模型身份页默认结构不变。
- `public/provider-results.html`、`provider-results.js`、`provider-results.css`：加载并复用原分区组件与样式，按 ChatGPT、Claude、Gemini 等模型平台统一显示图标、标题及组数。糖果 / 鹈鹕在各区使用原卡片与检测柱，TestLLM 在各区使用既有列表；同平台多分组合并、不混排，保留当前顺序、第三方 / 题型页签、筛选、历史及只读权限。平台筛选显示易读名称，卡片不再重复内部平台标识；窄屏标题和数量可换行。
- `scripts/provider-browser-check.cjs`：补充分区标题、计数、成员归属、非连续同平台多分组合并、搜索 / 平台 / 空状态筛选、糖果 / 鹈鹕 / TestLLM 一致分区及四布局截图验证。多分组样本使用临时虚构 API 响应，不写真实数据。
- `README.md`：补充模型平台分区与筛选后的展示行为，无新增环境变量、依赖或迁移。

验证：npm run check 通过，完整 **217 项测试（0 失败 / 跳过）**通过。第三方结果正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过，截图 `sub2api-provider-browser-mJl7cb`，桌面多分组、320px 分区与深色 TestLLM 列表已视觉复核。原降智 / 模型身份浏览器回归四布局也全部通过，截图 `sub2api-model-browser-nYuZeE`，两套浏览器均无脚本错误、外网或真实模型请求。全量、第三方 UI、原页面 UI 日志分别为 `sub2api-provider-platform-zones-tests-20261119.log`、`sub2api-provider-platform-zones-ui-20261119.log`、`sub2api-provider-platform-zones-model-ui-20261119.log`。

独立正式页面预览 `http://127.0.0.1:19967/results?demo=readonly`，使用临时虚构 SQLite，全部真实上游请求禁用，结果页与 healthz 均为 200，保留原端口预览。沿用本会话已有 GitHub 提交授权，仅提交本节对应改动，排除同目录其他后端任务、检测诊断、只读审计、菜单图标及其他任务差异；提交 / 推送结果以最终回复为准，不部署服务器。

## 2026-11-19：鹈鹕 high 新失败的响应读取只读核查

用户要求分析服务器多个分组鹈鹕失败原因及兼容方式。本轮于北京时间 23:23–23:34 只读核对，仅追加 `degradation-detector/docs/provider-anomaly-audit-20261119.md` 与本节；保留全部无关差异，不修改源码、配置、测试、凭据、检测历史，不创建收费推理、不重启、部署、提交或推送。

当前 revision 15 的五个启用分组均继承 gpt-6.1-sol / high，旧 max 覆盖已解决。#28 / 分组 91 通过；#29 / 79、#30 / 39、#31 / 86 已成功提交远程任务，原第三方任务 GET 均明确 failed / “读取 API 响应失败，请稍后重试”，没有评分。三项分别在主站处理结束前约 71 / 81 / 168 秒失败；主站四项均 HTTP 200，有对应原生用量和 Nginx 字节记录，成功与失败还共用账号 360。代理已有关闭缓冲及 1,860 秒超时，没有关联代理错误；公网经过 Cloudflare，但缺底层读错与原始 SSE，不能唯一归因于 CDN、固定超时、长行或解析器上限。

报告记录精确时间 / 请求对应、HTTP 200 的证据限制、保留第三方脱敏错误、生成链路诊断，以及复用既有“本地生成 + 满血 AI HTML 源码分类”的兼容方案与标注边界。没有将执行异常当作降智，也没有自动重发 POST。结束时 revision 15 / 历史 31 / 活动 0，容器 healthy、healthz 200，SSH 已退出；仅文档变更，不运行源码测试。

## 2026-11-19：JSONL 推送增加日期下的独立模型目录

用户随后明确要求提交 GitHub。本轮仅发布本节对应的运营中心源码、回归测试、验证脚本和说明到 main，台账只暂存本节，保留其他服务、部署配置、审计报告与独立 Demo 等无关差异。下文“未提交或部署”为实现完成时状态；此次推送后核验 GitHub 自动测试、双架构构建及运营中心镜像提交标记，实际结果以最终回复为准。不连接、更新服务器或触发真实历史推送。

用户要求核对“桶 → 日期 → 模型 → 带时间戳 JSONL，单卷 10 GB”的推送行为。确认现有日期 / 模型汇总、10,000,000,000 字节上限、完整行滚动、跨日尾卷、分片续传及后台资源保护已存在，差异是旧 key 缺模型目录。本轮只调整运营中心，不连接或部署服务器，保留全部无关差异。

- `operations-center/src/services/conversation-jsonl-format.js`：新对象路径加入模型目录，可选前缀保持；安全模型名原样，特殊 / 规范化 / 超长名称沿用路径净化并给目录加稳定摘要，避免目录冲突或 `.` / `..`。正文、格式版本、默认大小与限速不变，连接诊断复用同一规则。
- `src/conversation-jsonl-store.js`：旧开放卷遇下一条日志先封卷，再创建新目录卷；旧已排队 / 上传中的 key、成员、UploadId 及已确认分片不变，不改目标身份 / 自动游标，不自动移动或重发已送达对象。
- `tests/conversation-jsonl.test.js`、`conversation-jsonl-resume.test.js`：验证精确路径、可选前缀、特殊模型目录隔离、日期和模型分组、旧开放卷平滑滚动，以及 v1–v4 原 key / 分片在数据库重启后续传；保留原 10 GB 边界、完整正文和内存回归。`scripts/conversation-push-browser-check.cjs` 补充正式界面实际接收路径与诊断目录断言。
- `docs/conversation-jsonl-push.md`、`docs/conversation-logs.md`：同步路径示例、前缀留空、模型版本名和旧路径兼容说明。服务器仅需后续更新运营中心镜像；页面采用 S3 JSONL、10 GB、所需时区，严格桶下日期布局应将对象前缀留空。无新增依赖、环境变量、手动数据库迁移或容器配额要求。

验证：两项新增路径 / 旧开放卷回归在修改前均复现失败，修改后通过。npm run check 通过；标准串行完整 **697 项测试全部通过，0 失败 / 跳过**，约 312 秒，日志 `sub2api-jsonl-model-path-tests-20261119.log`，包含 10 GB 计数边界、真实分片 / 旧 key 跨重启续传、完整正文、大小与内存回归。正式 Chrome / Playwright 的 1440px、390px、320px 及深色四布局全部通过，无页面脚本错误、外网请求或溢出；实际虚构 S3 接收器核对模型目录及诊断目录，截图 `sub2api-push-browser-g2mEzQ`，320px 路径列表与配置已视觉复核。浏览器日志 `sub2api-jsonl-model-path-browser-20261119.log`。仅使用临时虚构 SQLite、正文和 loopback 接收器，不执行真实外部推送，不读取生产正文，也不改主站、采集器或服务器配置；本轮未提交或部署。

## 2026-11-19：第三方检测历史勾选删除与一键清空

用户要求在后台配置的查看检测历史处增加勾选删除和一键清空。本轮仅调整降智检测服务，保留全部无关差异，不连接或部署服务器、不操作生产历史、不请求真实模型。

- `degradation-detector/public/provider-results.js`、`provider-results.css`：管理历史弹窗新增逐条勾选、全选已加载、选择计数、删除所选与一键清空，单次选择最多 100 条。选择与当前详情独立，翻页保留，取消 / 请求失败保留选择并恢复详情；删除期间锁定重复操作，成功后刷新列表和详情。清空仅针对当前分组和题型全部已结束记录及归档统计，保留排队 / 运行任务，兼顾 320px 和深色模式；普通结果页隐藏删除工具且不创建记录复选框。复用既有 DELETE 接口、管理员 / CSRF / 分组权限及事务删除，无新增后端接口或迁移。
- `admin/app.js`、`admin/provider-config.js`：接入现有删除确认弹窗、管理员失效处理与删除后分组结果更新；配置未保存时保留草稿，不覆盖模型、Key 或计划。
- `scripts/provider-browser-check.cjs`：新增四布局真实交互回归，覆盖只读隐藏、逐条 / 全选、详情切换、取消 / 失败、分页、100 条上限、精确删除、清空未加载记录与归档、保留活动任务 / 其他分组及题型 / 配置和 Key、TestLLM 空状态。
- `tests/provider-server.test.js`：新增 HTTP 删除原子性、100 条校验、CSRF、外部分组 / 题型 / 缺失 / 活动 ID 冲突不部分删除、去重、归档清空和凭据 / 配置 / 其他历史保持的回归。`README.md` 补充操作范围、保留边界和升级说明。

验证：77 个 JavaScript 文件语法检查、完整 **217 项测试（0 失败 / 跳过）**及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过，无页面脚本错误、外网或真实模型请求。截图目录 `sub2api-provider-browser-qaVzyu`，桌面与 320px 历史弹窗已视觉复核；全量日志 `sub2api-provider-history-tests-20261119.log`，浏览器日志 `sub2api-provider-history-ui-20261119.log`。验证仅使用本地临时虚构 SQLite 和禁外网预览，保留既有正式页面本地预览 `http://127.0.0.1:19966/admin/config?demo=1`，healthz 200。

沿用本会话已有 GitHub 提交授权，仅发布本节对应文件和说明，不纳入只读审计、独立 Demo、菜单图标或其他任务差异；提交 / 推送结果以最终回复为准。无需新增环境变量、依赖或数据库迁移，不部署服务器，不清理生产检测结果。

## 2026-11-19：再次核对降智异常与分组覆盖优先级

用户反馈仍失败，本轮于北京时间 22:52–22:54 再次只读连接服务器，仅补充 `degradation-detector/docs/provider-anomaly-audit-20261119.md` 和本节记录；保留全部无关差异，没有改源码、配置、测试、凭据或历史，没有创建检测、收费模型调用、重启、部署、提交或推送。

服务器已为 7147ebc / 配置 revision 13，糖果 max、鹈鹕 high 的题型默认已保存。分组 101 继承 high 的鹈鹕 #17 及修正 Key 后 TestLLM #19 均已通过，原第三方任务 / 三项报告 GET 验证一致；TestLLM #18 的 401 是更早的失败历史。分组 91 / 79 / 39 / 86 的鹈鹕独立覆盖仍为 max，最新 #20–#23 在 78–160ms 提交失败。只读调用线上原 effective 方法证明该四组恢复继承时唯一生效差异为 max → high；不执行构造、迁移或任何写入。报告记录逐组生效值、成功对照、恢复继承操作和历史不改写边界。结束时仍为 revision 13 / 23 条历史 / 活动 0，healthz 200，SSH 已退出；无程序改动，不运行源码测试。

## 2026-11-19：按检测题型独立配置默认模型和思考等级

用户要求糖果、鹈鹕按题型独立配置模型与思考等级。本轮仅调整降智检测服务，保留既有三层结构、每组分项立即检测及全部无关差异；不连接或部署服务器，不请求真实收费模型。

- `degradation-detector/src/provider-config.js`：满血 AI 的检测平台 / AI 平台配置新增可选 `test_params.candy/pelican`，每项仅含模型与思考等级；TestLLM 不接受该字段。旧共享格式仍可读写，题型等级继续支持六档及自定义，按原值提交。
- `src/provider-store.js`、`provider-routes.js`：生效参数按题型默认值再叠加本题型分组覆盖；只读层为旧配置提供题型初值，早期各类别默认值分别保留，首次新表单保存才写入。凭据、计划、历史与分组差异保留，无新表或迁移。
- `src/provider-detection.js`：逐个启用题型校验默认参数，错误定位到题型，禁用题型允许预先保留未填写模型；执行快照与配置变更判断只使用对应题型的实际参数。
- `admin/provider-config.js`、`provider-config.css`：共享区同时显示糖果 / 鹈鹕各自模型和思考等级；上游、服务档位、超时、并发和计划仍按 AI 平台共享。分组抽屉按题型切换并独立继承 / 覆盖，恢复一项不清除另一项；列表按题型展示生效模型、思考等级和来源。TestLLM 保持单套独立参数。
- `tests/provider-hierarchy.test.js`、`provider-server.test.js`：新增真实请求参数、配置 / HTTP 往返、严格类型隔离、旧配置只读兼容、分组恢复、历史 / Key / 计划保留和只改变单题型时其它活动任务不失效的回归。
- `scripts/provider-browser-check.cjs`、`README.md`：更新正式页面四布局交互验收与升级说明，覆盖两套题型默认、分组混合继承、独立思考等级、保存重载及单题型运行。

验证：77 个 JavaScript 文件语法检查、完整 **216 项测试（0 失败 / 跳过）**及正式 Chrome / Playwright 的 1440px、390px、320px、深色四布局全部通过，截图 `sub2api-provider-browser-rEljWd`，桌面两套题型默认与 320px 分组参数抽屉已视觉复核，无脚本错误、外网或真实模型请求。新增三项服务 / HTTP 回归及原有 213 项全部保持；全量日志 `sub2api-provider-question-params-tests-20261119.log`。

独立正式页面预览 `http://127.0.0.1:19966/admin/config?demo=1`，使用临时虚构 SQLite，所有真实上游请求禁用，保留原端口预览。沿用本会话已有 GitHub 提交授权，仅提交本节对应源码、测试和说明，排除只读审计报告、独立 Demo、菜单图标与其他任务改动；发布结果以最终回复为准，不部署服务器。

## 2026-11-19：两家第三方降智检测异常生产只读排查

用户授权连接服务器分析满血 AI / TestLLM 异常。本轮仅新增 `degradation-detector/docs/provider-anomaly-audit-20261119.md` 和本节记录，保留全部无关差异；没有修改源码、配置、测试、检测历史或凭据，没有创建检测、调用收费推理、重启、部署、提交或推送。

现有 13 条第三方历史中 9 条通过、4 条异常，均涉及分组 101。TestLLM 三项原任务事件均报 `HTTP 401：Invalid API key`，原 Key 只读模型列表 GET 同样 401，同组满血 AI 的另一把 Key 为 200；原值仅在远端内存使用。鹈鹕两次在 82 / 90ms 提交失败，实际发送 max，但当前官方文档仅糖果接受 max，鹈鹕限 low / medium / high；旧 HTTP 状态 / 正文未保存，未重发 POST 伪称复现。糖果首次失败对应主站错误 314560，19:53:06 明确为 `no available OpenAI accounts supporting model: gpt-6.1-sol (pool=0)` / 503；当前账号关联均晚于该次，20:48 相同 Key / 模型 / max 复测已通过。报告记录共享参数校验和错误详情未保留的诊断缺口、建议修复顺序及证据边界。结束时配置 revision 9、任务 13 条 / 活动 0，两服务 healthy，SSH 已关闭；未改程序，无需运行源码测试。

## 2026-11-19：分组立即检测按项目独立执行

用户要求同一分组配置糖果、鹈鹕等多个检测方式时分别点击测试。本轮仅调整降智检测管理页面、对应浏览器验证及说明，保留全部无关差异，不连接或部署服务器。

- `degradation-detector/admin/provider-config.js`：按分组在当前平台已启用项目生成独立“糖果检测” / “鹈鹕检测”按钮，直接复用原有单组单类别任务 API，每次仅提交所选项目；TestLLM 保留单个立即检测。按钮分别核对项目 Key、启停和排队 / 执行状态，编辑未保存时禁用，完成后原轮询恢复；平台批量入口沿用原有范围。
- `admin/provider-config.css`：分组操作区区分检测按钮与配置 / 历史工具，手机操作行独立换行，保留可读分组名。
- `scripts/provider-browser-check.cjs`：适配单类别请求，覆盖糖果与鹈鹕互不创建任务、不同 Key 状态独立禁用、排队 / 执行 / 完成、未保存禁用、仅启用单项时隐藏另一按钮、AI 平台切换和 TestLLM 单入口；使用临时虚构 SQLite 和禁外网预览。
- `README.md`：更新分组单项运行与平台批量运行的行为说明；不变更接口、数据库、依赖或生产配置。

验证：77 个 JavaScript 文件语法检查、完整 213 项测试及正式 Chrome / Playwright 的 1440px、390px、320px 与深色四布局全部通过，无脚本错误或外网 / 真实模型请求。浏览器核对单项 Key、糖果 / 鹈鹕互不入队、排队 / 运行独立禁用、完成后恢复、单项选择、AI 平台切换、TestLLM 单入口与原批量范围；截图 `sub2api-provider-browser-Rn3Wl9`，桌面及 320px 操作区已视觉复核。全量测试日志 `sub2api-provider-split-actions-tests-20261119.log`。既有独立预览 `http://127.0.0.1:19965/admin/config?demo=1` 已读取新静态页面，healthz 200；不影响服务器配置、Key 或历史数据。

沿用本会话已有 GitHub 提交授权，仅发布本节对应改动，不纳入其他服务、独立 Demo 或未关联图标。推送和镜像发布状态以本轮最终回复为准，不部署服务器。

## 2026-11-19：实施第三方检测平台 / AI 平台 / 分组三层正式配置

用户确认三层 Demo 并要求开始实现。本轮仅改降智检测服务，保留原有本地检测、模型身份功能、运营中心和全部无关差异；不连接、部署或修改服务器。

- `degradation-detector/src/provider-config.js`：增加按检测平台区分的 AI 平台参数结构；满血 AI 仅含上游 / 模型 / 思考等级 / 档位 / 超时，TestLLM 仅含上游 / 模型 / 协议 / 缓存 / 思考签名 / 超时。分组支持独立总开关、专有覆盖和独立计划，旧配置 / API 输入继续兼容。
- `src/provider-store.js`、`src/provider-detection.js`：按检测平台和 AI 平台分别继承参数、运行计划与并发，满血 AI 两项目共用本 AI 平台额度并受服务总并发限制；保留分组覆盖，不因共享参数修改清除。幂等增加分组计划和总开关列，暂停分组保留项目、参数和凭据。地址修改不重填 Key，快照 / 重启续查 / 禁止重复提交 / 公网校验 / 限流和凭据约束保持。
- `src/provider-routes.js`：提供三层配置视图，读取不改写旧配置，首次保存将旧版实际模型 / 超时 / 类别差异和计划映射为明确覆盖；凭据与历史保留。增加检测平台 / AI 平台的单组、批量任务接口，复核管理员 / CSRF / 分组权限并事务入队；普通结果按组返回实际计划，不暴露地址或凭据。
- `admin/provider-config.js`、`admin/provider-config.css`、`admin/index.html`：用已确认的三层界面替换混合表单，分组抽屉可继承、独立或分项配置模型 / 上游 / 专有参数 / 超时 / 计划，Key 按检测平台管理，满血 AI 支持保留分项 Key。提供项目选择、独立启停、单组 / 平台批量、分项历史查看和清理，固定抽屉底栏及移动端列表。Key 不写浏览器存储；保存 / 执行期间锁定编辑，轮询不覆盖草稿，重复提示只保留本模块最新一条。
- `public/provider-results.js`：根据实际分组 / 平台计划展示计划摘要，保留现有柱状卡片和 TestLLM 列表。
- `tests/provider-hierarchy.test.js`、`tests/provider-server.test.js`、`scripts/provider-browser-check.cjs`：新增真实提交参数隔离、覆盖 / 恢复、旧配置兼容、凭据 / 历史不变、计划 / 并发 / 暂停恢复及权限 / 原子性验证，正式浏览器四布局覆盖分组详细配置与两家隔离。
- `README.md`：说明新交互、升级映射、Key 范围、计划 / 并发、备份回退与新增任务路由；保留此前独立 Demo 说明。

验证：语法检查 77 个 JavaScript 文件通过，完整降智检测服务 **213 项测试全部通过，0 失败 / 跳过**，日志 `sub2api-provider-hierarchy-tests-20261119.log`。正式 Chrome / Playwright 的 1440px、390px、320px 及深色四布局全部通过，截图 `sub2api-provider-browser-NcM6RJ`，无页面脚本错误、外网请求或真实模型调用。覆盖完整思考等级 / 自定义、两家及 AI 平台隔离、继承 / 独立 / 分项参数、独立计划与恢复、Key 留空和地址更改保留、暂停分组保留项目、单组 / 平台批量、历史与旧功能入口。桌面、窄屏抽屉 / 四个计划时间及深色页面已视觉复核。兼容检查包含只有分组独立参数、没有可用全局默认参数的旧配置，未配置 AI 平台保持关闭；显式旧覆盖即使恰好等于建议平台值也保持独立。

正式页面独立预览 `http://127.0.0.1:19965/admin/config?demo=1`，结果 `/results?demo=readonly`，使用临时虚构 SQLite，所有真实上游请求禁用；保留旧预览。沿用本会话已有 GitHub 发布授权，仅提交本节降智检测功能与相应说明，排除其他任务的台账、菜单图标说明与所有无关差异；推送和自动镜像验证结果以本轮最终回复为准。不连接或部署服务器。

## 2026-11-19：收紧脱敏误判并增加一键历史重新脱敏

用户要求兼容修复上轮单条审计发现的误替换，并在“一键清空历史”旁加入使用最新算法的重新脱敏按钮。本轮仅修改运营中心，不改主站 / 采集器、服务器配额和部署配置，不连接生产执行重处理或部署；保留全部无关差异。

- `operations-center/src/services/conversation-sensitive.js`、新增 `conversation-sensitive-context.js`、`conversation-redaction.js`：引擎升级 v7，精确保护 Claude 原生工具定义 / 选择名称，阻止误学习后全局传播；保留工具业务数据检查。收紧电话 / 金融的数字上下文与数字业务 ID 判断，保留日期、UUID、进程表、技术参数、Git SSH 固定用户、工作目录和回环地址；凭据区分比较符、变量引用、空示例及真实赋值。真实邮箱、人员字段、身份 / 金融 / 设备和凭据继续检查，不整体跳过代码或关闭类别。
- `src/conversation-repair-store.js`、`conversation-log-store.js`、`services/conversation-repair-service.js`、`app.js`：复用单个持久历史处理队列，新增 redaction scope / 独立状态与取消 API，内部强制从原文重建当前副本；保存策略和算法快照、单调新归档边界、原文 / 模式边界、事务前校验、缺原文 / 仅原文计数、原资源及崩溃保护保持。提交前再次检查插入边界，防清空期间同 ID / 同 processed_at 重归档被旧结果覆盖；保存策略改用 immediate 事务，避免后台并发写导致读事务升级失败。当前无工作许可或不足 96 MiB 可用内存不启动隔离进程；兼容检查和重新脱敏不能同时处理正文。
- `src/server.js`、`scripts/conversation-logs-live-preview.cjs`：历史任务逐条间隙让查询与下载先执行，不因整个历史任务存活就一直阻塞读取；首次采集 / 处理仍优先。原 256 MiB old-space、默认 1 秒节奏与容量门禁保持，无强行扩容。
- 新增 `public/conversation-redaction-ui.js`，调整 `conversation-clear-ui.js`、`conversation-repair-ui.js`、`conversation-logs.css`、`index.html`：相邻操作按钮、确认、后台进度、停止、互斥状态、刷新续办及策略暂停，静态缓存版本更新；沿用全历史范围，不受当前筛选影响，不自动撤回外部副本。
- 新增 `tests/conversation-redaction-context.test.js`、`conversation-history-redaction.test.js`、`scripts/conversation-redaction-browser-check.cjs`；既有 privacy / compatibility / inspection / repair 测试及 repair 浏览器脚本改用当前引擎常量并适配空闲启动。`tests/conversation-jsonl.test.js` 仅将既有 20.1 MiB 隔离进程大文件测试的等待从 15 秒延至 45 秒：单独复核 16.2 秒即完整送达且仅一次尝试，保留字节校验与 256 MiB 堆断言，不修改生产网络超时或推送实现。`package.json` 纳入语法 / 浏览器检查，`docs/conversation-logs.md` 记录范围、原文不可恢复边界及资源影响。测试全部使用虚构数据，不保存生产原文。

验证完成：标准串行完整 **694 项测试全部通过，0 失败 / 跳过**，约 363 秒，日志 `sub2api-redaction-verified-20261119.log`；npm run check 通过。新增 17 项回归覆盖 135 工具 / 421 调用关联、真实敏感值、相邻电话 / 国际固话、低内存启动、旧任务迁移、取消 / 重启、无原文、原文模式、策略 / 引擎变化、同 ID 重归档与保存策略写竞争。新历史脱敏、原清空历史、原兼容检查三套浏览器验收的 1440 / 390 / 320px / 深色四布局全部通过，无脚本错误、外网请求或溢出；实际验证后台任务存在时读取与 JSONL 下载均可完成，原文和新增记录保留。截图分别为 `sub2api-redaction-browser-yOrlO3`、`sub2api-clear-browser-zzxTFB`、`sub2api-repair-browser-ZSrBwi`，桌面与 320px 完成 / 暂停状态已视觉复核。中间复验曾因既有大文件测试 15 秒等待过短失败，按上文只调整该测试等待后单独及最终完整复验通过，未提高生产配额或网络超时。

生产只读审计中的原文未用于测试；无新增依赖、环境变量或手动服务器配置。本地正式页面预览以虚构数据和临时 SQLite 启动，地址 `http://127.0.0.1:20195/preview`，健康检查通过；仅本地回环监听，不连接生产、真实模型或外部存储。请求端口 19965 已有其他服务，保留原服务并清理本轮失败启动 / 诊断进程后改用独立端口。用户随后明确要求提交 GitHub，本轮仅提交本节运营中心功能与对应台账到 main，保留其他服务、部署配置、只读审计报告及独立 Demo 等无关差异；推送后核验自动测试及双架构镜像，实际结果以最终回复为准。不部署服务器，也不执行生产历史重处理。

## 2026-11-19：单条日志脱敏误替换只读核查

用户指定请求 `7ee867ea95ed1f7c08ed4b2cf35dc2b9`，要求连接服务器比较原文 / 副本并判断敏感性。只读查询该条，独立低优先级临时进程内解密及同策略追踪，不初始化 / 修改数据库、重处理、导出、推送、重启或部署；不复制原文或密钥到本地。仅新增匿名化报告 `operations-center/docs/conversation-redaction-audit-20261119-7ee867ea.md`，保留所有无关差异，不修改正式源码、配置或测试，不提交 / 推送。

原文摘要校验通过，同版引擎 6 / 策略 9 重放与现存两侧副本逐字节一致，无自定义规则。906 次命中中 personal 的 135 个值全部是工具定义名，共 496 次，并使原来可解析到定义的 421 次原生工具调用全部失配；另确认电话类误伤日期 / 进程表 / 参数 / UUID、秘密规则误伤工作目录 / 比较符 / 变量引用、浏览器参数误判金融、业务 id 误判证件、回环 IP 和 Git SSH 地址被不当替换。保留真实凭据、设备标识和实际个人 / 网络信息的保护建议，不把所有命中都判为误报。现有签名警告导致副本选择回退原文的行为单独记录，未执行任何实际外发。报告说明仅运营中心即可修复及历史原文重建边界；本轮只有文档变化，无需重复代码测试。

## 2026-11-19：重新制作检测平台 / AI 平台 / 分组三层配置 Demo

用户纠正参数混放，明确要求重新生成 Demo，确认后再修改正式功能。本轮仅新增 `degradation-detector/scripts/provider-hierarchy-demo/` 独立交互原型及本节记录，不改正式页面、API、数据库、凭据或检测服务，不提交 / 推送、发布镜像或部署；保留旧原型、正式预览和全部无关差异。

- `index.html`、`demo.css`、`demo.js`：三层结构为满血 AI / TestLLM 检测平台的唯一接口设置，其下 Sub2API ChatGPT / Claude / Gemini 平台的共享参数，再到对应分组的详细配置。满血 AI 的模型 / 上游 / 思考等级 / 服务档位及糖果 / 鹈鹕项目，与 TestLLM 的协议 / 模型 / 上游 / 缓存 / 思考签名分开展示及存储；不同第三方、不同 AI 平台、分组覆盖相互隔离。分组支持独立启停、Key、参与项目、继承 / 覆盖模型、上游、专有选项及超时；提供平台运行设置、模拟计划、单组 / 本平台模拟检测与执行快照。
- `preview.cjs`：只提供固定静态资源及现有本地图标，绑定 loopback，所有写请求返回 405，CSP 禁止真实网络连接，无生产配置或数据库依赖。
- `browser-check.cjs`、`README.md`：独立 Chrome / Playwright 四布局交互验收、原型边界及运行说明。演示配置使用独立 LocalStorage，只保留 Key 配置状态，输入原文不保存；地址改变保留状态。所有任务与历史为虚构数据。

验证：服务语法检查 76 个 JavaScript 文件通过，独立 Chrome / Playwright 的 1440px、390px、320px 及深色四布局全部通过，无页面脚本错误、外网请求或写请求。覆盖两家参数字段隔离、AI 平台隔离、分组继承 / 覆盖与恢复、Key 留空及修改地址保留状态 / 输入原文不落盘、无 Key 启用拒绝、完整思考等级与自定义、保存刷新、模拟单组 / 批量及历史快照、计划独立与重复时间拒绝、四个时间控件窄屏换行、弹窗输入位于独立底栏上方和直达分组链接。截图 `sub2api-provider-hierarchy-lADNT1`，桌面两家表单、320px 列表 / 固定时间 / 分组弹窗与深色已视觉复核；固定时间窄屏溢出在复验前修正，原文凭据始终未落盘。

独立预览已启动 `http://127.0.0.1:19964/admin/config`，使用虚构示例与独立浏览器存储，无真实任务或后台自动执行。补充图标在深色背景中的显示，仅改新 Demo 样式并定向验证。正式 `admin/`、`src/`、`tests/`、依赖与配置均未修改，不运行生产后端全量测试、不提交 GitHub 或部署；此方案须经用户确认后再另行修改正式功能。

## 2026-11-19：减少导出与推送的内存中断

用户要求再次检查导出及推送，尽量避免内存中断。本轮发现此前大正文直出仅用于下载，推送仍有统一堆估算、完整 JSON 字符串 / Buffer 和临时内存错误消耗重试次数等问题。仅修改运营中心，保留主站 / 采集、原加密归档、服务器配额、192 / 256 MiB old-space、默认限速、网络重试上限和全部无关差异；不连接或部署服务器。

- `operations-center/src/services/conversation-envelope.js`、`src/conversation-push-store.js`：v3 / v4 推送也由原始副本直接生成相同正文，避免不外发的摘要和重复解码；v1 / v2 保持原格式。增加共享单副本准入，分别预留总内存和堆，另留 16 MiB 发送开销，仅独立推送进程允许一次 GC 恢复。内存错误返回 pending 并扣回本次尝试，保留其他错误的原次数、租约、退避、副本冻结和原文回退。
- `src/conversation-jsonl-store.js`：规划 / 上传复用直出和单副本预算；内存不足不耗尽次数或漏行，卷上传保留 UploadId、已确认分片和成员，延后自动重试。生成器及 `src/services/conversation-jsonl-transport.js` 换行后释放上一条正文，保留单个 8 MiB 分片、前缀校验和最终摘要。
- `src/services/conversation-push-transport.js`、`conversation-jsonl-format.js`：Webhook / 单条 S3 JSON 用共享有界 JSON 分块，先计算 Content-Length / SHA-256，再背压发送；避免完整 JSON 字符串 / 发送 Buffer，输出字节、幂等键、签名及 DNS 限制保持。约 256 KiB 让行并复核取消 / 规则，退出销毁流；Webhook 必须写完正文并收到成功响应才能报告成功。
- `conversation-push-service.js`、`conversation-push-worker.js`、`conversation-push-supervisor.js`：单条与 JSONL 正文任务互相避让，独立推送进程启用 GC 和独立预算，不提高堆上限。`conversation-export-service.js`、`conversation-export-worker.js`：导出临时内存窗口从 5 秒延长至 30 秒，启动前同样等待，不提前启动进程；支持取消 / 会话失效，队列超时覆盖等待及启动，原恢复门禁保持。
- `tests/conversation-envelope.test.js`、`conversation-push.test.js`、`conversation-jsonl.test.js`、`conversation-jsonl-resume.test.js`、`conversation-export.test.js`：增加 / 更新格式一致性、三目标 20.1 MiB 隔离进程推送、连续内存不足不耗尽次数及恢复、分片保留续传、超过旧 5 秒窗口、启动前恢复 / 取消。`conversation-s3-fixture.js` 增加校验字节长度 / 摘要的虚构 Webhook 和单条 S3 接收，不访问真实外部目标。说明文档与本台账记录资源边界和自动恢复行为。

`src/services/conversation-jsonl-service.js`：在异步上传清理后再次复核优先级，活动上传期间拒绝重复 tick，避免空档抢占单条发送；真实接收器增加同进程两种目标互相避让验证。`public/conversation-push-ui.js`、`public/index.html`：内存结果说明正文与进度保留，刷新静态版本；不把旧 failed 任务误称为自动恢复。`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md`：说明 30 秒等待、自动退避不耗网络次数、旧失败任务需手动重试和真实资源边界。远端 HTTP / SDK 错误不能伪装成本地内存错误，沿用网络上限。

验证：npm run check 通过，标准串行运营中心完整 **677 项测试全部通过，0 失败 / 跳过**，约 228 秒，日志 `sub2api-delivery-memory-full-20261119.log`。包含三个目标的真实 256 MiB old-space 子进程各自完整推送 20.1 MiB 副本、连续内存不足后恢复、已确认分片不重复上传、同进程任务避让、导出超过旧 5 秒窗口后恢复、启动前取消 / 恢复、未写完不能误报成功和外部错误不能绕过重试上限；旧各版本字节 / 重启 / 脱敏回退回归保持。早期 120 项专项通过，随后新增两项错误回执专项通过；最终全量已纳入全部新增项。

正式 Chrome / Playwright 下载与推送两套 1440px、390px、320px、深色布局全部通过，无页面脚本错误、外网请求或溢出，截图分别为 `sub2api-conversation-browser-0mTkFB`、`sub2api-push-browser-szfNxm`。只使用临时虚构 SQLite 和 loopback 接收器，未读取生产正文、请求真实模型或外部 Bucket。沿用既有提交授权仅发布本节对应的运营中心改动和台账，GitHub 自动构建及镜像结果以最终回复为准，未部署或修改服务器。

原文和每条完整解密仍需有限内存，极大单条 / 持续低内存无法承诺绝不失败；优先保证主站可用，不移除 OOM 保护或自动扩容。资源不足导致等待 / 排队不等于已经送达，仍需最终完成回执。

## 2026-11-19：按 AI 平台共享第三方检测参数并保留地址变更后的 Key

用户明确要求取消“检测网站或上游地址变更必须重填 Key”，并澄清平台指 Sub2API 的 ChatGPT / Claude 等 AI 平台。本轮沿用 GitHub 提交授权，调整正式独立管理页面、配置及批量任务，不部署服务器，保留无关差异。

- `degradation-detector/src/provider-config.js`、`provider-store.js`、`provider-detection.js`：新增可选 AI 平台共享参数，统一其全部分组 / 类别的上游、模型与思考等级等；旧配置无平台字段仍兼容，旧独立参数仅在明确修改 / 统一该平台后清除。专用 Key 保持按分组 / 类别加密及重复检测，取消 URL 绑定与重填校验，旧 `key_destination` 列保留但不参与启用判断；缺失 / 损坏凭据、公网 HTTPS 校验、版本冲突及执行快照保护保持。
- `src/provider-routes.js`：管理员配置移除重填状态，批量接口增加可选 AI 平台筛选，维持角色、分组范围、CSRF、限流及原空请求兼容。
- `admin/provider-config.js`、`provider-config.css`、`index.html`：三个页签改为统一第三方接口 / AI 平台配置 / 检测计划，平台内单套参数及各分组的三类勾选、Key 专用弹窗；输入新 Key 更新同分组三类别，留空保留旧凭据。六档思考等级与自定义、旧配置手动统一、当前平台批量任务及原有配置折叠区保留。
- `tests/provider-detection.test.js`、`provider-server.test.js`：验证地址修改沿用密文、实际新地址提交、旧字段兼容、平台共享与隔离、旧参数渐进统一、非法参数原子拒绝、历史 / 活动任务边界及批量范围。
- `scripts/provider-browser-check.cjs`：改为正式新交互，覆盖四布局、共享参数 / 自定义等级保存刷新、分组开关 / Key、地址修改无重填、单组与平台批量及旧功能入口；使用临时虚构数据，拒绝真实外网。`README.md` 同步操作、兼容与升级说明。

验证：语法检查 73 个 JavaScript 文件通过，完整服务 **203 项测试全部通过，0 失败 / 跳过**；新后台及结果页在 1440px、390px、320px、深色模式全部通过，无页面脚本错误或外网请求。覆盖共享接口、平台参数 / 自定义等级保存刷新、三类别 Key、地址变更不重填、按平台批量、独立计划及嵌入作品；增加页签完整可见和类别选择文字宽度检查。正式截图 `sub2api-provider-browser-nkMnlQ`，桌面接口与 320px 平台页已视觉复核。原有模型身份浏览器回归四布局全部通过，截图 `sub2api-model-browser-XybahY`。仅使用虚构数据与本地临时数据库，未使用真实第三方凭据或请求真实模型。

本地新预览 `http://127.0.0.1:19963/admin/config?demo=1` 已启动，保留旧预览。无新增必填环境变量、依赖或手动数据库迁移，不改计费或现有模型身份模块；既有数据卷与 `.credential-key` 必须保留。提交前核对远端、暂存范围及差异空白，推送与双架构镜像核验结果以本轮最终回复为准，不连接 / 部署服务器。

发布复核补充：`admin/provider-config.js` 对仅使用旧类别默认值、没有分组覆盖的平台也显示“统一平台参数”入口及未统一状态，`provider-config.css` 支持窄屏标题与按钮换行。`provider-browser-check.cjs` 增加未修改保存仍保留旧参数、显式点击统一的验证；73 文件语法与完整四布局浏览器复验均通过，无脚本错误或外网请求，最终截图 `sub2api-provider-browser-geUnYV`，320px 未统一平台页已视觉复核。后端未变，沿用完整 203 项测试结果。

## 2026-11-19：修复 20.1 MiB 大正文 JSONL 导出误拒绝

用户升级后报告最近 100 条在第 42 条后中止，单条副本约 20.1 MiB。本轮延续既有导出问题修复与 GitHub 提交授权，仅改运营中心，不调整主站、采集器、服务器配置、容器内存或下载堆上限，不连接 / 部署服务器，保留所有无关差异。已用虚构同等大小记录及相同前 42 条回退分布复现：旧路径把副本乘 8 后同时压入 192 MiB old-space，虽大量 Buffer 使用外部内存仍被错误拒绝。未读取生产该请求正文，不能由本地复现断言线上没有其他资源问题。

- `operations-center/src/services/conversation-memory.js`：增加独立总内存 / V8 堆预算，各保留 32 MiB 余量；既有单预算调用仍取两者最小值，原归档 / 脱敏 / 推送保护行为保持。`conversation-export-data.js`：分别按单份最大副本的 8 倍 / 4 倍加 1 MiB 准入；新增直接输出记录入口，保留快照、规则、排除、原文回退与权限校验，不预加载正文或截断 / 跳过大条。`conversation-export-worker.js`：使用直接输出，恢复等待分别观察两份预算，保留一次 GC 重试、最多 5 秒等待和预算未改善时不重复解密。
- `src/services/conversation-envelope.js`、`src/conversation-push-store.js`：共享内部 formatter 选项，下载由原始副本直接生成现有 `request_id` / `request` / `response`，省去不外发的内部 checksum 和中间正文转换；二进制帧避免无用 Base64 解码。默认推送仍走原路径，v1 / v2 / v3 / v4 及固定任务格式不变。`src/conversation-log-store.js`：AES-GCM 完整认证后，final 无尾字节时省去明文整份复制，损坏、错 AAD 和截断仍拒绝。
- `tests/conversation-export.test.js`：新增旧路径失败的 20.1 MiB / 100 条场景和 24 MiB WebSocket 场景，验证中文、请求 ID、顺序、全部消息、空帧 / 二进制、回退计数、摘要、密文不变与退出释放，实际导出子进程仍使用 192 MiB old-space；`conversation-export-worker-fixture.cjs`：内存暂停夹具适配独立预算并透传 formatter。`conversation-compatibility.test.js`、`conversation-envelope.test.js`、`conversation-logs.test.js`：覆盖预算独立 / 旧调用兼容、直出与旧路径逐字节一致（文本 / SSE / 压缩 / WS / 无效字节 / v3 / v4）、请求 ID / 解压预算门禁和加密认证拒绝。
- `docs/conversation-logs.md`：补充独立预算、减少复制、有限恢复及真实资源边界。保持单并发、低优先级、2 MiB/s 默认限速、采集优先和取消 / 会话 / 规则 / 删除保护；无需新增依赖、环境变量或服务器配额。

修复前新增两项真实 HTTP 大条复现均失败，20.1 MiB 例在 42 条后中止；修复后两项通过，临时内存恢复 / 超时 / 取消 / 规则变化四项通过。npm run check 通过；82 项专项通过；标准串行完整 **666 项测试全部通过，0 失败 / 跳过**，约 200 秒，日志 `sub2api-export-large-tests-20261119.log`。

正式 Chrome / Playwright 的 1440px、390px、320px 与深色四布局全部通过，包括实际下载字节 / 请求 ID、原文回退、内存等待、取消、刷新重下、采集优先及既有查看 / 重处理 / 模型门禁流程，无页面脚本错误、外网请求或溢出；截图 `sub2api-conversation-browser-e5rGeg`。沿用前次源码发布授权提交到 main，推送后核验自动测试、双架构运营中心镜像与提交标记，实际结果以本轮最终回复为准；不更新当前服务器。本轮不读取生产正文或请求真实模型 / 外部 Bucket，未承诺任意日志大小或严格零共享资源成本。

## 2026-11-19：统一满血 AI 思考等级并支持手动输入

用户要求鹈鹕检测与糖果检测列出相同完整等级，并支持手动输入。本轮修改正式服务的默认参数与分组独立参数，不修改原有本地检测、模型身份、计划、历史或计费，保留无关差异。

- `degradation-detector/admin/provider-config.js`：糖果 / 鹈鹕统一列出 low、medium、high、xhigh、max、ultra，并提供“自定义”输入；切换预设同步实际参数，自定义保存、刷新与分组覆盖保留原值。
- `src/provider-config.js`：去除鹈鹕三档限制和固定枚举，接受去首尾空白后的非空值，最长 64 字符且不含控制字符；既有 low / medium / high 配置继续兼容，无迁移。适配器继续按执行快照透传，不自动降档，第三方拒绝仍保存错误。
- `tests/provider-detection.test.js`、`provider-server.test.js`：覆盖所有预设、自定义默认 / 分组参数的 HTTP 保存、任务快照与实际提交、非法值拒绝及第三方拒绝不降档；全局遗漏分组校验改用缺失模型，保留原验证边界。
- `scripts/provider-browser-check.cjs`：增加四布局下完整选项、自定义输入有效性、保存刷新、分组覆盖和执行快照检查。`provider-preview.cjs` 与新增 `provider-preview-artwork.html` 将原有虚构作品作为正式预览独立夹具，修正其依赖未提交早期 Demo 的问题，原 Demo 文件保留。
- `README.md`：补充完整预设、自定义限制、透传与第三方支持范围。

语法检查 73 个 JavaScript 文件通过，完整服务 197 项测试全部通过，0 失败 / 跳过。首轮浏览器脚本因新增连续保存触发现有每分钟 10 次限流（HTTP 429）；各布局改用独立临时服务与数据库，保留生产限流设置，随后 1440px、390px、320px 及深色模式全部通过，无页面脚本错误、外网或真实第三方请求。覆盖完整选项、ultra 保存、自定义默认 / 分组值保存刷新、必填校验及实际执行快照；截图 `sub2api-provider-browser-h4aWI0` 的桌面默认值与 320px 分组弹窗已视觉复核。沿用本会话的 GitHub 发布授权提交此功能修正；不连接、更新或部署服务器，不使用真实第三方凭据或发起付费模型请求。

各布局追加独立外网计数断言后完整浏览器验收再次通过，最终截图目录 `sub2api-provider-browser-0Q9ZVp`。新增本地正式页面预览 `http://127.0.0.1:19962/admin/config?demo=1`，临时虚构数据且禁止真实上游请求；保留原有预览。推送及双架构镜像核验结果以本轮最终回复为准。

## 2026-11-19：发布导出内存与中断重试修复

用户明确要求提交 GitHub，并确认下载完成后是否自动释放内存。本轮仅发布下节“修复中断重试与大正文 JSONL 导出内存误拒绝”对应的运营中心实现、页面、测试、验证脚本及说明到 main；下节的“未提交 / 推送”描述实现当轮状态。台账仅暂存本节及该功能节，保留其他服务、域名部署、备份、只读生产报告、独立 Demo 等无关差异。不连接 / 部署服务器、不修改生产配置或启用真实外部推送。

沿用源码未变后的 npm run check、完整 660 项测试（0 失败 / 跳过）及正式 Chrome 四布局验证。本轮追加 loopback 虚构 2 MiB 正文的生命周期实测：正常完成与主动取消两种情况下，对应子进程 PID 均已由操作系统确认退出，导出 child / current / active / 正文 entry 清空、队列为空；主进程只保留小型任务元数据。`operations-center/docs/conversation-logs.md` 补充自动回收边界：完成 / 失败 / 取消 / 断连均结束导出进程，常驻服务和系统缓存仍可能计入容器总内存，不要求指标归零。无源码、测试或配额追加改动，无需重复全量测试。

提交前核对远端 main、暂存范围及差异空白；推送后核验 GitHub 自动测试、双架构原生构建及运营中心 latest 镜像的提交标记，实际提交 / 发布结果以本轮最终回复为准。源码发布不会自动更新当前服务器。

## 2026-11-19：修复中断重试与大正文 JSONL 导出内存误拒绝

用户报告中断下载、刷新后导出最近 100 条在第 11 条后失败，提示导出内存不足。仅本地修改运营中心，未连接生产服务器、修改配置、部署、提交 / 推送 GitHub，不改主站、采集器、加密归档格式、脱敏引擎、推送输出或计费，保留无关差异。代码确认旧准入将原文 + 脱敏副本总存储量再乘 8，误把一次只读一份的成本叠加；另外复现取消正在启动的进程后，原启动错误会误结算新排队下载。尚未读取生产内存 / 正文，不能将本地复现等同具体线上记录的全部根因。

- `operations-center/src/services/conversation-export-data.js`：在已有只读快照复核内查询两份密文的 length 标量，按实际可读副本及潜在原文回退的最大长度预留，保留原倍率、堆 / cgroup 保护与单条预算；不把两份相加、不预加载正文。真正不足保留明确失败，说明请求 ID / 副本大小及单纯减条数不一定有效，不截断或跳过。
- `src/services/conversation-export-worker.js`、`conversation-export-service.js`：每条输出的正文 / 迭代器使用独立作用域，内存压力时只在低优先级导出进程回收已释放对象，最多等待 5 秒重新准入 / 解压；一次回收重试后仅预算回升至少 1 MiB 才再次准备，避免持续重读 / 解密大正文。期间继续会话、规则、记录删改、取消和采集优先检查。192 MiB old-space、容器配额、限速、背压、完成回执与摘要不变；无明文落盘或主线程回退。
- `src/services/conversation-read-service.js`：增加内部 worker 启动参数选项，使仅导出进程启用 GC；原读取参数不变。进程启动失败仅作用于开始等待时的原队列项，若该项已取消则不结算新排队请求，沿用退出等待与单进程门禁。
- `public/conversation-export-ui.js`、`index.html`：区分临时内存等待与采集优先暂停，刷新静态版本。`tests/conversation-export.test.js`、`tests/conversation-export-worker-fixture.cjs`：加入双副本大正文、100 条含 4 条 5 MiB 正文 / 原文回退、启动取消后替代下载、临时内存恢复 / 超时 / 取消 / 规则变化及在途采集验证；`package.json` 加入新夹具语法检查。`scripts/conversation-logs-live-browser-check.cjs` 验证真实内存等待提示、取消、刷新后重新下载及请求 ID 不变；`docs/conversation-logs.md` 说明内存等待、中断与完整下载判断。

修复前新增三项复现均失败：双副本内存误拒绝、100 条混合数据在 11 条后下载中断、取消启动时新下载被误报 503。修复后三项均通过；完整专项 / 语法 / 页面验证结果完成后补记。

最终验证：npm run check 通过；按仓库既有单文件并发设置运行完整 **660 项测试全部通过，0 失败 / 跳过**，约 193 秒，日志保存在本机临时目录 `sub2api-export-memory-tests-20261119.log`。新增内存恢复 / 超时 / 取消 / 规则变化专项全部通过，并断言预算不变时最多两次准备、等待期间实际接收新归档、原密文不变及进程退出释放。阶段性双文件默认并发验证有一项既有读取用例的 SQLite BUSY，未修改该用例或放宽产品锁保护；最终仓库标准串行全量验证通过。

最终正式 Chrome / Playwright 的 1440px、390px、320px 和深色场景全部通过，覆盖真实内存等待提示、取消、刷新后重新下载、字节 / 请求 ID / 原文回退、原有查看 / 策略 / 重处理等完整流程，无页面脚本错误、外网请求或新增溢出。最新截图目录 `sub2api-conversation-browser-HyluG3`，前一轮 `sub2api-conversation-browser-4nJu3D` 的桌面 / 320px 内存等待界面已视觉复核；收紧 CPU 重试门禁后再跑全部四布局仍通过。未增加服务器环境变量或资源配额，未读取生产正文、不连接 / 部署服务器、不提交 / 推送 GitHub，线上尚未生效。

## 2026-11-19：发布多第三方降智检测

用户明确要求提交 GitHub，并询问服务器升级兼容性与后续配置。本轮发布下节“正式实现多第三方降智检测”对应的正式服务源码、界面、测试、正式页面预览脚本和说明到 main；下节“未提交 / 推送”记录实现当轮状态，本轮已获得源码发布及既有 GitHub Actions 构建核验授权。仅暂存本节及正式实现节，不包含早期独立 Demo、未关联菜单 SVG、其他服务、域名维护及其台账差异，不连接或更新生产服务器。

`degradation-detector/README.md` 补充升级步骤：沿用现有 `.env`、端口、数据卷与 `.credential-key`，新表自动建立，原配置 / Key / 历史和模型身份保留；新服务默认关闭且不自动复制旧凭据，旧计划继续运行，切换后需按需停用以避免重复检测。新第三方需独立启用、配置公网 HTTPS 模型网关、模型、分组专用 Key 与计划，先单组实测；5h 缓存连接可选，通用反代不变，路径白名单需补充。`.github/workflows/docker-publish.yml` 增加降智检测独立 Linux 语法 / 全量测试作业，纳入镜像构建前置检查；使用现有 Node 22 与锁文件，不变更服务依赖或部署配置。

沿用正式页面四布局及旧功能浏览器验收结果。发布前复核正式提交范围、语法、全量测试和差异空白；推送后检查远端提交及检测服务双架构镜像发布，最终结果以本轮回复为准。真实第三方凭据、额度及生产网关端到端测试仍待服务器管理员配置后执行，本轮不发起真实模型请求、不更改计费或部署。

## 2026-11-19：正式实现多第三方降智检测

用户确认 Demo 后明确要求“开始帮我改造实现”。本轮将正式服务的 `/results` 改为满血 AI / TestLLM 结果页，满血 AI 下分糖果 / 鹈鹕；`/admin/config` 沿用独立页面及既有管理员权限。原有自定义检测、HTML 复核与模型身份功能保留，原降智结果增加 `/legacy-results` 入口，不重写旧记录，不自动迁移凭据或发起真实第三方任务。仅本地开发验证，不提交 / 推送、发布镜像或部署；保留无关改动，包括 README 既有菜单 SVG 说明。

- `degradation-detector/src/provider-config.js`、`provider-store.js`：三个类别独立的默认 / 分组覆盖配置、专用 Key、版本检查、固定时间 / 间隔计划及 SQLite 表。凭据沿用 AES-GCM 库并绑定分组和类别，检测网站 / 上游地址变更必须重新填写 Key；历史保存执行时参数和摘要。新服务默认关闭，旧配置不会被自动借用为新凭据。
- `src/provider-detection.js`、`provider-results.js`、`provider-http.js`：核对当日公开文档 / 前端实际契约后接入满血 AI 直接 `candy` / `pelican` 任务和 TestLLM 的 `iq` / `cache` / `think` 独立任务、SSE 完成事件与报告。限制公网 HTTPS / DNS、固定目标地址、禁止重定向、响应上限与总超时；仅保存结果白名单，屏蔽已知 Key。持久化每个分项编号，已知任务重启续查，不明提交不重发；限流等待与有界只读重连，不把顶层成功视为通过，不虚构首字耗时、缓存或提示词。
- `src/provider-routes.js`、`server.js`、`scheduler.js`、`maintenance.js`：接入完整配置、列表 / 详情 / 24h 历史、管理员手动 / 批量任务与历史清空；复用实时管理员、CSRF、频率限制和当前可用分组交集。结果与预览再次校验当前平台、分组及启用状态，签名不替代权限，作品保留 sandbox / CSP。纳入启动 / 关闭、空闲维护和分组 / 类别保留策略，保护最近 60 条与活动任务。
- `public/provider-results.html`、`provider-results.js`、`provider-results.css`：正式多级页签、搜索 / 平台 / 状态筛选、分组倍率、真实 5h 缓存、24 次历史柱与排除异常的近期通过率；TestLLM 按 GPT / Claude 表格、分项结果和 24h 明细呈现。提供历史参数、第三方实际提示词 / 回答 / 作品 / 源码，未返回则明确缺失；前台只读，权限收回时关闭已打开详情。`public/index.html` 增加从旧历史返回第三方结果的入口。
- `admin/provider-config.js`、`provider-config.css`、`index.html`、`app.js`：独立后台接入 / 分组 / 计划三视图、分组覆盖与凭据状态、单组 / 当前类别批量队列回执、历史清空。新旧配置独立保存，原有检测和模型身份设置置于可展开区域。分组编辑参数区独立滚动、固定独立底栏，支持窄屏完整聚焦 Key 输入；配置 / 原始 Key 不存浏览器 LocalStorage。
- `tests/provider-detection.test.js`、`provider-server.test.js`、`provider-http.test.js`：新增配置、适配器、重启 / 分项续查、限流 / 超时、隔离 / 清理、权限 / CSRF / 原子保存、24h 游标、签名预览和受限 SSE 验证；`tests/server.test.js` 更新正式新页面资源断言并保留旧页面验收。
- `scripts/provider-preview.cjs`、`provider-browser-check.cjs`：正式页面的隔离虚构数据预览和四布局验证；`scripts/model-browser-check.cjs` 将旧检测验收入口改为 `/legacy-results`，展开后台兼容区，并支持指定 Chrome 路径。`package.json` 增加 `preview:providers` / `test:providers-ui`；`README.md` 记录契约、专用 Key 流向、计划、旧历史兼容和本地验证，无依赖版本或生产环境变量改动。

首轮验证：完整服务 193 项测试全部通过，0 失败 / 跳过；新页面 Chrome / Playwright 的 1440px、390px、320px、深色场景通过，无页面脚本错误或外网请求，截图 `sub2api-provider-browser-jx1SR3`，桌面前台 / 后台与 320px 分组弹窗已视觉复核。旧自定义检测与三渠道模型身份完整浏览器验收也通过，截图 `sub2api-model-browser-LUDikM`。随后补充配置全量有效性、缺失百分比范围、权限收回时清空详情等复核，最终验证在下方补记。未使用真实第三方凭据或发起付费模型请求，未连接生产数据库。

最终验证：语法检查 **73 个 JavaScript 文件通过**，完整服务 **196 项测试通过，0 失败 / 跳过**；最终继承模型展示复核后，相关服务 / 配置 / 权限 / 传输专项 **27 项再次通过**。新前后台四布局浏览器验收再次全部通过，追加了分组权限撤回清空弹窗、独立上层菜单 iframe 中的签名作品预览，均无页面错误、外部网络或付费模型请求。最终截图目录 `sub2api-provider-browser-gyKUHu`，之前完整截图 `sub2api-provider-browser-0dzc3W` 的桌面 / 深色 TestLLM 与 320px 明细已视觉核对；旧功能回归仍通过。`scripts/model-preview.cjs` 同步旧历史预览输出地址，README 补充反向代理路径白名单。

启动正式页面的独立 loopback 模拟预览 `http://127.0.0.1:19961/results?demo=readonly`（PID **38004**），后台 `/admin/config?demo=1`；healthz / 新页面 HTTP 200，TestLLM 返回两组模拟记录。使用临时 SQLite，真实外部检测和数据下载被禁用；保留原有 Demo 等预览进程。真实第三方凭据、额度与生产上游端到端联调尚未执行，当前线上服务不变，无部署 / 提交 / 推送。

## 2026-11-19：发布导出与推送请求 ID 修复

用户明确要求提交 GitHub。本次仅发布下述“导出与推送补回网关请求 ID”对应的运营中心实现、界面、测试、页面验证脚本与接入说明到 main；该节“未提交 / 推送”描述实现当轮状态，本次授权源码发布和既有 GitHub Actions 构建核验。维护台账仅暂存本节及该功能节，保留多第三方检测 Demo、附属容器部署、域名迁移 / 备份、只读生产排查、其他模块和独立演示等无关差异。

沿用前轮 npm run check、完整 653 项测试（0 失败 / 跳过）及下载 / 推送两套正式 Chrome 四布局验证；不改已验证产品源码。提交前核对 origin/main、暂存范围、格式版本兼容与差异空白，提交后核查 Linux 测试、双架构原生构建和运营中心镜像发布。新下载 / 新任务均输出 request_id / request / response，旧任务继续原格式和续传字节，无自动历史重发。无需修改服务器配置；本轮不连接、更新、重启或重新配置服务器，不修改主站 / 采集器、加密归档、脱敏引擎或计费，不启用真实外部推送。具体提交与远端结果以本次最终回复为准。

## 2026-11-19：多第三方降智检测确认 Demo

用户要求先制作最终交互 Demo，确认后再进行正式开发。本轮仅新增 `degradation-detector/scripts/multi-provider-demo/` 独立预览和本节台账，不改正式检测服务、API、权限、配置、数据库、模型身份检测或计费，不提交 / 推送或部署；保留全部无关修改。

- `index.html`、`demo.js`、`demo.css`：前台一级 Tab 为满血 AI / TestLLM；满血 AI 下有糖果 / 鹈鹕子 Tab，复用既有卡片、分组倍率、5h 缓存和历史柱状图的形式，通过绿色、答案不符 / 疑似降智红色、异常黄色；异常不计入通过率。TestLLM 按用户截图分 GPT / Claude 列表展示推理、缓存、首字耗时、状态和 24 小时记录。支持筛选、历史明细、演示提示词 / 原始结果及鹈鹕作品 / 源码。
- 后台同一独立 Demo 包含第三方接入、分组 / 模型与独立计划三个页面；三个检测类别分别保存启用、默认 / 分组参数、分组专用 Key 的模拟配置状态、固定时间 / 间隔计划、手动任务回执。配置仅存当前浏览器专用 LocalStorage，输入的模拟 Key 原文丢弃、不落盘。历史保留执行时的模型和参数，不因新设置重写旧样本。该原型不实现实际鉴权或服务端凭据存储。
- `preview.cjs`：仅绑定 127.0.0.1，固定静态资源白名单，无生产依赖 / API、数据库、后台调度或第三方代理；仅 GET / HEAD，写请求 405。CSP 禁止网络连接，官方外链只在用户点击时新标签打开。
- `pelican.html`：独立、无脚本的虚构作品，sandbox iframe 展示；`/pelican-source.js` 从同一文件生成源码文本，保证预览与源码一致。
- `browser-check.cjs`、`README.md`：独立 Chrome / Playwright 浏览器验收与本地启动说明。所有检测结论和任务结果均为虚构样本；TestLLM 多列为拟议汇总展示，未宣称其智商页面单一接口同时返回缓存 / 延迟；正式集成须在确认后核对各项实际服务契约。

验证：服务 `npm run check` 检查 60 个 JavaScript 文件通过；独立 Chrome / Playwright 在 1440px、390px、320px 和深色偏好下全部通过。覆盖三类检测切换、按实际样本计算统计且排除异常、绿色通过柱、搜索 / 平台 / 状态筛选、24h 历史与执行时参数、提示词 / 作品及同源完整源码、配置保存 / 刷新 / 独立类别隔离、分组覆盖 / 禁用联动、TestLLM 跟随分组或指定模型、模拟 Key 不落盘、非法参数 / 重复时间拒绝、计划保存与单次模拟任务回执。无页面脚本错误、真实上游 / 外网请求或页面 / 弹窗横向溢出；表格在窄屏内部滚动。测试截图仅保存在本机临时目录 `sub2api-multi-demo-check-XB6WIA`，桌面结果、深色和窄屏管理 / 弹窗均已视觉复核。现有服务源码与依赖均未变动，不执行生产服务单元测试、Docker 构建或上线操作。

已启动独立后台 loopback 预览 `http://127.0.0.1:19960/results`（PID 46992），TestLLM 直达 `/results?provider=testllm`、鹈鹕直达 `/results?test=pelican`、后台 `/admin/config`，HTTP 200。保留原有预览，关闭本轮验收的临时服务与浏览器。正式鉴权、Key 加密与第三方契约接入仍需用户确认后开发；本轮仅交互原型。

最终窄屏复核将分组编辑改为参数区独立滚动、按钮使用独立底栏，聚焦控件时完整滚入参数区，避免底栏遮挡 Key 输入；浏览器脚本增加输入框与底栏位置校验。修正后重新通过完整四布局验收和 60 文件语法检查，无页面异常 / 外网请求，最新截图目录 `sub2api-multi-demo-check-lwaogB`，320px 弹窗已视觉确认。

## 2026-11-19：导出与推送补回网关请求 ID

用户要求核对导出缺少 requestid 的原因，并保证推送也带上。定位采集 schema 已验证 `request_id`，源表和紧凑元数据均保存，内部输出元数据也已读取；遗漏发生在前轮只投影 request / response 的对外精简层，因此下载、Webhook、S3 JSON 和 JSONL 一并受影响。本轮仅改本地运营中心输出，不改主站、采集器、归档正文、脱敏引擎或计费，不连接 / 部署服务器、不提交 / 推送 GitHub，保留无关改动。

- `operations-center/src/services/conversation-envelope.js`：新输出统一仅有 `request_id`、`request`、`response`，请求 ID 精确取已保存的网关字段，不改写正文内的厂商 ID 或同名字段；HTTP / SSE / 压缩 / WS / 二进制、脱敏与原文回退使用同一路径。内部表示版本升为 4，继续精确支持 v1 / v2 / v3；旧 v3 仍投影两字段，旧任务 ID、固定副本和分片字节保持。同请求不同尝试逐条输出，不按 request_id 去重；历史重新下载即带 ID，旧推送需重新预览安排新任务，升级不重置自动游标、不自动重发历史。
- `src/services/conversation-export-data.js`、`conversation-export-worker.js`：将请求 ID 纳入既有导出快照与变更检查；无效 / 缺失 ID 明确中止并返回专用错误，不能静默省略或用归档 / 投递 / 上游 ID 替代。`src/services/conversation-push-transport.js`、`conversation-jsonl-transport.js`、`src/conversation-jsonl-store.js`、`src/services/conversation-jsonl-service.js`：同类错误映射为 `EXPORT_REQUEST_ID` 且不自动网络重试，不假报完成，清理已知未完成分片；JSONL 分卷、行字节及摘要沿用共享投影，包含新增字段，无历史正文回写或数据库结构迁移。
- `tests/conversation-envelope.test.js`、`conversation-export.test.js`、`conversation-push.test.js`、`conversation-jsonl.test.js`、`conversation-jsonl-resume.test.js`：核对真实下载 / HTTP / S3 JSON / JSONL 的三字段与保存 ID 相等；覆盖原文、脱敏、回退、压缩 SSE、WS、同 ID 多尝试不丢行、缺失 / 无效 ID 明确失败且正文不变、下载中 ID 变化中止、异常冻结元数据阻止 Complete 并清理上传。旧 v1 / v2 / v3 重试、同日旧卷封卷与新卷隔离、数据库重开及真实多分片续传保持旧字节和已确认首片。
- `public/conversation-push-ui.js`、`index.html`：同步请求 ID 输出说明、异常提示及推送模块缓存版本。`scripts/conversation-logs-live-browser-check.cjs`、`conversation-push-browser-check.cjs`：实际下载 / 推送逐条核对 request_id，保留虚构数据、各布局、原 `.raw` 字节、回退及诊断验证。`README.md`、`docs/conversation-logs.md`、`conversation-jsonl-push.md`：同步三字段示例、ID 语义、重复尝试、旧任务升级与异常边界。本轮无需新增服务器环境变量、内存或 CPU 配额修改，只需后续授权升级运营中心才生效。

已验证：五组导出 / 推送 / JSONL 专项 **101 项全部通过，0 失败 / 跳过**，npm run check 通过，完整 **653 项测试全部通过，0 失败 / 跳过**（约 183 秒）。首轮正式页面下载验证通过桌面、390px 和 320px，深色场景在脚本直接修改临时夹具策略时遇到一次 SQLITE_BUSY；修改 `scripts/conversation-logs-live-browser-check.cjs` 的四处夹具策略设置，统一在读策略前以短 immediate 外层事务取得写锁，避免与既有后台子进程争用时升级读事务，并保留失败检查，不改产品的配置 / 归档逻辑；调整后单独语法检查通过。仅使用临时虚构数据和 loopback 接收器，未读取生产正文、请求真实模型或外部 Bucket，不将本地验证当作生产性能实测。

最终正式 Chrome / Playwright 的下载、推送两套完整流程均通过桌面 1440px、390px、320px 和深色偏好，实际外发 / 下载请求 ID 与保存值逐条一致，包含脱敏、原文回退和显式传输范围，未发现页面脚本错误、外网请求或新增布局溢出。截图目录 `sub2api-conversation-browser-egTMp0`、`sub2api-push-browser-orAYyQ`，两套桌面及 320px 已视觉复核。新增独立虚构数据预览 `http://127.0.0.1:19953/preview`（PID 49080），healthz / 推送模块均为 HTTP 200，确认包含请求 ID 输出说明和错误提示；保留旧预览。相关差异空白检查通过，产品源码在完整测试后没有再修改。本轮未提交 / 推送 GitHub、发布镜像或部署服务器，线上尚未生效；无新增服务器配置要求。

## 2026-11-19：发布精简正文与后台解压

用户明确要求提交 GitHub。本次仅将下述“精简对外正文并后台解压”和“导出与推送直接输出解码文本”涉及的运营中心实现、界面、测试、验证脚本和接入说明发布到 main；最终新输出仅有 request / response，阶段性的 v2 表示保留为兼容旧任务的内部路径。以下实现记录中的“未提交 / 推送”描述当轮状态，本次授权源码发布及 GitHub 构建核验。维护台账只暂存本节与这两节，保留附属容器部署、生产只读排查、域名迁移 / 备份、其他模块和独立演示等无关本地差异。

沿用刚完成的 npm run check、运营中心完整 642 项测试（0 失败 / 跳过）及下载 / 推送两套正式 Chrome 四布局验证，不改已验证源码。提交前核对 origin/main、暂存范围及差异空白，提交后核查现有 GitHub Actions 的 Linux 测试、双架构镜像构建和发布。无需新增服务器配置；本轮不连接、更新、重启或重新配置服务器，不启用外部日志推送，不修改主站、采集器、原加密归档、脱敏引擎或计费。具体提交与远端结果以本次最终回复为准。

## 2026-11-19：精简对外正文并后台解压

用户确认继续修改：新下载 / 新投递的 JSON 仅保留 `request`、`response`，去除外发 schema、用户元数据、来源、处理状态和摘要。运营中心内部继续保留这些信息及脱敏 / 原文回退、排除、范围与恢复保护；不改主站、采集器、加密归档、计费，不提交 / 推送或部署，不读取用户真实下载正文，保留无关改动。

- `src/services/conversation-envelope.js`：内部表示版本升为 3，仅用于稳定任务身份和序列化选择，不出现在新外发正文。普通两侧保留原 UTF-8 字符串，JSON / SSE 不解析重排。gzip / br / deflate / zstd 在独立后台受内存预算限制解压，保留 BOM 与数值写法；检查压缩输入消费长度，无法解压 / 非法文本 / 真正二进制以明确的 `data:application/octet-stream[;content-encoding=...];base64,...` 字符串保存完整原字节，不截断或跳过。内存不足明确失败，不因预算变化改成另一份输出。WS 两侧为按各自方向排序的消息字符串数组，非空原两侧正文作为首项，帧正文均保留；时间 / binary 等采集元数据留内部。
- `src/conversation-jsonl-store.js`、`src/services/conversation-push-transport.js`、`conversation-jsonl-transport.js`、`conversation-export-worker.js`：只在对外序列化处投影精简正文，分卷字节 / 摘要按实际输出计算；副本冻结、回退统计、Webhook 幂等头、S3 key / 元数据、上传分片 / 校验仍用内部状态。已有 v1 / v2 排队、重试和文件继续精确旧格式，不与新格式混卷，不自动重发历史；沿用既有格式版本列，不复制历史正文。
- `public/conversation-push-ui.js`、`index.html`：说明两字段正文、压缩解码和无法解码字节表示，实际副本在本地状态查看，更新输出模块缓存版本；前轮导出按钮的文本正文标识保留。`scripts/conversation-logs-live-browser-check.cjs`、`conversation-push-browser-check.cjs`：实际下载 / HTTP / S3 / JSONL 检查仅两键，以虚构正文和本地任务状态核验顺序、回退及原诊断，幂等标识从请求头检查，保留原始单侧下载校验。
- `tests/conversation-envelope.test.js`、`conversation-logs-fixture.js`：覆盖四种压缩、BOM / 数值精度 / SSE 不变、WS 双向及空帧 / 二进制、坏压缩 / 未消费尾部 / 非法 UTF-8 无损回退、内存不足不切换输出、旧 v1 / v2 原样序列化；共享读取辅助同时兼容内部表示和两字段正文。`conversation-export.test.js`、`conversation-push.test.js`、`conversation-jsonl.test.js`、`conversation-jsonl-resume.test.js`：真实下载 / HTTP / S3 解压正文、精简字段、内部回退 / 完整性状态保持，以及旧 v1 / v2 重开与续传字节一致；滚动用例按精简后的实际行字节调整测试上限，S3 key 断言解析 pathname 以兼容 SDK 查询参数。
- `README.md`、`docs/conversation-logs.md`、`conversation-jsonl-push.md`：统一新的两字段接收规则、WS 数组 / 特殊字节 data URI、后台解压和预算不足中止、内外诊断 / 回退边界、旧任务升级 / 重试 / 封卷 / 续传及幂等约定。现有 1 GiB / 1 核配置与限速不变，无新增强制服务器配置。

验证：npm run check 与运营中心完整 **642 项测试全部通过，0 失败 / 跳过**（约 175 秒），差异空白检查通过。真实 HTTP / S3 校验外发恰好两字段、gzip SSE 完整文本、幂等头 / key 与原归档不变；四种压缩、异常字节、WS 空帧 / 二进制和内存不足均有专项。旧 v1 / v2 单条重试以及真实多分片跨重开续传保持旧版本和已确认前缀，不重复上传首片。

正式 Chrome / Playwright 的下载和推送两套流程均在 1440px、390px、320px、深色偏好完整通过，无页面脚本错误、外网请求或布局溢出；截图目录 `sub2api-conversation-browser-k8lpk4`、`sub2api-push-browser-d6oSrd`，两套桌面及 320px 均已视觉复核。仅使用临时虚构数据及 loopback 接收器，没有读取生产正文、调用真实模型或外部 Bucket，不将本地验证当作生产性能实测。

新独立预览 `http://127.0.0.1:19952/preview` 已启动（PID 26776），healthz 200，已核验新静态模块；保留已有预览。未提交 / 推送 GitHub、发布镜像、连接或部署服务器，线上尚未生效；本次解压和精简只在运营中心独立后台，不改变主站请求路径、采集器、原加密归档或脱敏引擎。

## 2026-11-19：导出与推送直接输出解码文本

用户要求下载和推送直接使用已解码内容。本轮仅修改本地运营中心的输出表示，不改变主站、采集器、加密归档、脱敏 / 原文回退和计费，不连接或部署服务器、不提交 / 推送 GitHub，不读取或转换用户下载文件中的真实正文，保留全部无关改动。

- `src/services/conversation-envelope.js`（新增）、`src/conversation-push-store.js`：新导出 / 新推送统一 `sub2api.conversation.v2`，严格有效 UTF-8 的 Request / Response / 文本 WS 帧直接输出字符串，不 JSON.parse / 重排正文，保留大整数、数值写法、BOM、换行、SSE 分隔和原字段；每侧 / 每帧标记编码。压缩响应、二进制帧及无效 UTF-8 保留完整 Base64 并列原因，不强行转换或插入替换字符，不解压、不截断。校验摘要始终针对可按标记还原的原始字节，副本回退及异常标记保持。
- `src/conversation-push-store.js`、`src/conversation-jsonl-store.js`：仅加法增加任务和文件的 envelope 版本，已有任务默认 v1，新任务显式 v2；新批次 ID 和预览票据包含表示版本。单条重试与跨重启保持原版本，同日 / 同模型旧开放卷遇新版本先封卷，不混合格式，不改变已确认前缀。旧 v1 汇总 / 分片继续精确旧序列化，不重写历史正文或强制全量回填。
- `tests/conversation-envelope.test.js`（新增）、`tests/conversation-logs-fixture.js`：增加编码 / 原字节消费辅助，覆盖文本精确还原、JSONL 单行、Unicode / BOM / SSE / 数字写法、压缩 / 无效 UTF-8 / 二进制回退、空正文和 v1 兼容。
- `tests/conversation-export.test.js`、`conversation-push.test.js`、`conversation-jsonl.test.js`、`conversation-jsonl-resume.test.js`、`conversation-inspection.test.js`：更新真实下载 / Webhook / S3 JSON / JSONL 的文本断言，保留脱敏、原文回退和摘要验证。新增两种单条目标在旧表升级后 v1 重试整体相等、新历史批次使用 v2，以及旧日卷遇新版本先封卷且完整字节 / 摘要不变。真实分片用例将虚构大文本从 7 MiB 调为 9 MiB，保持去掉 Base64 膨胀后仍跨越第二片；覆盖已有首片成功、删除版本列模拟旧表后迁移重开、沿用原上传 ID 与不重复上传首片。
- `public/conversation-export-ui.js`、`conversation-push-ui.js`、`index.html`：导出按钮标明文本正文，推送说明保留无损二进制例外，更新两项静态缓存版本。`scripts/conversation-logs-live-browser-check.cjs`、`conversation-push-browser-check.cjs` 同步 v2 / 文本读取断言，原始 `.raw` 字节下载仍独立校验；推送等待超时附不含正文与凭据的队列 / 文件状态诊断，不延长等待窗口或隐藏失败。`package.json` 将新增模块与测试纳入语法检查。
- `README.md`、`docs/conversation-logs.md`、`conversation-jsonl-push.md`：同步 v2 字符串及逐字段编码、JSONL 转义、原字节摘要、原文回退、旧任务 / 续传升级和手动历史重发边界。现有 1 GiB / 1 核、下载 / 上传限速、独立低优先级进程、内存保护和采集优先保持，无新增强制服务器配置。

验证：运营中心完整 **635 项测试全部通过，0 失败 / 跳过**（约 172 秒），npm run check 通过。包含 4 项新表示测试、2 项新增旧格式升级 / 封卷集成，以及真实下载 / HTTP / S3 / 多分片 / SQLite 重开、字节及摘要、脱敏回退、排除 / 取消 / 内存 / 采集优先保护。无主站源码、采集器、归档 / 脱敏引擎或依赖版本变更。

正式 Chrome / Playwright 的下载及推送均完整通过 1440px、390px、320px 和深色模式，实际接收常规 Request / Response / 文本 WS 为 v2 字符串，原始单侧下载仍逐字节一致，原文回退与完整性异常保留，无最终页面脚本错误、外网请求或新增布局溢出。首轮推送手机布局在原文回退阶段有一次 20 秒等待超时；保留失败事实，补充诊断后重跑四种布局全部通过，未确定或宣称已修复该次瞬时超时的根因。截图目录 `sub2api-conversation-browser-sIhwUd`、`sub2api-push-browser-eM9uvS`，两套桌面和 320px 截图均已视觉复核。

已启动独立虚构数据预览 `http://127.0.0.1:19951/preview`（PID 43012），healthz 200，新静态模块包含文本正文标识；保留此前预览。所有验证仅临时虚构数据与 loopback 接收器，无生产正文、真实模型或外部 Bucket；不把本地测试等同生产性能实测。本轮未提交 / 推送 GitHub、发布镜像、连接 / 部署或变更服务器，线上尚未生效。

## 2026-11-19：发布导出与推送原文回退

用户明确要求提交 GitHub。本次仅发布下一节“导出与推送脱敏不可用时回退原文”对应的运营中心实现、界面、测试、验证脚本和说明到 main；该节的“未提交 / 推送”描述实现当轮状态，本次授权进行源码发布和 GitHub 构建核验。维护台账仅选择本节和该功能节，不夹带附属容器部署记录、域名迁移 / 备份、只读生产报告、其他模块或独立演示等无关本地差异。

沿用刚完成的运营中心完整 629 项测试、npm run check，以及下载 / 推送的四布局 Chrome 验证，不改动已验证源码。提交前核对与 origin/main 一致、暂存范围和差异空白；沿用既有 GitHub Actions 的 Linux 测试、双架构构建与镜像发布。发布结果在本次最终回复提供。本轮不连接、更新或重新配置服务器，不启用外部日志推送，不修改主站源码 / 采集器 / 计费或生产保存策略。

## 2026-11-18：导出与推送脱敏不可用时回退原文

用户明确要求避免因脱敏失败跳过一轮对话，脱敏副本不可用时使用保留的原文导出或推送。本轮仅调整本地运营中心的下载 / Webhook / S3 JSON / JSONL 输出，不修改主站、采集器、计费、归档正文或保存策略，不连接或重新部署服务器，不启用外部推送，不提交 GitHub，保留其他未提交改动。该要求明确改变前述“不回退原文”的旧输出规则；原文可能包含未经替换的敏感信息，页面与数据必须如实说明，不能将原文称作已脱敏。

- `src/conversation-push-store.js`：共享副本选择，正常优先当前有效脱敏副本；处理失败、待处理、缺失、未检查或规则过期且原文可用时回退原文；脱敏密文读取失败也可回退。不绕过用户 / 模型排除及显式传输范围，自动采集队列仍等待未完成后台处理。envelope 保留原字节 / 压缩 / WS 帧与校验，`source` 为实际副本，回退时附 `requested_source=masked`、`fallback_reason`，原处理 / 完整性异常不抹除。预览显示预计回退，自动入队回退与跳过分开统计。两份均不可用不能补造内容。
- `src/conversation-jsonl-store.js`：仅加法迁移成员的实际副本与回退原因，冻结并持久化每条副本选择；旧成员空值按原文件策略解释，不改已有正常行格式。内存准入按实际 / 潜在回退原文大小评估；复核、上传、重试均使用冻结副本，保留分片 / 字节 / 摘要、取消 / 过期 / 排除及保留期保护，不能在已确认前缀中切换正文。
- `src/conversation-push-store.js`、`src/services/conversation-push-service.js`：Webhook / 单条 S3 首次发送前也以租约和当前条件复核固定实际副本、回退原因、实际正文版本与加密元数据快照；加法迁移只增加小字段，不复制正文。原文回退的跨进程重试不受后续脱敏恢复影响，已尝试的脱敏副本失效则取消旧任务，不能让同一投递 ID 更换原文；列表提供实际来源，页面区分已固定副本。推送专项覆盖数据库重启、实际字节 / 元数据相等、过期规则、旧表迁移与过期租约，保留排除 / 传输范围与撤销保护。
- `src/services/conversation-export-worker.js`、`conversation-export-service.js`、`public/conversation-export-ui.js`、`conversation-push-ui.js`、`index.html`：原生下载展示真实回退条数和原因，默认“脱敏优先（不可用则原文）”，说明可能含敏感信息；文件名区分 masked-or-original，推送预览 / 自动入队显示回退，缓存版本更新。回退数量也进入完成回执校验，取消 / 内存 / 断连 / 规则更新仍失败，不假报完整。
- `tests/conversation-export.test.js`、`conversation-push.test.js`、`conversation-jsonl.test.js`、`conversation-jsonl-resume.test.js`：更新旧不回退断言，补充真实原生下载 / Webhook / 单条 S3 JSON、压缩 SSE / 二进制 WS、坏脱敏密文、原文字节 / 摘要、模型用户排除、预计与实际回退、JSONL 文件规则失效重建、真实多分片跨重启冻结 / 旧表迁移回归。`scripts/conversation-logs-live-browser-check.cjs`、`conversation-push-browser-check.cjs` 与相关说明同步新行为；验证完成后补记结果。
- `tests/conversation-compatibility.test.js`、`conversation-inspection.test.js`、`conversation-integrity.test.js`、`conversation-reception.test.js`：将 compaction / 图片 / 签名 / 旧规则 / 待处理记录的旧整条拒绝断言调整为明确标记的原文回退，保留已固定脱敏成员失效保护、显式传输范围和自动游标等待。`README.md`、`docs/conversation-logs.md`、`conversation-jsonl-push.md`、`conversation-integrity-privacy.md` 同步输出规则、原文风险、数据边界及重试固定行为；旧历史诊断不作为现行输出规则。

最终验证：运营中心完整 **629 项测试全部通过，0 失败 / 跳过**（约 230 秒），npm run check 和相关差异空白检查通过。覆盖真实原生下载、Webhook / S3、混合 JSONL、多分片跨重启、原文字节 / 摘要、失败回退计数及排除 / 内存 / 取消 / 规则变更保护；新增单条投递专项包括首次原文回退后脱敏恢复及 SQLite 重开仍保持整个 envelope 一致，已尝试脱敏过期时不以相同 ID 更换原文，旧表加法升级与过期租约保护。测试仅用虚构正文与 loopback 接收端，未读取生产正文、请求真实模型或外部 Bucket。

正式 Chrome / Playwright 的下载与推送均通过桌面 1440px、手机 390px、窄屏 320px 和深色偏好完整流程；补齐单条投递重试后重新验证全部推送布局，检查已固定脱敏标签与 JSONL 原文实际回退 / 预览计数。下载截图 `sub2api-conversation-browser-bIm4Lr`、最终推送截图 `sub2api-push-browser-zhcKBp`，两套桌面与窄屏已视觉复核，无新增溢出 / 页面错误 / 外网请求。新独立虚构预览 `http://127.0.0.1:19950/preview`（PID 31988）已启动，healthz / 导出与推送模块均 HTTP 200，确认包含本次回退和固定副本逻辑；保留所有旧预览。无需新增服务器配额或环境变量，升级仅加小型状态列，不复制历史正文；本次未提交 / 推送 GitHub、发布镜像、部署或修改服务器，线上尚未生效。

## 2026-11-18：授权更新生产附属容器与运营中心 1 GiB 配额

用户明确要求连接服务器修改配额，并更新重建 `sub2api-extra` 项目全部容器。本轮部署范围为 `/root/sub2api-extra` 已启用的七项服务：provider-monitor、operations-center、degradation-detector、recharge-center、usage-leaderboard、infinite-canvas、activity-center；未启用的 account-manager / video-adapter 不自动启用。主站及 PostgreSQL / Redis 等其他项目不重建，不修改其源码、计费、网络或采集策略，不清空历史，不执行外部日志推送。保留全部本地无关差异。

执行前核对现有 Compose 与实际容器的环境、卷、端口及主站采集网络一致；宿主约 16 GiB 内存、约 12 GiB 可用、约 80 GiB 磁盘可用。先保留部署配置备份与旧镜像回滚引用，串行拉取所有已启用服务镜像，核对六个本仓服务的 OCI revision 为已发布的 `55d90eeefa85b0da6cddfd32bb12a88b718cbda4`，infinite-canvas 沿用独立仓库的 latest。服务器仅将 `operations-center/compose.yaml` 的内存值对齐 `${OPERATIONS_CENTER_MEMORY_LIMIT:-1g}`，在 `compose.services.env` 显式配置 `OPERATIONS_CENTER_MEMORY_LIMIT=1g`；保留原 CPU 1 核和生产网络配置，先解析比较确保仅预期配额变化。逐个无依赖重建并等待健康，运营中心最后更新，以缩短采集服务中断窗口；验证全部健康、实际配额、持久挂载和网络不变，以及主站 / 数据库容器身份与启动时间不变。最终结果完成后补记。本轮不另行提交或推送 GitHub。

部署验收：北京时间约 20:06，七个现有附属容器全部完成强制重建并 healthy、重启计数 0，各健康端点 HTTP 200，六项本仓服务准确运行 `55d90ee`，独立画布 latest 为 `e36a126`。运营中心 Docker 与 cgroup 均确认内存限制 1,073,741,824 字节、CPU 1 核；所有服务的持久挂载、网络别名、端口、只读和其余资源配置保持，容器环境与各自镜像默认值加既有生产配置一致。九个其他项目容器身份、启动时间和重启计数未变，主站健康 200；从主站容器直接访问 `operations-center:9872/healthz` 成功。JSONL 导出静态模块和持久分片表均存在；自然归档持续增长，最终元数据 1,427 条、最新归档约 20:06:22，采集仍启用、容量 30 GiB、模型过滤与排除 1 名用户均保留。外部推送原为关闭，维持关闭，未发起外部投递、真实模型测试、清理或历史重处理；本次不将服务健康和抽样元数据等同全部历史完整性证明。

配置备份、旧镜像回滚标签及部署 / 拉取 / 最终核验记录位于服务器 `/root/sub2api-extra-rollbacks/20261118T120011Z`，目录仅 root 访问，配置与状态文件限制为 0600，未全量复制大库或删除旧镜像 / 卷。正常停止等待、串行重建约 86 秒，单项运营中心命令约 6.6 秒（含健康等待，并非实测业务不可用时长）；没有重启主站或其 PostgreSQL / Redis。未修改正式源码或测试，未另行提交 / 推送 GitHub。

## 2026-11-18：提交 JSONL 功能与 1 GiB 内存模板

用户明确要求提交 GitHub，随后追加先在本地修改内存再一起提交。本轮仅将以下“JSONL 下载与筛选下最近 N 条导出”和“JSONL 推送断点恢复、限速与完整性范围”两节对应的运营中心实现、测试、页面、说明及本节资源模板发布到 main。`operations-center/compose.yaml` 内存回退值改为 1g，`.env.example` 同步默认 1g，CPU 保持 1 核；`README.md`、`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md` 说明镜像不能设置宿主配额，既有显式 512m / 自有 Compose 需相应调整并仅重建运营中心才生效。不自动覆盖显式资源值，不修改服务器配置或推送目标。不提交其他模块、域名迁移、部署脚本、只读生产报告、独立演示及混合台账中的无关内容，不连接、部署或重启主站 / 运营中心，不修改 Dockerfile、采集器或计费。以下两节中默认仍 512 MiB 的表述记录前轮状态，最终模板以本节 1 GiB 为准。

沿用前轮完整 622 项测试、npm run check 和正式 Chrome 四布局下载 / 推送验证。提交前将 tests/conversation-export.test.js 的票据过期测试窗口延长至 400ms，并增大内存保护用例的首条前缀以确保先观察到真实流式响应，不依赖 IPC 与 HTTP 的调度先后；功能与权限不变。重新验证 19 项导出专项及相关语法，仅用本地 Compose config 解析核验 1 GiB 默认与显式覆盖、CPU 保持 1 核，不调用容器创建或部署。核对暂存范围与空白，保留所有未选中的本地修改。推送后核查当前提交的 GitHub Actions 测试、双架构构建和运营中心镜像发布；具体提交与远端执行结果以本次最终回复为准，不把代码提交当作服务器已更新。

## 2026-11-18：JSONL 下载与筛选下最近 N 条导出

用户追加要求将下载改为 JSONL，并支持最近 N 条。本轮延续既有 JSONL 推送优化，仅修改本地运营中心，不改主站、采集器、计费或原加密存储；不连接、部署、重启或变更服务器，不提交 / 推送 GitHub，保留所有既有无关差异。服务器资源建议仍等待用户确认。

- `src/services/conversation-export-data.js`、`conversation-export-service.js`、`conversation-export-worker.js`（新增）：当前筛选下按列表相同的 at DESC / id 排序固定最近 1–10,000 条，默认 1,000，不受分页影响，不用更老记录填补不可导出的副本；共享推送 envelope 和分块 JSONL 序列化，完整 Request / Response / WS 帧以 Base64 保留原字节及校验摘要、原完整性和异常信息。默认脱敏，不自动回退原文；按当前用户 / 模型排除、待处理、脱敏失败、检查范围和规则版本分类跳过。下载使用独立低优先级、192 MiB old-space 只读子进程，单并发、默认 2 MiB/s、原生背压，无整文件页面 Blob / 多 GB 明文落盘 / 长时间数据库事务。按记录和约 256 KiB 检查点避让采集与交互读取；持续繁忙、内存保护、删改 / 规则变化、取消 / 登出、断连或进程中断均明确失败，不能把部分文件标成完成。最终字节和摘要完成回执由后台生成，只有上游流完整且向浏览器连接发送完成才标记成功，不声称浏览器已写入磁盘。
- `src/conversation-push-store.js`：仅导出共享严格筛选 schema，不改变已有推送行为。`src/app.js`：新增管理员 + CSRF 创建 / 取消、所属会话状态查询，以及两分钟一次性、绑定原实时会话和固定导出参数的下载票据；支持只有 Session header 的内嵌页，URL 不含管理员 Session，不用 Cookie 作为下载前提。`src/server.js`：独立导出服务生命周期及采集 / 读取优先门禁；无主线程正文读取回退。
- `public/conversation-export-ui.js`（新增）、`conversation-logs-ui.js`、`conversation-logs.css`、`index.html`：紧凑条数 / 副本设置、JSONL 下载 / 取消、进度及跳过原因，原始单侧 `.raw` 字节诊断下载保持；更新缓存版本。旧 CSV 索引 API 留作兼容，正式批量下载入口使用正文 JSONL。
- `tests/conversation-export.test.js`（新增）、`scripts/conversation-logs-live-preview.cjs`、`conversation-logs-live-browser-check.cjs`、`package.json`：最近 N 排序 / 筛选 / 分页、逐字节 / 摘要、压缩 / SSE / WS / 部分采集、脱敏门禁 / 排除、真实票据鉴权和重放 / 撤销、内存及采集优先、在途删改 / 取消 / 断连 / 进程退出等专项和正式页面验证，纳入语法检查与隔离虚构预览。
- `README.md`、`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md` 与本台账：补充最近 N 的范围、跳过计数、JSONL 格式与中断处理，以及只更新运营中心、无新增强制环境变量；现有 512 MiB 默认不变，原建议 1 GiB 经确认后另行实施。

验证：npm run check 通过，运营中心完整 **622 项测试全部通过，0 失败 / 跳过**（约 209 秒），含新增 19 项导出专项。最终将正常进度 IPC 改为每 250ms 至多一次，开始 / 暂停变化 / 失败 / 完成仍立即报告，避免大量小记录逐条上报抢占主进程；该调整后 19 项专项与新增模块语法检查再次通过，包含先输出一条后内存保护仍必须中止文件的情况。相关差异空白检查通过。

正式 Chrome / Playwright 在 1440px、390px、320px 和深色偏好均完整通过，覆盖真实原生 JSONL 下载 / UTF-8 无 BOM / 原字节、分页不影响最近 N、筛选、原文和脱敏副本、跳过检查警告、无效 N、空结果不下载错误响应、采集优先暂停和取消不误下载、原有 raw / WS / 隐私 / 模型门禁 / 重处理 / 待处理 / 退出，无页面脚本错误和外网请求。截图目录 `sub2api-conversation-browser-l9E5Oc`，桌面和 320px 导出已视觉复核；旧“采集单条上限不存在”的页面断言收窄到保存策略表单，避免与新增导出 N 混淆。失败响应不使用浏览器 download 属性强制保存，只有有效附件才启动文件下载。

最新独立预览 `http://127.0.0.1:19949/preview` 已启动（PID 36328），healthz / 页面均为 200，并确认加载新导出模块；保留此前预览。所有验证仅使用临时虚构数据和 loopback 服务，不读取生产正文、请求真实模型或外部 Bucket；共享 CPU / 内存 / IO 有有限成本，不承诺严格零延迟。未提交 / 推送 GitHub、部署、修改服务器配置或应用资源建议。

## 2026-11-18：JSONL 推送断点恢复、限速与完整性范围

用户要求在已有按日期 / 模型分组、10 GB 滚动 JSONL 方案上优化完善，并要求服务器配置等待确认。本轮仅修改本地运营中心，不改主站源码 / 采集器 / 计费，不连接、部署、重启或变更服务器，不提交 / 推送 GitHub，保留所有既有无关差异。

- `src/services/conversation-push-policy.js`：新增 `captureScope`（默认 complete，可明确 all）及 JSONL 上传限速（默认 2 MiB/s，0.25–64），兼容旧加密策略和旧客户端省略新字段，非对象 / 空策略保持明确参数错误；范围和限速不改变目标身份，不触发历史任务重复投递。
- `src/services/conversation-jsonl-flow.js`（新增）：支持可取消限速流和等待采集优先的检查点。`conversation-jsonl-transport.js`：单缓冲 / 单并发 8 MiB 分片、64 KiB 限速小块，超时增加限速发送预算；校验已确认分片、序列化前缀及整卷行数 / 字节 / SHA-256，复用上传 ID 和 PartNumber，不重复网络上传已确认分片，仍重新读取前缀校验。记录 / 分片间及约 256 KiB 序列化让行，禁止错标 Complete。
- `src/conversation-jsonl-store.js`：加默认值的轻量列迁移和分片表，持久化 ETag / 大小 / SHA-256 / 进度；上传与回执受 lease / upload ID 保护，过期回执不清新状态。显示积压和保留期风险，到期前六小时提前封卷；取消立即安排残留上传清理，保留期和原归档删除策略不改变。`conversation-jsonl-service.js`：恢复、守护与优先级暂停、404 重建同 key、异常进度中止重建、旧版本上传清理、创建 ACK 无法落库时尽力中止；有限重试，不把未知送达当作成功。
- `src/conversation-push-store.js`：推送范围对 Webhook / S3 JSON / JSONL 一致生效，all 仍保留原完整性、原因、上游证据与结构化传输诊断，保留待处理 / 脱敏 / 检查范围 / 排除门禁；预览与当前策略自动扫描返回分类跳过统计，不保存额外用户正文，不回退推送原文。
- `public/conversation-push-ui.js`、`conversation-logs.css`、`index.html`：范围 / 限速配置、分片进度 / 采集优先暂停、积压 / 到期与跳过原因，更新缓存版本；保持原有管理鉴权和操作流程。
- `compose.yaml`、`.env.example`：内存改为可选 `OPERATIONS_CENTER_MEMORY_LIMIT` 插值，未配置仍 512m，CPU 仍 1 核；仅说明确认后建议设 1g，不执行生产配置或部署。
- `tests/conversation-jsonl-resume.test.js`（新增）、`conversation-jsonl.test.js`、`conversation-push.test.js`、`conversation-s3-fixture.js`：真实分片 / SQLite 重开续传、ACK 丢失、404 / 进度异常 / 内容变更、让行 / 租约 / 取消 / 排除 / 旧迁移 / 到期、低速超时与字节、范围 / 旧客户端 / 脱敏门禁和跳过原因；接收器结构化校验 Complete 分片清单、ETag 和摘要。`package.json` 纳入新模块 / 测试语法门禁，页面脚本补充新状态和四布局验证。
- `README.md`、`docs/conversation-jsonl-push.md`、`docs/conversation-logs.md` 与本台账：更新接入、恢复成本、范围、保留期和服务器待确认清单。保留既有加密归档，推送时生成 JSONL，不落地多 GB 明文，不自动延长保留期或在送达后删除归档；共享资源仍有成本，不承诺严格零延迟或未收到字节可恢复。

验证：运营中心完整 **603 项测试全部通过，0 失败 / 跳过**；npm run check 通过。最后非对象参数保护补充后，17 项推送回归及策略语法复核再次通过。新增恢复 / 限速专项 12 项通过，包含真实 SQLite 重开、真实多分片 / SHA / Complete 清单、丢失回执与按优先级暂停，低速 HTTP 实测超过普通 3 秒超时仍正确完成。首轮专项发现取消后的清理会沿用退避，已修正为立即安排并在专项和全套复核通过；模拟失败时 SDK 的流式重试诊断未被隐藏。

正式 Chrome / Playwright 完整推送流程在 1440px、390px、320px 和深色偏好全部通过，含范围 / 限速保存恢复、Webhook / 旧 S3 / JSONL、历史批次、重试、进度 / 暂停 / 积压 / 到期、跳过原因、异常标记保持、XSS 字样转义、退出和无布局溢出；进度 / 到期组合为页面响应夹具，真实传输和恢复另由 HTTP / SQLite 测试覆盖。截图目录 `sub2api-push-browser-TuIUpv`，桌面与 320px 已视觉复核。Compose 使用启用的 profile 仅执行本地 config 解析，确认默认 536870912 字节、覆盖 1073741824 字节且 CPU 均为 1，不调用 Docker 部署。独立虚构数据预览 `http://127.0.0.1:19948/preview` 已启动（PID 24708），healthz / 页面均为 200，不占用既有预览。

相关差异空白检查通过。全部验证仅使用临时虚构数据和 loopback 接收器，没有请求真实模型 / 外部 Bucket、读取生产正文或操作服务器。10 GB 边界为计数测试，实际传输验证为多 MiB，不声称已向对方平台上传 10 GB 或完成生产性能验收。服务器配额、目标凭据 / 权限、推送开关与范围等待用户确认；未提交 / 推送 GitHub 或部署。

## 2026-11-18：容量恢复后的近期对话日志只读排查

用户要求连接服务器分析最新日志保存完整性。本轮仅只读检查生产版本、紧凑元数据、定点原文 / 副本、同版脱敏重放、cgroup 与健康；新增 `operations-center/docs/conversation-recent-audit-20261118.md`，不改源码、配置、测试、历史、任务或计费，不提交 / 推送 / 部署，不调用模型或外部推送，保留全部既有无关修改。

确认运营中心已运行容量修复 aa562b0、主站实际 v0.2.22002501 / ba72df5，采集恢复。固定归档截止北京时间 17:50 的 280 条中，163 条传输完整、116 条 read_error、1 条 closed_early；0 原文与副本同时缺失，0 待办，21 条内存保护和 11 条不可检查内容均保留原文。15 条原文的 AES-GCM、采集摘要和读取字节数全部匹配，另核验 10 条不同脱敏副本；这些结果不证明未读取的上游尾部不存在。17:46 另一个 243 条事务快照的全部请求字节 / EOF 正常，响应 113 次取消、1 次提前关闭；没有取消来源观测，不能断言均为误报或用户断连。

4 条异常同版重放定位 3 条工具内嵌 file:// 引用及 1 条未覆盖的 input[].content[].encrypted_content / type=encrypted_content。运营中心 512 MiB 共享配额曾触及内存上限事件，但无 OOM；3 条内存保护原文抽核均一致且隔离重算有完成事件。固定范围另有 10 条传输完整 JSON 无受支持完成证据，1 条 response.incomplete 明确为上游 content_filter。现场策略已自行更新 v9，Kimi K3+ 关闭、gpt-6-sol 移出；采集时模型 / 排除规则检查均无违规，不覆盖用户设置。有效占用约 1.02 GiB、物理约 29.99 GiB、可用磁盘约 79.86 GiB，容量判断正常。主站 / 中心健康 200、容器无重启或 OOM；限 CPU / 内存 / 读取速率的隔离容器退出清理，不进行全库正文扫描、数据库回收或生产重处理。详细样本边界、资源保护与尚未证明的完整性见报告。

## 2026-11-18：提交对话日志容量恢复修复

用户明确要求“仅提交 github”。本轮只将运营中心容量统计修复、空间 / 暂停状态显示、相关测试 / 页面验证和说明推送 main；维护台账仅选择本节及“清空后容量恢复与空间统计修复”，保留其他模块、部署配置、先前只读报告及混合台账的无关差异。不连接服务器、不部署或重启，不修改主站源码和生产配置，沿用现有 GitHub Actions 双架构镜像构建发布。

运营中心实现、测试和页面脚本保持前轮已验证内容，沿用 npm run check、完整 588 项测试（0 失败 / 跳过）及正式 Chrome 四种布局验证；提交前核对暂存范围、已验证文件与差异空白。容量按有效占用扣除 SQLite 可复用页及待缩减尾部，完整保留 WAL / SHM 与真实磁盘预留门禁，统计不可用时保守停采；不增加压缩或 checkpoint。实际提交和 GitHub 构建结果完成后另行补记；生产状态不因提交自动认定已恢复。

## 2026-11-18：降智结果查看检测提示词

用户要求在结果详情右上角“查看源码”左侧增加“查看提示词”，完成验证后明确要求提交 GitHub。本次仅发布本节降智检测功能、相关测试与文档；保留全部运营中心、图标及其他无关改动，不连接、部署或重启服务器，不调用真实模型。

- `degradation-detector/src/server.js`：单条结果详情在现有登录与实时分组权限检查后仅补充记录中保存的 prompt；列表摘要不增加提示词，不返回完整配置、规则参数或凭据，不新增写接口。
- `public/app.js`、`public/index.html`、`public/styles.css`：增加同风格只读提示词弹窗与 Lucide 按钮，HTML 结果中位于源码按钮左侧；文本 / 图片 / 文件和作品已过期记录也可查看，缺失时明确提示。使用 textContent 保留换行和长文本，不解释为 HTML；关闭、切换记录、权限失效和退出时清除弹窗内容，适配窄屏与深色模式并为双按钮预留顶部空间。
- `tests/server.test.js`：补充有权普通用户可读取当次历史提示词、与当前配置区分、摘要不包含提示词、未登录 / 无权拒绝以及 no-store 和配置隐私回归；原先“详情不公开提示词”的断言按本次用户需求调整，仅允许该字段。
- `scripts/model-browser-check.cjs`：增加按钮顺序、实际历史提示词、长文本 / HTML 字样转义、缺失值、子弹窗 Escape 和桌面 / 390 / 320px / 深色布局回归；仅临时虚构数据，禁止真实外网检测。
- `degradation-detector/README.md`：说明入口、历史提示词语义和现有权限边界。

验证：降智服务完整 **178 项测试全部通过，0 失败 / 跳过**，57 个 JavaScript 文件语法检查通过。正式 Chrome / Playwright 流程通过桌面、390px、320px 和深色模式，包含原源码切换 / 预览、提示词原文 / 长文本 / 缺失值、XSS 字样纯文本展示、Escape 只关闭子弹窗以及分组停用时同步清空提示词；无页面错误、外网请求或真实模型调用。截图目录 `sub2api-model-browser-i8ZQym`；最终短弹窗移动端高度修正后独立复核三种宽度并截图 `sub2api-prompt-final-vl8gFC`，桌面与 320px 已视觉复核。保留本地隔离预览 `http://127.0.0.1:19898/results?demo=readonly`（PID 19228，临时虚构数据，上游访问禁用，healthz 200），不占用原有预览端口；相关差异空白检查通过。本次授权仅发布至 GitHub，未部署服务器。

## 2026-11-18：清空后容量恢复与空间统计修复

用户反馈已清空但仍显示 30 GiB、无法继续采集。复核现场策略已由用户更新为 v8，仍启用、容量 30 GiB / 磁盘预留 10 GiB，日志和关联待办均为 0；保留用户策略，不覆盖或提高上限。经只读资源探针确认后，尝试同版隔离容器的限速增量空页回收，CPU 0.1 核、读 8 MiB/s / 写 4 MiB/s、128 MiB / 无网络、每次最多 1,024 页；首两批分别约 109 / 87 秒，随后虽加快仍停止该方案，不继续搬动大库或强制 checkpoint。25 批已提交空页回收，任务接收 SIGTERM 后正常关闭，无 OOM；健康采样主站 / 中心均为 200，未重启业务服务。后续核验与临时容器清理完成后补记。

- `operations-center/src/conversation-log-store.js`：容量准入统一改用有效占用，按现有 SQLite page_count / freelist_count / page_size 元信息扣除内部可复用空页及待截短尾部；完整计入 WAL / SHM，真实磁盘预留和所有接收 / 副本 / 重处理空间门禁保持，元信息不可用时保守按物理文件计算。不读正文、不扫描源表、不修改数据库结构、不加入自动压缩或 checkpoint。status 保留 diskBytes 为物理大小，新增 storage 的配额占用、可复用空间及容量 / 磁盘预留暂停原因。
- `public/conversation-logs-ui.js`、`public/index.html`：统计和采集状态区分计入容量、物理文件、可复用空间及容量上限，区分容量暂停与磁盘预留不足；已恢复时不沿用旧 capacity 错误提示，增加 GiB 显示并更新静态缓存版本。
- `tests/conversation-clear.test.js`：真实大正文归档 / 正式清空任务释放空页，模拟 GiB 级占用以验证物理文件未缩小仍可接收 / 后台处理并保持新请求响应原字节；同时覆盖完整 WAL、真实磁盘不足、页统计忙 / 无效时保守拒收。
- `scripts/conversation-logs-live-browser-check.cjs`：四种布局覆盖文件 32 GiB、有效占用 1 GiB 的恢复提示，容量与磁盘预留暂停提示、空间明细和布局；全部为 loopback 虚构数据。
- `docs/conversation-logs.md` 与本台账记录配额语义、物理大小、WAL / 磁盘边界和仅运营中心升级范围。本轮不改 sub2api 主站源码、计费、模型或脱敏策略，不提交 / 推送或部署；正式验证与现场最终结果完成后补记，保留全部无关改动。

最终现场核验补记：16:13 在生产同版只读 / 限速 / 无网络隔离进程中使用本地实际 storageUsage 方法，物理文件 33,419,278,792 字节、可复用 / 待缩减空间 32,162,086,912 字节、计入配额 1,257,191,880 字节（约 1.17 GiB）；保留 v8 的 30 GiB / 预留 10 GiB 即允许采集。只读候选判断不等于已部署；16:17 生产记录仍为 0，原容量判断仍停采。主站 / 中心健康 200、约 4.34 / 2.57ms，容器身份 / 启动时间 / 重启次数保持，无 OOM；增量回收容器已删除，无临时容器残留，未触发 checkpoint 或覆盖用户策略。新增 `docs/conversation-capacity-recovery-20261118.md` 记录实际维护、候选核验、保护边界与上线前状态。

本地验证：npm run check 通过，完整 **588 项测试全部通过，0 失败 / 跳过**；新增 3 项容量回归，清空专项 14 项通过。正式页面四种布局完整流程通过后，再统一复核暂停场景的虚构磁盘数值一致性；最终浏览器结果另行补记。独立 loopback 虚构预览已启动 http://127.0.0.1:19945/preview（PID 46056），健康 200，不覆盖已有预览。未提交 / 推送 / 部署，保留全部无关修改；按照 AGENTS.md 的部署约束，发布后更新运营中心需要用户明确要求。

最终页面复核：桌面 1440px、手机 390px、窄屏 320px 和深色偏好全部完整流程通过，含恢复 / 容量暂停 / 预留不足的配额、物理文件、复用空间和磁盘数值一致性、布局、下载、模型门禁及自动处理；截图目录 `sub2api-conversation-browser-hGLjyc`。恢复桌面与窄屏暂停界面已视觉复核，最后浏览器脚本语法及相关差异空白检查通过。没有为本轮验证发起真实推理、导出正文或推送到外部，所有正式程序部署仍未执行。

## 2026-11-18：确认生产历史对话日志全部清空

用户明确授权连接服务器清空全部已采集对话日志，并要求优先保障主站使用。北京时间 15:18:56 连接核验，现场此前创建的 scope=all 后台任务已于 15:07:38 正常完成，累计扫描 / 删除 12,261 条，错误码为空；源记录、紧凑元数据、处理待办、推送到达索引、关联推送任务与 JSONL 成员快照均为 0。目标已经达到，没有重复创建清空任务、执行手工 DELETE 或扩大范围。新增 `operations-center/docs/conversation-history-clear-20261118.md` 记录本次授权、结果与边界。

主站 / 运营中心健康接口均为 200，容器身份、启动时间与重启次数保持，无 OOM；保存策略仍为 v7。没有改动源码、配置、计费、模型名单、密钥、采集开关或外部存储，没有部署 / 重启、全库 VACUUM 或强制 checkpoint。SQLite 物理文件仍保留可复用空页，容量停采与低负载回收问题尚未修复；不将逻辑清空描述为文件压缩或采集自动恢复。本轮仅新增文档 / 台账，不提交或推送，保留全部无关修改。

## 2026-11-18：用户更新后的生产采集只读验收

用户表示已自行更新，要求连接服务器分析完整性与兼容性。本轮只读核对实际二进制 / 镜像、时间、源表 / 紧凑元数据、资源与健康，并在同版镜像的限速、限内存、网络关闭和数据卷只读诊断容器内核验原文；不修改生产配置、归档、清理 / 处理任务或计费，不调用模型或外推接口。新增分析报告 `operations-center/docs/conversation-postupgrade-audit-20261118.md`，本台账记录范围；没有源码 / 配置 / 测试改动，不提交或推送，保留全部无关本地修改。

确认主站实际为 v0.2.22002501 / ba72df5、运营中心 6563baf / 引擎 6。主要阻断是归档物理文件已超过 30 GiB 上限，最后记录 13:55，主站 14:06 更新后没有新归档。现场此前创建的全部清空任务正在删除旧记录；14:32 已删除 5,732 条、释放约 11.81 GiB 内部页，但文件合计约 30.49 GiB、实际容量门禁仍关闭。清空 worker 不做容量回收，过期维护只在删除过期行后回收，存在清空后仍可能暂停采集的运营中心缺口。本轮不改变上限、不触发 / 停止清理，不在生产执行 checkpoint / VACUUM；后续建议只改运营中心，恢复后再验收自然新请求。

固定最新 400 条全部早于新版主站：102 条 raw 完整、298 条 read_error、7 条处理异常、0 正文 / 副本同时缺失。去重选中 19 条，其中 14 条保有原文的 AES-GCM / 原文字节摘要 / 请求 JSON 均核验通过，5 条仅脱敏无原文没有冒充摘要核验；完成证据不清除原始传输异常。3 条新中心处理异常在隔离同版重放全部定位到工具内嵌 JSON 的 file:// 引用，文件本身不在正文中；不是 compaction 或落库截断。4 条旧大正文的内存保护也保有摘要匹配的原文。报告区分新模型精确名单、实际映射名、文件检查边界与采集完整性；不能在无新主站样本时宣称新版完整率。诊断无全库正文扫描、无生产重处理 / 真实文件读取，结束时检查健康与诊断容器清理；具体快照时间与保护条件详见报告。

## 2026-11-18：发布对话日志可靠接收与兼容改进

用户本轮明确要求提交 GitHub。将此前已完成的引擎 v6 压缩上下文兼容、检查范围与传输诊断、加密原文持久接收 / 独立处理 / 推送让行及配套测试、预览和文档提交至运营中心 main；配套主站采集收尾、后台重试和受限补读提交至其 dev。此前实现记录中的“不提交 / 推送”仅描述各自当轮状态，本次授权进行源码发布与 GitHub 构建验证。保留全部无关域名、备份、其他模块、旧 Demo 及混合台账修改，不连接、部署或更改服务器。沿用最终 585 项测试、语法检查和三套四布局浏览器验证；实际发布和 Linux 构建结果完成后另行补记。

已推送运营中心 main 源码 `6563bafdddbf485d0048c40525e0fe2dd4b1e358`。GitHub Docker images `44241978916` 的 30 项任务全部成功，含运营中心 Linux 完整测试、amd64 / arm64 原生 SQLite 和镜像版本检查及多架构发布。匿名独立验证 `operations-center-latest`、`operations-center-main` 和 `operations-center-sha-6563baf` 的 manifest 均为 `sha256:cd1fca66569b513625237734339aeedb37b63e3dd287391af03461c06fa1bc98`，两架构 revision 均匹配该源码。发布前再次通过 npm run check 和已提交差异空白检查。本段仅文档补记并跳过 CI，不重建已验证镜像；未连接或更新服务器，无关工作区内容继续保留。

## 2026-11-18：明确终态后的受限补读与原文完整性

用户同意保留原转发、仅对明确缺口受限后台补读，并要求进一步核对完整性。主站 dev 配套增加最多两条、总时长一秒 / 空闲 200ms 的原始响应收尾，仍共享原 32 项 / 64 MiB 采集预算，保留原超时 / 取消与错误解析上限；实际改动和完整验证登记于主站同日台账。运营中心 main 复用前轮已实现的加密原文事务 / 摘要 ACK / 持久待办 / 独立处理，不为模型失败或非 2xx 响应放宽原始字节校验。仅本地改造与验证，不提交 / 推送、不连接或部署服务器，不修改生产配置、历史或计费，保留全部无关改动。

补读连接占用复核后，配套主站增加同一缓存上游客户端的新请求立即取消旧补读、禁止更早响应启动补读的代次保护；不取消还在原生转发的响应，覆盖小连接池与 HTTP2 共享流。Anthropic-to-chat/responses 的原有流内错误关闭也接入终态通知。普通原生 Anthropic / Gemini 读取到 EOF 的循环保持；Zstd 原生异步预读保持原解码并行度 / 取消 / 关闭，不启动可能抢占字节的第二个原始读取者。等待在途读取结束后重查 EOF / 声明长度 / 错误，不重复读取已结束或已出错的响应。未知封装 / 其他未接入提前结束路径不宣称全面补读。主站 release workflow 增加对应 Linux repository race 门禁，本地 Windows 无 C 编译器，不能代替运行该门禁。

`operations-center/docs/conversation-reliability.md`、`conversation-logs.md`、`conversation-integrity-privacy.md`、`conversation-performance-review.md` 与主站 `CONVERSATION_LOGS.md` / 台账同步更新补读范围、让行、失败原文完整性及待部署核对项；无新增运营中心源码或配置项。协议终态仅能允许后台收尾，不能替代 HTTP 响应结束或真实声明长度验证；用户对话优先仍意味着资源 / 存储故障下允许放弃归档。

配套最终本地验证通过：42 项采集器、52 项 httputil、20 项 requestmodel、673 项 repository 与 268 项相关 service，go vet、gofmt、差异空白检查及 Windows server 编译成功；16 项需外部 PostgreSQL 的集成测试按环境跳过。首次 repository 三项原生 pg_dump mock 因 PATH 缺少 sh 失败，只在测试进程临时加入现有 Git bin 后完整重跑通过，不改产品 / 测试规避。HTTP / TLS / HTTP2 专项覆盖真实字节 / 摘要 ACK、大错误 / 压缩 / 并发读取、空闲中止、意外 EOF、清理计数、同池新请求让行、Zstd 异步读取所有权和其他前台流不受取消；150ms 本地断言不当作生产性能承诺。

当前采集器合成流式首段 P50 关闭 4.623–4.849ms、开启 5.668–5.838ms，总 P50 关闭 16.89–17.35ms、开启 17.80–17.99ms；该基准不经过 repository 新补读封装或完整运营中心处理，不能冒充整套前后性能对照。完整实测与限制登记性能复核。运营中心源码本轮不变，沿用前轮 585 项和三套四布局浏览器验证。未执行 Linux race / CI / 镜像发布或生产性能验证；未提交 / 推送、连接 / 部署服务器、修改生产配置或历史，全部无关改动保留。

最终测试专项将公开 Bind 的全局初始化隔离到同一测试二进制子进程，避免污染其他用例或重复执行；`-count=2` 连续通过，最后 vet / Windows server 编译复核通过。最终无采集的原生公共路径微基准为 256B 约 1.295–1.339us、64KiB 约 4.936–4.981us；该内存 transport 数字没有改造前同轮对照，不作为开启采集或生产延迟证据。

## 2026-11-18：用户对话优先的采集收尾与持久接收

用户明确要求开始改造。运营中心保持 main，配套主站保持 dev，保留所有此前未提交和无关改动；本轮只实现与验证，不提交 / 推送、连接或部署服务器，不改变生产策略、资源配置、计费或原生推理。主站不增加磁盘暂存、不额外读取上游或等待 EOF，不能承诺零资源成本或资源故障下全部采集。

- `operations-center/src/conversation-log-store.js`：正式接收改用 receive，复用原有严格校验 / 用户模型门禁 / 原文字节摘要和幂等键；在一个 FULL 同步 SQLite 事务中提交加密原文、待处理标记与有界持久任务，提交后才 ACK。接收不解析完成事件或脱敏；保留同步 ingest 供原有隔离工具 / 测试使用。后台任务按原保存模式与当前规则处理，失败保留原文，masked 成功且无警告后才移除临时原文；发布前复核排除 / 模型 / 保留期 / 空间 / 当前规则及任务代次。清空 / 删除不能被旧处理复活；内存失败提交也校验代次，不覆盖同 ID 后续重收。待办最多 10,000 条，30 秒持久租约、最多三次中断后明确异常与手动重试。新增 processing_pending / 小任务表和固定异常码；旧密文和历史不全量改写。生产定时保留期改由处理进程每秒最多删除一条，使用有界增量空间回收，永久保留不清理。
- `src/services/conversation-metadata.js`：源表与紧凑表加默认 0 的处理状态，事务替换同步触发器，状态和详情准确显示原文已保存 / 待处理；无全库正文读取或回填。`src/conversation-repair-store.js` 跳过自动待处理记录，手动 retry / analyze 也不能覆盖该阶段。
- `src/services/conversation-archive-service.js`、`conversation-archive-worker.js`：独立接收与处理子进程，各自单任务 / 256 MiB old-space / 20 秒期限 / 内存准入 / 退出后 5 秒重启；生产无主线程同步回退。接收优先于处理，处理仅在接收空隙派发，优先级低于接收；单条重处理移到处理进程。进程异常不撤销已提交原文，处理租约允许重启恢复；落库前退出仍可能损失整条。共享 IO / CPU、单行事务及已开始的后台任务无法做到完全抢占。
- `src/conversation-push-store.js`、`conversation-jsonl-store.js`：原文 / 脱敏推送均拒绝待处理记录，自动游标停在待处理记录前，处理发布后继续，不遗漏或把临时原文外推；保留已有原始完整性 / 检查范围 / 当前规则门禁与清空边界。`services/conversation-push-service.js`、`conversation-jsonl-service.js`、`conversation-push-supervisor.js`、`conversation-push-worker.js`：接收 / 新待办优先，后台心跳有有效期，停止派发后续导出 / 上传，不因每条接收反复中断已发送数据；外部任务进程低优先级。
- `src/app.js`、`src/server.js`：仅正式独立接收能力广告 durable_receipt_version=1，旧同步工具不假称持久快速 ACK；历史修复 / 元数据准备避让新处理，显式清空仍可后台执行，原鉴权 / CSRF 和采集令牌权限不变。
- `public/conversation-logs-ui.js`、`public/index.html`：待处理状态、原文仍可读取、禁止重复处理与推送、后台完成自动刷新，新增中断 / 副本空间不足说明和缓存版本；不隐藏原始传输异常。
- `tests/conversation-reception.test.js`（新增）、`conversation-archive-worker.test.js`：真实接收 / 处理进程分离、已落库重启恢复、字节 / 摘要 / 重复 ACK、三次中断边界、原保存模式 / 原文回退 / 容量、策略竞争 / 代次保护 / 清空防复活、排除前不读正文、两种推送源及游标恢复、导出让行、接收 / health / policy 可用性。`package.json` 纳入语法门禁。
- `scripts/conversation-logs-live-preview.cjs`、`conversation-logs-live-browser-check.cjs`、`conversation-archive-perf.cjs`：正式隔离预览接入新优先级，四种布局验证待处理与自动发布；性能脚本分别报告接收 ACK 和后台处理耗时，不混为用户对话耗时。全部为虚构 loopback 数据。
- `operations-center/README.md`、`docs/conversation-logs.md`、`conversation-integrity-privacy.md`、`conversation-performance-review.md`、新增 `conversation-reliability.md`、本台账及主站 `CONVERSATION_LOGS.md` / 台账记录两端升级、兼容和边界。主站源码仅限 conversationlog 包，详情见其同日台账。

最终本地验证：运营中心完整 **585 项测试全部通过，0 失败 / 跳过**（约 134 秒），持久接收专项 19 项，npm run check 通过。正式日志、历史兼容修复、外部推送三套 Chrome 页面流程均在 1440 / 390 / 320px / 深色偏好通过；覆盖原文字节下载、待处理与自动刷新、后台重处理、Webhook / 旧 S3 / JSONL 分组与 multipart / flush / retry / 隐私门禁。截图 `sub2api-conversation-browser-6sKmHi`、`sub2api-repair-browser-fwTelW`、`sub2api-push-browser-YpJ7nK`，待处理桌面 / 320px 已视觉复核；全部为虚构 loopback 数据，没有真实外推。

主站 36 项采集器测试和 requestmodel、两包 vet 与 Windows server 编译通过。最终自查用回归复现并修复收尾期间内存不足时整条归档未丢弃的问题，确认原响应字节 / 错误不变、无残缺发送和预算泄漏；运营中心新增内存失败与同 ID 重收竞争保护并重新通过完整 585 项。相关 Go 文件 gofmt、两仓库相关差异空白检查通过，保留全部无关修改。

性能实测与限制已补入 `docs/conversation-performance-review.md`：约 4.35 MiB 虚构归档先持久接收的 ACK 约 118–154ms，随后后台全部处理约 908–1147ms；同步对照 ACK 约 573–587ms，不能混为用户模型耗时。主站改造后首轮流式结果接近改造前，最终复测首段 P50 5.417–6.316ms，相对原 4.331–4.380ms 约高 1–2ms，总耗时也有波动，不选择性忽略较慢样本或声称零新增延迟。双进程与临时原文增加内存 / 写盘，优先级不是硬隔离。Windows 无 C 编译器，未运行本轮 Linux race / CI / 镜像发布或生产性能验证；本轮未提交 / 推送、连接 / 部署服务器、改生产配置或重写历史。

最终独立虚构数据预览 `http://127.0.0.1:19942/preview` 已启动（PID 53012），仅监听 loopback，healthz 与预览均 200；保留此前 19941 预览，不占用生产地址或凭据。

## 2026-11-18：检查范围说明与传输异常诊断

用户要求说明并修复“部分内容未检查”和固定样本 172 条传输采集异常。本轮延续上轮本地引擎 6 兼容，不重复导出生产正文或改写历史；本地补齐运营中心解释和新版采集器可协商的固定枚举诊断。不提交 / 推送 / 部署，不修改生产配置、计费或用户请求返回行为，保留所有独立改动。历史缺少原始错误细节不能还原；完成事件不能把 read_error 改成完整。

- `operations-center/src/conversation-log-store.js`：当前规则已成功处理的检查范围警告不再单独启用重处理，处理失败 / 规则更新仍可重试；接收可选 transport_diagnostics v1，严格验证枚举、协议及原始字节数，不给旧事件补默认字段或改变旧指纹。采集策略广告能力，源表只加一个默认空标量列，详情按主键单独读取；紧凑元数据 / 列表 / 汇总不加字段、不全库回填、不读正文。保留 complete / reason / 推送门禁与原文。
- `public/conversation-logs-ui.js`、`conversation-logs.css`、`public/index.html`：有效原文完成证据加读取异常显示“传输结束未确认”，历史缺少错误细节明确注明；新版显示请求 / 响应字节、声明长度、EOF、固定错误枚举和错误返回时的关闭阶段，不把阶段当作因果证据。检查范围说明区分图片 / 签名 / 推理 / 压缩，提示重复处理无法检查不透明内部；传输说明逐段排版，避免移动端继承 notice 的 flex 后挤成窄列，更新脚本和样式缓存。
- `tests/conversation-transport.test.js`（新增）、`conversation-inspection.test.js`、`scripts/conversation-repair-browser-check.cjs`、`conversation-logs-live-browser-check.cjs`、`package.json`：覆盖旧事件指纹、严格输入 / 字节一致、加法迁移 / 密文不变、重处理保留诊断 / 原错误、紧凑查询不解密和推送仍拒绝；四布局覆盖新旧传输详情、无效重复处理禁用及旧异常修复。新增文件纳入语法检查。
- `operations-center/README.md`、`docs/conversation-logs.md`、`conversation-integrity-privacy.md`、`conversation-diagnostics-20261118-capture.md`：记录检查限制与历史可修复边界、新旧采集器协商及发布顺序；仅升级运营中心即可改善说明 / 旧异常重处理，新增原始错误信息还需主站微改。主站改动和验证单独记录在其 dev 台账。

本地验证完成：运营中心完整 **566 项测试全部通过，0 失败 / 跳过**（约 127 秒），npm run check 通过；最后界面文案 / 窄屏排版调整后重新通过相关脚本和页面语法及 Chrome 四布局兼容检查。原日志流程四布局也全部通过，覆盖原字节下载、XSS、WS、模型过滤、回退、当前范围警告禁用重复处理、旧 URL / 协议异常重处理及竞态 / 退出。截图 `sub2api-repair-browser-ZbcY2J` / `sub2api-conversation-browser-TJTFga`，桌面与 320px 传输说明已视觉复核；全部使用本地虚构数据，无真实外推。相关差异空白检查通过。主站 29 项采集器测试与 requestmodel、vet 均通过，协商和并发关闭的细节见主站台账；Windows 未运行 Linux race。本轮不自动执行历史任务、不清除真实异常、不宣称图片 / 加密内容已检查或绝对零资源开销。未提交 / 推送 / 部署，生产历史未改写。

## 2026-11-18：最新采集异常只读排查与压缩上下文兼容

用户要求连接服务器分析持续出现的采集异常及能否完全兼容。本轮生产只读诊断，正式代码仅在本地运营中心修复已复现的缺口；不修改 sub2api 采集 / 推理 / 计费，不部署、重启、改配置、删除或重处理线上历史，不调用真实推送 / 模型，不导出正文、图片、凭据或密钥。保留全部无关文件与已有维护记录，未提交 / 推送。

- 线上运营中心已为 `8af2df4` / 脱敏引擎 5 / 完成检查 2，主站实际二进制 `0.2.22002301 / 8a5888d66daf4148e7f92f63df4b7809cb21e8d2`。约 00:01 固定最新 200 条：172 条 read_error、34 条 UNINSPECTABLE_CONTENT、全部有基于原文的完成证据、无正文缺失；升级后请求子集 54 条中 50 条 read_error、10 条内容异常，不能归为旧数据。原文 8 条只读重算摘要全部一致，严格解析均为有效 response.completed；4 条失败重放均触发确切 `input[32].type=compaction` 的 `encrypted_content`。不能把已保存字节一致等同上游传输或下游交付完整，也不能从抽样推广到全库。
- `operations-center/src/services/conversation-sensitive.js`：引擎 6，复用确切 Responses 上下文项路径检查，补齐 compaction 请求 / JSON compact 结果 / SSE output_item 与终态包装 / WS create；保护协议项 ID / 类型 / 状态与加密值原 JSON 字节，记录独立 OPAQUE_ENCRYPTED_COMPACTION。普通业务对象、内嵌工具 JSON、未知路径 / 加密值、自定义规则冲突继续拦截；加密内部不宣称已脱敏。保留原文、资源限制、传输标记和默认脱敏推送拒绝，不增加用户转发路径工作。
- `public/conversation-logs-ui.js`、`public/index.html`：增加模型加密压缩上下文检查范围与旧异常说明，更新脚本缓存版本；保留读取异常与应用完成分开展示。
- `tests/conversation-compatibility.test.js`、`conversation-repair.test.js`、`conversation-inspection.test.js`、`conversation-privacy.test.js`：补充压缩项跨协议 / 原字节 / 关联保护 / 伪装负例 / 自定义冲突 / 单条与显式后台重处理 / 原始 read_error 保留 / webhook、S3、JSONL 旧任务门禁，更新当前引擎断言。
- `scripts/conversation-repair-browser-check.cjs`：正式页面增加压缩项与旧异常重处理检查，使用本地虚构数据。
- `operations-center/README.md`、`docs/conversation-logs.md`、`conversation-integrity-privacy.md`、`conversation-diagnostics-20261118-capture.md`：登记当前根因、只读核验、兼容边界、升级后显式重处理与不能承诺全部日志无异常的原因。

诊断使用同版镜像的网络关闭 / 生产卷只读 / query_only 限速独立容器，限制 CPU、内存、PID 和时间并退出清理。核对线上相同 blob 的 capture.go 与流式处理代码：完成事件输出后主动关闭响应，不等待 EOF；采集器将请求 / 响应所有非 EOF 错误合并为 read_error，关闭还可能唤醒并发读取，存在完成后读取错误被标记的路径。历史缺少错误侧 / 枚举 / 顺序，无法逐条确定是取消、超时还是截流；运营中心不能凭完成事件清除原始标记，准确新增遥测需未来微改采集器。真实缺失字节、加密 / 图片内部隐私及正常对话优先下的忙时丢弃不能承诺完美恢复。本地验证和最终生产只读复核完成后补记。

后续完整核验：固定窗口 34 条处理异常全部复现于 compaction（28 条 input[32]、6 条 input[27]），加 4 条截图处理成功记录共 38 条原文，全部原请求 JSON 有效、摘要一致、严格完成事件有效，0 跳过。新版隔离重放首轮因 45 秒期限仅完成 13 条失败记录，随后分 12 / 9 条补完，最终 34 条全部完整处理成功、0 剩余错误；后两批 21 条还直接核对压缩 ID / 类型 / 加密值不变。保留检查范围警告和外推拒绝，生产数据未写入。

本地验证：完整 **562 项测试全部通过，0 失败 / 跳过**（178.2 秒），npm run check 与相关差异空白检查通过；正式页面 Chrome 1440 / 390 / 320px / 深色偏好四组流程全部通过，覆盖压缩项 / 旧异常重处理、原文 / read_error 不变及既有图片 / 后台任务。截图 `sub2api-repair-browser-deSrYh` 的桌面与 320px 详情已视觉复核，没有真实外部流量。无新增依赖，未提交 / 推送 / 部署。

北京时间 00:22:43 最终只读复核：主站与运营中心均 healthy、healthz 200、容器 ID / 启动时间 / 重启次数和版本保持，无 OOM / 诊断容器残留，宿主 load 约 0.73。随后源归档由 7,917 增至 8,094，最新请求约 00:22:32，采集继续；元数据准备 1,591 条。第二个滚动 200 条样本为 143 条 read_error、33 条内容异常、全部有原文完成证据且无正文缺失，没有重复全量正文重放，不与前述固定验证集混算。线上尚未应用本地引擎 6，不能将诊断当作部署结果。

## 2026-11-17：修复对话日志取消误报与大库查询阻塞

用户授权修复并提交 GitHub。本轮只改运营中心，不修改 sub2api 采集 / 推理 / 计费链路；不连接、重启或部署生产，不修改生产配置或历史。保留域名、备份、图标、演示及其他独立改动。与前轮只读诊断报告一起提交，沿用 main 的现有自动测试 / 双架构镜像发布流程。

- `operations-center/src/services/conversation-metadata.js`（新增）、`src/conversation-log-store.js`：加法创建紧凑元数据及事务同步触发器，不在启动扫描历史。列表 / 会话 / 导出 / 汇总从元数据读取，未完成回填时附真实进度、全库统计未准备值和导出门禁；HTTP 详情不解密正文、payload 只查所选副本。旧元数据单条读取在短写锁外，最终写入复核存在性并不覆盖并发更新；同步删除与清理，无原始密文重写。
- `src/services/conversation-read-service.js`、`conversation-read-worker.js`、`conversation-read-response.js`（新增）、`src/app.js`、`src/server.js`：六类管理员读取接口移入单独低优先级进程，保留原鉴权 / CSRF / 采集隔离和格式。单并发、八项等候、5 秒排队 / 15 秒读取 / 10 秒单条回填、192 MiB old-space / 2 MiB SQLite 缓存、共享内存准入、客户端取消 / 崩溃回收和按需重启、15 秒闲置退出；主进程流式转发，不解析正文或失败回退。历史每秒最多回填一条，归档 / 清理 / 检查活动时避让，归档或交互到来时中止后台读取，先等旧进程退出再重启，避免进程重叠。
- `public/app.js`、`public/conversation-logs-ui.js`、`public/index.html`：正常 AbortError 与过期同视图加载不报数据源异常；详情 / 副本旧错误不覆盖新选择。索引准备进度、未准备全库计数、部分列表 / 会话及禁止提前导出，每 5 秒刷新且离开取消，更新静态资源版本。
- `tests/conversation-read.test.js`、`conversation-read-worker-fixture.cjs`（新增）、`conversation-logs-fixture.js`、`conversation-compatibility.test.js`、`conversation-inspection.test.js`、`conversation-reprocessing.test.js`：旧模式迁移模拟删除新元数据设施；补充懒迁移 / 重启 / 并发更新删除、筛选一致 / 正文不解密、重处理 / 过期 / 清空同步、真实读取进程的卡死 / 采集并发 / 超时 / 客户端取消 / 进程退出 / 排队 / 内存 / 闲置 / 后台让行与恢复回归。
- `scripts/conversation-logs-live-preview.cjs`、`conversation-read-browser-check.cjs`（新增）、`package.json`：正式预览接入真实读取服务，新增浏览器取消 / 新旧加载竞态 / 真实超时 / 索引准备与自动刷新四布局检查，新文件纳入语法门禁，无新增依赖。
- `operations-center/README.md`、`docs/conversation-logs.md`、`conversation-integrity-privacy.md`：登记升级与索引准备、读取保护、原文字节和性能边界。不保证绝对零共享资源成本，也不补回从未保存的数据。

复核补齐压缩正文的查看解压预算：按解密后剩余内存限制文本展开，超预算明确提示，直接原始下载不解压、JSON 原始字节接口仍返回原 base64；新增压缩展开回归，不改变存储字节。测试的极短排队期限只用于验证排队过期，冷启动恢复验证恢复生产 5 秒期限，避免繁忙测试宿主误判；过期数据模拟使用已入库记录，保留既有过期入库拒绝门禁。

最终运营中心完整 **558 项测试全部通过，0 失败 / 跳过**（约 191.5 秒），含新增 13 项读取 / 元数据专项；`npm run check` 通过，随后最终测试文件与浏览器脚本语法及相关差异空白检查通过。原日志与新增取消 / 索引准备两套桌面 1440 / 手机 390 / 窄屏 320px / 深色偏好浏览器流程全部通过，覆盖原文精确下载、完整文本 / 预览、WS / 脱敏 / 重处理、取消误报、新旧请求竞态、真实错误与索引自动刷新。截图 `sub2api-conversation-browser-cOB2DU` / `sub2api-read-browser-x2XBOg`，已视觉复核桌面准备与 320px 详情；没有外部真实流量。独立虚构数据预览 `http://127.0.0.1:19941/preview`（PID 51756）已启动，仅监听 loopback，healthz 正常，保留此前预览。按本节与上一节诊断选择提交，其他独立改动留在本地；发布结果核验后补记。本轮未部署服务器。

发布验收：提交前已核对 24 个暂存文件与验证工作文件一致，维护台账只包含本节及前轮诊断，差异空白检查通过，提交 tree 与核验 tree `176aa9db2277bb89a029af5afcd14d21cf357aec` 一致。源码已推送 main `8af2df4ae55c309ebd7ddd63217eaaca5986a21f`，[Docker images run 44117713957](https://github.com/fjiangming/sub2api-extra/actions/runs/44117713957) 最终 Success，六组测试、16 项 amd64 / arm64 构建及八项发布全部成功。匿名 GHCR 核验 `operations-center-latest` 与 `operations-center-sha-8af2df4` 同指 `sha256:9e410e33c75f3b1c74e4914c389436e61a64b2b891bb3c4c6a44da7c118c3baf`，两架构镜像 revision 均精确对应上述完整源码提交。验收记录以跳过 CI 的纯文档提交补记，保持已核验源码镜像；没有连接或更新服务器，没有操作生产历史，所有独立改动保留本地。

## 2026-11-17：升级后取消提示与运营中心阻塞只读排查

用户要求排查升级后打开对话日志提示 `signal is aborted without reason`。本轮仅只读连接生产、审查源码与查询计划，并在 loopback 虚构数据页面用 Chromium 复现；不改服务器配置、不部署 / 重启、不建索引或改写日志、不执行历史任务、不调用真实模型或外推，不导出正文 / 图片 / 令牌 / 密钥。保留所有独立改动。

- `operations-center/docs/conversation-diagnostics-20261117-abort-stall.md`（新增）：记录已经复现的预期 AbortError 被外层页面加载当成数据源异常，以及线上主进程阻塞读取 archive.sqlite 的独立问题；包含版本 / 健康 / cgroup、系统调用采样、EXPLAIN、归档时效、证据边界与仅运营中心修复建议。
- 线上已运行 ed32c56，运营容器 22:13:58 启动后未重启 / OOM，但 22:52 至 22:59 unhealthy，源站 healthz 也超时；主站 Docker healthy、启动时间不变。归档约 21.0 GiB / 7,607 条，运营 cgroup 512 MiB 接近上限且有大量 max 事件、无 OOM；主进程 wchan 为 folio_wait_bit_common，连续 pread64 指向 archive.sqlite，两秒增加约 40 MiB 物理读取。
- 独立只读限速容器仅 EXPLAIN / schema / 覆盖索引计数和时间：状态、列表汇总均扫描记录表，现有索引不覆盖；覆盖索引计数约 1.3 ms。22:59 复核最近归档为 22:50:08、条数未增长。策略不可达会过期跳过采集，不等待归档完成用户对话；不能把主站健康等同零延迟实测，也不能从最近时间单独推断每条流量丢失。
- 本地延迟列表后切换采集状态，准确复现同句英文；定位 public/app.js 外层 loadCurrentView catch 没有过滤正常取消。前后版本相关主读路径未改，未采集活动 SQL 栈 / 同库 A/B，未唯一归因到某个请求或升级触发链。

仅新增报告及本节维护记录，正式源码 / 配置 / 测试未改；未重复完整测试。诊断容器网络关闭、生产卷只读、128 MiB / 0.15 CPU / 16 PID 和期限保护，退出均清理，无残留；最终运营仍未恢复，不将诊断当作修复。相关文档空白检查通过，未提交 / 推送或执行服务器恢复操作。

## 2026-11-17：提交协议图片与完成事件兼容修复

用户授权提交 GitHub。本次仅提交运营中心协议图片兼容 v5、JSON 标签 SSE 完成检查 v2、读取异常说明，以及相关界面、预览、回归测试和两份只读诊断报告；维护台账仅选择本节及上述两轮功能记录，保留域名、备份、独立演示、图标和其他未提交记录。沿用 main 的 Docker images 自动测试 / 双架构构建发布流程，不修改 sub2api 源码，不连接或更新服务器，不重处理 / 清理生产历史，不发送真实外部推送。

源码与测试沿用本轮已经通过的运营中心完整 **545 项测试，0 失败 / 跳过**、`npm run check` 和桌面 / 手机 / 320px / 深色偏好四组正式页面验证；提交前核对 16 个暂存文件与已验证工作文件一致、无无关文件或维护章节，差异空白检查通过；提交 tree 与核对的暂存 tree 一致，没有重复运行已通过且未变更的本地完整测试。

发布验收：源码已推送 main `ed32c5665240a734c3063014ff7bd0fa703347f2`，[Docker images run 44099179701](https://github.com/fjiangming/sub2api-extra/actions/runs/44099179701) 最终 Success，六组测试、16 项 amd64 / arm64 构建与八项镜像发布全部成功。匿名 GHCR 核验 `operations-center-latest` 与 `operations-center-sha-ed32c56` 同指 `sha256:3eba2090754a69e6a9eea884bfca61a7cfb7df68a5de9134d03c65458b3b4035`，两个 Linux 架构的镜像 revision 均精确对应上述完整源码提交。验收记录以跳过 CI 的纯文档提交补记，保留已核验的源码镜像；没有连接或更新服务器，没有执行线上历史检查、重处理 / 清空或真实外推，其他独立改动仍保留本地。

## 2026-11-17：连接故障只读排查与近期采集兼容补齐

用户要求分析运营域名连接终止及近期不完整采集。本轮只读连接生产，核对 DNS / 两个公网边缘、源站 / Nginx / 容器 / 有限错误日志及固定窗口归档；没有部署、重启或调整线上配置，不改主站 / 计费，不删除 / 重处理生产历史，不导出正文 / 图片 / 密钥。沿用前轮未提交的图片兼容，保留所有其他独立改动。

- `operations-center/src/services/conversation-completion.js`：完成检查 v2，在保留声明 SSE 路径的同时核对真实正文开头的 SSE 字段 / 注释，兼容 JSON 标签下实际 SSE；仍严格核对所有事件、状态和尾部分隔符，JSON 字符串伪造和坏尾部不放行，保持 8 MiB / 动态预算与原 complete / reason / 协议 / 推送资格。
- `src/services/conversation-sensitive.js`：补齐 Claude 原 user 消息、字符串 tool_use_id 和确切 tool_result.content[].image 的图片兼容，原图 / 来源元数据 / 关联字段原样保留，可读文字继续脱敏，未知路径 / 角色 / 缺少 ID / 业务 JSON 伪装与自定义冲突继续保护；沿用未发布的引擎 v5 和 OPAQUE_IMAGE。
- `public/conversation-logs-ui.js`、`public/index.html`：读取异常可发生于请求 / 响应，明确不等同入库失败，避免将历史泛化错误认定为供应商响应中断；更新静态版本。
- `tests/conversation-compatibility.test.js`、`conversation-repair.test.js`：新增 Claude 工具图正负例与自定义冲突、JSON 标签 SSE / 心跳 / 压缩 / 失败 / incomplete / 资源保护 / 伪造 / 坏尾部，旧完成检查显式升级后正文 / 传输 / 推送门禁保留。
- `scripts/conversation-repair-browser-check.cjs`：补齐四组页面读取异常说明、JSON 标签 SSE 的后台升级及仅副本证据来源验证；不增加依赖。
- `README.md`、`docs/conversation-logs.md`、`conversation-integrity-privacy.md`、`conversation-diagnostics-20261117-connection-integrity.md`（新增）：登记连接暂未复现、两处实际缺口、完整证据边界、资源保护和只读检查方法。

初查最新 200 条中 51 条 read_error、82 条内容异常；固定 21:07:38 至 21:32:33 窗口的晚到归档使行数为 202。新版只读核验 51 条均含有效完成事件，25 条保有原文的摘要全部一致，其余 26 条只核对现存脱敏副本；不能据此断言全部原文字节 / 用户下游完整。全部 82 条内容异常逐字段检查通过图片 / 签名 / 加密推理协议范围，0 跳过，未见剩余不透明字段；六条完整处理重放中三条成功、三条仍触发独立敏感值数量保护，原文继续保留，未取消上限。

用户补充故障在主站菜单内嵌页面、约今晚 21 点多发生，现已恢复。公网 / 源站 200、三种独立 / 内嵌浏览器入口最终均正常，HTTP/2 与 CSP 未见拒绝，运营容器未重启 / OOM、专用代理错误日志为空；有一次资源加载超 12 秒后复查成功。再按主站源码附加实际内嵌参数、用明确无效 token 验证两个主站下 SSO 拒绝路径，均正常 303 / 200 与登录页，无网络失败；两条 AUTH_FAILED 来自本轮诊断，不作为用户故障证据。未使用真实管理员会话。线上 access_log off，不增加含令牌 URL 的访问日志；尚缺故障时的具体域名 / 分钟 / 网络错误码，未复现用户的连接终止，根因仍不能确认，不为此盲改代理。诊断仅在隔离只读限速容器内处理，临时容器已退出清理，业务健康与启动时间保持；结论范围见报告。

验证完成：运营中心完整 **545 项测试全部通过，0 失败 / 跳过**（165.9 秒），`npm run check` 通过，重点兼容 33 项通过；正式页面桌面 1440 / 手机 390 / 窄屏 320px / 深色偏好四组流程全部通过，覆盖旧完成证据升级、原 JSON 协议保留、仅副本证据来源、读取异常与既有图片 / 后台检查流程。截图目录 `sub2api-repair-browser-ryvOHW`，桌面图片与 320px SSE 详情已视觉复核，相关差异空白检查通过，无新增依赖。

北京时间 21:58:37 最终只读检查：主站实际二进制 `0.2.22002301 / 8a5888d66daf4148e7f92f63df4b7809cb21e8d2`、运营仍 b8f58f5；两者 healthy、启动时间保持，源站 / Nginx 200，无诊断容器残留。当前代码的虚构预览 `http://127.0.0.1:19940/preview`（PID 48312）健康 200，仅监听 loopback，保留此前预览。本轮未提交 / 推送 / 部署，未改生产配置 / 历史；线上仍为引擎 4 / 完成检查 1，升级运营中心后旧记录仍需管理员显式重处理 / 兼容检查。

## 2026-11-17：升级后协议图片与多模态工具返回兼容

用户反馈升级后仍有 `UNINSPECTABLE_CONTENT`，要求兼容处理。本轮只读核对生产版本和有限同类失败样本，确认运营中心已运行 b8f58f5 / 引擎 4，实际触发为消息 base64 图片及 `custom_tool_call_output.output[]` 图片；截图前缀未命中，不冒称诊断了截图原条目。保留其他独立改动，只修改运营中心，不改主站采集 / 推理 / 计费，不部署或更新生产配置，不重处理 / 删除线上历史。

- `operations-center/src/services/conversation-sensitive.js`：引擎 v5，确切 Responses 消息、function / custom tool 多模态输出与 WS create、Chat / Claude 消息图片按路径 / 角色 / 类型 / 模型 / call_id / 编码形状核验，原样保留图片值和已识别类型 / 来源元数据；记录独立 `OPAQUE_IMAGE`，可读文字继续脱敏。未知媒体 / 嵌套工具伪装 / 加密字段和自定义规则冲突仍回退原文，不解码、下载、转换或 OCR。
- `public/conversation-logs-ui.js`、`public/index.html`：图片检查范围、图片文字 / 人脸未识别、外部图片未下载与旧异常重处理说明，保存策略明确有未检查内容时仍保留原文，更新静态版本；沿用原文保留和全部脱敏推送门禁，不把图片兼容等同完全匿名化。
- `tests/conversation-compatibility.test.js`、`conversation-inspection.test.js`、`conversation-repair.test.js`、`conversation-privacy.test.js`：新增消息 / function 和 custom tool 图片、WS、长图值、原 JSON 拼写、串流文字、协议伪装负例、自定义规则冲突、旧错误单条 / 显式后台修复、原密文 / 传输状态 / 新记录边界、自动 / 历史外推 / 既有 JSONL 拒绝与原文元数据回归；同步当前引擎断言。
- `scripts/conversation-logs-live-preview.cjs`、`conversation-repair-browser-check.cjs`：独立虚构预览增加当前 / 旧图片异常；四组正式页面验证图片范围、原文、单条重处理与既有后台兼容流程，无新增依赖。
- `README.md`、`docs/conversation-logs.md`、`conversation-integrity-privacy.md`、`conversation-diagnostics-20261117-images.md`（新增）：登记原因、路径和隐私边界、旧记录更新方式、资源成本及只读重放证据。

只读隔离重放固定四条同类记录：两条 Kimi 消息图片和一条 GPT 自定义工具图片处理成功，后者 21 个图片值均不变；另一条 GPT 消息图片在兼容后触发独立 `REDACTION_VALUE_LIMIT`，仍保留原文，没有移除保护上限。诊断容器网络关闭、全部生产卷只读、限 CPU / 内存 / PID 和运行期限，代码仅进程内存覆盖，退出已清除；主站与运营中心始终 healthy、身份和启动时间不变。未导出正文 / 图片 / 密钥 / 敏感值。

验证完成：运营中心完整 **542 项测试全部通过，0 失败 / 跳过**（约 163 秒），`npm run check` 通过；最后补齐保存策略说明后，界面与浏览器脚本语法检查、桌面 1440 / 手机 390 / 窄屏 320px / 深色偏好四组正式页面复核全部通过，覆盖图片范围、原图值、单条重处理、保存说明及既有后台检查 / 停止 / 刷新恢复 / 策略暂停流程。最终截图目录 `sub2api-repair-browser-AuYX56`；此前同布局的桌面图片与 320px 重处理截图已视觉复核。相关差异空白检查通过，无新增依赖。

独立虚构数据预览 `http://127.0.0.1:19939/preview` 已启动（PID 9080），仅监听 loopback，健康正常，43 条示例、引擎 5、无历史检查任务，保留已有预览。未提交 / 推送 / 部署；生产新旧日志尚未使用本轮规则，需后续升级运营中心，旧记录再由管理员显式重处理。共享资源成本与敏感值数量等既有保护继续保留。

## 2026-11-17：提交对话日志兼容修复与一键清空历史

用户授权提交 GitHub。本次仅选择运营中心的内存预算 / 加密推理 / 工具文件编号兼容、独立完成证据、后台历史检查与一键清空历史，以及配套界面、测试、二次只读诊断报告和维护文档。沿用 extra 的 main 与现有 Docker images 自动测试 / 双架构构建发布流程；不修改主站代码，不连接或部署服务器，不清空 / 重处理生产历史，不发送真实外部推送。域名、备份、独立演示、图标及其他维护章节保持本地原状。

提交前将实际暂存的 36 个相关文件完整导出到独立目录验证：运营中心完整 **535 项测试全部通过，0 失败 / 跳过**（约 167.2 秒），`npm run check` 通过，差异空白检查通过。新清空 / 原模型清理 / 兼容检查页面的桌面、手机、320px 与深色偏好验证记录保留在对应功能章节；不把本地并发验证当作生产零开销证明。

发布验收：源码已推送 main `b8f58f53bbb84c8f195e56f9770ea27c7b687b5b`，[Docker images run 44077947079](https://github.com/fjiangming/sub2api-extra/actions/runs/44077947079) 最终 Success，六组测试、16 项架构构建和八项镜像发布全部成功。匿名 GHCR 核验 `operations-center-latest` 与 `operations-center-sha-b8f58f5` 同指 `sha256:2c0937e09ec017278eaadb98d1126882429a81f6daff76de7b838e14827f9ddd`；Linux amd64 / arm64 的镜像 revision 均精确对应上述源码提交。验收记录使用跳过 CI 的纯文档提交补记，保持已核验的源码镜像；没有更新服务器，没有执行线上清空 / 历史检查或重处理，其他独立改动仍保留本地。

## 2026-11-17：对话日志一键后台清空全部历史

用户要求增加清空全部已采集历史的按钮，优先不影响中转站用户。本轮只改运营中心；不修改 sub2api / 计费 / 用量 / 余额，不连接或部署生产，不实际删除服务器日志，保留其他所有独立改动和前轮兼容修复。

- `operations-center/src/conversation-cleanup-store.js`：既有清理任务表加法迁移 scope / 到达边界，新增明确确认 + UUID 幂等的全历史请求，与模型清理互斥；不依赖名单、保存开关或页面筛选。复用原推送到达序号 / 触发器，固定 rowid 和单调序号边界，无需复制全库或回填旧记录，避免并发删除最高旧行后 rowid 复用误删新日志；分批删除原文 / 脱敏 / 索引及本地推送引用，保留策略 / key / 外部副本和聚合操作审计。
- `src/services/conversation-cleanup-service.js`、`conversation-cleanup-worker.js`、`src/server.js`：复用独立低优先级 96 MiB old-space 进程，改为父进程逐批派发，避让正在归档，每 250ms 最多删一条；短写锁、忙时退避、单批期限、故障续办、闲时退出及可停止。管理创建 / 停止写锁等待也降至 1ms，未获锁不阻塞管理主线程等待 5 秒。保留原安全设置，不解密正文、不 VACUUM / 强制 checkpoint。
- `src/app.js`：管理员 / CSRF / 限流保护的 history-clear 状态 / 创建 / 停止 API，复用清理服务及推送失效通知；不能用采集令牌调用。
- `public/conversation-clear-ui.js`（新增）、`conversation-logs-ui.js`、`conversation-logs.css`、`index.html`：各日志视图顶部增加一键清空、明确范围确认、进度 / 停止 / 刷新恢复及错误，保留相同请求标识重试，清理后刷新列表和详情；模型清理互斥提示，更新静态版本。新归档与外部副本保留。
- `tests/conversation-clear.test.js`、`scripts/conversation-clear-browser-check.cjs`（新增）、`scripts/conversation-logs-live-preview.cjs`、`package.json`：全范围 / 空库 / 策略 / 新增 / rowid 复用 / 同时刻 / 幂等 / 迁移 / 停止续办 / 互斥 / 本地推送引用 / 写锁 / 权限 / 真实独立进程并发归档回归及桌面 / 手机页面流程；预览接入正式避让逻辑，新文件纳入语法与完整测试门禁，无新增依赖。
- `operations-center/README.md`、`docs/conversation-logs.md`：登记按钮、全用户 / 全模型范围、入库边界、API、不可恢复 / 外部副本、空间复用和共享资源成本。

验证：运营中心完整 **533 项测试通过，0 失败 / 跳过**（约 161.4 秒）；随后补齐扫描上限与共卷新记录边界，最终清空 / 模型清理 / 历史检查相关 **30 项测试全部通过**，含 11 项清空专项。`npm run check` 通过，最终新增界面 / 浏览器脚本语法和相关差异空白检查通过。新清空与原模型清理页面均在 1440 / 390 / 320px / 深色偏好四组正式页面流程通过，覆盖确认取消、状态读取中断恢复、跨视图 / 筛选、停止、新增归档保留和刷新；截图 `sub2api-clear-browser-DP9DtO` / `sub2api-cleanup-browser-heN73Y`，已视觉复核桌面完成与 320px 运行布局。

最新独立虚构数据预览 `http://127.0.0.1:19938/preview` 已启动（PID 45176），仅监听 loopback，健康正常、41 条示例记录、无清空任务，保留其他已有预览。未提交 / 推送 / 部署，未连接生产或清理生产历史；后台共享 CPU / IO 的成本不能保证绝对为零。

## 2026-11-17：仅运营中心兼容日志预算、加密推理与历史检查

用户要求只在运营中心优化二次排查发现的部分采集和处理异常。本轮只改 extra 的运营中心，不修改主站采集器 / 推理 / 计费链路，不连接、部署或重启生产，不自动重写生产历史、不调用真实模型或外部推送；保留所有域名、备份、图标、演示等其他独立改动。

- `operations-center/src/services/conversation-memory.js`（新增）、`conversation-archive-worker.js`、`conversation-push-worker.js`：共用 cgroup v1 / v2 / 宿主 MemAvailable 预算，保守折算一半干净 inactive file cache，扣除共享、dirty / writeback，不承认匿名内存；保留 32 MiB 余量、V8 堆和 override / 单任务保护，统计缺失不提高预算。
- `services/conversation-sensitive.js`、`conversation-redaction.js`：引擎 v4 仅在确切 Responses 请求 / JSON / SSE / WS 位置保留 reasoning.encrypted_content 字节，单列 `OPAQUE_ENCRYPTED_REASONING`，保护真实 reasoning 的 ID / 类型 / 状态与 summary 类型，保持 item_id 关联；普通业务对象不豁免。已确认工具数据中的业务 file_id 按标识一致替换，向合法内嵌 JSON / 参数分片传递上下文，实际文件 / 媒体 / 未识别字段继续保护。保留签名与自定义规则冲突门禁，区分瞬时 `REDACTION_MEMORY_PRESSURE` 与固定 `REDACTION_VALUE_LIMIT`，不删除资源上限或截断原文。
- `services/conversation-completion.js`（新增）、`src/conversation-log-store.js`：加法迁移独立应用完成状态 / 证据 / 来源 / 版本和入库时间，不启动解密全库；严格解析 JSON / 完整 SSE / 所有 WS 入站帧，区分完成 / 失败 / incomplete / 未核验，拒绝伪造文字、未结束事件与后续异常；最多解码 8 MiB 且受动态预算保护。原 `complete` / `reason` / 摘要和默认外推条件不改。重处理和分析在写锁外进行，锁内只读取校验元数据；分析前与提交前检查容量 / 预留，空间不足不更新旧记录。仅剩脱敏副本可单独分析并注明来源，不宣称原文已验证。
- `src/conversation-repair-store.js`、`services/conversation-repair-service.js`、`conversation-repair-worker.js`（新增）、`src/app.js`、`src/server.js`：管理员显式启动的持久后台历史任务，固定 rowid / 入库时间边界，跳过排除用户 / 名单外模型 / 过期和无正文；低优先级按需子进程、256 MiB old / 8 MiB semi，最多每秒一条正文、跳过间隔 250ms，避让正在归档和模型清理。短写锁 1ms、忙时退避、空间 / 内存暂缓、20 秒期限与最多 3 次中断尝试，5 秒故障续办；结果与游标计数同事务，策略变化暂停，停止阻止当前未提交结果落库。只释放加密旧 BLOB 页供复用，不主动全库压缩或强制 checkpoint；任务仍共享宿主资源。
- `public/conversation-repair-ui.js`（新增）、`conversation-logs-ui.js`、`public/index.html`：采集状态增加历史兼容检查、进度 / 停止 / 刷新恢复；分开展示上游已完成和传输采集异常、脱敏副本来源、签名 / 加密推理检查范围，不把处理成功等同全部匿名化。现有单条重处理继续可用，更新静态脚本版本。
- `tests/conversation-compatibility.test.js`、`conversation-repair.test.js`、`conversation-repair-races.test.js`（新增）、`tests/conversation-inspection.test.js`、`conversation-privacy.test.js`：覆盖缓存 / dirty / anon / v1 / v2 / 真实低预算、协议确切路径和伪装负例、业务标识 / 实际文件、原字节与推送门禁、完成事件 / 坏尾部 / 多段 WS / 安全分类、加法迁移、历史单副本 / 排除 / 容量 / 取消 / 策略 / 锁竞争 / rowid 复用及独立进程崩溃恢复与并发归档。
- `scripts/conversation-repair-browser-check.cjs`（新增）、`conversation-logs-live-preview.cjs`、`conversation-logs-live-browser-check.cjs`、`package.json`：新历史界面四尺寸流程、加密推理 / 传输证据 / 业务标识 / 停止 / 后台完成 / 重载 / 策略暂停，沿用正式页面和真实后台服务；独立 CLI 预览增加虚构兼容与旧异常样例，修正 WS 完成示例。新文件进入 npm 语法和完整测试门禁，保留原预览；无新增依赖。
- `operations-center/README.md`、`docs/conversation-logs.md`、`docs/conversation-integrity-privacy.md`：登记 v4 范围、历史入口 / API / 资源与停止恢复边界、原始采集和应用完成的区别，以及缺失字节和真实不可检查内容不可凭空恢复。

最终验证：运营中心完整 **524 项测试全部通过，0 失败 / 跳过**（约 110.1 秒），包括最终 reasoning 关联字段与分析空间竞争回归；`npm run check` 通过。最终协议保护还单独通过全部 **131 项**对话专项。原归档页面和新兼容检查页面各在 1440 / 390 / 320px / 深色偏好四组流程通过，截图分别为 `sub2api-conversation-browser-kCx25T` / `sub2api-repair-browser-rXmcuR`，桌面历史检查和 320px 加密推理布局已复核。相关差异空白检查通过，新增文件未发现行尾空白。仅有 Git 的 Windows 换行提示，无新增生产依赖。

最终虚构数据预览 `http://127.0.0.1:19937/preview` 已启动，仅监听 loopback / 独立临时 SQLite，含 41 条虚构记录和 1 条可重处理旧异常示例；健康和管理 API 正常，引擎为 4，历史检查尚未启动，保留其他已有预览。未连接生产、未提交 / 推送 / 部署，生产历史不会因本轮本地实现而变化；真实缺失字节无法补回，无法检查内容继续明确警告，后台共享资源不能承诺绝对零性能影响。

## 2026-11-17：二次只读排查对话日志部分采集与处理异常

用户要求分析服务器数据并评估兼容方案。本轮只读核对实际二进制、运营中心引擎、元数据及固定最新 120 条样本，在服务器内存中诊断重放；不改生产设置、不部署 / 重启、不删除或重处理原记录，不调用真实推送或模型。后期使用同版镜像的临时只读隔离进程，网络关闭，限制 CPU / 内存 / 运行时间，退出即清除；正文与密钥未导出。保留其他独立改动。

- `operations-center/docs/conversation-diagnostics-20261117-followup.md`（新增）：记录 15:18 的 6,261 条元数据快照及 14:18 至 15:08 固定样本。120 条中 39 条 read_error 均有完整 response.completed 和有效 SSE 事件；10 条资源异常重放时 8 条成功、2 条暴露加密推理兼容缺口；5 条内容异常分别为 4 条确切协议 reasoning.encrypted_content、1 条嵌套工具 JSON 数字 file_id。10 条签名检查范围警告独立于处理异常。
- 核对运营中心 512 MiB / 1 CPU 限额：无诊断 Node 时约 478 MiB 使用中，含约 340 MiB 文件缓存 / 330 MiB inactive_file，匿名内存约 127 MiB。当前资源预算将可回收缓存直接算入余量，可能给出 0 或数百 KiB 处理预算；OOM 计数为 0。历史没有瞬时预算，报告明确限制推断范围。
- 建议优先在运营中心修正资源预算 / 分类 / 限速重试、兼容确切协议加密推理与工具文件标识、拆分业务完成和传输状态，保留原完整性与默认推送隐私门禁。历史版本 1 的 12 条 body_limit / 13 条 memory_limit 及无正文旧记录无法补回；精确传输原因才需要采集器增加轻量错误侧和枚举。

最终主站和运营中心均 healthy，启动时间保持，无诊断容器或进程残留，未改正式源码、配置或测试，未提交 / 推送 / 部署。主站实际 0.2.22002301 / 8a5888d66daf4148e7f92f63df4b7809cb21e8d2，运营中心 e8e0e95aea9beec616ac6452545177d42055e19d / 脱敏引擎 3；本地对照 capture.go 与该主站提交的 blob 一致。仅新增本报告及维护记录，相关差异空白检查通过，新文件仅有 Windows 换行提示；不重复执行无关全量测试。

## 2026-11-17：活动奖励兼容原主站并撤回配套改动

用户确认仅在活动中心实现奖励入账，并还原不必要的主站改动。新奖励改为原固定码接口的普通 `balance`，使用 31 位随机固定码及含“补贴”的完整活动备注，两个中心复用既有补贴排除，不修改运营统计正式逻辑。概率、管理员门槛审计、活动起点、原始奖项与已用次数保留；退款抵扣规则不变。仅本地实现 / 隔离验证及相关 GitHub 提交，不部署或操作生产资金。

- `activity-center/src/reward-credit.js`（新增）、`src/store.js`、`src/upstream.js`、`src/lottery.js`、`src/recharge-source.js`：schema 3 持久化备注和旧入账身份；新奖励固定普通余额 + 补贴备注。旧长码先只读核对主站原回执，已到账则按原身份结算；只在原码不存在且数据库字段确为 32 位时转换未入账奖励，保留原码 / 类型 / 备注 / 尝试次数及核验时间。无法证明时暂停等待核查，不盲目换码；转换后迟到回执也须匹配入账码 / 类型 / 备注，避免重试序号重置导致串账；原生请求幂等键同时包含当前固定码，避免复用旧失败缓存键。
- `activity-center/tests/fixtures.js`、`tests/lottery.test.js`、`tests/source.test.js`、`tests/credit-compatibility.test.js`（新增）、`scripts/preview.cjs`、`scripts/browser-check.cjs`：覆盖旧主站约束、自动入账、丢失响应幂等、schema 1 / 2 升级、旧回执 / 不确定状态 / 迟到结果、补贴排除与重启，并检查管理员旧奖励核验提示和兼容恢复详情。
- `activity-center/public/app.js`、`public/index.html`：管理员详情显示旧入账核验 / 兼容处理信息，普通用户不暴露入账标记或审计条件。
- `activity-center/README.md`、`operations-center/docs/cost-accounting.md`、`docs/cost-analysis.md`、`operations-center/tests/affiliate-income.test.js`：登记普通余额补贴方案及真实 PostgreSQL / SQLite 收入口径回归；主站原有推荐返利规则由原主站控制，不宣称此普通余额接口可以关闭原返利规则。
- 主站在 `sub2api-conversation-dev` 精确反向还原 `6c46e2526` 的 15 个源码 / 测试 / 迁移文件，保留其他改动及维护历史，不收窄已存在数据库字段或回滚生产数据库。

验证：活动中心完整 **60 项**测试及语法检查、运营财务相关 **112 项**测试全部通过，0 失败 / 跳过。新普通余额补贴与旧返利 / 原生活动回执共同存在时，本期 / 累计 / 两种用户下钻及旧成本分析收入仍为 115 元，实际用户余额保留 5165.5 元；补贴来源快照保留为赠送，不删除原凭据。主站三包相关 Go 单元、迁移包和 vet 通过，12 项原兑换页面回归、3 项语言检查、vue-tsc 及 Vite 生产构建通过；15 个还原文件的 Git 内容与 `6c46e2526^` 完全一致。

Chrome 桌面 / 手机 / 320px / 深色模式四组验证通过，涵盖旧奖励待核验提示、核验转换后原奖入账、原入账身份 / 尝试次数详情及既有转盘 / 连抽 / 恢复 / 审计流程，截图 `sub2api-activity-browser-EABEUk` 的窄屏提示与兼容恢复详情已复核。补齐原生请求键回归后重跑完整活动测试仍全部通过。相关差异空白检查通过。本地新版隔离预览 `http://127.0.0.1:19936/?token=preview-admin` 已启动，健康和管理员汇总正常，使用虚构数据并保留原预览；没有连接、部署、重启生产服务或恢复生产失败奖励。

## 2026-11-17：提交活动中心审计与返利奖励配套

用户授权提交 GitHub。本次范围为活动中心的概率调整、schema 2 返利类型自动入账、管理员奖励门槛审计及对应界面 / 预览 / 回归测试和文档，以及运营中心返利 / 活动奖励收入排除测试与两份财务文档。主站 `sub2api` 的固定码返利入账、历史展示、长度迁移及测试作为必要配套一并提交到既有 `dev`；extra 使用既有 `main`。仅暂存本节及上述三个相关维护章节，保留其他独立改动，不连接或部署服务器。

提交依据：活动中心完整 52 项测试、语法检查和四组 Chrome 页面验证通过；运营财务相关 94 项回归通过；主站相关 Go 单元 / 事务 / 迁移 / vet、14 项前端回归、类型与构建检查以及 PostgreSQL 长度迁移验证通过，详细证据见各功能章节。沿用两仓库既有 GitHub Actions 测试与发布流程；新活动奖励需要先升级支持该类型的主站，再升级活动中心，并保留原活动数据卷。

## 2026-11-17：管理员奖励门槛审计及异常提醒

用户要求管理员界面提示未满足 10 / 20 / 50 元奖品充值门槛却获得奖励的用户。使用已持久化批次的抽奖时充值快照核验 1,000 / 2,000 / 5,000 元门槛，复用私有奖品配置，不通过当前余额或后续充值 / 退款推断过去资格。仅本地实现和隔离验证，不提交 / 部署、不操作用户余额，保留已有活动概率 / 返利入账及其他独立改动。

- `activity-center/src/store.js`、`src/app.js`：管理员汇总新增全历史审计计数、异常用户数 / 奖励额 / 已入账额，列表和详情返回门槛、抽奖时充值及核验状态，支持审计筛选。缺失 / 无效 / 用户不匹配快照单列待核查，不假装合规；所有入账状态均纳入，不更改奖励和入账流程，不新建资金账本或业务表。
- `activity-center/views/ledger.html`、`public/app.js`、`public/styles.css`、`public/index.html`：账本增加异常提醒、一键查看、审计筛选 / 列及详情差额，刷新自动重核验；结果独立于列表筛选，普通用户 API 与页面继续隐藏门槛。更新静态资源版本。
- `activity-center/tests/audit.test.js`、`tests/http.test.js`、`tests/lottery.test.js`、`scripts/preview.cjs`、`scripts/browser-check.cjs`：覆盖三个门槛的边界、异常和待核查、已入账 / 待入账 / 失败、筛选 / 分页、重启、只读与权限 / 隐藏参数，并增加隔离演示审计场景和桌面 / 手机浏览器验证。
- `activity-center/README.md`：登记核验依据、提示 / 下钻和历史证据边界，既有资金核对仍归运营中心。

验证：活动中心完整 **52 项测试全部通过，0 失败 / 跳过**，语法检查及活动中心差异空白检查通过。Chrome 桌面 1440px / 手机 390px / 窄屏 320px / 深色偏好四组浏览器验证通过，覆盖异常人数 / 金额、筛选 / 详情 / 充值差额、待核查、无异常、列表读取失败不掩盖全局提醒、汇总读取失败不伪称无异常及既有转盘 / 连抽 / 恢复 / 权限 / 账本流程；复核桌面提醒和 320px 详情截图，目录 `sub2api-activity-browser-0iL2qh`。

本地隔离预览 `http://127.0.0.1:19935/?token=preview-admin` 已启动（PID 42488），仅监听 loopback，使用临时 SQLite 和虚构充值 / 奖励；健康接口正常，管理员 API 核验为 1 位用户的 3 笔未达门槛奖励，共 80 元及 1 笔待核查，异常筛选返回 3 条。该数据仅用于演示，不代表生产异常；保留其他预览，没有提交、推送、部署或操作真实余额。

## 2026-11-17：提交对话日志兼容、后台清理与 JSONL 推送

用户授权提交 GitHub。本次选择运营中心对话日志的普通链接 / 协议签名兼容、有限检查与外推门禁、名单外历史后台清理、按日期 / 模型汇总 JSONL 推送，以及对应接口、界面、测试和文档。相关功能共享推送与预览入口，按完整依赖一起提交；活动奖励 / 收入口径、域名、宿主备份、独立演示与图标等其他未提交改动保留本地。维护台账仅暂存本节及上述三个功能章节，不混入其他工作记录。

不修改主站采集器或推理链路，不连接或部署服务器，不自动清理 / 重处理生产历史，不配置或发送真实外部推送。沿用 main 的 Docker images 自动测试和双架构镜像发布流程；提交与发布结果核验后补记。

提交前将实际暂存内容完整导出到独立目录验证：运营中心完整 **500 项测试全部通过，0 失败 / 跳过**（约 104.1 秒），`npm run check` 全部通过；未纳入本次提交的返利收入专项不计入该数量。整理 JSONL 测试末尾空白并复核 39 个暂存文件及相应维护章节，差异空白检查通过。前轮归档 / 历史清理 / 外推页面的桌面、手机、320px 与深色偏好验证记录保留在各功能章节。

发布验收：源码已推送 main `0eba137827edfc505771f8fbedb2e390b66beaa4`，[Docker images run 44003103622](https://github.com/fjiangming/sub2api-extra/actions/runs/44003103622) 最终 Success，六组测试、16 项 amd64 / arm64 构建及八项多架构镜像发布全部完成。匿名 GHCR 核验 `operations-center-latest` 与 `operations-center-sha-0eba137` 同指 `sha256:197522c3cdcf42637ea68751d653d0af7f06517fb95c61312aae29b25629eae1`，两个 Linux 架构的镜像 revision 均匹配上述完整源码提交。验收记录以跳过 CI 的纯文档提交补记，保留已核验的源码镜像；没有连接 / 部署服务器，未执行生产历史清理或重处理，其他独立改动保留本地。

## 2026-11-17：调整抽奖概率及返利类型自动入账

用户要求 5 / 3 / 2 / 1 元概率改为 2% / 5% / 10% / 20%，其余给 0.5 元；此前 10 / 20 / 50 元的 5% / 4% / 2% 和充值门槛继续保留，因此 0.5 元基础概率为 52%，未解锁权重仍归入 0.5 元。核对抽奖后现有工作器会自动入账，本轮将新奖励通过主站原固定码事务契约以 `affiliate_balance` 发放，不增加充值统计、抽奖次数或推荐返利。无发布、部署或生产资金操作，保留其他独立改动。

- `activity-center/src/prizes.js`、`tests/lottery.test.js`：更新精确权重、阈值边界分布及期望值为 3.21 元，前端继续隐藏概率及门槛。
- `src/store.js`：SQLite schema 2 在事务内增加持久 `credit_type`；旧记录保留 `balance`、原码 / 金额 / 状态和已用次数，新奖励明确写入 `affiliate_balance`，避免旧回包丢失后的重试变更资金类型。
- `src/upstream.js`、`src/lottery.js`、`tests/fixtures.js`、`scripts/preview.cjs`：发送并严格核验原奖励的入账类型；不支持新类型的主站保留原奖励排队重试，不降级普通充值；预览回执及落点使用新权重。
- `tests/lottery.test.js`、`tests/source.test.js`：补充旧 schema / 重启 / 旧码幂等、新类型回执、主站未升级失败不降级、返利奖励不产生机会的真实 PostgreSQL 回归。
- `operations-center/tests/affiliate-income.test.js`：将实际 `AC-...` 返利类型奖励纳入真实 PostgreSQL / SQLite 财务链路，验证余额保留且本期 / 累计 / 用户下钻不增加收入。
- `activity-center/README.md`、`operations-center/docs/cost-accounting.md`、`docs/cost-analysis.md`：登记新概率、主站配套升级顺序和新旧奖励排除口径。主站配套代码及其验证记录位于 `sub2api-conversation-dev` 的 `CUSTOMIZATIONS.md`。

验证：活动中心完整 **46 项**测试及语法检查、运营财务相关 **94 项**测试全部通过，0 失败 / 跳过；Chrome 桌面 / 手机 / 320px 窄屏 / 深色偏好四组转盘、单抽 / 连抽、回包丢失恢复、管理员账本 / 重试和隐藏参数验证通过，桌面及窄屏截图复核通过（`sub2api-activity-browser-UWmh8t`）。旧 schema 的 paid / pending / failed 三种状态迁移、主站已到账响应丢失后同码仅一次入账、重启后起点 / 已用次数及回执保持、新主站未支持时不降级普通充值均通过。财务实测正常余额净充值 115 元、返利及奖励到账后总余额 5115.5 元，收入及充值下钻仍为 115 元。配套主站事务、回滚、重复兑换、推荐返利排除、历史筛选、Go vet、14 项前端回归和完整前端构建通过；PGlite 验证主站字段迁移保留原回执并接受 51 / 128 位、拒绝 129 位码。两仓库相关 diff --check 通过。本轮仅本地实现 / 隔离验证，没有提交、推送或部署；部署必须先升级主站再升级活动中心，保留原活动数据卷。

## 2026-11-17：核验活动和运营收入排除返利转入

用户要求分析两中心收入统计是否排除「返利转入」，并确保排除。核对主站 `domain_constants.go`、`admin_user.go` 和 `affiliate_repo.go`：展示类型为 `affiliate_balance`，由 `user_affiliate_ledger` 的 `transfer` 流水映射为 `AFF-...` 记录合并展示；转入会增加主站余额及 `total_recharged`，不新增正常余额兑换。两个中心现有来源 SQL 均只读 `redeem_codes` 的 `balance` / `admin_balance` 类型，已经排除，无须修改正式统计逻辑或要求备注。

- `activity-center/tests/source.test.js`：新增真实 PostgreSQL 回归，验证原生返利流水、主站余额 / 累计充值和兼容 `affiliate_balance` 记录均不增加充值 / 次数 / 高额奖品资格，正负返利记录不影响正常充值，原账本和余额保留。
- `operations-center/tests/affiliate-income.test.js`（新增）：使用真实 PostgreSQL 和 SQLite，覆盖核算日源、现金流本期 / 累计、两种充值下钻及旧成本分析汇总 / 用户 / 记录查询，确认仅正常余额净额入账，重启仍排除返利且不修改主站数据。
- `activity-center/README.md`、`operations-center/docs/cost-accounting.md`、`docs/cost-analysis.md`：说明类型白名单、主站合并展示与不读取累计充值字段的边界。

活动中心完整 **44 项**测试、运营中心本轮财务相关 **94 项**回归测试全部通过，共 **138 项，0 失败 / 跳过**；相关差异空白检查通过。实测正常余额净入账 115 元、返利 5000 元时，本期 / 累计 / 用户充值统计均仍为 115 元，主站余额保留 5115 元；活动充值 49.99 元加返利不产生次数，补足正常充值至 50 元只产生一次且不能解锁高额奖品。另复核收款与入账统计同样使用余额类型白名单。本轮仅补测试和文档，没有提交、推送或部署，保留其他独立改动。

## 2026-11-17：兼容普通链接和模型协议签名的对话脱敏

用户要求兼容修复处理异常。本轮只改运营中心的脱敏、归档、管理界面、推送门禁、预览和回归测试，不修改主站采集器或推理链路；不连接、提交、发布或部署生产，不自动重处理历史，保留前轮清理 / JSONL 及其他独立改动。原文始终保留收到的原字节，处理异常与采集完整性独立。

- `operations-center/src/services/conversation-sensitive.js`：脱敏引擎由 2 升至 3；普通 `url` 按实际媒体上下文区分，不再一律失败。只允许确切协议路径中的 Claude thinking / signature_delta 和 Gemini thoughtSignature 原样保留，返回 `OPAQUE_SIGNATURE` 检查警告；任意同名字段、嵌套工具 JSON、明文可疑签名、真正媒体 / 文件 / 加密正文继续原文回退。Gemini 工具声明 / 调用 / 结果的名字及关联 ID 按确切路径保护，工具参数中的个人值照常替换。常规 token 提前返回，不对每个文本扫描媒体祖先。
- `services/conversation-redaction.js`：独立汇总有限检查警告；保留协议签名原始 JSON token、SSE / WS 帧及顺序，自定义规则冲突仍报错。HTTP URL 用原生解析器只在内存确认结构，按原拼写处理路径、凭据、查询 / fragment 的敏感值，避免邮箱匹配吞掉 host / 路径 / 参数名；不请求外部资源，无法解码的百分号编码回退原文。
- `src/conversation-log-store.js`：加法迁移 `inspection_warnings`，不扫描 / 改写旧正文；记录与 API 独立提供检查范围，正常处理错误为空也不伪称全部已检查。有限检查在仅脱敏模式仍保存精确加密原文及可读副本，重处理成功且无警告后才移除临时原文；保留版本 CAS、排除名单、空间门禁和原 `complete/reason`。
- `src/conversation-push-store.js`、`src/conversation-jsonl-store.js`、`public/conversation-push-ui.js`：自动 / 手动预览与发送前拦截含未检查内容的脱敏副本，既有 JSONL 成员最终复核同样取消，分类 `INSPECTION_INCOMPLETE`；不隐式改发原文。显式原文模式沿用原资格，envelope 元数据附检查警告数组，不改正文格式。
- `public/conversation-logs-ui.js`、`public/index.html`：列表 / 详情独立显示“部分内容未检查”及可读文本已处理，解释签名保持原样且默认暂停脱敏推送；旧异常可一键重处理，仍含警告不会误提示全面检查完成。静态脚本版本更新为 `20261117-inspection-1`，保留清理 CSS 版本及其他脚本变更。
- `tests/conversation-inspection.test.js`（新增）、`tests/conversation-privacy.test.js`：普通 / 签名 URL、明文 / URL 编码敏感值、跨流 URL、Claude JSON / SSE / WS 签名、Gemini 及工具关联、伪装 / 嵌套 / 实际媒体拦截、自定义冲突、仅脱敏原文保留、历史迁移 / 重处理和推送 / JSONL 门禁；原隐私测试使用新引擎版本。
- `scripts/conversation-logs-live-preview.cjs`、`conversation-logs-live-browser-check.cjs`、`package.json`：虚构协议签名示例，正式隔离归档进程重处理、有限检查 / 原文保留、旧 URL 异常修复的四种桌面 / 窄屏页面验证；新测试文件纳入语法门禁，无新增生产依赖。
- `operations-center/README.md`、`docs/conversation-logs.md`、`docs/conversation-integrity-privacy.md`、`docs/conversation-jsonl-push.md`、`docs/conversation-diagnostics-20261117.md`：登记兼容范围、有限检查和默认对外拦截、历史升级 / 保留原文、协议回放限制；保留诊断时生产引擎 2 的原事实。

本地完整 **501 项测试全部通过，0 失败 / 跳过**（约 113.6 秒），包含新增兼容 10 项，专项隐私 / 兼容 / 重处理 25 项也通过；`npm run check` 及相关差异空白检查通过。正式归档页面在 1440 / 390 / 320px 与深色偏好四种场景验证成功，覆盖隔离子进程真实重处理、签名警告 / 原文保留和旧 URL 异常修复，截图目录 `sub2api-conversation-browser-iIwmGL`；原 Webhook / JSON / JSONL 发送、分片、手动上传和文件重试四场景也通过，截图目录 `sub2api-push-browser-S8qckb`。旧引擎副本不会自动取得新资格；无原文的历史仅脱敏记录无法补做检查，真实加密或媒体内容不能仅靠本次兼容称为全部脱敏。

新版隔离预览 `http://127.0.0.1:19934/preview` 已启动（PID 41564），保留既有预览；loopback / 临时 SQLite、虚构数据，推送默认关闭。健康检查正常，API 确认为脱敏引擎 3；独立复核协议签名示例在桌面 / 320px 的无残留 toast 布局，敏感邮箱已替换、签名原样保留、原文可读。截图目录 `sub2api-inspection-preview-2aJ4HS`。未自动启动清理或历史重处理，未连接生产或创建真实推送。

## 2026-11-17：只读排查对话异常并增加历史模型后台清理

用户要求连接服务器排查 `UNINSPECTABLE_CONTENT · 处理策略 v5` 及读取中断，并在运营中心增加按已保存模型名单清理历史日志的按钮，优先不影响正常对话。本轮生产仅只读诊断，没有部署、重启、修改配置、重处理或删除日志；不修改主站源码、采集协议、脱敏规则或资金合同，保留此前 JSONL 推送、备份和域名等独立改动。

- `operations-center/src/conversation-cleanup-store.js`（新增）：原加密归档库新增持久清理任务 / 游标，管理员按当前策略版本显式触发，禁止关闭或空模型名单。复用采集 `modelAllowed` 的别名 / Kimi 匹配，未知模型也删除；固定启动时历史边界，名单语义变化自动暂停，重复点击幂等，删除与计数同事务，支持取消和重启恢复。清除本地推送引用及 JSONL 加密成员元数据，不撤回已推送外部副本。
- `src/services/conversation-cleanup-service.js`、`conversation-cleanup-worker.js`（新增）、`src/server.js`：独立低优先级按需子进程，96 MiB old-space，读取 64 条元数据 / 最多删 1 条 / 间隔 250ms；锁等待 1ms、忙时退避 1 秒，无任务不启动，故障后重启续办。只读取正文前模型列、不解密正文；仅清理连接关闭加密空闲页覆写，不改主连接设置，不执行 VACUUM / 强制 checkpoint；退出先停止清理再关归档。
- `src/app.js`：新增管理员任务状态 / 启动 / 停止接口，启动返回 202；沿用 CSRF、限流、策略 CAS 和不可用分类，采集令牌不能调用。
- `public/conversation-logs-ui.js`、`conversation-logs.css`、`public/index.html`：保存策略末尾新增历史模型清理、进度和停止；未保存草稿禁用，刷新恢复、关闭页面继续，模型变化提示暂停。补充无法检查包含签名 / 普通 URL、同规则重试可能无效，读取中断不必然是业务失败的说明；静态缓存版本 `20261117-cleanup-1`，窄屏可换行。
- `scripts/conversation-logs-live-preview.cjs`、`conversation-cleanup-browser-check.cjs`（新增）、`package.json`：正式页面预览接入真实清理服务，四种桌面 / 手机 / 窄屏 / 深色偏好流程覆盖保存名单门禁、停止、后台完成、别名 / Kimi / 新记录保留、刷新和布局；截图前回到页面顶部，新增文件进入既有语法门禁。
- `tests/conversation-cleanup.test.js`（新增）：8 项专项覆盖未知模型、别名、原字节、幂等 / 策略冲突、空名单阻断、模型变更暂停、持久恢复 / 取消、本地推送引用失效、管理员 / CSRF、真实独立清理并发归档与管理 API、进程强杀恢复。主连接 `secure_delete` 保持开启。
- `operations-center/README.md`、`docs/conversation-logs.md`、`docs/conversation-diagnostics-20261117.md`（新增）：登记入口、范围、停止 / 恢复、名单变化、空间复用及共享资源边界；诊断文档只保留类别和计数，不存正文、链接值、签名或凭据。

生产核对主站实际运行 `v0.2.21002001`（`0e0a989ab10d947dc56a57bc2db807b50e879556`），容器旧镜像 label 不代表原生更新后的二进制；运营中心 revision `e348a855714523600113a006c1e99e88b36158c9`。15 条有限样本分别有 10 条 thinking 签名、8 条 signature_delta、13 条 URL 命中（可重叠）；普通 URL 字段也被现规则保护性拒绝，原文仍加密保留，未放宽脱敏。9 条读取中断 SSE 样本均见顶层 `response.completed` 且 status completed，其中 4 条有 DONE；采集器统一 `read_error` 未保存底层错误，不能把历史全部当成完整，也不能改为强等 EOF 影响用户。v5 为保存 / 处理策略版本，独立脱敏引擎当时为 2。约 10,026 条历史中 4,782 条非名单（2,611 未知模型），不执行生产清理。

本地运营中心完整 **490 项测试全部通过，0 失败 / 跳过**（约 101.1 秒），含新增清理 8 项；`npm run check` 与相关差异空白检查通过。新增清理及原归档浏览器流程各四种场景通过。真实并发测试中的新采集和管理请求均成功，但不将本地结果等同生产零开销保证；后台仍共享 CPU / IO。本轮没有提交、推送、发布或部署，SSH 已正常关闭。

补齐文档后重跑清理页面四种场景全部通过，截图目录 `sub2api-cleanup-browser-u7m9NQ`，已复核桌面 / 320px 布局；专项语法及相关差异空白检查通过。隔离虚构数据预览 `http://127.0.0.1:19933/preview` 已启动（PID 37680），只监听 loopback，使用临时 SQLite，保留既有预览。健康接口正常，管理员清理状态为无任务 / 无错误；未自动删除任何记录。浏览器测试使用环境自带 Playwright 和 Chrome，无新增生产依赖。

## 2026-11-17：修复凌晨全机业务备份，排除对话正文

用户明确授权先删除历史备份，再按已审阅方案实施在线备份，确保下次不备份运营中心对话日志。只改运营中心宿主集成和相邻 QuickEnv 的安装入口，不修改主站源码、计费合同、发行通道或业务镜像，不提交 / 推送 / 发布。

- `operations-center/integrations/host-backup/vps_backup.py`、`verify_backup.py`（新增）：单一在线执行器，排除对话归档、旧维护备份、运行日志 / 缓存 / PostgreSQL 活数据；只导出加密策略小表和原 key / 属主。PostgreSQL 在线 dump、SQLite Online Backup、Redis BGSAVE，无业务 stop / restart / commit。镜像按不可变 ID 独立保存并复用；保留实际主站可更新二进制。动态空间估算、10 GiB 业务预留、流式压缩、超时 / 互斥 / 校验后发布、7 份 / 40 GiB 目标保留及最后成功恢复点保护。
- `install.py`、`sub2api-online-backup.service`、`server-config.example.json`、`README.md`、`.gitignore`（新增）：替换原 03:00 Asia/Shanghai 任务的唯一入口，独立 ExecStopPost 清理失败暂存并核验 / 有限恢复意外停止服务，维护名单豁免；部署库存显式列出 16 个容器和 3 个原生服务。说明新格式及不含历史正文的恢复边界，忽略本集成的 Python 缓存。
- `test_backup.py`（新增）：正文 / 旧备份预先排除、真实 WAL 在线一致快照及写入并发、只含策略的真实 SQLite 导出 / 恢复、空间失败、子进程超时、维护豁免、异步 Redis、最终恢复点保留和中断镜像校验文件重建 / 复用测试。SQLite WAL 源固定读取事务，避免持续写入导致在线复制反复重来，复制结束即释放源快照，再检查目标完整性；镜像与校验文件刷盘后原子发布。恢复验证逐阶段输出结构化进度。

服务器先核对三个历史备份根没有运行容器挂载或打开文件，再删除 60 项历史材料；在线对话库 inode / 大小及业务数据保留。实际物理释放约 61 GiB（XFS 延迟回收后根盘约 99 GiB 可用）；清理清单和原脚本 / crontab 小型回退材料在 `/root/vps-backup-maintenance-20261117/`，此前文档中的已删备份路径不再有效。恢复本次故障遗留的 Syncthing、同步工具、CLI 代理和 new-api 四个原容器，无重建 / 拉取。Windows 与服务器 Linux 的 12 项专项测试均通过。

首次在线试运行因大型监控 SQLite 持续写入超时而安全失败：清理暂存、未发布成功包，业务健康；固定 WAL 读取事务后，2026-11-17 北京时间 05:23:16 至 05:32:04 的完整在线备份成功。归档 `vps-online-20261117-052316-BJT.tar.zst` 为 2,334,134,025 字节，包含 1,092 个散列校验文件、11 个 SQLite 快照及单独引用的 16 份不可变镜像；清单明确 `conversation_records_included=false`。备份进程校验全部业务容器 ID / 镜像 / 启动时间未变，最终健康检查无需补启服务。保留唯一 03:00 Asia/Shanghai cron 入口，下次为 2026-11-18 北京时间 03:00。

`PRODUCTION-20261117.md` 记录故障、精确清理范围、新策略、归档摘要及验收证据，集成 README 提供入口。电脑 Syncthing 已收到新归档和全部 16 份镜像，本地 SHA-256 与服务器报告逐一匹配，待同步文件 / 字节和错误均为 0。

05:47:54 完成实际隔离恢复：1,092 个文件、12 个 SQLite（含策略小库）与全部镜像校验通过，两个 PostgreSQL 分别恢复 109 / 37 张业务表，两份 Redis 均成功载入；运行中的运营中心同版镜像成功解密策略，恢复后的对话记录为 0。临时容器均无网络 / 主机端口，并已清除全部容器和暂存；验证报告 `.restore-verified.json` 亦同步到电脑。05:49:05 最终核对 16 个业务容器 ID / 镜像 / 启动时间仍无变化，全部容器 / 三个原生服务 / 主站健康端点正常，根盘可用 94.65 GiB；服务器维护目录留存 `final-acceptance.json`。此为数据库恢复和备份材料验证，未声称完成新主机整机启动演练；各库快照时点独立，恢复后仍按原生资金记录核对运营状态。

## 2026-11-17：按日期和模型汇总 JSONL 并分片推送

用户指出此前逐条 JSON 推送遗漏了接收方要求的按天 / 同模型 JSONL、10 GB 滚动和时间戳文件名，要求现在改造并尽量只修改运营中心。本轮只改 extra 的运营中心源码、界面、测试和文档，不修改主站采集器、服务器、现有归档 / 密钥或真实推送目标；保留其他会话的域名、活动和独立维护记录。推理正常使用仍优先。

- `operations-center/src/services/conversation-push-policy.js`、`src/conversation-push-store.js`：新增 S3 JSON / JSONL 格式、默认 10,000,000,000 字节、IANA 时区和定时上传策略；旧已保存策略继续 JSON，CAS / 加密凭据 / 目标防混 / 原有幂等保留。队列增加 buffered 状态，JSONL 成员不提前视作已送达，取消覆盖汇总中记录，旧逐条发送不争抢 JSONL 任务。
- `src/conversation-jsonl-store.js`、`services/conversation-jsonl-format.js`（新增）：按日志日期 / 实际模型 / 目标汇总，持久化稳定 key / 成员顺序及加密元数据快照，不复制正文或写明文临时文件。完整 JSONL 行按 UTF-8 字节计数，达到上限、跨日、定时、历史批次、手动或真实磁盘预留不足时可封卷；已汇总成员不占待处理队列上限，无按条数提前切卷。单行超过配置文件上限可见失败，不截断。正文引用失效、排除、脱敏 / 内容更新时整卷取消，仍合格成员重新安排；短事务分批回收、SQL 复核及分页读取避免一次加载整卷元数据；取消中断可恢复，文件租约和终态 CAS 防旧回执。
- `services/conversation-jsonl-transport.js`、`conversation-jsonl-service.js`（新增）、`conversation-push-transport.js`、`conversation-push-service.js`：AWS SDK SigV4 Multipart Upload，8 MiB 分片、逐片 SHA-256 / 独立超时，完成前核对全部成员、字节与行数，Complete 成功才记送达和整文件摘要。失败保留上传 ID，重试先中止残留，再复用相同 key / 行序 / 字节从头发送；不声称逐片续传或恰好一次。旧 Webhook / JSON 保持兼容。
- `services/conversation-push-supervisor.js`、`conversation-push-worker.js`（新增）、`src/server.js`：全部正式推送移至独立低优先级子进程，主 API 不组装大文件。256 MiB old-space、宿主 / cgroup / 堆余量准入、短 SQLite 锁等待、故障后 5 秒重启、无同步回退，退出中止网络；大型单条仍有内存要求，后台仍共享宿主资源。
- `src/app.js`、`public/conversation-push-ui.js`、`conversation-logs.css`、`public/index.html`：管理员 / CSRF / 限流下新增手动上传和整卷重试接口，格式 / 日期时区 / 文件大小 / 定时间隔配置，文件清单、路径、大小、行数与异常，保留原自动 / 历史推送和脱敏门禁；更新静态缓存版本及窄屏布局。
- `tests/conversation-jsonl.test.js`、`tests/conversation-s3-fixture.js`（新增）、`tests/conversation-push.test.js`：真实 SQLite / HTTP / SDK 签名及分片校验，JSONL 原字节 / Unicode / SSE / WS、分组与滚动、10 GB 计数、真实多分片、未知 Complete 回包同内容重试、取消 / 排除 / 过期 / 脱敏、内存 / 磁盘准入、队列不碎卷、子进程崩溃 / 取消中断恢复、慢上传期间管理 API 可响应与管理鉴权专项。
- `scripts/conversation-logs-live-preview.cjs`、`conversation-push-browser-check.cjs`、`package.json`：预览沿用真实推送子进程；四种桌面 / 手机 / 窄屏 / 深色偏好场景增加 JSONL 连接诊断、汇总 / 手动上传、整文件失败重试和隐私检查；新文件纳入既有语法与完整测试门禁。不新增生产依赖。
- `operations-center/README.md`、`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md`（新增）：登记接收方参数、格式与权限、旧配置迁移、日期 / 路径、未满卷提前上传、引用保留期和共享资源边界、幂等 / 分片残留与实际验证范围。

本地最终验证：运营中心完整 **482 项测试全部通过，0 失败 / 跳过**（约 92.4 秒），`npm run check` 及本轮相关差异空白检查通过。Chrome 正式页面流程在 1440 / 390 / 320px 和深色偏好四种场景均通过，覆盖旧 JSON、JSONL 配置 / 分组 / 诊断 / 手动上传 / 文件重试、隐私和退出；截图目录 `sub2api-push-browser-ZKDlbJ`，已复核桌面送达及 320px 配置截图。真实本地 HTTP Multipart 测试发送约 14 MB JSONL，验证两个分片、逐片校验及完整 Request 字节；10 GB 仅用实际字节计数边界测试，不将其当作真实外部大文件验收。

独立虚构数据预览启动于 `http://127.0.0.1:19932/preview`（PID 37652），只监听 loopback / 临时 SQLite，推送默认关闭；`/healthz`、正式管理策略 / jobs API 均正常，推送子进程已就绪。保留既有预览。本轮没有连接生产或真实外部 Bucket，没有创建或改动生产推送策略，没有提交、推送、发布或部署。正式接收验证仍需对方提供 Endpoint / Region / Bucket / 凭据和分片权限，并确认既有单行 envelope、日期时区与原文 / 脱敏约定。

## 2026-11-17：补贴备注改为包含匹配

用户要求将原 `[补贴]` 前缀改为备注任意位置包含连续“补贴”二字即排除，修改后提交 GitHub；无须方括号或固定位置。活动中心与运营中心统一按字面包含匹配，原到账余额、兑换明细、活动起点与已用次数保留。

- `activity-center/src/recharge-source.js`、`operations-center/src/services/cost-analysis-service.js`：SQL 改为排除 `%补贴%`，管理员口径说明同步；空备注正常处理。
- `operations-center/src/services/recharge-credit.js`：核算及现金统计共用识别改为 `includes('补贴')`，关联订单防重、零现金价值及用户下钻沿用原路径。
- `activity-center/tests/source.test.js`、`operations-center/tests/cash-flow.test.js`、`tests/cost-analysis-service.test.js`：调整实际 PostgreSQL / 抽奖 / 现金 / 核算回归数据，覆盖开头、中间、末尾、带括号、相似括号及否定语境的字面匹配；确认正常 / 空 / NULL 备注仍计入，补贴不增加次数或高额奖品资格，关联支付与重启不恢复其收入。
- `activity-center/README.md`、`operations-center/docs/cost-accounting.md`、`docs/cost-analysis.md`：更新备注匹配说明与示例。

本地活动中心 **43 项**、运营中心完整 **460 项**测试全部通过，共 **503 项，0 失败 / 跳过**；两模块语法检查及相关差异空白检查通过。验证覆盖真实 PostgreSQL 的包含筛选、抽奖次数和奖品资格、充值 / 自动收入 / 下钻一致及关联订单重启防回填。仅提交本节与本轮相关文件，本轮不部署服务器，保留其他独立改动。

GitHub 已推送 main 源码提交 `e348a855714523600113a006c1e99e88b36158c9`，[Docker images run 43911396494](https://github.com/fjiangming/sub2api-extra/actions/runs/43911396494) 最终 Success：六组测试、16 个 amd64 / arm64 镜像构建和八项镜像发布均完成。源码提交核对仅包含十个相关文件；验收结果使用跳过 CI 的纯文档提交补记，不重复构建。未连接或部署服务器。

## 2026-11-17：按备注前缀排除补贴并提交 GitHub

用户确认最简方案并授权验证后提交 GitHub：补贴独立生成兑换记录，备注以精确 `[补贴]` 前缀开头，正常到账但不计充值。原有活动奖励双标识排除继续保留，普通备注中间提及补贴不触发排除；不新增数据库字段、开关或用户页规则说明。

- `activity-center/src/recharge-source.js`、`tests/source.test.js`、`README.md`：只读兑换查询增加补贴前缀排除，真实 PostgreSQL / 抽奖链路覆盖余额和管理员补贴、补贴纠错、普通备注与相似前缀、次数和高额奖品资格；仍保存原活动起点、已用次数和奖励账本。
- `operations-center/src/services/recharge-credit.js`（新增）、`accounting-service.js`、`cash-flow-service.js`：统一识别补贴 / 活动奖励为非充值余额记录，核算保持零现金价值；现金汇总、累计及充值下钻排除，关联支付保留合并防重，不回填被排除的收入；原兑换金额 / 备注 / 来源归档和主站余额保留。
- `operations-center/src/services/cost-analysis-service.js`：旧成本分析 SQL 及用户 / 记录下钻同样排除补贴前缀，管理员口径说明同步更新。
- `operations-center/tests/cash-flow.test.js`、`cost-analysis-service.test.js`、`cost-consumption.test.js`、`package.json`：覆盖三种统计路径一致、原记录保留、负数与相似备注、关联订单和旧收款决定不复活补贴、重启延续；消费测试补齐主站备注列，新辅助模块纳入语法检查。
- `operations-center/docs/cost-accounting.md`、`docs/cost-analysis.md`：说明单独发放补贴及精确前缀，充值 / 收入统计排除与到账余额保留的边界。

用户已明确本次仅提交活动中心与补贴排除相关的全部代码，包含本会话此前完成的兑换统计口径、旧活动来源迁移及活动中心 SVG 图标；其他独立改动保留本地。活动中心 **43 项**、运营中心完整 **460 项**测试全部通过，共 **503 项，0 失败 / 跳过**；两模块语法检查及相关差异空白检查通过。验证不连接生产、不实际发放奖励，不修改服务器。

GitHub 已推送 main 源码提交 `649ec23a88437bc04a61451a8a4deb7bc28cf23f`，[Docker images run 43908505551](https://github.com/fjiangming/sub2api-extra/actions/runs/43908505551) 最终 Success：六组测试门禁、16 个 amd64 / arm64 构建和八项镜像发布均完成。发布验收记录使用跳过 CI 的纯文档提交补记，不重复构建源码产物；本轮没有执行服务器部署。提交范围核验仅包含 23 个相关文件及相应维护章节，其他域名、演示和图标等独立改动原样保留。

## 2026-11-17：活动中心按余额兑换统计充值金额

用户要求活动中心与运营中心成本分析的兑换入账获取口径一致。核对主站 `payment_fulfillment.go`：内置余额充值创建并使用 `balance` 兑换码，已完成的充值会出现在兑换记录中。本轮只调整本地源码，保留原活动起点、已消费次数、奖励记录与无关改动。

- `activity-center/src/recharge-source.js`：统一只读 `redeem_codes`，按当前用户、`used` 状态、`balance` / `admin_balance` 类型和活动起点内的 `used_at` 精确合计 `value`；排除 ID 1、未来 / 未使用 / 非金额记录及带双标识的活动奖励，正负入账净额向下取分。停止叠加支付订单和充值中心实付接口，数据库故障不发起新抽奖。
- `activity-center/src/config.js`、`.env.example`：默认 `redemptions`，必须配置只读数据库；兼容旧来源名称但统一兑换口径。旧充值中心 URL 仅供一次迁移身份核验，Token 不再参与统计。
- `activity-center/src/store.js`：在原主站、旧来源身份和时区核验后，一次性迁移来源标识；保留原始起点、批次快照、已用次数和奖励账本，之后继续拒绝主站 / 数据库 / 时区变化。
- `activity-center/tests/source.test.js`、`config.test.js`、`lottery.test.js`、`tests/fixtures.js`、`scripts/preview.cjs`：更新配置与虚构预览，覆盖真实 PostgreSQL SQL 的时间 / 类型 / 身份过滤、金额净额与精度、支付不重复、奖励不反向产生机会、故障关闭及持久数据迁移。
- `activity-center/README.md`、根 `README.md`：同步金额口径、负数与退款边界、旧来源迁移及配置，区分本地新实现与首次上线的旧实付版本。财务核算继续由运营中心维护，不修改主站余额或已有生产配置。

本地活动中心语法检查、完整 **42 项测试**、运营中心 `cash-flow` / `cost-analysis-service` **45 项回归测试**及相关差异空白检查全部通过，共 **87 项，0 失败 / 跳过**。覆盖真实 PostgreSQL 兑换筛选与小数累积、原起点前 1 毫秒排除、支付不叠加、奖励入账不增加机会、负数后保留消费，以及四种旧来源 / 数据库组合的迁移和重启。本轮未连接生产、提交、发布或部署。

## 2026-11-16：降低对话采集热路径开销并隔离归档处理

用户要求先完善性能，再提交 GitHub；正常推理始终第一优先级，尽量减少首字 / 耗时影响。本次两端配套优化与完整性 / 隐私改动合并发布，保留当前用户排除、模型名单、加密 key、已有历史和计费契约。不修改服务器、生产配置或容器，不发送真实 / 付费模型请求；不能承诺严格零 CPU / 内存成本或生产 P95/P99 恒定。

- 主站配套 `capture.go` / `frames.go` / `models.go` / `envelope.go` 把 WS 解析移到独立后台 worker、HTTP 小读取合并为 16 KiB 块、限制锁与预算竞争等待、按块摘要及流式 base64，保留可用的 WriterTo 路径。独立台账记录其测试及 Linux 发布门禁，微侵入仍局限于原 conversationlog 包。
- `operations-center/src/services/conversation-archive-service.js`、`conversation-archive-worker.js`（新增）：单低优先级子进程接收 / JSON/base64 / 脱敏 / 加密 / SQLite / 重处理及定时过期清理；父进程只流式转发，内部随机鉴权及 loopback 端口。V8 堆 256 MiB、动态内存准入、单任务无排队、20 秒强制终止 / 5 秒自动重启、断连 / 关闭回收；繁忙或进程故障不回退主线程同步处理，不落临时明文。OOM / 强制终止等提交前故障可丢弃整条，正常加密可执行时才保留处理失败原文。
- `src/conversation-log-store.js`、`services/conversation-redaction.js`：运行时总解码预算与原文异常回退；昂贵处理不持写锁，最终短事务重读当前用户 / 模型 / 开关 / 保留期 / 空间及幂等指纹。重处理在写前复核策略 / 内容版本，防止另一个连接刚保存排除策略后仍落库；现有 mode、历史、原文及规则版本语义保留。
- `src/app.js`、`src/server.js`、`scripts/conversation-logs-live-preview.cjs`：正式采集 / 重处理使用真实隔离服务，鉴权 / CSRF 仍在主进程验证；启动失败仅归档不可用，关闭先停子进程再关库。仅直接 store 单元测试保留同步注入，无生产故障同步回退。
- `public/conversation-logs-ui.js`、`public/index.html`：新增繁忙 / 内存 / 子进程异常分类，更新对应资源版本。`package.json` 纳入新文件语法检查和本地性能入口。
- `tests/conversation-archive-worker.test.js`、`scripts/conversation-archive-perf.cjs`（新增）：真实子进程 / HTTP / SQLite 的字节与 ACK、加密回退 / 鉴权重处理、慢请求 / 忙拒绝时普通 API 可响应、进程终止 / 超时 / 自动恢复、内存准入整条拒收和无同步回退、跨连接策略竞争及处理预算回退。性能脚本只用虚构 loopback 数据，记录完整归档时间与调度 / 策略探针。
- `README.md`、`docs/conversation-logs.md`、`docs/conversation-integrity-privacy.md`、`docs/conversation-performance-review.md`：登记实现、拒收 / 处理失败 / OOM 边界、两端升级及残余性能成本；保留优化前审计，不以健康接口或微基准冒充生产压测。

本地语法检查、完整运营中心 **456 项测试全部通过，0 失败 / 跳过**；主站 **24 项采集测试**、requestmodel 及 go vet 通过。归档和外推两套 Chrome 流程均覆盖 1440 / 390 / 320px 与深色偏好，实际经新子进程执行重处理，均通过；已复核归档桌面 / 窄屏截图（`sub2api-conversation-browser-S3728b`），推送截图 `sub2api-push-browser-XoblTk`。两轮微基准与三轮真实 HTTP 流式对照见性能文档：1 MiB 请求的本机首段 / 总耗时中位增量约 1ms，仍存在长尾；8 MiB WS 帧观察由约 34–53ms 降至约 0.47–1.30ms，33 MiB 后台编码累计分配由 189–237 MiB 降至约 64 MiB。运营中心 4.35 MiB 虚构敏感文本归档时，策略定时探针从约 600ms 降至约 25–36ms（包含 Windows 定时器），不代表生产首字保证。

用户已授权源码提交 / 自动发布；只选择本功能源码、配置、测试及对应台账，不混入域名、演示或其他个性化工作。Linux 单元 / race / lint / 漏洞门禁及发布产物结果发布后补记；Windows 无 C 编译器，不能声称本地执行 race。未部署服务器，当前生产容量 / 名单 / 保留期不因提交改变。

发布期复核补充：`conversation-log-store.js` 的定时过期删除在同一 IMMEDIATE 短事务内读取一次保留策略并执行删除，防止 API 进程同时改为 0 天永久时出现两次读取不一致或陈旧策略删除。`conversation-archive-worker.test.js` 增加跨连接写锁竞争与已提交永久策略下的历史保留回归。旧镜像构建在发布清单前取消，改由修正后的源码重新通过完整门禁；不触及服务器。

2026-11-17 发布验收：功能提交 main `9b03b024fc4c905fdfeea7acefc3eb07786195d1`、保留期修正 `cc4d048c16f7ff920fbcd25bfcc71bf2502cf794`，修正后本地完整 **457 项测试**全部通过。GitHub Docker images run `43903940835` 的六组测试、16 个原生镜像构建 / 运行检查和八项多架构发布均成功。匿名 GHCR 核验 `operations-center-latest`、`operations-center-sha-cc4d048` 均为 manifest `sha256:5f030310b573588b51b28c10a950e46e3fbe589d01eefc44a685ece6b6e3462d`，amd64 / arm64 revision 均匹配完整修正提交。配套主站 `0e0a989ab10d947dc56a57bc2db807b50e879556` 的 Fork Dev Release `43902854825` 与 Security Scan `43902854835` 均成功，发布 `v0.2.21002001`、五平台包与 dev/latest 镜像；新增 Linux 流式实测数据已补入性能文档，首段 P50 约 +0.8–1.0ms、总耗时 P50 约 +1.3–1.4ms。发布结果 / 性能文档补记使用跳过 CI 的纯文档提交，不重建已验明源码产物；未修改服务器、生产采集策略或推送目标，保留所有无关改动。

## 2026-11-16：活动中心模块图标

用户要求按 Sub2API 模块图标风格生成活动中心图标。新增 `activity-center/public/activity-center-icon.svg`，复用主站 `frontend/src/components/icons/Icon.vue` 的礼盒路径，保持 24×24 画布、1.5px 描边、圆角端点 / 连接和 `currentColor`，可随菜单明暗主题及选中状态变色。仅生成图标资源与本节记录，保留无关改动。

Chrome 浏览器验证通过：图标路径与主站礼盒路径完全一致，24px / 56px 在浅色、深色背景下均可正常显示、继承颜色且无裁切；已复核预览截图。相关差异空白检查通过。本轮仅生成资源，未修改线上菜单或部署服务器。

## 2026-11-16：发布活动中心并新增服务器子服务

用户明确授权将本会话的活动中心功能提交 GitHub，并在 `154.36.173.220` 的 `/root/sub2api-extra` 增加子服务。本轮提交范围为活动中心、根 Compose / 镜像工作流 / README、充值中心只读充值核验、运营中心活动奖励赠送识别，以及对应测试和本会话活动中心维护记录。其他对话采集、域名和演示等未提交工作保留本地，不混入发布。服务器密码、主站密钥及数据库凭据不写入仓库或输出。

按同一提交核验 Linux 测试及 GHCR 镜像后，计划仅新增活动中心并更新必要的充值 / 运营中心集成；保留持久数据、原有服务和主站程序。首次正式启动记录活动起点，不导入本地演示数据或历史充值。根 README 同步固定起点与构建验收说明。实际提交、镜像和上线验证结果另行补记。

上线完成：源码提交 / 推送 main `f962a13e50d7867b6c094eebcc8d877c1e34f706`，Docker images run `43897374132` 的 6 项测试门禁、16 个双架构构建 / 运行检查及 8 个镜像发布全部成功。三个目标服务运行镜像 revision 均匹配该完整 SHA。服务器新增 `activity-center/compose.yaml` / `.env`、根 Compose include / profile 和独立随机充值集成令牌，加入既有网络与持久卷；仅重建必要的充值 / 运营中心并启动活动中心，其他容器的 ID / 镜像 / 启动时间未变。

用户指定入口 `https://activitycenter.yunhop.cc/`。新增 `/etc/nginx/conf.d/activity-center.conf`，复用现有通配符源站证书，经配置与源站 HTTP / HTTPS 校验后平滑重载，原站点文件散列不变；主站原生设置 API 仅追加「活动中心」用户菜单，回读确认其他设置完全相同。用户侧公网首页、健康 / 就绪、配置与静态资源均 200，未登录活动 / 管理员接口 401，顶部栏和充值按钮不存在；Cloudflare 拒绝服务器 Python 公网探测，未修改防护规则，以用户侧网络验收。

正式起点固定为北京时间 `2026-11-16 23:43:19.172`（UTC `2026-11-16T15:43:19.172Z`）；SQLite 初始无抽奖 / 已用次数，两种真实只读充值来源核验成功，历史充值不导入。未创建真实充值、执行生产抽奖或发放测试奖励。配置、充值库及运营账本一致备份位于 `/root/sub2api-extra/backups/activity-center-f962a13-20261116/`，敏感文件仅 root 可读；保留原镜像回退标签。

`activity-center/docs/production-deployment.md` 新增实际版本、域名、文件 / 数据卷、起点、验证和备份记录，`activity-center/README.md` 同步上线文档入口。该验收文档与本节补记作为文档提交发布，不因无源码变化重复构建镜像；保留所有无关本地改动。

## 2026-11-16：固定首次部署后的抽奖充值范围

用户明确要求部署前的历史充值不产生抽奖次数。本轮将原本默认的首次启动起点改为唯一允许的起点，不再支持首次启动时手动回溯；起点仍持久保存，后续更新 / 重启保留原起点及已用次数，不重置额度。高额奖品门槛继续使用相同活动期实付范围，不以历史累计余额或充值补足。

- `activity-center/src/config.js`、`src/store.js`：拒绝非空的旧 `ACTIVITY_CENTER_START_AT` 配置，初始化时仅取当前启动时间；保留已初始化的持久起点与充值来源 / 时区保护，不修改已有数据。
- `activity-center/.env.example`、`README.md`：移除回溯配置示例，说明首次部署起算、旧充值排除、保留数据卷和旧配置迁移。
- `activity-center/scripts/preview.cjs`、`tests/fixtures.js`：移除演示 / 测试中的历史起点参数，沿用启动时间及虚构数据。
- `activity-center/tests/config.test.js`、`tests/lottery.test.js`、`tests/source.test.js`：覆盖历史 / 未来起点配置拒绝、重启保留机会消费和来源保护，以及真实 PostgreSQL SQL 路径的起点前 1 毫秒付款排除、起点前付款但后入账排除、起点边界 / 零头累积与高额奖品资格不回溯。

本地语法检查与活动中心完整 38 项测试全部通过，0 失败 / 跳过；临时 loopback 预览启动检查确认起点使用当前启动时间、健康接口正常并已关闭临时进程，保留原预览服务。相关差异空白检查通过。未改前端页面，本轮不部署服务器，保留所有无关改动。

## 2026-11-16：移除活动中心充值按钮

用户明确要求去掉「去充值」按钮。`activity-center/public/index.html`、`public/app.js` 移除按钮和跳转引用，JS 静态版本更新至 v3；`src/config.js`、`src/app.js`、`.env.example`、`scripts/preview.cjs` 清理该按钮专用的充值页面配置 / 公开地址和演示跳转，保留独立的充值来源地址及真实实付核验。`scripts/browser-check.cjs` 更新原按钮检查，`README.md` 同步功能与配置说明；本台账登记变更。抽奖、奖励账本与充值次数计算沿用原逻辑，保留无关工作，不部署服务器。

本地语法检查、36 项活动中心测试和相关差异空白检查通过；Chrome 浏览器回归覆盖 1440px 桌面、390px / 320px 手机及深色四组，确认充值按钮不存在，转盘、单抽 / 连抽 / 恢复与管理员账本流程正常。复核桌面及窄屏截图，无按钮残留占位或布局溢出，截图位于 `sub2api-activity-browser-yh9Ay1`。原本机 19928 预览刷新即可查看，未部署服务器。

## 2026-11-16：移除活动中心顶部栏

用户要求后续服务器更新时不展示截图中的品牌 / 当前账号顶部栏。本轮直接从正式页面移除整条栏，独立打开与主站嵌入均不显示；管理员「奖励账本」入口移至「活动中心」标题右侧，普通用户不生成该入口，账本内继续使用原返回按钮。

- `activity-center/public/index.html`、`styles.css`、`app.js`：移除品牌 / 账号 DOM、对应样式及脚本引用，调整标题行在桌面 / 手机的布局，静态资源版本更新至 v2，避免新页面加载旧脚本。
- `CUSTOMIZATIONS.md`：登记本次界面调整及本地验证。保留所有账本、充值 / 抽奖逻辑和其他未提交工作；未部署服务器。

本地语法与相关差异空白检查通过。沿用现有 Chrome 浏览器回归，1440px 桌面、390px / 320px 手机及深色四组全部通过，管理员账本进入 / 返回、普通用户入口隐藏和原抽奖 / 恢复流程正常；复核截图确认顶部栏已移除、正文顶端无残留占位，窄屏无整页溢出，截图位于 `sub2api-activity-browser-rYtZGP`。原本机 19928 预览刷新即可查看，未重启或替换其他服务。

## 2026-11-16：活动中心与充值抽奖

用户确认转盘 Demo 后授权正式开发。当前仅一个「充值抽奖」活动 Tab，充值按钮位于活动内，不向用户展示概率、门槛或规则说明；管理员奖励账本为独立入口。只做本地实现 / 验证，不连接生产、不实际发放资金、不提交、发布或部署，保留现有其他功能和域名等无关差异。

- `activity-center/src/config.js`、`errors.js`、`auth.js`、`upstream.js`、`app.js`、`server.js`（新增）：独立 9878 服务、主站 SSO、内存会话 / 过期 / 实时角色核验、Origin / CSRF / 限流 / CSP / 安全 Cookie / iframe 支持。管理员回执与账本 HTML 均在管理员鉴权之后返回，普通用户只读本人结果。主站管理员 Key 与概率只留服务端。
- `activity-center/src/prizes.js`、`recharge-source.js`、`store.js`、`lottery.js`（新增）：整数分、crypto 随机数，奖项 0.5 / 1 / 2 / 3 / 5 / 10 / 20 / 50 元权重 40 / 24 / 11 / 8 / 6 / 5 / 4 / 2%，后三档分别需活动期实付 1000 / 2000 / 5000 元；未满足权重并入 0.5 元。每实付 50 元一次、零头延续，独立单抽 / 10 / 20 / 50 连抽。SQLite WAL + FULL 同步事务保存整批结果及机会消费、用户 UUID 幂等、固定原生兑换码、租约和尝试号隔离迟到回执、退避 / 失败 / 管理员恢复审计；核验原生回执全部关键字段后才进入已发合计。
- 同上充值来源仅认充值中心已验证并完成入账的个人模式现金订单，以及可选的只读 PostgreSQL 官方人民币余额支付订单；官方 / 个人模式明确分离防重，任一已配置来源故障时不发起新抽奖，奖励 / 普通兑换 / 订阅不产生机会。官方成功部分退款按实际现金比例扣减，退款中不产生机会，未来充值抵扣已消费次数而不直接扣余额。起点默认首次启动并固定，首次可配置历史时间，既有起点 / 来源 / 主站标识 / 时区变化拒绝启动，不通过重启重开额度。线下来源原模块未提供退款流程，边界如实记入文档。
- `activity-center/public/index.html`、`styles.css`、`app.js`、`views/ledger.html`（新增）：沿已确认 Demo 的简洁明暗界面实现真实转盘、服务端结果落点、各档连抽、个人记录、断网恢复原请求与管理员账本。统计仅含已核验入账，待入 / 异常单列，按主站实际入账时间归今日；列表有用户 / 邮箱 / 流水 / 日期 / 状态筛选、分页、回执及恢复入账，无演示身份 / 模拟付款入口。
- `recharge-center/src/activity-recharges.js`（新增）、`src/app.js`、`src/config.js`、`.env.example`、`README.md`、`tests/activity-recharges.test.js`（新增）：可选独立集成令牌保护的只读实付合计 API，默认关闭；只返回指定用户 / 起点的整数分，不返回订单 / 邮箱 / 兑换码，不改变原充值或发放流程。
- `operations-center/src/services/activity-reward.js`（新增）、`accounting-service.js`、`cash-flow-service.js`、`tests/cash-flow.test.js`：以固定码格式和完整活动备注双标识识别原生余额奖励为赠送，在原核算模块保持零现金价值，排除自动充值收入，普通兑换口径不变；未迁移或改写已有账本，不新增直接余额操作。
- `activity-center/tests/fixtures.js`、`config.test.js`、`lottery.test.js`、`source.test.js`、`http.test.js`、`scripts/check.cjs`、`preview.cjs`、`browser-check.cjs`（新增）：隔离 SQLite / PGlite / 虚构主站的财务、权限、并发、恢复与浏览器验证；演示辅助脚本只本机运行，不进入生产镜像。
- `activity-center/package.json`、`package-lock.json`、`.env.example`、`.dockerignore`、`Dockerfile`、`compose.yaml`、`README.md`（新增），根 `docker-compose.yml`、`README.md`、`.github/workflows/docker-publish.yml`：完整配置 / 持久卷 / 源码构建、文档及双架构镜像和测试门禁登记；本次不执行发布或部署。

本地验证完成：活动中心 **36 项**、充值中心完整 **165 项**、运营中心完整 **447 项**测试全部通过，共 **648 项、0 失败 / 跳过**；三模块语法检查、活动依赖生产 audit（0 告警）和相关差异空白检查通过。概率在全部 10000 个随机取值及每个充值门槛边界精确核对；覆盖单抽 / 10 / 20 / 50、零头、超额并发、事务回滚、重复 UUID、丢失响应 / 原生已成功后重试、错误回执、租约 / 迟到结果、重启范围固定、实时角色撤销、Origin / CSRF 和跨用户隔离。Chrome 两轮覆盖 1440px、390px、320px 和深色，检查真实转盘像素及落点、用户页参数隐藏、双击、连抽、断网恢复和会话重载，以及管理员统计 / 筛选 / 详情 / 恢复、减少动画与页面溢出；已复核桌面 / 窄屏 / 深色截图，最终结果 `sub2api-activity-browser-alwVkd`。配置默认充值入口已按主站源码核实为 `/purchase`。

独立虚构数据预览已启动于 `http://127.0.0.1:19928/?token=preview-user`，管理员 `?token=preview-admin`，只监听 loopback、临时数据目录，正式镜像不包含辅助脚本。保留原有 19927 等预览，不替换其他进程；当前预览 PID 5104。Compose 活动 profile 配置解析通过，未启用时不要求新增环境文件；本机 Docker Linux 引擎未运行，未执行实际镜像构建或 Linux CI。未连接生产、入账真实余额、提交 / 推送、发布或部署；正式启用还需配置来源与主站密钥、确认初始活动起点，并更新充值中心只读接口和运营中心赠送识别。

## 2026-11-16：对话采集对用户体验与性能的只读复核

用户要求再次确认对话日志是否影响正常使用、对话速度和性能。本轮只读审核两端转发 / 采集 / 脱敏 / 资源路径，以临时 Go overlay 和本地虚构 SQLite 样例测量；四项既有故障、后台无锁阻塞和预算专项通过。没有修改功能源码、配置或永久测试，没有提交、发布或部署，没有付费模型调用、生产正文读取或模拟日志写入。

- `operations-center/docs/conversation-performance-review.md`（新增）：记录已发布旧版每次开始采集的同步策略查询（200ms deadline）、未发布新版消除归档网络等待后的正文复制 / WS 同步解析、主站 GC 与运营中心事件循环 / 内存 / 磁盘剩余风险。区分功能故障旁路、微基准耗时与生产用户体验，不能承诺“全异步 / 零开销”。
- 本地 Windows i9-14900HX 的两轮微基准：新版 HTTP 观察在 1 MiB 请求 + 256 KiB 响应上累计额外约 1ms，8 / 32 MiB 请求约 5 / 11–14ms；8 MiB WS 帧入站约 34ms、出站约 50–53ms。后台 33 MiB 原始两侧内容编码累计分配约 189–237 MiB；不是 RSS。新脱敏完整入库约 1 MiB 文本 47–62ms，约 4 MiB 文本 182–213ms，复杂关联 4 MiB 约 1 秒，并直接占用运营中心事件循环。均为虚构数据，非 VPS / 模型请求延迟。
- 北京时间约 23:02 只读服务器元数据确认：主站仍为 `v0.2.21001901` / `48f1a533a323ac93657c782fc079ef762ff46116`，运营中心为 `48ea9e82ea2efd79d3036b33c05c763b0bd52647`；本地优化未上线。8 vCPU / 约 15.36 GiB，内存可用约 12.5 GiB，主站约 361 MiB / 运营中心约 134 MiB（限制 1 CPU / 512 MiB），短时区间空闲约 95%、IO wait 0。核对实际主站宿主端口 9000 后，两端五次 health 全部 200 / 约 1–2ms；这些轻量健康检查不是首字或高峰性能测量。未修改服务器配置或容器。

建议先完善 WS 热路径、隔离大正文脱敏并核验完整内存预算，再做同负载采集开关对比后发布。保留所有无关进行中的活动中心、充值和核算等本地工作。本节和评估文档仅记录本轮分析，不混入功能发布。

## 2026-11-16：对话优先的完整正文采集与扩展脱敏

用户要求取消单条正文截断，核查其他完整性损失点，并补全身份证等敏感值替换；明确优先级为正常对话第一、归档第二，磁盘满时不保存，不允许归档失败阻断或延迟用户对话。本轮只开发与本地验证，不部署服务器。保留历史密钥、原文、排除 / 模型门禁、计费契约和无关差异。

- 配套主站移除单条大小 / 帧数截断，使用全局有界内存观察、后台策略缓存与发送；资源不足整次放弃，不保存伪完整前缀。运营中心同步接收边界、字节摘要确认、空间不足整次拒收及独立处理状态。
- 脱敏扩展结构字段识别、数字敏感值与身份证 / 金融 / 凭据 / 联系方式 / 设备 / 个人资料规则，保留协议关联；无法检查的媒体或加密内容保留加密原文并明确报错。旧副本不冒充新版脱敏，完整性与处理资格在推送前复核。
- 保存策略界面、专项回归、浏览器检查和完整性 / 脱敏边界文档随实现补记。规则无法保证识别任意自然语言、图片、音频或未知编码中的所有敏感信息，不能承诺穷举或百分之百匿名化。

本轮实际文件与行为：

- `operations-center/src/conversation-log-store.js`、`src/app.js`：新增兼容迁移列记录采集 / 脱敏版本、规则摘要与原文摘要；入库前验证 v2 长度 / 字节 / 帧顺序摘要，回执核对 ID / digest，兼容旧 v1 指纹重传。取消旧单字段 / 总正文 / 帧数 / 时长钳制，接收端保留 192 MiB 解码 / 272 MiB HTTP envelope 的资源边界，不截断。空间不足或 SQLite 拒写整条拒收，无假成功、空正文替代记录或容量淘汰；新增 0 天永久保留，策略仍要求显式版本 CAS。旧密文、key 和已有策略不重写；仅缺失的四类规则默认开启。
- `operations-center/src/services/conversation-sensitive.js`（新增）、`conversation-redaction.js`、`package.json`、`package-lock.json`：固定 `validator@13.15.35` 校验证件 / 卡号 / IBAN，扩展八类字段 / 标签 / 文本规则、数字与内嵌 JSON、有限已知值关联、协议位置保护和 SSE 扩展行处理；自定义上限 50。15 / 18 位身份证独立验证；PEM 线性成对定位，长私钥替换、不完整私钥报告 `INCOMPLETE_PRIVATE_KEY`。解压 256 MiB 只约束处理，不改变加密原文；媒体 / 文件引用 / 加密等不可检查内容不生成半成品。新增检查纳入现有 `check:conversations`，保留既有 `precheck` 门禁。
- `operations-center/src/conversation-push-store.js`：自动、手动和发送前均要求采集完整且 reason 为空；脱敏副本须无异常、引擎版本及规则摘要一致。不满足时取消 / 跳过，不回退原文；显式原文推送保留原语义。新增完整性及脱敏版本元数据。
- `operations-center/public/conversation-logs-ui.js`、`conversation-push-ui.js`、`index.html`：移除单条上限 / 历史淘汰，新增八类规则和 0 天永久保留、旧采集器 / 空间 / 写盘异常提示、旧副本一键重处理与推送状态，更新 JS 缓存版本。`scripts/conversation-logs-live-preview.cjs` 增加虚构敏感值样例，`conversation-logs-live-browser-check.cjs` 验证新控制项、敏感值替换及一致引用，限定同名控件作用域。
- `operations-center/tests/conversation-integrity.test.js`、`tests/conversation-privacy.test.js`（新增）：摘要共享向量、幂等 / CAS / 拒写、真实 HTTP 26 MiB 请求 + 12 MiB 响应跨旧边界字节保真、永久 / 空间保护、部分和旧脱敏副本推送门禁，八类敏感数据 / 嵌套 JSON / 流片段 / 长私钥 / 加密回退及旧副本重处理资格。
- `operations-center/README.md`、`docs/conversation-logs.md`、`docs/conversation-integrity-privacy.md`（新增）、本台账：记录所有上下文损失点、旧身份证遗漏原因、规则分类与无法穷举的真实边界；完整正文需升级配套主站，新增脱敏规则仍由运营中心维护。主站实现 / 测试单独记于其台账。

最终本地验证：运营中心 **446 项测试全部通过、0 失败 / 跳过**（137.7 秒），`npm run check` 包含新增文件并通过；配套主站采集 18 项及 requestmodel 包测试、`go vet` 通过。归档与推送两套 Chrome 流程各覆盖 1440 / 390 / 320px 和系统深色偏好，沿用应用现有浅色界面；归档截图 `sub2api-conversation-browser-LZxIm9` 和推送截图 `sub2api-push-browser-uNTW2M` 已生成，实际核查归档桌面 / 手机策略与隐私值截图。差异空白检查通过。Windows 没有 C 编译器，本地未运行 race；Linux 发布门禁、容器构建、真实外部存储和生产流量本轮未验证。

新预览 `http://127.0.0.1:19927/preview`（PID 22644）仅 loopback / 虚构数据 / 临时 SQLite，健康接口 200；保留原 19907 / 19917 预览。两仓库均只保留本地改动，**本轮未提交、推送、发布或部署，未修改服务器、采集策略或真实推送目标**。生产现有 30 GiB、保留期和名单不因本地开发改变。64 MiB 是全局观察预算，单条本身或并发耗尽预算仍会整次跳过；进程退出 / 队列 / 网络 / IO 故障不承诺无损，优先保持推理正常。先前丢弃原文和无原文的历史脱敏副本无法恢复 / 重新识别，任意自然语言和未知编码中的所有敏感值无法由有限规则保证完全替换。

## 2026-11-16：对话日志推送策略

用户确认在指定模型采集完成后继续开发外部推送，首版同时支持 Webhook、S3 兼容存储、自动新日志与手动历史批量。只修改 extra main 的运营中心，不修改或重新发行 sub2api；推送独立配置、默认关闭，不使用真实生产正文或凭据测试，不部署服务器。

- `operations-center/src/services/conversation-push-policy.js`、`src/conversation-push-store.js`（新增）：独立加密策略、凭据只写不回显、版本 CAS，原 SQLite 内增加引用队列 / 自动到达序号 / 批次与租约。任务不复制正文；历史预览绑定当前策略和内容版本，UUID 幂等提交、容量限制、重试 / 取消 / 过期清理。发送前重新检查用户排除、模型名单、目标和副本；脱敏不可用不回退推送原文。
- `operations-center/src/services/conversation-push-transport.js`、`conversation-push-service.js`（新增）：后台串行发送 Webhook / AWS SDK S3、稳定幂等键 / 对象名、超时中止、重试与固定错误码；DNS 每次校验并固定连接地址，不跟随重定向。私网须显式启用，元数据 / 链路本地地址始终阻断；停止与配置变化中止未完成发送。
- `operations-center/package.json`、`package-lock.json`：固定新增 AWS S3 SDK、Smithy HTTP handler 和 ipaddr.js 依赖，适配现有 Node 20+ / 生产 Node 22。

- `operations-center/src/app.js`、`src/server.js`：现有管理员 / CSRF 边界接入策略、状态、批次预览 / 创建 / 查询 / 取消、失败重试和虚构连接测试；后台启动，关闭归档前中止并等待发送。采集策略变更同步中止在途请求，采集令牌不具管理员权限。
- `operations-center/public/conversation-push-ui.js`（新增）、`conversation-logs-ui.js`、`conversation-logs.css`、`index.html`：增加推送策略 tab，双目标配置、凭据状态 / 清除、发送设置、历史筛选 / 预览 / 显式确认、任务分页 / 状态 / 重试与批次取消。后台刷新不覆盖未保存草稿，离开 / 退出清空凭据并忽略迟到响应，复用既有图标与明暗主题，更新静态版本。
- `operations-center/tests/conversation-push.test.js`、`scripts/conversation-push-browser-check.cjs`（新增）、`scripts/conversation-logs-live-preview.cjs`：隔离 SQLite / loopback 验证加密 / CAS / 幂等、自动序号 / 重启 / 保留清理、当前用户 / 模型复核、原字节 / gzip / WS、队列上限、租约 / 迟到回执、SDK 签名 / 目标检查 / 超时 / 重定向、认证 / CSRF，以及桌面 / 手机 / 窄屏 / 深色的真实页面操作；演示接入同套正式推送服务，仅虚构数据。
- `operations-center/package.json`、`README.md`、`docs/conversation-logs.md`：新增语法与浏览器检查入口，记录接收 envelope、开启步骤、重试 / 关闭 / 取消 / 至少一次及外部保留边界。

本地验证完成：完整运营中心 **431 项测试通过、0 失败 / 跳过**，`npm run check`、差异空白检查通过；最后的原子初始化调整另跑 14 项推送专项全部通过。推送及原归档两套 Chrome 回归各覆盖 1440 / 390 / 320px / 深色四组，包含真实 loopback Webhook / S3 协议发送、虚构诊断、自动与历史、重复提交、失败重试、凭据不回显 / 离开清除，以及既有原字节 / WS / 模型 / 排除 / 异常重处理。检查截图后修正源选择标签折行及窄屏筛选下拉框高度；最终截图 `sub2api-push-browser-7cIKmT`、原归档 `sub2api-conversation-browser-rNobtv` 已复核。预览只读元数据与严格递增处理时间，不扫描正文 BLOB；空闲游标不重复写同一值，初始化在事务中完成。额外覆盖虚拟主机式 S3 的实际 Bucket 域名及不可信错误 XML 的固定分类，临时 Session Token 可独立清除。

独立正式页面预览 `http://127.0.0.1:19917/preview` 已启动（仅本机 / 虚构数据、临时 SQLite，推送默认关闭），不替换原 19907 预览。生产现有 sub2api 及模型采集策略无需改变。没有实际第三方存储验收、Docker 构建或 Linux CI；未提交、推送、发布、部署或向真实外部接口发送数据。新增依赖没有引入 audit 告警，npm 报出的 body-parser / qs / zod 三项均在原 HEAD 锁文件中已存在，未混入无关依赖升级。保留此前独立维护台账及所有无关文件。

用户随后明确要求提交 GitHub。本次仅提交上述推送功能、依赖、界面、测试、说明和本节台账至 `fjiangming/sub2api-extra` 的 `main`；已有未提交维护章节、其他模块 / 域名配置与无关文件保留本地。推送前 fetch 核对远端，沿用现有 Actions 测试及双架构 GHCR 自动构建；以本次完整提交 SHA 核验构建和正式镜像，不修改或发行 sub2api，不部署服务器、不配置真实推送目标。

发布验收补记（仅本地）：源码已提交 / 推送 main `48ea9e82ea2efd79d3036b33c05c763b0bd52647`，Docker images run `43865869494` 的五项测试门禁、14 个原生镜像构建 / 运行检查与七个清单发布全部成功。匿名 GHCR 核验 `operations-center-latest`、`operations-center-sha-48ea9e8` 均为 manifest `sha256:c6af6e4e3c19317c97955abaf38a04d5907390a8ab885b3037241f0d24d5c06e`；linux/amd64 / arm64 的 OCI revision 均匹配此次完整提交。服务器、采集策略、推送目标和 sub2api 程序未改，生产仍运行此前版本；本补记不触发无源码变化的重复发布，所有无关本地差异保留。

## 2026-11-16：对话日志指定模型采集

用户要求配置记录的模型，名单外不保存，确认 Kimi K3 及后续版本均包含；要求先完成本功能，再开发外部日志推送策略。沿用 extra main / 主站 dev，保留无关本地改动、用户排除、加密 key、历史、容量 / 脱敏规则与计费契约。

- `operations-center/src/services/conversation-models.js`（新增）：大小写 / 空格及 Fable / Opus / Gemini carbon / Kimi 名称归一化，仅匹配列举版本，独立 Kimi K3+ 范围；不扩大到 Fable5.2 或其他 GPT / Gemini 版本。
- `operations-center/src/conversation-log-store.js`：加密策略增加模型开关 / 名单 / Kimi 范围，最多 100 个模型、单个 200 字符；旧策略缺字段默认关闭，旧客户端省略时保留当前设置，沿用不可变版本 / CAS。新档案预置用户列举名单，保存仍默认关闭。入库解码前按当前策略、解析后按原策略检查；拒收不新增正文 / 元数据 / 索引 / 会话 / 缺口。保留历史读取，禁止名单外历史重处理写新副本。
- `operations-center/public/conversation-logs-ui.js`、`public/conversation-logs.css`、`public/index.html`：保存策略增加开关、逐行模型名单和 Kimi 选项，保存 / 刷新 / 忙状态、窄屏文本框、历史重处理阻断说明和静态资源版本。列表刷新发现策略版本变化时重读当前详情，及时更新重处理权限。
- `operations-center/tests/conversation-models.test.js`（新增）、`tests/conversation-logs-fixture.js`：名称与版本边界、未知 / 在途旧策略零新增、空名单、用户排除优先、旧策略 / 客户端兼容、输入限制与历史重处理回归；通用旧样例显式关闭模型筛选。
- `operations-center/scripts/conversation-logs-live-browser-check.cjs`：四组视口验证模型配置保存 / 重载、名单外和未知零新增、选中模型 / Kimi 可入库、空名单拒收、用户排除及名单外历史重处理按钮禁用，保留原字节 / 脱敏 / 重处理流程。
- `operations-center/package.json`、`README.md`、`docs/conversation-logs.md`、`CUSTOMIZATIONS.md`：新模块 / 测试纳入语法门禁，说明实际出站模型、精确匹配、旧策略迁移及两端更新要求，无新增依赖或数据库表。

配套主站只修改既有 conversationlog 包的模型元数据提取与发送门禁，清单另记主站台账。识别前沿用既有有界内存观察，不落原文 spool；未知模型不归档，不承诺超限 / 网络故障下无损采集。未触及推理、余额或计费。

本地验证：完整 417 项测试通过、无失败 / 跳过，npm run check 及 29 项归档 / 模型 / 性能 / 重处理专项通过。Chrome 1440 / 390 / 320 像素及系统深色四组流程通过，截图 `sub2api-conversation-browser-clFwVZ` 已复核；新增测试还发现并验证了策略变更后当前详情的按钮状态刷新。主站 12 项采集测试通过；本机缺 C 编译器，race 继续由既有 Linux 发布门禁验证。发布与生产应用结果完成后补记；本节源码变更单独提交，既有独立生产维护记录继续保留本地。

源码已提交 / 推送 main `f17b1b0e001708882e9ed41da0e6de187862e7c3`，Docker images `43852870484` 全部测试 / 14 个原生构建 / 7 个服务发布成功。匿名 GHCR 核验 `operations-center-latest` 与不可变 SHA 标签 manifest 均为 `sha256:a5ffea48e14d7e084e1aedbcf51ab943d1ca19941357acc8462975ac931ca679`，两架构 revision 相同。服务器隔离容器验证模型筛选、排除、异常回退 / 重处理通过，1 MiB 脱敏 49.37ms。备份 `/root/sub2api-extra/backups/conversation-models-20261116T105936Z/` 保留在线一致性 SQLite / key / 配置；只更新运营中心，原 6565 条全列与加密副本摘要逐条不变，策略 v3 / key / env / Compose / 资源 / 网络不变，另 14 个容器未重启。healthz 5.47 / 2.04 / 2.22ms；模型筛选待新主站验证健康后再明确开启。此段为本地维护补记，不重复发布。

主站 `48f1a533a323ac93657c782fc079ef762ff46116` 已发布为 `v0.2.21001901` 并完成仅主站更新，配套源与发布细节见主站台账。备份 `/root/sub2api-deploy/backups/conversation-models-20261116T110856Z/` 含 1,311,287,007 字节原生 PostgreSQL dump（pg_restore 目录校验）、一致性归档、key、旧程序与配置；真实程序 SHA 与发布镜像相同，策略 / env / Compose / 挂载 / 资源未改。之后按用户明确选择，在正式 configure 契约保存 v4：启用指定九个模型 + Kimi K3+，容量从 10 提高到 30 GiB，其余字段逐项相同，历史加密策略未重写。变更前密文策略 / key 和完整归档备份引用位于 `/root/sub2api-extra/backups/conversation-model-policy-20261116T111400Z/`，保存配置未重启容器。

11:15 UTC 只读验收：v4 开启，原仅脱敏 / 排除 1 人 / 单次 8 MiB 保持；新自然归档 16 条，仅 gpt-6.1-sol、claude-opus-5-5、gpt-6-astra，名单外 / 排除用户新增均为 0，正文缺失及处理异常均为 0。两服务健康 3.87 / 2.23ms；联合核对另 13 个容器 ID / StartedAt 未变。没有模拟生产归档、付费测试或资金操作；样本不代表所有未来请求无损。本功能已完成，后续外部推送另记独立章节。

## 2026-11-16：对话日志兼容、异常原文保留与一键重处理

用户明确要求尽量保留原内容，仅替换敏感信息；处理异常直接保存原文、展示异常并支持一键重处理。此要求替代此前失败即丢正文的策略，包括“仅脱敏”模式。保留全部无关本地工作、用户排除、原归档密钥、历史、推理及计费契约。

- `operations-center/src/services/conversation-redaction.js`：协议 ID 不参加自动 PII 匹配，自定义破坏结构的规则仍报错；支持多行 SSE data 及原换行 / 前缀 / 扩展字段、NDJSON / 文本、运行时 zstd；工具普通字符串 / 不完整参数不再被强制按完整 JSON 解析。沿用数值 / 字段原拼写、跨流片段关联和线性邮箱识别。
- `operations-center/src/conversation-log-store.js`：兼容迁移增加独立处理异常 / 策略 / 时间列，显式 INSERT 列；失败保存 AES-GCM 原始字节，不保留半成品。采集完整性独立，超限的已采集部分仍入库。重处理按最新规则 / 原保存模式执行，成功原子替换、仅脱敏成功后移除临时原文；失败 / 空间不足不丢原文。排除校验、版本冲突、幂等及历史无原文边界保留。
- `operations-center/src/app.js`、`public/conversation-logs-ui.js`、`public/conversation-logs.css`、`public/index.html`：管理员 + CSRF + 频率限制重处理接口，正文旁异常与按钮、失败状态筛选和处理版本；忙状态 / 迟到响应隔离，更新静态资源版本。
- `operations-center/tests/conversation-logs.test.js`、`tests/conversation-reprocessing.test.js`（新增）、`scripts/conversation-logs-live-browser-check.cjs`：覆盖兼容 / 字节与结构保留、加密回退、两种保存模式重处理、失败保留、空间 / 排除 / 并发版本 / 认证 / CSRF、旧表迁移及四视口按钮与迟到响应；`README.md`、`docs/conversation-logs.md` 同步行为与边界。

配套主站 dev 的 `capture.go` / 专项测试与维护文档另记其台账：单条超限保留 HTTP 前缀，内存 / WebSocket 超限保留已有完整片段，不扩大总内存与队列，不改变推理或采集排除。

本地验证：运营中心完整 **412 项测试通过、0 失败 / 跳过**，`npm run check` 通过，归档 / 性能 / 重处理 24 项专项通过。真实 Chrome 的 1440 / 390 / 320 像素及系统深色四组流程通过原始字节 / XSS / WebSocket、全文与预览、排除、异常原文显示、失败重试、成功移除临时原文、重复点击保护、切换记录迟到响应及退出清理；截图 `sub2api-conversation-browser-M1rnN7` 已复核。测试脚本初轮修复了路由拦截释放顺序和跨视口共享样例的选中对象，不改业务数据或系统剪贴板。主站采集 7 项测试通过；本机无 C 编译器，race 留给既有 Linux 发布门禁，不跳过该门禁。发布及生产结果完成后补记。

运营中心已提交 / 推送 main `510195d6a0bb7845f1355610cf84d836c413f23a`；run `43813413076` 的全部测试、14 个原生构建与 7 个服务清单发布通过。GHCR 核对标准 latest 与不可变 sha 标签均为 manifest `sha256:68953e11a1980897f4d4549c7c97ae2a7c6a9cb4dfed95741b849bb57bbbde49`，两架构 revision 匹配。服务器隔离容器验证异常回退 / 重处理及 1 MiB 脱敏（58.47ms）后，备份至 `/root/sub2api-extra/backups/conversation-reprocessing-20261116T060317Z/`，只重建运营中心；另 14 个容器不变。在线一致性归档快照的 2011 条记录指纹 / 加密副本 / 原元数据逐条匹配，key / 全部策略 / Compose / env / 挂载 / 资源保持，自动新增三列且 quick_check 通过。healthz 三次 5.55 / 2.00 / 2.33ms，策略 v3 仍开启、仅脱敏、排除 1 人、单次 8 MiB。后续只读检查自然新增 13 条，0 正文缺失 / 处理异常；这只是上线后样本，不承诺全部流量无损。既有旧记录不回填，未向生产归档写入模拟数据或发起付费模型请求。主站 `c8e62dc57c8705d79ecfe282734db54d9eff4784` 的发布 / 部署结果待后补。

主站 dev 最终提交 `c8e62dc57c8705d79ecfe282734db54d9eff4784` 的 CI `43813424608`、Security Scan `43813424563` 与 Fork Dev Release `43813424756` 全部成功，包括 Linux 单元 / 集成、lint、采集 race、漏洞检查、五平台安装包和双架构原生镜像验证。GitHub latest 为 `v0.2.21001801`，tag 指向该提交；GHCR dev / latest 的 manifest 为 `sha256:0150d7c599e03005a27196bf8c439a8f2033bdc3fe4b38e8f9cac2a46c2ddb6f`，两架构 revision 均匹配。生产备份 `/root/sub2api-deploy/backups/conversation-prefix-20261116T061131Z/` 包含原程序 / 配置、1,309,660,684 字节原生 PostgreSQL dump 及在线一致性归档 / key；只更新主站，真实二进制 SHA 与发布镜像相同，Compose / env / key / 策略保持，两服务健康（4.22 / 2.27ms）。联合前后核验另 13 个容器 ID / StartedAt 不变。

两端都更新后只读快照：新增 14 条，正文缺失 0 条，其中 1 条确实超过采集上限，保留原始部分并独立记录 `INVALID_JSON` 处理异常，证明新的异常回退链路已自然生效；其余 12 条正常 / 1 条读取中断仍有脱敏正文。运营中心更新到主站更新之间的旧采集器另外产生 8 条 `body_limit` 空正文，属于旧采集行为，未伪造恢复。最终归档查询 2239 条，随后的状态读取为 2240 条，差异来自正常并发新增。范围内测试、Git 提交和正式发布均完成；本段为本地维护补记，不触发无源码变化的重复发布。

## 2026-11-16：生产对话日志正文缺失只读排查

用户要求排查大量“正文缺失”的原因。本轮仅以只读 SQLite 事务读取归档统计、解密策略元数据、核对容器状态 / 版本并统计有界运行日志标记；不修改源码、配置、策略 / 排除名单或数据库，不重启 / 部署 / 提交 / 推送，不发起模型请求，不读取或导出用户原始正文。只在本地追加本节，保留所有无关差异。

北京时间 13:19:56 快照：997 条归档尝试中，完整 541 条、有部分正文但读取中断 60 条、两份正文均为空 396 条（39.7%）。缺失全部来自 SSE 且 HTTP 状态为 200，原因为 `redaction_failed` 243 条与 `body_limit` 153 条；没有 `memory_limit` 或 `capacity` 缺失。脱敏失败分布为 tuokeapi.com 156、216.227.169.178 61、lingsu.xyz 26；超限分布为 lingsu.xyz 147、216.227.169.178 6。上述是归档尝试数，不是独立入站请求或已成功推理次数。

当前仍为策略 v3：开启、仅脱敏、排除 1 名用户，邮箱 / 电话 / 密钥 / IP 规则开启，无自定义规则，单次 8 MiB、总采集内存 64 MiB、容量 10 GiB、磁盘预留 2 GiB。归档约 0.66 GiB、磁盘剩余约 85 GiB。主站及运营中心均 healthy、无 OOM，revision 分别为 `7a80f72b167d3816b40fac064c767b9928a3df59` 与 `a8c99636c9855324da2b6b8899aa058e599d165d`；本轮前后两个容器的 ID / StartedAt 不变。

源码确认：主站 `conversationlog/capture.go` 的单次上限按请求与响应累计字节计算，超过 8 MiB 即清空本次两侧正文，只上报超限元数据；不是每侧各有 8 MiB。运营中心 `conversation-log-store.js` 在脱敏抛错时将两份正文和命中详情清空，统一标记 `redaction_failed`，不保留原始异常分类；仅脱敏模式无原文备份。排除用户在采集 / 入库前跳过，不会生成这些缺失条目。

离线使用虚构数据复现了现有脱敏器的兼容边界：数字时间戳形式的 `chatcmpl-...` ID 被电话规则命中后触发 `PROTECTED_FIELD_MATCH`；合法多行 SSE data 中的 JSON 被逐行解析而失败；纯文本工具 output 以 `[` 开头时被当作内嵌 JSON 而失败。这些证明代码存在兼容问题，但历史缺失行只剩统一原因和索引，没有可重放正文，不能据此断言线上 243 条分别命中了哪一种。近 60 分钟最多 5000 行网关与 1 行运营中心运行日志亦未留下这些脱敏异常分类，缺少标记不代表未发生异常。

排查结论：先补齐不含正文 / 敏感值的失败分类，再修复实际 SSE / 工具输出与结构字段保护兼容；结合实际正文规模评估提高单次采集上限，保留当前脱敏及用户排除要求。已被丢弃且未入库的正文不能从归档恢复。页面 64K 文本预览只影响展示，不是上述丢弃条件。本轮未实施这些建议。

## 2026-11-16：对话日志长文本脱敏与访问性能修复

用户反馈服务器访问对话日志卡慢并要求优化，本轮据此只维护运营中心的采集处理与正文查看，保留全部无关工作、主站程序、余额 / 计费契约、已有日志和采集策略。生产只有 2 条归档，查询本身约 1–4ms；运营中心却长期占满一个 CPU 核心、healthz 超时且 unhealthy。隔离复现旧邮箱正则处理 6 万个无邮箱字符约 1.4 秒，确认是长文本回溯阻塞事件循环，不能归因为日志量或内存不足。

- `operations-center/src/services/conversation-redaction.js`：按 `@` 定位、限定每次域名匹配起点并扫描本地段，避免在长非邮箱 token / 无效域名上重复回溯；保留原匹配语义、稳定占位符和结构保护。多处流式替换改为统一拼接，避免每次替换复制整段正文，不改事件顺序和原字段。
- `operations-center/src/app.js`、`public/conversation-logs-ui.js`、`public/index.html`：状态和列表并行读取；大正文默认有界文本预览，不重复传完整 base64，支持按需完整展开。复制始终取全文，下载始终取完整原始字节；保留原完整 API 兼容、SHA-256、认证 / CSRF、迟到响应和退出清理，更新静态资源版本。
- `operations-center/tests/conversation-performance.test.js`（新增）：旧匹配语义差分、相邻邮箱与稳定 HMAC、1 MiB 非邮箱 / 无效域名的子进程时限、2000 个 SSE 修改的完整顺序 / 数值、预览跨代理对边界和完整文本 / 原字节 / 认证验证。
- `operations-center/scripts/conversation-logs-live-browser-check.cjs`、`docs/conversation-logs.md`：增加 350K 正文的有界预览、全文复制 / 展开 / 下载及四视口验收，模拟剪贴板不写系统剪贴板；记录预览仅影响展示和线性脱敏行为。

验证：完整 **405 项测试通过、0 失败 / 跳过**，`npm run check` 通过；Chrome 1440 / 390 / 320 像素与系统深色四组流程通过既有 Raw、XSS、WS、会话、排除、退出及大正文检查，截图 `sub2api-conversation-browser-VWl4Ys` 已复核。修复后本机 6 万字符约 0.7ms、1 MiB 约 9ms；这是隔离样本，不代表所有载荷的固定耗时。

为先恢复生产，已基于原不可变运营中心镜像构建只覆盖上述四个运行文件的临时本地镜像；正常 main 发布完成后由同一修复的正式镜像接替，避免后续拉取丢失。生产备份 `/root/sub2api-extra/backups/conversation-performance-20261116T045237Z/` 权限 0700，保存原镜像 ID、源码、部署文件、在线一致性归档 / key 及回滚说明。仅重建运营中心，14 个其他容器的 ID / StartedAt 不变；Compose、环境 / token、资源 / 安全 / 卷不改。卡住且尚未入库的旧处理无法在重建后追回，未删除或重写已有历史。

生产临时镜像 SHA `6a21f38563e5c5e737d9a2411aab6c4bad1880ae11026026dd439a268f359eb5` 已核对运行源码摘要；1 MiB 脱敏实测 48.24ms，healthz 三次为 4.76 / 1.74 / 1.86ms。原策略 v3、开启状态、“仅脱敏”及 1 名排除用户和归档 key 保留，旧行 fingerprint 逐条不变，SQLite quick_check 通过，归档从 2 条自然增加到 3 条；未发起收费请求或写入模拟日志。后续正式发布结果另补，不把源码推送当镜像发布成功。

正式发布与替换已完成：本轮仅将上述八个文件提交 / 推送 main 为 `a8c99636c9855324da2b6b8899aa058e599d165d`，其他未提交维护记录及无关文件保留。Docker images run `43807050570` 的全部测试、14 个原生构建及 7 个服务发布均成功；匿名 GHCR 验证 `operations-center-latest` 与 `operations-center-sha-a8c9963` 均为 manifest `sha256:f19b1dfb5c43a6014df363421f4ef60bf604cb9bb0a42d001c65f1c9bda00aca`，amd64 / arm64 revision 均匹配该提交。正式镜像的四个运行源码文件逐一核对后替换临时镜像，原 Compose / env / 卷 / 资源不变；仅运营中心再次重建，其他 14 个容器保持。切换前 280 条归档的 fingerprint 全部保留，切换后自然新增至 303 条，策略 / key 保留，SQLite 验证通过；第二份在线归档备份及核验存于原备份目录 `published-switch/`。

正式镜像实测：1 MiB 脱敏 36.09ms，healthz 5.54 / 2.38 / 2.10ms，Docker CPU 快照由排查时 99.02% 降至 0.94%，内存约 58 MiB。稍后只读复查已自然增加至 383 条归档，状态统计 14.16ms、列表查询 6.61ms、会话 0.80ms、详情 2.93ms；这是服务器内部方法测量，不包含用户公网网络和浏览器渲染。开启、仅脱敏、1 名排除用户均保持。增加全文复制的第二轮四视口浏览器回归亦全部通过，截图 `sub2api-conversation-browser-CDODHm`；没有再改运行源码或重复触发镜像发布。本补记仅保留本地维护记录。

## 2026-11-16：生产对话日志采集连接配置

用户明确要求连接服务器修改，授权接入已发布的微侵入采集链路。本轮复用 SSH known_hosts 校验，凭据仅用于内存认证；只修改生产采集配置并重建主站与运营中心，不改业务源码、计费契约或真实用户资金，不提交 / 推送本地其他工作。保留原工作目录全部无关差异。

- `/root/sub2api-deploy/docker-compose.yml`：仅为 `sub2api.environment` 增加 `CONVERSATION_LOGS_URL` / `CONVERSATION_LOGS_TOKEN` 的环境文件引用；`/root/sub2api-deploy/.env` 配置内网地址 `http://operations-center:9872` 和独立随机采集令牌。`/root/sub2api-extra/operations-center/.env` 增加同一令牌，两个环境文件权限均为 0600；令牌不写入本台账或仓库。
- 生产原有共享网络已经可用，无新增网络 / 公网端口。整份 Compose 解析前后仅上述两个服务的三个环境变量有变化，保留运营中心 `SQLITE_TMPDIR=/app/data/sqlite-tmp`、所有原网络 / 数据挂载 / 安全 / 资源参数及其他服务配置。
- 主站网页已将运行程序更新至 `0.2.21001701` / `7a80f72b167d3816b40fac064c767b9928a3df59`，但缓存 `latest` 镜像仍为旧版。先拉取已发布不可变 manifest `sha256:de361bd48e9752fa8f5aeb36508ecdb2ef8992bb5a58c4739d49eb637619476c`，验证程序版本、revision 和二进制 SHA-256 与实际运行程序完全一致，再对齐本地原镜像标签，避免重建降级。运营中心镜像保持 `08841ed89c5611e1bd3e601be4a9600dc04f4638`，未更新其他镜像。
- 使用原项目 / 根配置 / 环境文件，仅对 `operations-center`、`sub2api` 执行 `up --no-deps --no-build --pull never --force-recreate` 并等待健康。其余 13 个容器的 ID 与 StartedAt 完全不变。主站 Docker inspect 的三项未指定 DNS 列表由 `[]` 表示为 `null`，首次严格比较因此停止；核明两者为相同默认值后，仅归一化这三项表示完成复核，没有为此修改运行配置或再次重建。

完整受保护备份为 `/root/sub2api-deploy/backups/conversation-collector-20261116T042331Z/`，目录 0700 / 文件 0600，包含原部署文件、原容器 / Compose 清单、当前主站二进制、在线一致性 SQLite 快照及设置 / 归档密钥；数据快照约 1.48 GB，各 SQLite `quick_check` 通过。该目录的 `manifest.json`、`verification.json`、`SERVER-CHANGES.md` 记录生效结果与保留后续改动的回滚方法；不得把快照覆盖到运行中的数据库，也不能直接退回旧缓存镜像。

验证：主站容器通过服务名访问采集策略接口返回 200，两端运行令牌一致；无令牌 / 错误令牌均返回 401；保存关闭时向采集接口提交空对象返回 `accepted:false`，没有新增归档。原策略 v2 的加密正文摘要、归档 key、0 条归档以及运营中心设置 / 设置 key 摘要保持；原“仅脱敏副本”和 1 名排除用户完整保留。两服务 healthy，主站公开设置与运营中心健康接口均为 200。

保存开关保持关闭，尚未执行真实模型请求或端到端正文采集。用户可在“运营中心 → 对话日志 → 保存策略”直接开启“保存对话日志”并保存，随后发起新的请求；已排除用户继续遵循原零新增归档规则。本轮只在本地追加本节维护台账，不重新发布源码或改写已有计费 / 用量记录。

## 2026-11-16：对话日志迁入 main 并撤下 extra dev

用户明确要求将运营中心的完整对话日志迁入 main，核对无功能遗漏后删除本仓库 dev。迁移保留 dev 的全部历史及前节所列源码、配置、13 项归档专项和正式页面验收脚本；与 origin/main 的现有基线整合，保留原 main 工作目录中的所有未提交维护记录、Demo、域名和其他项目改动。不连接、配置或部署服务器，不改计费和主站功能代码。

- `.github/workflows/operations-center-dev.yml`：撤下独立 dev 发布流程；沿用 `.github/workflows/docker-publish.yml` 的 main 全量测试、双架构构建、SQLite / revision 和标准镜像发布，在原生运行验证中额外检查归档 / 脱敏模块可加载、对话导航及 JS / CSS 确实进入运营中心镜像，不改变其他服务的业务实现。
- `operations-center/README.md`、`docs/conversation-logs.md`：统一为 main 和 `operations-center-latest` 常规通道，记录主站与运营中心分别更新、采集未配置时仍显示入口及保留原数据卷 / key；`.env.example` 和 Compose 原默认值已是该通道，无需额外变更。
- 配套主站仅同步 `CONVERSATION_LOGS.md` 的运营中心说明链接到 extra main，并记录主站维护台账；保留主站 dev、采集实现和已发布版本，不重新发布功能包。

迁移前核验：对 `origin/dev` 的 `src`、`public`、`tests`、`scripts`、依赖清单、`.env.example`、Compose 和 Dockerfile 做 Git 逐文件比较，全部一致；完整 **401 项测试通过、0 失败 / 跳过**，`npm run check`、工作流 YAML / 发布门禁核对及 diff 检查通过。正式页面 Chrome 的 1440 / 390 / 320 和系统深色偏好四组流程通过 Raw 字节下载、XSS、WebSocket、会话、筛选 / CSV、排除保存 / 刷新与退出清理；截图 `sub2api-conversation-browser-JBMetl` 已复核。只有 main 镜像实际发布并核对成功后，才删除本仓库的远端和本地 dev；历史镜像与原数据均保留。

实际发布与清理：main 功能提交 `08841ed89c5611e1bd3e601be4a9600dc04f4638` 的 Docker images（run 43796777648）全部测试、14 个原生构建及 7 个服务清单发布成功；运营中心两架构的归档模块 / 导航资源、SQLite 与 revision 运行检查通过。匿名 GHCR 核对 `operations-center-latest`、`operations-center-main` 和 `operations-center-sha-08841ed` 均为 manifest `sha256:187412129732393a7cb6cfeb121ab1e27fc220b169d44b24b737d94e3c25dacd`，两架构 revision 精确匹配上述提交。随后按旧 dev 精确 SHA 做受保护删除，远端与本地 dev 均已删除；完整历史已在 main，保留主站 dev 和旧镜像，不操作服务器。本地 main 已快进同步，原有 114 行未提交台账增量、其他未提交差异、暂存状态及 31 个未跟踪文件的摘要均与迁移前一致。最终只追加本发布记录，不重复构建已验证的功能镜像。

## 2026-11-16：正式对话日志与 dev 发布

用户确认 Demo，要求从主站重建后的 dev 正式开发、提交 / 推送并自动发布可拉取版本；本仓库在独立 `sub2api-extra-conversation-dev` worktree 从 origin/main b8c5f9c 创建配套 dev。原工作目录的其他脏改动和 Demo 保留。本次不连接、更新或部署服务器，不改资金和主站业务表。

- `operations-center/src/conversation-log-store.js`（新增）：独立 SQLite、AES-256-GCM 正文 / 策略和本地 key、不可变策略与 CAS、前后排除检查、原字节下载 / SHA-256、幂等与冲突、请求 / 重试 / 用户和 Key 隔离会话、分页 / 日期筛选 / 有界 CSV、保留 / 容量 / 缺口。排除用户不新增任何归档记录，已有历史按原保留期处理。
- `operations-center/src/services/conversation-redaction.js`（新增）：字符串 token 替换保留原键、数值表达及空白，稳定 HMAC 占位符、常见敏感规则 / 字面量规则、工具关联字段保护、内嵌 JSON、Responses / Chat / Claude / Gemini 跨片段处理；不支持或结构冲突时不回退保存明文。
- `operations-center/src/{app,config,server}.js`：独立采集 token、鉴权后大正文解析、入库 / 策略接口、原管理员与 CSRF 保护的读取 / 配置 / 用户搜索 / 下载，初始化失败隔离及生命周期清理。不改现有业务和财务契约。
- `operations-center/public/{conversation-logs-ui.js,conversation-logs.css}`（新增）、`public/{index.html,app.js}`：正式导航及请求、会话、采集状态、保存策略，原文 / 脱敏与 WS 消息查看 / 下载、重试链 / 索引导出、排除用户真实搜索、多选 / 取消、配置冲突和退出 / 迟到结果清理，沿用现有浅色运营界面。
- `operations-center/tests/{conversation-logs-fixture.js,conversation-logs.test.js}`（新增）、`tests/frontend-layout.test.js`：正文精度、落盘加密、跨片段、结构保护、WS / gzip、排除零新增、历史保留、CAS / 幂等 / 保留 / 容量、管理员 / token / CSRF / 原字节下载；更新导航数量。
- `operations-center/scripts/{conversation-logs-live-preview.cjs,conversation-logs-live-browser-check.cjs}`（新增）、`package.json`：隔离临时数据和正式页面 Chrome 验收，接入语法检查与便捷命令，不进入生产 Docker 运行流程。
- `.github/workflows/operations-center-dev.yml`（新增）：dev 推送自动测试、原生双架构 SQLite / revision 验证、不可变 SHA 镜像及 operations-center-dev 清单；不改变 main 的既有镜像流程，不发布其他服务的 dev 标签。
- `operations-center/.env.example`、`README.md`、`docs/conversation-logs.md`（新增）：待确认接入变量、私有网络 / 数据卷、采集 / 脱敏 / 排除与历史边界、原生更新来源、发布和回滚说明。服务器实际配置保持未操作。

验证进展：运营中心完整 400 项测试通过；后续补充凭据字段与 CSV 前导空白公式用例后，13 项归档专项通过。完整 `npm run check` 与 YAML / diff 检查通过。正式页面 Chrome 在 1440 / 390 / 320 和系统深色偏好下沿用现有浅色 UI，两轮通过原文精度与下载字节、XSS、WS、会话、筛选 / CSV、排除保存 / 刷新及退出清理，无整页溢出或外部请求。桌面列表已改为有界滚动并复验，截图位于本机临时 sub2api-conversation-browser-BCOttn。实际 GitHub 发布结果在完成后补记。

提交 ee41a306 的 Operations Center Dev（run 43737385531）测试、amd64 / arm64 原生构建、SQLite / revision 验证和清单发布均成功；直接匿名请求 GHCR 已验证 operations-center-dev 可拉取，双架构 config revision 均为 ee41a306。发布清单 digest 为 sha256:c6052dbf53d23c506739402d93ee0f1d460b52fad688fd42058574fbf12addd4。后续仅补充 workflow 的文档路径忽略，避免维护台账和说明更新重复构建；不改变代码提交触发发布的行为。主站另升级 Go 1.27.4 修复新 main 自带的 GO-2026-6859，安全扫描已通过，未操作服务器。

最终发布核验：提交 `72cc68c41558011185872cf046c827496dd5b9e9` 的 run 43737983988 全部成功，Linux 完整 **401 项测试通过、0 失败 / 跳过**，双架构原生 SQLite / revision 验证与清单发布通过。已匿名读取 `ghcr.io/fjiangming/sub2api-extra:operations-center-dev`，digest 为 `sha256:a6d12cc5a67c8ff067f80f604f4261084152a583f811e63c6872c4ea3d54525e`，amd64 / arm64 的源码 revision 均精确匹配该提交。配套主站 `7a80f72b167d3816b40fac064c767b9928a3df59` 的完整 CI、集成测试、lint / race / 安全扫描、双架构运行验证及发布均已通过；GitHub 最新版为 `v0.2.21001701`，主站 dev / latest / 版本镜像已匿名核对，Linux 安装包已实际下载并校验 SHA-256。本次收尾仅更新维护文档，不重建已验证的功能包；本地正式预览 `http://127.0.0.1:19907/preview` 使用临时虚构数据，未连接、配置或更新服务器。

## 2026-11-16：生产 11 月 15 日供应商成本历史兼容修复

用户明确要求再次连接服务器直接兼容处理。本轮复用 SSH 已知主机校验，凭据仅用于内存认证；只维护供应商倍率历史和既有运营中心日报任务，不修改业务源码、主站余额 / 使用记录、当前倍率、币种、镜像或部署配置，不重启服务、不提交 / 推送 GitHub。保留全部无关本地改动。

- 生产两个服务均为 `b8c5f9c446bb1782dd4b1ad4139aef44f841a020`。用户已于北京时间 08:24 通过新版界面为 gpt破甲 / 芝麻ai 确认初始倍率 1、uselink 确认初始倍率 10，生效日均为 2026-11-15；本轮不重复回填。剩余阻断为 uselink 在旧版整数输入限制期间留下的 `10.000001`，以及运营中心仍展示修复前的失败快照，重试退避已达一小时。
- 供应商监控 `/app/data/provider-monitor.db`：严格核对供应商 ID `b2ddf339-432d-4c24-89c4-3adafccc7fea`、历史行 381、原倍率 / 起止时间、相邻历史与用户显式初始确认及当前检测 / 手动倍率全部为 10 后，仅将该行倍率由 `10.000001` 修正为 `10`。事务保留原时间边界、观察时间、来源、其他历史和当前倍率，在原 `context_json` 追加维护说明，并新增 `provider.recharge_history.correct` 审计，保存完整修改前后行、原因及备份摘要；未放宽真实日内倍率变化检查。
- 修改前的该供应商完整倍率历史和当前倍率保存在供应商数据卷 `/app/data/maintenance-backups/cost-history-20261116T003210578Z/uselink-recharge-history-before.json`，目录 0700 / 文件 0600，SHA-256 `fce78a2ec470654648cd3571a2066c968862ff3507a067dbb5fd78accd2401b2`。这是针对本次改动的逻辑备份，不是整库备份。
- 运营中心 `/app/data/daily-profit.sqlite`：先以 SQLite 在线备份保存完整日报库到运营中心数据卷 `/app/data/maintenance-backups/cost-history-20261116T003254201Z/daily-profit-before.sqlite`，quick_check 通过、文件 0600，SHA-256 `bce8fe7d430cc7d395df42ea47206f30bb7441399239c9b308a029f93d8ba0f5`。确认目标日没有有效执行租约后，调用原 `DailyProfitStore.enqueue(..., { force: true })` 只重排 2026-11-15，由原运行进程重新读取主站消费和各上游日汇总后入库，不手写报表金额。

验证：修正后通过运营中心实际集成客户端分别强制读取 11 月 15 日 / 16 日，8 家供应商全部 complete，无倍率 / 汇率 / 网络错误。uselink 的 11 月 15 日上游消费 `0.543039` 按 1:10 折算为 `0.05430390` 元；当日完整归档于北京时间 08:33:00.967 写入，主站消费 `1869.53774102`、供应商消费 `1307.92533029`、消费毛利 `561.61241073`、毛利率 `30.04%`，所有供应商完成、notices 为空、最后错误清除且任务队列无该日记录。其他日期归档内容 / 时间 / scope 的前后 SHA-256 均为 `abf14d8b9cbfd40613a31f2a135ab29c79793a9c550a9ab0b14987b6ebd8113b`。今日实时查询亦完整，保留现有凌晨 01:00 归档和今日实时逻辑；后续新增供应商仍通过现有表单确认正确倍率及初始日期，不将真实倍率变化或缺失历史擅自推定为相同。

## 2026-11-15：对话日志的独立交互 Demo

用户选定微侵入出站采集方向，要求先生成 Demo，确认后再正式开发。本轮只新增运营中心 `scripts/` 下的静态原型、独立 loopback 预览及浏览器验收脚本，并登记本节；保留其他全部未提交差异，不改相邻 Sub2API 源码、正式导航 / 路由、业务配置或数据库，不部署、推送或调用真实模型。

- `operations-center/scripts/conversation-logs-demo/{index.html,demo.css,fixture.js,demo.js}`（新增）：沿用运营中心基础样式、本地 Lucide / ECharts，提供请求搜索 / 多维筛选 / 分页 / 索引 CSV、每次尝试的 Raw Request / Response、原始样例与独立脱敏副本、换行 / 复制 / 原样下载 / 全文 / SHA-256、SSE 原始事件、WebSocket 双向单消息、可信会话样例、完整性与缺口、采集中断 / 未接入状态、三种保存版本及替换预览 / 自定义精确规则 / 保留容量设置。桌面主从布局、手机列表详情切换，支持深色及键盘。
- 自定义替换先校验样例字段结构、角色、模型及工具关联 ID，拒绝破坏性规则；不据此承诺任意生产载荷均能安全脱敏。固定高度桌面列表 / 详情允许内部滚动，正文、消息列表与分页不被容器裁切；手机查看 / 返回保留合适滚动位置。
- 模拟数据固定北京时间 2026-11-15 15:30，32 条请求 / 37 次尝试，含大整数、原始数值表达、未知扩展字段、工具关联、429 重试、断流、正文丢弃和脱敏失败。原文不重新 JSON 序列化；正文纯文本转义呈现。策略仅保存在浏览器独立存储项，新生成样例使用新版本，已有副本及策略版本不改写。
- `operations-center/scripts/conversation-logs-preview.cjs`（新增）：只监听 loopback，默认 19906，端口占用自动换用后续端口；仅提供明确静态资源，CSP 禁止业务连接，不初始化正式 App 或后台任务。
- `operations-center/scripts/conversation-logs-browser-check.cjs`、`conversation-logs-demo/README.md`（新增）：记录原型边界、启动及隔离验证。脱敏仅确定性样例值 / 精确替换，不冒充生产 PII / 跨分片识别；没有真实加密、采集钩子、鉴权、物理存储 / 清理或资金行为。WebSocket 展示应用层消息，未声称保留 TLS / 网络帧。

验证：4 份 JS / CJS 语法、范围内 diff --check 及新增文件尾空白检查通过。真实 Chrome / Playwright 在 1440 / 1920 / 1024 / 390 / 320 像素及系统深色六组布局通过；桌面、手机及窄屏完整交互覆盖筛选 / 分页 / CSV、Request 与 SSE 下载逐字节一致、重试 / 缺口、6 条 WebSocket 消息、会话关联、策略持久化 / 新旧副本隔离 / 存储拒绝、破坏性规则拒绝及长正文内部滚动。无页面异常、失败资源、外部或业务请求，图标和趋势图画布非空，无整页横向溢出或详情 / 分页裁切。最终截图位于本机临时 `sub2api-conversation-demo-i5BCWL`，已复核桌面载荷 / 策略 / 消息及窄屏；复制使用模拟剪贴板，不覆盖系统剪贴板。最终检查修复了桌面长正文导致详情和分页裁切的问题，并增加纵向边界回归。独立本地预览已启动于 `http://127.0.0.1:19906/`，HTTP 200 及 CSP 已核对，仅本机访问。本轮只交付可确认原型，正式实现等待用户确认。

用户随后要求排除指定用户的数据采集。本轮继续只改上述 Demo：`index.html` / `demo.css` 增加用户名 / ID 搜索、多选及清空名单，`demo.js` 增加保存 / 草稿隔离、策略兼容和非法策略暂停、按用户模拟请求，`fixture.js` 在构建归档元数据 / 正文 / 重试 / 消息前按用户 ID 返回空结果。命中不生成归档、索引、会话或缺口，也不累计存储 / 统计；覆盖用户全部 Key 与协议。名单只对保存后的新请求生效，历史样例保留并在界面明确说明；没有清理实际历史数据。README 同步本机边界及正式源头排除要求，浏览器脚本增加专项验收。

排除专项验证：本轮 3 份 JS / CJS 语法、范围内 diff --check 及文件尾空白检查通过。Chrome / Playwright 六组布局回归通过；桌面、390px / 320px 完整交互覆盖用户名 / #ID 搜索、多选隐藏保留、未保存草稿隔离、刷新持久化、排除用户零新增（归档 / 字节 / 统计 / 缺口及 CSV 逐字对照）、正常用户继续保存、全员排除、清空后恢复及历史访问。三种保存版本及 JSON / SSE / WebSocket / 重试 / 异常样例验证排除先于正文处理；旧策略、未知用户 ID、用户信息缺失、非法名单 / JSON 及保存被拒绝均已验证。无页面异常、资源失败、业务或外部请求及横向 / 详情裁切。截图位于本机临时 `sub2api-conversation-demo-7rk5rW`，已复核桌面 / 窄屏名单、手机模拟流程及深色；本地预览继续使用 19906，刷新即可读取新界面。正式接入仍待确认。

## 2026-11-15：供应商初始充值倍率生效日期与整数输入修复

用户要求实现新供应商首日倍率确认、已有供应商补齐初始历史，并修复整数倍率被浏览器判为无效。本轮只修改供应商监控及本节台账，保留原多域名、迁移页、图标、画布与其他未提交工作；不连接生产、不回填实际倍率、不提交 / 推送或部署，不修改主站资金、用量或现金流水。

- `provider-monitor/src/services/recharge-rate-history.js`（新增）：校验明确初始倍率及生效日期，按监控时区换算零点；只确认最早已确认记录之前的区间，不覆盖后续已确认历史。原默认区间按边界截断 / 替换并将旧值留在确认上下文和审计中；重复提交幂等，缺当前确认、非法 / 未来日期及冲突拒绝。实际观察时间与回溯生效时间独立保存，币种沿用最早已确认上下文，不假定历史 1:1。
- `provider-monitor/src/repositories/provider-repository.js`、`src/server.js`：供应商新增 / 编辑支持显式 `initialRechargeRate`，与原连接 / 凭据 / 手动覆盖在同一事务保存，失败全部回滚；旧客户端省略字段不回溯。管理员只读历史起点接口及目录时区元数据沿用认证 / no-store，写入沿用 CSRF，原集成供应商字段白名单不变。
- `provider-monitor/public/index.html`、`public/app.js`、`public/styles.css`：倍率输入改为 `step=any` 并保留正数下限 / 上限，修复 `min=0.000001` 与原步长冲突造成整数无效。新增时手填倍率显示默认当天的生效日期；编辑时独立勾选补齐、填写初始倍率和日期，读取已确认起点，不覆盖当前自动检测。历史加载失败禁止补齐，迟到响应不写入另一表单；保存期间禁用按钮。
- `provider-monitor/tests/recharge-rate-history.test.js`（新增）、`tests/daily-cost.test.js`：覆盖显式确认与旧客户端 / 自动检测隔离、时区 / 夏令时、持久化、默认前缀截断、后续历史 / 他供应商保留、幂等、非法输入 / 冲突及连接 / 凭据事务回滚、管理员 / CSRF；真实 Sub2API / New API 适配器验证 1:10、实付 CNY 跨汇率、补齐前待核验与补齐后日汇总恢复、原始快照无需重复累加或重拉。
- `provider-monitor/scripts/recharge-history-preview.cjs`、`scripts/recharge-history-browser-check.cjs`（新增）：独立临时 SQLite、模拟账号汇总及 loopback 正式页面，验证整数 / 小数、创建、补齐、重载、冲突、后续修改及异步隔离，留存四视口截图；不使用实际账号或请求真实上游。
- `provider-monitor/README.md`：记录配置入口、生效确认、倍率 / 汇率与现金收支的区别、旧客户端兼容、无迁移升级及历史待核验的后台重试 / 定向刷新方式。运营中心继续复用现有今日实时与历史任务逻辑，完整归档不静默改写。

验证：供应商监控完整 **359 项测试通过**，初始历史 / 每日成本专项 32 项、前端行为及历史首轮专项 47 项通过；123 个 JS / CJS 文件语法检查、范围内 diff --check 通过。真实 Chrome / Playwright 在 1440px、390px、320px 和系统深色四组流程验证整数 / 小数、当日初始日期、创建保存、已有供应商补齐、重载持久化、冲突回滚、后续倍率不改旧日和迟到响应隔离；模拟上游 100 额度按 1:10 得到 10 元，所有视口无页面异常或整页 / 弹窗横向溢出。截图位于本机临时 `provider-recharge-history-qa-sZ1wP2`，已复核桌面、窄屏及系统深色；浏览器脚本首轮因关闭按钮定位不唯一失败，修正测试定位后两轮四组流程通过。

独立预览运行于 `http://127.0.0.1:58386`（admin / preview-password），使用临时数据库和模拟上游，未连接生产。仅供应商监控需要本轮代码更新，无新增必填配置或数据库迁移；需保留完整原卷。没有运行 Linux / Docker 构建，没有提交 / 推送、部署或补写线上“gpt破甲”倍率历史，不能宣称生产已恢复。

用户随后明确要求提交 GitHub。本次只将本节初始充值倍率生效日期、历史补齐、整数输入修复、配套测试 / 预览与 README 提交并推送既有 `origin/main`，其他维护章节、多域名 / 迁移页 / 对话日志 Demo、图标及画布等未提交工作保留本地。沿用上述完整回归与四组浏览器验收，提交前 fetch 核对远端、暂存范围与 diff --check；既有 GitHub Actions 的 Linux 测试和镜像发布以本次 SHA 为准。本次不部署服务器或改写生产倍率与资金。

## 2026-11-13：旧域名迁移提示页的服务器接入

用户明确要求连接服务器更新，授权将已确认样式的迁移提示页接入 `epoint2api.fjmooo.cn`。本轮仅针对该域名网页导航，保留原 API / 回调代理，不更新 Sub2API 或其他容器，不修改相邻主站源码；保留所有本地无关差异。SSH 复用既有 known_hosts 校验，凭据仅作内存认证，不写入文件。

- `operations-center/integrations/domain-migration/install-nginx.py`（新增）：现网配置散列保护、独立旧域 server 限定、原代理逐字保留、不可变静态发布目录与固定资源路径、整份候选 nginx -t、独立 loopback Nginx 预检、API / 回调 / 方法 / 新域名对照，显式 --apply 后才原子安装并平滑重载。预检拒绝维护模式；新提示采用独立 470 内部状态码，避开原维护页已使用的 418 / 419。保留带 Authorization / Upgrade 的请求及根级 Responses、Codex、模型协议、OAuth / 支付返回、找回密码 / 邮箱验证和静态路径；失败自动回滚且拒绝覆盖并发修改。
- `operations-center/integrations/domain-migration/rollback-nginx.py`（新增）：按已应用清单和前后散列校验，只恢复本轮配置；恢复候选检查不通过时放回当前文件，拒绝覆盖后续维护。不删除静态发布记录或操作业务数据。

服务器初检：旧域名仅一份独立 80 server，主业务代理为 127.0.0.1:9000；当前 nginx -t 通过，原维护开关未启用。源站 443 由 Xray 占用，现有 80 / 8443 / TLS / Cloudflare 均保留。

已于北京时间 21:19 左右完成实际安装和平滑重载，备份 `/root/sub2api-deploy/backups/epoint-domain-migration-20261113-211911-656979/` 的 manifest 为 applied=true。实际仅改 `/etc/nginx/conf.d/migrated-services.conf` 并新增静态发布 `/var/www/epoint-domain-migration/800041c3766bd4e844a2/`；其他 Nginx 文件散列相同，所有容器 ID / StartedAt、Nginx 与 x-ui 主 PID 相同。生产工具位于 `/root/sub2api-deploy/tools/domain-migration-20261113-210936/`，已保存受散列保护的回滚脚本。

验证：两份工具语法及范围 diff --check / 尾空白通过；服务器整份候选 / 生效 nginx -t、独立 loopback Nginx 的 10 项提示 / HEAD / 资源 / 404 检查及 15 项 API / 回调 / 方法 / 新域名对照均通过，实际生效后再次对照通过。公网旧首页 / 深路径为迁移提示且 no-store / Cloudflare DYNAMIC，新域 yunhop.cc 保持原站；公开设置 200 JSON，未带 Key 的 models / 根 Responses / Codex Responses 保持 401 JSON。真实 Chrome 在 1440 / 390 / 320 像素复核公网首页 / 深路径、图标、复制反馈和真实按钮跳向新域对应地址，无页面异常、失败资源或整页溢出；截图 `sub2api-domain-migration-public-vAdJG5` 已复核。复制使用模拟剪贴板，未改变系统剪贴板；未执行真实用户登录、付费调用、支付或 OAuth 交易，不能把路由验收称为这些交易的端到端验收。

- `operations-center/integrations/domain-migration/README.md`（新增）、Demo 的 `README.md` / `DEPLOYMENT.md`：记录实际应用结果、保留范围、备份 / 受控回滚及验证限制，明确旧手工说明不应重复用于已部署站点，同步 470 与扩展放行条件。生产静态副本从既有 Demo 生成，Demo 本身仍可直接预览。除本台账外，本地所有新增源码 / 文档在运营中心；服务器 Nginx 和静态目录是本功能必要的运营中心之外配置变更。没有修改 Sub2API 源码、业务数据库、证书、Cloudflare 或其他业务配置，没有重启容器、发布用户通知或提交 / 推送 GitHub。

## 2026-11-13：旧域名迁移中间页独立 Demo

用户要求先制作 `epoint2api.fjmooo.cn` 至 `yunhop.cc` 的迁移提示页，确认后再正式开发。本轮仅新增运营中心 `scripts/domain-migration-demo/` 和本节台账，保留所有其他未提交工作，不接入主站、正式运营中心或生产入口。

- `index.html`、`demo.css`、`demo.js`（新增）：独立静态页面，展示新旧地址、手动前往新站、复制完整新地址及反馈，深路径提供新站首页入口；固定 HTTPS 新域名，保留来源路径 / 查询 / 片段，通过受限 `from` 参数本机演示。复用本地 Lucide，无 CDN、业务请求、自动跳转、身份采集或持久化；无脚本时仍可手动访问新站首页。桌面 / 手机、键盘焦点、复制错误和减少动画适配均在 Demo 内。
- `README.md`（新增）：记录直接打开方式、深路径模拟和正式 Nginx 接入边界。未来网页导航可在网关层提供提示，但 API / POST / Webhook / 登录支付回调不能统一替换为 HTML 或假定跨域自动保留凭据。

用户随后要求域名前加 `https://`。同步调整上述 HTML、JS、CSS 和 README：主标题、新旧地址、前往按钮、客户端提示及页脚显示完整协议，来源地址使用解析后的完整 URL；标题协议使用较小字号并允许在域名边界换行，适配窄屏。修改后语法 / 尾空白 / diff --check 通过，Chrome 在 1440 / 390 / 320 像素复核首页及深路径的完整协议显示与目标链接，无整页溢出、控件越界、按钮文字图标重叠、页面异常或外部请求；截图位于临时 `sub2api-domain-migration-https-7rqd6o`。

用户进一步询问服务器具体操作，新增同目录 `DEPLOYMENT.md` 并在 README 链接：提供独立静态文件及 Lucide 上传、固定资源路径、现有旧域名 server 定点接入、保留 API / 回调、备份 / nginx -t / 平滑重载、源站 / 公网验收和回滚说明。配置仅为待核对示例，明确实际回调放行、旧 HTTPS / Xray 端口及身份采集边界；本轮仅编辑文档，不连接服务器、不运行安装 / 重载或宣称 Nginx 模板已验收。文档范围 diff --check 及尾空白检查通过。

验证：`node --check demo.js`、新增文件尾空白及范围内 diff --check 通过。Chrome / Playwright 验证 1440 / 1920 / 1024 / 390 / 320 像素布局、图标、原路径 / 查询 / 片段保留、复制成功 / 失败、剪贴板回退、键盘顺序 / 可见焦点、长地址、非受信来源拒绝及无脚本首页入口；五种布局无整页横向溢出、页面异常或外部请求。主按钮实际点击跳转由浏览器路由在本机拦截验证，未请求真实新站；复制使用模拟剪贴板，不覆盖用户系统剪贴板。桌面 / 手机 / 窄屏截图已复核，位于系统临时 `sub2api-domain-migration-demo-UZLhdE`。直接打开静态 HTML 预览，不另启服务。本轮不修改 Sub2API 源码、现有生产配置或业务流程，不连接 / 部署服务器，不提交 / 推送。

## 2026-11-13：运营中心正式实现域名访问模块

用户确认 Demo 后要求开发，并明确不能影响 Sub2API 源码。本轮所有实现、配套配置和验证均在 `operations-center/` 内，非运营中心文件仅更新本台账；相邻主站仓库不作任何写入。保留原多域名、图标、画布、README 和其他任务未提交差异，不连接生产、部署、重载 Nginx、推送或发布真实用户通知。

- `src/domain-access-store.js`、`src/services/domain-access-{format,collector,source,service}.js`（新增）：独立 SQLite 保存入口请求、按日确认用户汇总、历史线索、采集断点 / 缺口、人工通知审计及批次防重键。专用日志增量读取、完整行断点同事务提交、rename / gzip 副本去重、copytruncate 头部及断点指纹检测、有界文件 / 字节 / 行 / 解压读取；仅保存路由分类和白名单字段，不保存原始行、IP、UA、Header、查询字符串或正文。明细默认 30 天、汇总 / 历史默认 365 天；已归档日期不因延长明细保留期被部分日志覆盖。
- 身份通过网关生成的 32 位随机编号、原始后端响应同号和既有主站快照 `request_snapshot.request_id` 精确匹配，仅执行参数化 PostgreSQL 只读事务及 5 秒查询，先用 EXPLAIN 拒绝成本超过 2,500 的计划，来源故障 1–15 分钟退避。拒绝客户端关联别名、时间 / IP / Referer 猜测、多个用户 / Key 冲突和入口编号碰撞；普通用户名单排除管理员及 ID 1。主站缺表 / 缺授权 / 超时 / 无记录保留未知；历史 combined Referer 与 error 明确 Host 分级展示，均不认领用户，不内置生产排查数字或订单身份。
- `src/config.js`、`.env.example`、`src/server.js`、`src/app.js`：新增可选日志目录、初始关注域名 / 目标配置、生命周期与独立初始化失败隔离；新增管理员 `no-store` 只读 API、CSRF 设置 / 人工通知 / 草稿接口。默认不配置日志目录时显示未配置。资金、计费核查、扣费与清理业务契约保持。
- `public/domain-access-ui.js`、`public/domain-access.css`（新增）、`public/index.html`、`public/app.js`：接入正式“域名访问”导航及五视图，保留 Demo 的紧凑布局；域名 / 日期、趋势及覆盖边界、搜索 / 筛选 / 排序 / 服务端分页 / 跨页最多 50 人、CSV 公式转义导出、用户 / 请求证据抽屉、采集文件 / 错误 / 保留设置、草稿纯文本预览 / 进度 / 失败重试。手机用户行显示状态和次数；离开 / 登出取消读取和清理敏感界面，迟到结果不能重新打开抽屉。
- 草稿仅复用既有用户消息服务，使用持久独立 UUID 和固定操作者恢复重试；生成前重新核对当前主站用户 ID / 普通用户角色 / 邮箱。只生成 `draft` / `silent`，不自动发布或标记已通知；编辑、删除、发布及已读沿用用户消息模块，人工通知记录与草稿 / 实际状态区分。
- `integrations/domain-access/{http.conf,server-log.conf,proxy-id.conf,compose.override.yaml,logrotate.conf,identity-index.sql}`（新增）：提供待上线 Nginx 日志格式 / 额外日志 / 覆盖入口请求编号、仅运营中心只读挂载及轮转参考，不改既有 multi-domain 配置。实际服务器接入需调整 Nginx、专用日志权限 / 挂载，给既有只读角色授权读取恢复快照；不要求改主站源码或迁移业务表。另提供可选 DBA 索引脚本，用于大表计划超限；会新增主站表物理索引，需评估构建 / 存储 / 写入成本，不自动执行，本次未改主站数据库。
- `tests/domain-access-fixture.js`、`tests/domain-access.test.js`、`scripts/domain-access-live-preview.cjs`、`scripts/domain-access-live-browser-check.cjs`（新增）、`tests/frontend-layout.test.js`、`package.json`：真实 PGlite SQL / SQLite / 日志文件 / 鉴权 HTTP / 草稿持久化和正式页面 Chrome 验证，更新导航数量与脚本检查；预览只监听 loopback，使用 example.com 与临时模拟数据。原先独立 Demo 保留且不引入生产。
- `docs/domain-access.md`（新增）、`README.md`：说明历史及网页身份限制、主站现有快照契约、可选数据库最小授权、有界读取、采集覆盖、保留 / 磁盘边界、配置继承、草稿和上线步骤。

验证：运营中心完整 **388 项测试全部通过**（含 12 项域名专项），`npm run check` 的全部语法检查通过，范围内 `git diff --check` 与新增文件尾空白检查通过。专项验证实际 PostgreSQL 只读 SQL / EXPLAIN 成本保护 / 权限失败及退避、精确身份与冲突、入口重试去重、完整行 / UTF-8 / rename / gzip / copytruncate、明细归档与保留期扩展、CSV、防重草稿部分失败及消息已落盘但批次回执丢失后的重启续办、当前主站收件人复核、管理员认证和 CSRF。Chrome / Playwright 正式页面在 1440 / 1920 / 1024 / 390 / 320 像素完整走通筛选 / 空状态、跨页选择、用户与请求证据、纯文本草稿预览 / 保存、人工通知审计、CSV 下载、历史边界、采集设置 / 未配置、登出清理；图表像素非空，无整页溢出、页面异常或外部请求。最新截图位于系统临时 `sub2api-domain-formal-browser-BrpFrE`，已复核桌面、手机和窄屏草稿布局。本地正式页面模拟预览启动于 `http://127.0.0.1:19899/preview`（临时数据、独立于原 19898 Demo），仅供本机验收。

配套 Nginx 日志格式与请求编号、只读挂载通过模板契约测试；本机 Docker 引擎未运行且无 Nginx，因此未执行 Linux 镜像构建、`nginx -t` 或生产链路验收。不将本地模拟数据、扫描正常或历史线索称为线上已启用 / 完整覆盖。本轮不部署、改主站数据库、发送真实通知、提交或推送。

用户随后明确要求提交 GitHub，并询问后续访问和历史归类范围。本次仅提交域名访问的正式实现、独立 Demo、分析 / 接入文档、配套配置 / 测试及相关三节台账，保留其他未提交工作；沿用上述已通过的验证，推送前核对远端、暂存范围及 diff --check，既有 GitHub Actions 的测试 / 镜像发布结果以本次提交 SHA 为准。没有部署、启用服务器采集、修改 Sub2API 源码或发送真实通知。确认用户名单主要来自启用后的可信请求精确关联；既有 combined / error 日志只能整理历史域名证据 / Referer 线索，不生成确认用户或通知收件人。

## 2026-11-13：域名访问模块的独立交互 Demo

用户要求先生成 Demo，确认后再开发。本轮只在运营中心 `scripts/` 增加独立静态预览和浏览器验收，不接入正式服务路由 / 数据库 / 鉴权 / 采集，不修改主站或生产配置，保留所有其他未提交工作。

- `operations-center/scripts/domain-access-demo/index.html`、`demo.css`、`demo.js`（新增）：复用现有运营中心基础样式和导航、Lucide / ECharts，展示域名与日期范围、累计用户 / 所选时段指标、趋势、确认用户 / 未关联请求 / 历史线索 / 采集状态 / 通知草稿。实现搜索、状态筛选、排序、分页及跨页选择、用户与请求证据抽屉、CSV、纯文本草稿预览及本机持久化、模拟通知状态、覆盖缺口和未配置状态。手机用户行直接显示状态及请求次数，支持深色、键盘和弹窗关闭；HTTP 200 不等同流式完成，未知身份不加入通知名单。
- `operations-center/scripts/domain-access-demo/fixture.js`（新增）：固定北京时间 2026-11-13 15:00 的 24 个虚构账号、6,025 条唯一入口请求及 5 条历史线索；使用 example.com 邮箱和文档 IP，不含真实 Key 或用户信息。重试不重复计入口请求，历史 Referer 不作为 Host 或用户证据，管理员订单不进入普通用户通知名单。
- `operations-center/scripts/domain-access-preview.cjs`（新增）：仅 loopback 静态预览，默认 19898，占用时换端口；只提供明确静态资源，复用现有依赖，无业务 API。CSP 禁止网络业务调用、外部资源和表单导航；不初始化正式 App 或后台任务。
- `operations-center/scripts/domain-access-browser-check.cjs`、`scripts/domain-access-demo/README.md`（新增）：浏览器验收及演示范围 / 启动 / 本机存储 / 生产隔离说明。草稿与模拟状态只保存浏览器专用存储项，无消息发送；Demo 文件未被正式页面或 Docker 构建引用。

验证：预览 / 模拟数据 / 页面 / 验收脚本语法检查通过；Chrome + Playwright 验证 1440 / 1920 / 1024 / 390 / 320 像素及深色模式。桌面、390 和 320 完整走通筛选 / 空状态、跨页选择、用户证据、未知身份隔离、历史样例、草稿编辑 / 预览 / 保存 / 刷新 / 标记、CSV、日期校验、覆盖中断 / 未配置与本机重置；所有视口无整页横向溢出、未捕获页面异常或真实外部 / 业务请求，图表像素非空。截图位于系统临时 `sub2api-domain-demo-*`，手工复核桌面 / 手机 / 深色及窄屏草稿。只启动本地隔离预览供确认，正式模块等待用户确认，不连接或部署服务器、不推送或发送通知。

## 2026-11-13：旧域名访问追踪的生产只读排查与模块分析

用户授权连接服务器，评估识别 `epoint2api.fjmooo.cn` 访问用户、追溯历史并在后续运营中心展示的可行性。本轮只读检查 Nginx 配置和轮转日志、主站保留文件日志、PostgreSQL 表结构 / 有界查询及当前容器状态；以本机 Host 请求公开设置接口验证路由，不调用收费模型、不使用用户 Key。SSH 复用本机已知主机公钥校验，密码仅用于内存认证，不写入仓库或服务器文件。

- `operations-center/docs/domain-access-audit-plan.md`（新增）：保存证据、历史限制、API 关联途径、网页鉴权采集边界、模块字段与分阶段建议，明确尚未开发或启用采集。旧域名和多个新入口共用 `epoint2api_access.log`，实际默认 combined 不含 Host / 请求 ID / 用户身份；约 10 天共 837,693 行不能按文件名归属旧域名。608 行旧域名 Referer 仅为线索，54 行显式旧 Host 错误也不能直接认领用户。
- 主站保留的 11 个文件日志共扫描 3,426,596 行，未出现旧域名；用量表没有入口域名列，系统日志 host 为容器节点名。6 笔旧域名来源订单仅属于管理员 ID 1，没有确认到可通知的普通用户，不据此推断无人使用。最新 100 条原生恢复记录具备请求 / 用户 / Key 关联字段，98 个去重请求提示重试去重要求；最新用量使用 `dispatch:`，不能直接与响应请求 ID 等同。
- 后续建议优先新增受控 Nginx 结构化域名日志，由既有运营中心增量采集并通过原生只读身份记录关联；完整网页身份另需鉴权后事件。无身份或歧义保持未知，历史文件名 / Referer / IP 不作为确认依据；保留覆盖缺口、通知草稿和管理员发送步骤，不触碰资金或计费契约。

验证：数据库查询均在只读事务中并设置单语句 5 秒限制，一次非有界 component 查询超时后改用主键限定样本。旧域名与 `yunhop.cc` 本机公开设置接口均为 200；主站和运营中心排查前后 StartedAt 未变且 healthy。本轮仅新增分析文档和本节台账，保留所有原有未提交差异；不修改源码 / 测试 / 生产配置或数据，不重载 / 重启 / 部署 / 提交 / 推送，不发送用户消息。不把本机路由验证称为公网完整链路验收，不把现有历史线索称为完整访问名单。

## 2026-11-11：恢复只在检测子服务内兼容原版主站

用户明确要求撤销 `sub2api` 相关源码修改，仅在 `sub2api-extra` 兼容。本轮移除先前的跨服务恢复协议，主站通过新的回退提交恢复到 `f503f1e2f` 之前的 backend 源码；本仓库保留流中断识别、有限补测、未知结果冷却及原检测要求。两个既有远端分支分别提交回退和兼容修复，保留所有其他任务差异，不连接或部署服务器。

- `degradation-detector/src/detection-runner.js`：删除专用恢复头、标记收集及应用状态；Responses 每次独立检测使用随机 `session-id`，明确建连失败 / 可重试的 HTTP 429 / 503 短重连保持该标识，仅实际自动补测更换会话，避免正文相同导致长期粘在旧会话。使用主站原有调度接口，正文 / 模型 / 提示词 / 推理强度 / 输出上限和原次数 / 期限 / 取消保护保持，不查询或指定内部账号、不跨组取 Key。
- `src/sub2api-client.js`：移除恢复标记解析和 `onResponse` 协议钩子，继续识别 HTTP/2、流读取及提前结束错误；对结果未知的故障保持至少 30 秒冷却、至多一次补测，HTTP 503 包装同样遵守，不进入五次短重连。
- `src/store.js`：撤下 `route_recovery` 白名单字段，不再记录无法验证的已换线状态；既有 SQLite 结构不变，不持久化随机会话标识。
- `tests/detection-recovery.test.js`：将专用协议测试替换为无主站扩展的原生会话兼容验证，覆盖连续补测会话更新、混合短重连身份稳定、独立检测不复用会话、其他协议保持、旧恢复头被忽略、SQLite 重开脱敏及真实 loopback HTTP 粘性会话重新调度 / 残片隔离。
- `degradation-detector/README.md`：改为仅升级检测子服务，无需主站源码或专用恢复协议；说明更换会话仍可能选中同一账号、网关忽略会话头时仍有限补测，以及供应商流时长限制仍需要健康长流线路。

验证：检测端完整 **178 项测试全部通过**（含 22 项恢复专项），**57 个 JavaScript 文件**语法检查通过；主站恢复后原有 handler 整包回归及 6 项既有会话头契约测试通过，backend 与回退前基线 `6f8c5c205efee1886e6713aa6db1a58e333ba89d` 的完整 Git diff 为空。范围内 diff --check 通过。全部使用临时 SQLite、模拟供应商及 loopback HTTP，不调用收费模型或生产数据；没有部署，不宣称保证成功或已经换到其他账号。推送前只暂存本节、下节历史方案失效说明及本轮检测端差异；其余图标 / 画布 / 多域名和维护记录继续保留本地，GitHub Actions 结果以本次提交 SHA 为准。

## 2026-11-11：修复流中断补测遗漏并配合同组线路避让

本节记录先前已推送方案，现已由上节“仅检测子服务兼容”替换；下述主站钩子和双服务升级要求不再适用于当前实现。

用户根据生产只读排查结论要求修复两组检测异常。本轮修改本仓库降智检测及相邻 `fjiangming/sub2api` 的 `dev` 分支运输钩子；分别在两仓库维护台账登记，保留供应商通知 / 充值 / 多域名等其他任务差异。保持原模型、题目、推理强度和输出上限，沿用原鉴权、分组授权、调度及计费契约；不操作生产配置 / 数据、不部署、不执行真实收费检测。

- `degradation-detector/src/sub2api-client.js`：补齐 `upstream_http2_stream_error`、`upstream_stream_read_error`、`upstream_stream_truncated` 及对应标准消息 / Node HTTP2 运输错误，明确为结果未知的可恢复错误；HTTP 503 包含这些错误时不再进入 5 次短重连。永久错误优先拒绝，HTTP 状态及 Retry-After 规则保持。SSE 请求读取并严格校验主站随机恢复标记和应用状态，供本次任务内部使用。
- `src/detection-runner.js`：SSE / JSON 故障统一应用未知结果至少冷却 30 秒、最多补测 1 次且计入原总上限 / 总时限的限制。Responses 请求启用主站恢复关联，后续补测携带已有失败标记，保持请求正文不变，失败片段不拼接；记录协议支持 / 避让应用状态，不持久化或打印标记。
- `src/store.js`：既有 `request_attempts_json` / 结果 API 白名单增加 `route_recovery` 枚举，无新表、迁移或必填配置，不保存上游账号 ID、请求正文、明文 Key 或恢复标记。
- `tests/detection-recovery.test.js`：覆盖生产两种 SSE 错误格式、HTTP 200 / 500 / 502 / 503 错误体、未知结果次数 / 冷却、原参数及残片隔离、恢复标记逐次累积 / 校验、旧主站与未命中提示、永久错误、SQLite 重开后的脱敏状态；新增真实 loopback HTTP 标记交换、断流补测、完成不等 EOF 验证。
- `degradation-detector/README.md`：说明新错误分类、四个恢复协议头、双服务升级要求，以及旧版 / 多实例 / 主站重启 / 缓存淘汰到期 / 同组无备用线路的边界。配套主站实现和验证详见其 `CUSTOMIZATIONS.md` 同日章节，不将上游固定时限问题表述为检测端延长超时即可解决。

验证：降智检测完整 **176 项测试全部通过**（原 170 项和新增 6 项），**57 个 JavaScript 文件**语法检查及范围内 diff --check 通过。配套主站 `go test -tags unit ./internal/handler -count=1` 整包回归、6 个新增测试及 `go vet -tags unit ./internal/handler` 通过。主站测试还复现并修正“读到终止错误后立即关闭连接，失败关联因取消分支提前返回而丢失”的竞态；验证备用账号也失败时不会重新访问已排除账号。全部使用隔离 SQLite、模拟传输和 loopback HTTP / 本地网关夹具，未访问收费模型，没有生产复测、Linux 镜像构建、提交 / 推送或部署，不能宣称线上已恢复；线路避让需同时更新两服务。

用户随后明确要求提交 GitHub。本次仅将本节修复、下节生产只读排查记录、配套测试及恢复协议说明提交并推送既有 `origin/main`，主站运输钩子同步提交至 `fjiangming/sub2api` 的 `dev` 分支；其他图标、画布、多域名及维护记录差异保留本地。沿用上述已通过的验证，推送前核对远端和暂存范围并执行 diff --check；既有 GitHub Actions 的测试、构建及发布结果以本次提交 SHA 为准。本次不连接或部署服务器，线路避让需同时更新两服务。

## 2026-11-11：降智检测两组流式失败的生产只读排查

用户反馈“GPT不降智”仍出现最大流时长超限并已补测 2 次、“GPT Pro号池”出现 HTTP/2 流失败，授权连接服务器排查。本轮只读核对运行版本、容器健康、脱敏日志、SQLite 检测记录与 PostgreSQL 错误 / 用量记录；仅在本地本节登记结果，保留其他任务差异。未改业务源码 / 测试 / 线上配置或数据，未重启 / 部署 / 提交 / 推送，也未主动调用收费模型。SSH 凭据不写入仓库或诊断记录。

- 降智检测镜像修订为 `f42342fef32dfb6a9c5af8eabe997892dac290ea`；线上 `detection-runner.js`、`sub2api-client.js`、`config.js` 的 SHA-256 与本地对应文件一致，确实包含先前补测实现。独立只读诊断进程加载配置，确认单次上限 1800000ms、补测最多 2 次、全部尝试期限 3600000ms，网关为 `http://sub2api:8080`。两容器健康，启动时间均为 UTC 11-10 19:06 左右，排查前后未变化。
- 主站镜像标签修订较旧，但实际二进制版本为 `0.2.18001201` / 提交 `6f8c5c205efee1886e6713aa6db1a58e333ba89d`；宿主机 `/proc/<容器 PID>/exe` 与容器 `/app/sub2api` 的 SHA-256 一致，不能只按镜像标签判断线上源码。主站实际运行文件未被本轮替换。
- **GPT不降智（分组 79）**：检测 `#440` 在北京时间 11-11 09:13:07 至 09:37:48，3 次分别耗时 480.192 / 480.150 / 480.164 秒；`#444` 在 15:21:00 至 15:45:46，3 次分别耗时 481.456 / 482.426 / 481.920 秒。每次均返回 `stream_timeout` / `Upstream response exceeded the maximum stream duration`，主站日志 / 错误表确认 6 次全部使用上游账号 `360`（`tuokeapi.com`）。补测确实执行，但没有避开同一个超时来源。`#444` 对应主站错误记录为 `237029` / `237034` / `237039`。
- **GPT Pro号池（分组 8）**：检测 `#442` 在北京时间 11-11 15:00:01 至 15:15:03，单次耗时 901.986 秒，使用账号 `391`（`cctoken.store`），返回 `upstream_http2_stream_error` / `Upstream HTTP/2 stream failed`；主站错误记录 `237007`，请求 ID `b4cc50bd-fa19-4ecd-a0d0-6bde37233ed6`。仅有初次尝试，没有自动补测。独立诊断进程调用线上原 `isTransientModelFailure`，该码返回 `false`，`upstream_stream_read_error` 同样为 `false`；`stream_timeout` 返回 `true`。`src/sub2api-client.js` 可恢复错误白名单遗漏了这类明确的流传输错误，`src/detection-runner.js` 据此直接终止。
- 两类原始流内错误均从主站错误表提取为 `event: error`，白名单解析确认上述 code / message；日志为 `upstream response failed: ...` 且 `upstream_error_response_already_written=true`，不是本次诊断观察到的主站本地 HTTP/2 读连接异常。检测到主站的访问日志协议为 HTTP/1.1，HTTP 状态 200 后通过 SSE 报错；错误表记为 502，不能把流式 HTTP 200 当成功。此内网调用不经过本站对外 Nginx / Cloudflare；提高本站 Nginx 时限或关闭检测客户端 HTTP/2 不能解决上游已返回的终止错误。
- 同一题目实际设置为 `gpt-6.1-sol`、`reasoning_effort=max`、HTML、`max_output_tokens=131072`，历史完整生成经常超过 8 分钟。分组 79 的 `#436` 在 11-10 使用账号 391，731.140 秒完成，主站输出 25909 tokens；分组 8 的 `#438` 在 11-11 09:00 使用账号 230，775.767 秒完成，输出 30908 tokens。账号 360 在 11-09 也有约 618 秒完成记录；证据支持当前所选上游链路固定约 480 秒终止，不能据此断言该供应商所有节点一直有同一硬上限。账号 391 本次接近 900 秒的 HTTP/2 错误只有一条匹配记录，尚不能判为固定 15 分钟限制，具体 RST_STREAM / 内层超时原因需供应商侧日志确认。

后续优化方向：补齐稳定流错误码的有界恢复，并对结果未知的传输失败保留冷却和次数约束；为同组补测增加可靠的失败来源关联与规避，避免所有新请求再次落回同一时限受限的账号；请相应供应商核查约 480 秒最大流时长及约 900 秒 HTTP/2 失败，或在相同模型 / 推理能力的组内选择支持长流的备用线路。保持原题目 / 模型 / 推理强度，不能靠降强度、接受残缺输出或无限补测来声称检测成功。上述建议尚未实施；本轮没有以真实消费发起复测，不能声明生产已经恢复。

## 2026-11-11：iOS 推送渠道按时间段切换提醒级别

用户要求供应商监控的 iOS 渠道支持白天普通、晚上重要提醒。本轮仅修改 `provider-monitor` 和本节台账，保留其他任务差异；不连接生产、不发送真实手机推送，不提交、推送或部署。

- `provider-monitor/src/services/bark-level-schedule.js`（新增）、`src/services/notification-service.js`：在原通道 config JSON 增加可选 `levelSchedule`（启用开关、明确时区及最多 24 个每日时段）。按实际发送时刻选择 Bark level，支持跨午夜、开始包含 / 结束不包含，空档回退原默认级别；校验时区、时间、级别及重叠，在配置 / 凭据事务前拒绝非法输入。正常投递、重试、测试及充值模拟共用；保留原 APNs 参数、投递记录、凭据加密和错误脱敏。注入可控时间供隔离测试，生产使用真实当前时间。无定时任务、依赖、必填环境变量或数据库迁移。
- `provider-monitor/public/index.html`、`public/app.js`、`public/styles.css`：原 iOS 表单增加分时段开关、时区、可增删时间及级别，初始提供 22:00 至 08:00 重要警告的待启用样例；默认级别保持已有值。关闭后保留配置、其他渠道不启用隐藏字段校验，新增原位错误和保存期间防重复提交。沿用原图标、表单及响应式样式。
- `provider-monitor/tests/notification-bark-schedule.test.js`（新增）、`tests/frontend-behavior.test.js`：覆盖白天 / 夜间 / 午夜及精确边界、多时段与空档、时区 / 夏令时、非法输入和配置 / 凭据不被覆盖、旧通道 / 关闭开关 / SQLite 重开 / 导出、实际 HTTP 推送参数与发送时刻、管理员 / CSRF 接口；更新原表单夹具。
- `provider-monitor/scripts/bark-schedule-preview.cjs`、`scripts/bark-schedule-browser-check.cjs`（新增）：隔离 SQLite、模拟 Bark 接收端、可控发送时间和正式页面验收，包含桌面 / 手机的编辑、校验、重载、禁用 / 再启用、增删上限、切换渠道及推送级别；不读取真实凭据或访问真实上游。
- `provider-monitor/README.md`、`CUSTOMIZATIONS.md`：记录白天普通 / 夜间重要的配置示例、边界与时区、固定级别兼容、所有时段共用铃声 / 持续响铃和 Bark / iOS 重要警告授权要求。

验证：分时段新增 9 项与原通知 / TTFT / 前端专项合计 **69 项全部通过**；**119 个 JS / CJS 文件**语法检查及范围内 diff --check 通过。Playwright 正式页面在 1440px、390px、320px 验证时段增删 / 24 条上限、时间重叠 / 起止相同 / 无效时区、旧渠道兼容、新建必填凭据、先启用再关闭保留草稿、重载保留 / 密钥不回显、禁用 / 再启用 / 渠道切换，以及白天 / 夜间 / 午夜的实际模拟推送 level；无页面异常、外部浏览器请求或整页 / 弹窗横向溢出。已复核桌面及窄屏截图，位于系统临时 `provider-bark-schedule-qa`。隔离本地预览为 http://127.0.0.1:50718/（admin / preview-password），仅临时数据库与 loopback Bark 接收端。

完整回归执行 350 项，346 通过、4 项失败，均位于原有 `tests/daily-cost.test.js` 的短实时时限用例；单独复跑该文件为 20/23 通过。在系统临时目录从修改前 HEAD 导出源码 / 测试，使用同一 Node 和依赖独立对照，两次都复现其中“迟到响应隔离”和“共享凭据等待”失败，另外两项在定向对照中通过。全量测试尚不能声明全绿；本轮不修改日报源码、测试或期限，保留这一验证限制。本次功能、浏览器验收和通知回归通过；没有实际手机推送、生产访问、GitHub 提交 / 推送或部署。

用户随后明确要求提交 GitHub，本次据此仅将上述 iOS 分时段提醒实现、测试、预览工具、README 和本节台账提交并推送既有 `origin/main`。保留其他维护章节、降智检测 / 画布 / 多域名与其他任务差异；沿用上述已完成的验证并在提交说明中保留全量日报测试限制。推送前 fetch 核对远端及暂存范围，执行暂存 diff --check；镜像测试 / 构建由仓库原有 GitHub Actions 执行，结果以本次提交 SHA 为准。本次不连接或部署服务器，不发送真实推送。

## 2026-11-11：修复充值中心 Node 20 午夜时间格式

用户确认按只读诊断结论修改代码，要求不动服务器配置并在完成后直接提交 GitHub。本轮只修改充值中心账务时间格式、针对性测试、配套说明和该模块的 CI 测试；不连接 / 部署生产、不修改服务器时区 / Nginx / env / 密钥、不改变账单匹配、金额隔离、付款窗口、验签、订单 / 余额或兑换契约，保留其他任务差异。与本次故障有关的上一节只读诊断记录随修复提交，其他未提交维护章节不纳入。

- `recharge-center/src/alipay-accountlog-client.js`：去掉覆盖 `hourCycle: 'h23'` 的 `hour12: false`，明确保持 `00–23` 小时制，并注明 Node 20 的优先级陷阱。现有共享函数同时修复签名 timestamp、账务查询起止时间和流水时间往返校验，不只修出站请求；严格校验及未就绪下单保护保持。
- `recharge-center/tests/alipay-accountlog-client.test.js`：补充全部 24 小时和零点 / 日月年边界 / 闰日往返、非法 `24:xx` 与非法日期 / 时钟拒绝；通过真实客户端及轮询器，在零点、00:30、01:00 和跨年窗口核对精确签名参数、RSA2 响应验签、午夜流水 UTC 解析及就绪状态。所有密钥和流水均为测试样本，不访问真实支付宝或处理付款。
- `.github/workflows/docker-publish.yml`：按现有服务测试约定增加充值中心 Linux Node 20 的安装、语法检查和完整测试，并纳入镜像发布前置条件，覆盖本地 Node 24 无法暴露的运行时差异；其他服务测试和镜像配置保持。
- `recharge-center/docs/alipay-accountlog-static-guide.md`：补充午夜故障原因、代码升级及验证方式，无新增配置或账本迁移；回看窗口外历史付款仍独立核验，不绕过保护或自动补余额。
- `CUSTOMIZATIONS.md`：登记本轮修复、验证、用户授权提交及未部署边界，保留其他维护内容。

验证：使用按官方 SHA-256 清单校验的 Windows Node 20.20.2，修改前时间 / 账务轮询定向测试有 3 项失败，修复后 10 项全部通过；本地 Node 24.13.0 完整 163 项测试、`npm run check` 和修改测试文件的语法检查通过。工作流 YAML 结构及构建依赖检查、范围内 `git diff --check` 通过；仅使用模拟账单及测试密钥，本轮未连接服务器或真实支付宝，没有改动配置或部署。没有页面改动，不重复浏览器验收；本机 Docker 引擎未运行，Linux Node 20 全量验证由新增 GitHub Actions 在推送后执行，结果以提交 SHA 为准。

## 2026-11-11：充值中心午夜创建订单失败的生产只读排查

用户授权登录服务器分析挂载在 Sub2API 下的充值中心创建订单时“服务暂时不可用”。本轮只读检查容器、脱敏日志、健康接口、主站连通及支付宝账务查询；没有重启 / 部署、修改线上配置或服务文件、创建订单、调用履约或主动改写账本。仅在本地本台账登记诊断结果，保留全部其他任务差异，不提交 / 推送 GitHub，不保存用户提供的登录凭据。

- 充值中心运行镜像修订 `6cc673927554190d7ed28a6f75b204257f2f62be`，Node `v20.20.2`，`personal_accountlog_static` 模式。`/healthz` 返回 200，`/readyz` 返回 503、数据库正常、账务轮询错误 `ALIPAY_ACCOUNTLOG_REJECTED`；最近 12 笔下单请求被 `ACCOUNTLOG_POLLER_NOT_READY` 拒绝。容器内访问主站身份接口正常返回未登录 401，主站和其他扩展服务健康。
- 最后账务成功时间为北京时间 11-10 23:59:59.851，首次拒绝为 11-11 00:00:15.358；服务器 NTP 已同步。使用部署中原账务客户端只发查询，取得经 RSA2 验签的支付宝错误 `isv.invalid-timestamp`，未将响应交给订单处理器。
- 根因位于 `recharge-center/src/alipay-accountlog-client.js` 的 `formatShanghaiDateTime`：同时设置 `hour12: false` 和 `hourCycle: 'h23'`，在生产 Node 20 的 Intl / ICU 下前者优先，实际 `resolvedOptions().hourCycle` 为 `h24`。零点被写成当天 `24:xx:xx`；例如 `2026-11-11 00:30:00` 实际生成 `2026-11-11 24:30:00`，影响请求 timestamp、查询起止时间及 `parseShanghaiDateTime` 的往返校验。现有本地 Node 24 午夜测试通过，不能替代生产 Node 20 / ICU 验证。
- 先在独立进程只修正出站时间，支付宝已不再拒绝，但原解析器继续报 `ALIPAY_ACCOUNTLOG_TIME_INVALID`。随后仅在该独立 Node 进程内加载去掉 `hour12: false` 的客户端副本，保留原 `hourCycle: 'h23'`、签名 / 验签 / 分页 / 字段校验；同一应用配置在北京时间 00:29:16 成功取得并验证账务分页及流水。处理订单数为 0，未回放或补写查询到的流水，也未改变常驻轮询器。
- 修复需统一该格式化函数为明确的 `00–23` 小时制，覆盖签名时间、窗口参数和午夜流水解析，并在生产 Node 20 镜像增加零点、跨日与全天时段回归后单独更新充值中心。不能绕过就绪检查来恢复下单；回看窗口外的既有付款仍需按原规则独立核验，诊断成功不代表已补充任何余额。

没有修改业务源码、测试或部署配置；只读实测已经确认根因与修复方向。诊断结束时再次核对原客户端 / 轮询器文件 SHA-256 和容器启动时间；线上保留原保护状态，未宣称服务已修复或恢复。

## 2026-11-10：修复 Fingerpoint 组合参考名称误判

用户要求修复截图中请求 `gpt-6.1-sol`、候选 `gpt-6-astra/6.1-sol` 被标为不同的问题，验证后提交 GitHub。已只读核对官方 2026-11-09T19:31:55 版本、68 个模型的参考清单，内部标识为 `gpt-6-astra`，组合显示名称由官方参考数据提供。本轮仅修改降智检测模块与本台账，保留其他任务差异，不调用真实收费模型、不修改 SDK 或主站，不操作服务器或生产部署。

- `degradation-detector/src/model-results.js`：名称比较版本升为 2，识别参考显示名称中 `/` 明确列出的完整名称及数字简写共享家族前缀，兼容版本分隔符；不猜测其他家族 / 版本 / 日期 / 后缀。精确模型标识优先，弱别名跨多个候选时保持歧义；原 SDK 评分、概率、采样和真实请求名称不变。最相近候选属于组合名称时保存组合范围标记。
- `src/model-store.js`：使用名称比较版本生成新的独立迁移标记，保留 v1 标记兼容，已执行旧补丁的数据库仍能按每批 50 条修复有证据的历史；同步摘要和详情，不重新检测，保留样本 / 排名 / 时长 / 快照 / 数据版本，已清理响应的记录和其他渠道不变。
- `public/model-result-renderer.js`：组合名称匹配仍显示既有绿色“候选相符”，详情说明请求名称属于参考库组合候选，并明确无法区分组合内具体型号；所有排名和置信度原样展示。
- `tests/fingerpoint-model.test.js`：新增官方组合条目的简写 / 完整名称 / 分隔符、独立标识优先、歧义、不同家族 / 后缀 / 日期、缺失或部分分析、实际请求与 SDK 证据保留、已安装 v1 的历史修复及幂等回归；原名称比较断言同步版本。
- `scripts/model-browser-check.cjs`：在隔离预览插入组合候选历史，验收列表 / 历史 / 详情的相符状态、完整请求 / 参考名称、99.8% 及组合范围说明、桌面 / 390px / 320px / 深色展示与既有绿色。全部请求继续使用模拟传输。
- `degradation-detector/README.md`、`CUSTOMIZATIONS.md`：说明组合候选的识别边界、置信度含义和版本化历史修复；不要求修改配置中的请求模型或重新消费补测。

验证：完整 **170 项测试**、**57 个 JavaScript 文件**语法检查、范围内 diff --check 和 Chrome / Playwright 正式页面验收通过。使用官方同版本 68 模型清单再次确认 `gpt-6.1-sol` 对照为组合候选相符；真实模型调用为 0。桌面 1440px、手机 390px / 320px 与深色模式的状态、完整名称、99.8% 和组合范围说明验证通过，页面异常 / 外部浏览器请求均为 0；已复核截图，存于系统临时 `sub2api-model-browser-NKSx3A`。测试临时服务已自动关闭，不修改原预览或生产实例。按用户授权仅提交本次功能 / 测试 / 文档段落，推送既有 `origin/main`，镜像由已有工作流构建，未部署服务器。

## 2026-11-10：降智检测请求恢复与有限自动补测

用户要求完善降智检测的自动恢复，尽量让每次检测获得完整结果。本轮仅修改 `degradation-detector` 与本台账；保留原有模型图标 / README 段落、画布、运营中心、多域名及其他未提交工作，不调用真实收费模型、不连接生产、不提交 / 推送或部署。恢复只重发原题目的相同模型 / 推理强度 / 输出上限，不改变检测判定或把残缺输出当成功。

- `src/sub2api-client.js`：SSE 支持事件名回退和接收终态后立即释放读取，不等待 EOF 或让随后断连接覆盖完整结果；统一流式与非流式推理的请求阶段分类，明确建连失败 / 429 / 503 保留短重连，其余可恢复错误交给有界补测。解析秒数 / HTTP 日期 Retry-After，识别嵌套上游错误、永久性鉴权 / 配额 / 参数错误，贯穿取消信号并在结束时取消连接。普通身份 / 分组只读请求保持原契约。
- `src/detection-runner.js`：短重连最多 5 次，增加随机退避及 Retry-After；可恢复上游失败默认最多补测 2 次，结果未知的断流 / 代理错误最多补测 1 次且至少冷却 30 秒。单次最多 30 分钟，全部尝试共用默认 60 分钟期限。各次独立聚合答案，不保留中断的残缺输出；鉴权 / 配额 / 格式 / Token 截断 / TLS 配置等不补测。记录实际尝试和恢复次数；分组 / Key / 题目变化或服务关闭停止请求及后续补测，正常关闭中断的任务同样延后下一次计划，避免重启后原手动任务的到期计划立即重提。
- `src/config.js`、`.env.example`：新增可选 `DEGRADATION_DETECTOR_RECOVERY_RETRIES`（0–3，默认 2）及 `DEGRADATION_DETECTOR_RECOVERY_TIMEOUT_SECONDS`（60–7200，默认 3600）；0 可关闭可能产生额外消费的补测，既有配置无需增加变量即可启用默认有界恢复。
- `src/store.js`：增量增加原 runs 表的 `request_attempts_json`，持久化并白名单返回每次开始 / 结束、动作、错误码和 HTTP 状态，不保存 Key、请求体或原错误正文；等待时复用历史说明反馈。重启区分排队与已运行任务，排队可立即重排，运行结果未知的任务延后至少一个请求时限及下一计划，停用分组保持不调度。历史 / 有效判定 / 人工复核和资金契约保持。
- `src/scheduler.js`、`src/server.js`：关闭调度器及保存配置时通知原降智执行器取消；不修改独立模型身份检测、第三方审核或主站。
- `tests/detection-recovery.test.js`（新增）、`tests/detection-runner.test.js`、`tests/sub2api-client.test.js`、`tests/store.test.js`、`tests/config.test.js`：模拟时长超限、嵌套错误、完整终态后断连接 / 长连接、四协议结果未知的单次冷却补测、残缺内容隔离、次数 / 期限 / 停用、Retry-After、永久错误和截断、SQLite 重开与脱敏、重启排期及真实 loopback HTTP 完成不等 EOF；原退避断言注入固定随机源，配置示例断言同步可选变量。
- `degradation-detector/README.md`：同步恢复范围、可选开关、进度 / 持久记录、重启边界及补测会产生新推理消费、不能保证每次成功的实际限制。

验证：最终完整 **167 项测试**通过（原 149 项及新增 18 项），**57 个 JavaScript 文件**语法检查、范围内 diff --check 通过。新增覆盖流时长超限 / upstream_error 补测后取得完整答案、四协议断流至多单次补测、永久错误及配置故障停止、重试 / 总期限与迟到退避、真实 HTTP 已完成但不关连接、SQLite 持久记录与停用 / 重启 / 正常关闭排期；使用临时 SQLite、模拟上游和 loopback HTTP，不调用真实收费模型或生产。原身份 / CSRF / 分组授权、判定 / 复核 / 历史 / 归档及独立模型身份检测回归均保持通过。未修改页面脚本或布局，未另跑浏览器、Docker / Linux 镜像验收，不把模拟恢复结果当作生产成功率；未提交、推送或部署。

用户随后明确要求提交 GitHub，本次据此将上述请求恢复、有限补测、配置、测试、README 恢复说明及本节台账提交并推送既有 `origin/main`。沿用本轮已通过的完整 167 项测试与 57 个 JavaScript 文件语法检查，提交前核对远端和暂存差异并执行 diff --check。原模型图标及其 README 说明、其他维护章节、画布、运营中心、多域名和其他任务差异继续保留本地。沿用仓库已有 GitHub Actions 测试及镜像构建流程，发布结果须按本次提交 SHA 核对，不操作服务器或部署生产。

## 2026-11-09：候选相符使用与降智正常一致的绿色

按用户要求，仅调整 `degradation-detector/public/model-result-renderer.js` 中 Fingerpoint `candidate_match` 的展示色调为既有 `success`，复用公共 `--green`：浅色 `#047857`、深色 `#6ee7b7`，与降智检测“正常”一致。模型列表、渠道标签、历史与管理员详情共用渲染器同步生效；沿用既有成功标签背景，不改判定逻辑、状态文本、其他状态或配置。保留其他任务差异，本轮不提交、推送或部署。

验证：修改脚本语法检查通过；Chrome 无外部请求加载实际渲染器和公共 CSS，浅色 / 深色下“候选相符”与“正常”的计算文字颜色完全一致，并确认“已提供候选”仍为蓝色、“候选不同”仍为琥珀色。未新增测试文件或执行真实检测。

用户随后要求提交 GitHub。本次仅提交上述渲染器配色和本节台账，沿用已通过的浏览器颜色验证；其他任务差异保留在工作区。提交说明记录浅色 / 深色配色一致及验证范围，推送至既有 `origin/main`，不操作服务器或生产数据。

## 2026-11-09：提交 Fingerpoint 名称比较修复到 GitHub

用户要求提交 GitHub。本次仅提交 Fingerpoint 版本分隔符 / 参考名称比较、已有证据的历史标签一次性修复、详情比较说明、单组触发范围回归及对应文档；README 和本台账仅暂存本次相关段落。模型图标及其说明、画布、运营中心、多域名 Nginx 和其他任务差异继续保留在工作区，不操作服务器或生产数据。

沿用本次实现已通过的 149 项测试、56 个 JavaScript 文件语法检查和正式页面 Chrome / Playwright 验收，提交前检查暂存范围与 diff --check。提交备注记录问题、修复边界和验证结果，推送至既有 `origin/main`，镜像由仓库已有工作流构建。

## 2026-11-09：修复 Fingerpoint 版本名称误判并核实单分组触发范围

用户反馈请求 `claude-opus-5-5`、第一候选 `claude-opus-5.5` 被标为“候选不同”，并要求排查单分组按钮是否触发其他组。只读核对官方 SDK 与公开参考清单，确认直接字符串比较错误；官方参考库采用点分版本号。未请求真实模型、未读取或使用生产凭据，不连接服务器、不提交、推送或部署，保留所有其他任务差异。

- `degradation-detector/src/model-results.js`、`src/model-detection.js`：集中比较参考模型标识、显示名称及由参考版本号生成的明确分隔符别名，保留精确标识优先；别名存在多个参考候选时不确认相符或不同。缺少预测标识、部分样本和无法评分不强行判成不同，不按家族模糊匹配或删除型号 / 日期 / 后缀。API 仍请求配置的原名称，官方 SDK 挑战、采样、分析、概率及最后一轮摘要逻辑保持。
- `src/model-store.js`：增加一次性结果标签修复标记，以每批 50 条、单事务校正仍有详细响应的已完成 Fingerpoint 历史摘要和响应标签，保存名称比较依据。其他渠道、排队 / 异常 / 已清理响应的记录保持；不发请求，不重评 SDK 原始证据或修改计时、快照及数据版本。之后启动不重复扫描。
- `public/model-result-renderer.js`：详情在候选名称下说明版本号写法等价、参考显示名称匹配或名称歧义，其余交互保持。
- `tests/fingerpoint-model.test.js`、`tests/model-server.test.js`：覆盖截图中的真实命名差异、不同型号 / 版本 / 后缀 / 日期、显示名称及歧义、缺失 / 部分分析、53 条历史跨批修复 / 幂等及证据保留；验证单组只创建本组各已启用渠道任务、不改变其他组记录或计划，显式平台批量请求才创建两组任务。
- `scripts/model-browser-check.cjs`：新增正式页面名称等价详情验收，核对“候选相符”、等价说明、原请求名称与参考排名同时保留；沿用原只读、跨平台及桌面 / 手机验收。
- `degradation-detector/README.md`、`CUSTOMIZATIONS.md`：说明名称对照边界、历史修复无需补测消费、100% 为库内相对置信度，以及单组 / 平台批量 / 定时 / 原排队任务的触发范围。

验证：完整 **149 项测试**、**56 个 JavaScript 文件**语法检查及范围内 diff --check 通过。正式页面 Chrome / Playwright 验收通过，包含名称等价的列表 / 历史 / 详情、原三渠道与降智交互、管理员 / 只读权限和桌面 / 手机 / 深色布局；页面异常及外部 / 付费请求均为 0。已复核名称等价详情截图，临时截图位于 `sub2api-model-browser-w9qlYE`；测试临时服务已自动关闭，未改动既有预览或生产实例。

## 2026-11-09：新增模型检测模块图标

用户要求按 Sub2API 模块图标风格生成模型检测 icon。只读参考相邻 `sub2api/frontend/src/components/icons/Icon.vue`、`AppSidebar.vue` 及 SVG 清理方式，新增 `degradation-detector/public/model-detector-icon.svg`，采用 24×24 画布、1.5px 圆角描边、无填充和 `currentColor`。图形复用本服务已使用的 Lucide `scan-search`，扫描框与放大镜和模型结果页保持一致，可直接填入主站自定义菜单 SVG 字段。

`degradation-detector/README.md` 补充图标路径与菜单配置方式。验证 SVG 可解析，Chrome 中以 20px / 24px 和浅色 / 深色 / 选中颜色正常呈现，检查无脚本、外部资源及越界；截图仅存系统临时目录。本轮不增加业务测试、不修改主站或检测流程，不提交、推送或部署；保留全部其他任务差异。

## 2026-11-09：提交降智检测与 Fingerpoint 功能到 GitHub

用户要求提交 GitHub。本次提交纳入 `degradation-detector` 的官方 Fingerpoint SDK 接入、参考数据更新管理、平台分区与动态渠道介绍、两个独立只读结果页、Node 22 运行时、相关测试 / 预览及文档，维护台账仅暂存本任务相关新增章节。保留未关联的画布、运营中心、多域名 Nginx 及其他文件和台账改动，不操作服务器或业务数据。

沿用提交前已通过的完整 146 项测试、56 个 JavaScript 文件语法检查及正式页面 Chrome 验收，提交前复核暂存差异、凭据 / 运行数据排除和 diff --check。提交说明记录功能内容与验证范围；推送至既有 `origin/main`，由仓库既有工作流处理镜像构建。

## 2026-11-09：拆分降智与模型只读结果页

用户要求两个独立结果入口，原页面继续仅展示降智检测，移除检测类型 Tab；核实渠道介绍与启用配置的关系，并说明 Fingerpoint 首次配置及后续更新。本轮仅修改降智检测服务与本台账，保留既有 Fingerpoint 正式接入及其他任务改动，不操作生产、主站、资金契约或真实付费检测。

| 文件 | 改动与保留要求 |
| --- | --- |
| `degradation-detector/public/index.html`、`public/app.js` | 原 `/`、`/index.html`、`/results` 始终展示降智结果，删除模型内容、检测类型 Tab 和跨类型事件；保留平台分区、说明与计划、倍率 / 缓存率、柱状图、原历史 / 预览 / 源码交互。无分组显示对应空状态，分组停用后关闭失效详情。 |
| `public/model-results.html`（新增）、`public/model-results.js`、`public/model-results.css` | 新增独立模型结果页，直接读取模型接口并定时刷新，移除对降智 DOM、接口、Tab 和自动切换的依赖及废弃样式。保留全部渠道结果、官网入口、详情内渠道切换及独立历史；介绍继续按用户有权且启用模型检测的分组所启用渠道的并集生成，无需已有记录。 |
| `public/session.js`（新增） | 两页共用原 SSO / Token 清理 / 会话 / 主题和只读请求契约，集中初始化、刷新、重试与 5 秒轮询；各页只加载自身结果。登录失效时停止轮询、清除会话及该页结果 / 详情；普通接口故障提供错误 / 重试反馈，不跳转到另一类检测。 |
| `src/server.js` | 新增 `/model-results`、`/model-results/`、`/model-results.html` 独立 HTML 路由，沿用 no-store 和安全响应头；共享会话脚本纳入资源版本散列。原结果 API 兼容元数据保留，管理角色、CSRF 和分组权限边界不变。 |
| `admin/index.html` | 原返回入口明确为降智结果，并增加带提示的模型结果图标入口；管理页权限及配置交互保持。 |
| `tests/server.test.js`、`scripts/model-browser-check.cjs` | 验证两页及别名、安全 / 不缓存头、资源版本、公共脚本与管理操作分离；浏览器验证无类型 Tab、无跨类型结果请求或自动跳转、两类空状态、跨平台启停渠道时介绍同步、无历史渠道介绍、停用组详情关闭、503 重试和 401 清理。保留三渠道完整详情、管理更新操作、只读 / 越权、原 IQ 作品交互和桌面 / 手机 / 深色验收。 |
| `scripts/model-preview.cjs`、`scripts/fingerprint-demo.cjs`、`scripts/fingerprint-demo/README.md` | 两个独立预览地址同步，继续使用隔离临时数据和禁真实调用的正式页面预览。 |
| `degradation-detector/README.md`、`CUSTOMIZATIONS.md` | 同步三个独立入口、Sub2API 两个普通用户菜单地址与 Nginx 路径、渠道介绍范围、Fingerpoint 五步配置及参考数据 / SDK 分别更新的边界。 |

验证：完整 **146 项测试**、**56 个 JavaScript 文件**语法检查及范围内 diff --check 通过。正式页面 Chrome + Playwright 验收通过，桌面 1440px、手机 390px / 320px 与深色模式无页面异常、整页横向溢出或外部 / 付费调用；已复核两类结果及手机配置截图，截图保存在系统临时 `sub2api-model-browser-hbxdvb`。另只读核对官方 SDK 文档、npm 最新发布及官方参考清单：当前固定与最新发布均为 `lmfpd-sdk@0.2.0`，官方参考数据构建于 2026-11-03、66 个模型；本轮未对实际服务数据执行安装或更新，首次使用仍应在管理页检查并取得参考数据。

只重启本任务已核对的本地 loopback 隔离预览进程，19896 端口现分别使用 `/results?demo=readonly` 和 `/model-results?demo=readonly`，管理仍为 `/admin/config?demo=1`；不提交、推送、构建或部署生产镜像。

## 2026-11-09：正式接入 Fingerpoint、数据更新管理及平台分区结果页

用户确认 Demo 后要求完成正式开发。本轮将确认的布局和第三渠道接入既有降智检测服务，保留现有两渠道、降智规则 / 视觉审核 / 作品预览 / 复核 / 历史交互。仅修改 `degradation-detector` 与本台账；不修改主站、运营中心或资金契约，不连接生产、不提交 / 推送 / 发布或部署，不使用真实用户 Key 或收费模型。保留其他任务的既有文件和台账。

| 文件 | 改动及必须保留的行为 |
| --- | --- |
| `degradation-detector/public/index.html`、`public/app.js` | 两段说明移入降智 Tab 原筛选位置，删除平台筛选和结果分组编号，按平台独立分区；保留原柱状图、倍率 / 缓存率、历史与 HTML 预览。 |
| `public/model-results.js`、`public/model-results.css` | 模型 Tab 删除平台 / 渠道筛选，用当前用户可见模型分组所启用渠道的介绍替代，名称旁提供官网外链及无来源 / 无 opener 保护。模型分组按平台分区，展示所有启用渠道，删除卡片底部固定说明；详情时间统一“记录时间”，手机切换渠道后选中项保持可见。 |
| `public/model-result-renderer.js` | 复用平台分区生成器，新增 Fingerpoint 全候选排名、每轮分析 / 样本 / 挑战 / 原始回答、诊断、SDK 与数据版本及脱敏 JSON。兼容部分样本、无分析、无排名、缺概率和中断；库内候选结果不转换成身份或智商证明。原两网站全部项 / 零分 / null / 扩展字段保留。 |
| `admin/index.html`、`admin/app.js`、`admin/model-config.js`、`admin/model-config.css` | 在原管理页第三渠道配置中加入模型 / 协议 / 推理强度（含 Max）/ 轮数 / 样本 / 并发 / 严格模式、分组模型覆盖、独立专用 Key、原手动 / 批量与自动计划。新增更新策略、来源、版本状态、后台进度、检查 / 应用 / 恢复与更新记录；未保存配置不能操作，过期管理员状态清理敏感内容。Fingerpoint 不提供检测网站 Key 输入。 |
| `src/model-config.js`、`src/config.js`、`src/model-store.js` | 增加第三渠道、取样约束、可选更新设置和分组模型覆盖；旧两渠道配置自动补入关闭的 Fingerpoint，不强制重填原设置。任务、历史、归档及清理继续分渠道；配置和加密 Key 使用原 SQLite / 数据卷。 |
| `src/model-detection.js`、`src/model-results.js` | 接入官方 SDK Worker 和专用 Key，先取得可用参考数据再请求目标。逐样本 / 逐轮持久化进度和脱敏结果，最大响应 2 MiB，运行总限 1,800 秒；独立候选状态不进入降智率。停用 / 改配置取消执行；中断或重启不重发模型请求，已完成样本保留。 |
| `src/fingerpoint-worker.js`、`src/fingerpoint-runner.js`（新增） | 官方 `lmfpd-sdk` 负责挑战、请求、解析和评分，支持 Responses / Chat Completions / Messages，多轮分别检测。Worker 内存限制、总取消及退出清理，不增加浏览器或截图服务；修复取消与 Worker 退出竞态的错误分类。 |
| `src/fingerpoint-http.js`（新增） | 参考下载限流量、校验公网 HTTPS、不跟随重定向；模型传输限定为 SDK 生成的唯一 POST 端点，每次固定已验证公网 DNS，拒绝重定向和超大流式响应，完成 / 异常关闭连接。参考服务不接收模型 Key。 |
| `src/fingerpoint-fixture.js`（新增） | 隔离演示与页面验收共用三轮样本及候选数据，明确模拟数据标记，不调用真实模型或参考下载服务。 |
| `src/fingerpoint-data.js`（新增） | 固定官方 / 镜像来源，支持 1–168 小时自动检查、自动应用或手动应用、检查 / 安装 / 恢复和最多 30 条历史。校验 manifest / 路径 / 大小 / SHA-256 / 解压 / SDK 绑定，坏包尝试备用来源，旧数据源不能自动降级，失败保留可用版本。不可变 hash 目录和版本租约保证在途 / 历史不变，清理无引用版本和遗留临时目录；当前版在更新期间可立即取得，首次等待可取消。SDK 只提示版本，不安装远程代码。 |
| `src/server.js`、`src/model-routes.js` | 管理设置同事务保存；新增仅实时管理员访问的数据状态与操作 API，写操作要求 CSRF。操作立即 202、GET 续看进度，避免长下载占用反代请求；普通用户仍只能按可见且已启用分组 / 渠道读取结果，无配置、Key 或目标 URL。演示模式禁止真实数据下载。 |
| `package.json`、`package-lock.json`、`Dockerfile` | 固定官方 MIT SDK `lmfpd-sdk@0.2.0`，运行时最低 Node 22.15，Docker 两阶段使用 Node 22；不升级无关依赖，不新增 `.env` 变量、服务或容器。 |
| `tests/fingerpoint-data.test.js`、`tests/fingerpoint-model.test.js`（新增） | 18 项专项覆盖参考包校验 / 来源回退 / 原子切换 / 重开与恢复 / 版本租约 / 保留 / 自动策略 / 取消 / 首次安装竞态、SDK 协议与 Worker、三渠道及仅 Fingerpoint、分组 Key / 模型、定时 / 部分结果 / 中断不重放、角色 / CSRF / 分组授权与后台操作。均使用隔离数据和模拟传输，不收费。 |
| `scripts/model-preview.cjs`、`scripts/model-browser-check.cjs` | 正式页面三渠道隔离预览与 Chrome 验收，原有降智 / 两渠道交互继续验证；新增候选、轮次、空分析、更新策略与拦截响应的后台检查 / 应用 / 恢复 / 记录，验证手机、深色、越权拒绝及零真实调用。 |
| `scripts/fingerprint-demo.cjs`、`scripts/fingerprint-demo-check.cjs`、`scripts/fingerprint-demo/README.md` | 原 Demo 启动与验收命令保留，改为复用正式页面与隔离预览；移除原型的四份动态叠加脚本 / 样式，不把模拟后端接入生产。19896 地址继续可用，检测结果是模拟数据，真实更新在演示中禁用。 |
| `degradation-detector/README.md`、`CUSTOMIZATIONS.md` | 同步三渠道配置、Key 和费用边界、样本 / 排名含义、参考数据与 SDK 更新边界、限额 / 保留 / 安全、运行时及验证步骤。 |

验证：降智检测完整 **146 项测试**、55 个 JavaScript 文件语法检查及范围内 diff --check 通过。正式页面 Chrome + Playwright 验收覆盖 1440px、390px / 320px 和深色模式、全部三渠道、后台更新操作反馈、原降智预览 / 源码 / 历史、角色与分组边界；无页面异常、整页横向溢出或真实外网 / 付费调用，截图在系统临时 `sub2api-model-browser-xVtcIb` 等目录。另实际从官方获取 2026-11-03 版本参考数据（66 个模型），校验解压 hash 与 SDK 加载 / 分析成功；用该真实参考库和三协议模拟 SSE 响应验证官方 SDK 取得各 3 个有效样本、66 个候选，9 次传输均为模拟，不请求真实模型。真实检测质量及目标 API 兼容性仍需管理员配置专用 Key 后按实际回包核对，不把演示候选当鉴定结果。

只重启本任务已核对命令行的 loopback 预览，继续使用 `http://127.0.0.1:19896/results?demo=readonly#model` 与 `/admin/config?demo=1`；临时 SQLite 与实际数据隔离。当前机器 Docker Linux 引擎未运行，未构建或验收 Linux 镜像，不启动 Docker Desktop、不部署服务器。生产升级应使用后续发布的服务镜像并持久挂载原数据卷，SDK 后续程序逻辑升级仍须重新发布镜像。

## 2026-11-08：按确认文案统一 Fingerpoint Demo 展示

用户确认先前文案方案，并要求去除每个模型检测分组卡片底部的“独立检测记录 · 不计入降智率”。本轮仅调整 Demo 展示，正式接入继续等待确认；保留全部模拟标识、现有渠道能力和数据更新设计，其他任务文件保持。

- `degradation-detector/scripts/fingerprint-demo/results.js`：第三渠道名称统一为 `Fingerpoint`，官网入口提示同步新名称；介绍改为“采用与官网一致的检测逻辑，分析模型回答特征，提供候选模型排名。”，摘要改为“指纹检测 · 版本随记录保存”。
- 同目录 `admin.js`、`renderer.js`：配置、分组模型覆盖、历史渠道选项及详情标题统一名称，配置摘要改为“官方检测逻辑 · SDK 0.2.0 · 无需检测网站 Key”。
- `degradation-detector/scripts/fingerprint-demo.cjs`：模拟结果返回与复用脚本的渠道名称同步，Demo 动态资源将详情时间标签改为“记录时间”，删除模型卡片完整底部说明节点，不保留空白占位；不改正式公共脚本或服务 API。
- `degradation-detector/scripts/fingerprint-demo/README.md`、`CUSTOMIZATIONS.md`：同步已确认文案和原型边界，说明正式同源逻辑须以接入对应检测程序及参考数据版本为前提；当前仍为模拟数据。

验证：51 个 JavaScript 文件语法检查及完整 Demo 浏览器验收通过，原有分组 / 渠道 / 详情 / 数据更新 / 权限流程正常，真实外部和付费调用均为 0。另对运行中的 19896 预览验证两分组 6 个渠道结果、介绍 / 返回名称 / 详情 / 管理历史新文案，以及卡片底部节点已删除；模型展示与配置中无旧名称或相关“本地”描述，无页面异常，320px 页面无整页横向溢出。已复核结果与配置截图，保存在临时 `sub2api-fingerpoint-copy-wl4WAy`，完整验收截图在 `sub2api-fingerprint-demo-JdCdZA`。已核对命令行，仅重启本任务的独立后台 Demo 进程，继续使用原 URL；未新增测试文件、提交、推送或部署正式服务。

## 2026-11-08：Demo 渠道介绍增加官网入口

按用户要求，仅调整既有模型结果 Demo。`degradation-detector/scripts/fingerprint-demo/results.js` 在已启用渠道名称旁增加官网外链图标，分别指向 `https://bazaarlink.ai/`、`https://cctest.ai/`、`https://lm.ikale.io/`；新标签页打开，设置 `noopener noreferrer`、中文悬停提示及无障碍名称，不附加凭据或检测数据。`preview.css` 补充固定尺寸图标入口、悬停和键盘焦点样式，沿用当前主题；同目录 `README.md` 与本台账同步说明。未修改正式功能、依赖或配置，不提交或部署。

验证：对运行中的 Demo 检查三个链接的目标、提示及实际新标签页打开行为，确认新页 opener 为空、来源为空；外站导航在浏览器内拦截为模拟响应，无真实外网请求。1440px、390px / 320px 及深色模式显示正常，无页面异常和整页横向溢出；已复核桌面与手机截图，保存在临时 `sub2api-channel-links-xVHDP1`。修改脚本语法检查通过，未增加生产测试或依赖。

## 2026-11-08：模型结果 Demo 去除筛选并按平台分区

用户要求重新调整 Demo，确认后才开发正式功能。本轮只修改既有隔离原型，沿用已有页面风格和模拟数据，不接入第三渠道正式服务、不请求外部 API、不提交或部署；其他任务的文件和台账保持。

| 文件 | 改动与保留要求 |
| --- | --- |
| `degradation-detector/scripts/fingerprint-demo/results.js` | 模型 Tab 隐藏平台和检测渠道筛选，原位置展示当前用户可见分组启用渠道的简短说明和检测计划；按模型结果自身平台分区，复用降智 Tab 的区标题、分隔线和卡片布局，取消卡片重复平台标签。说明随配置刷新同步，跨平台仍启用的渠道继续显示；保留所有已配置渠道结果、详情和独立历史，不借用降智分组决定模型分组可见性。 |
| `degradation-detector/scripts/fingerprint-demo/preview.css` | 新增无框渠道说明布局，桌面并列、手机纵向；模型与降智结果共用平台分区网格，复用现有颜色变量和深色主题。 |
| `degradation-detector/scripts/fingerprint-demo-check.cjs` | 更新浏览器验收：两类检测独立分区、筛选不可见、6 个渠道结果完整保留、跨平台关闭 / 恢复渠道后说明同步、刷新无重复分区；渠道变更使用各分组不同的模拟专用 Key 满足原安全确认。保留全部原型管理、数据更新、详情、权限检查，增加模型列表手机 / 深色截图。 |
| `degradation-detector/scripts/fingerprint-demo/README.md`、`CUSTOMIZATIONS.md` | 同步最新 Demo 布局、验证范围与待确认边界。 |

验证：完整 Demo 浏览器验收通过，原降智作品预览、三个模型渠道详情和管理操作正常；1440px、390px / 320px 与深色模式无整页横向溢出，页面未捕获异常为 0，真实外部 / 付费调用为 0。已复核桌面、手机和深色模型列表截图，保存于本机临时 `sub2api-fingerprint-demo-4Sa4XY`。`npm run check` 检查 51 个 JavaScript 文件。预览仍使用独立后台 loopback 服务 `http://127.0.0.1:19896/results?demo=readonly#model`，静态叠加资源刷新即生效；正式业务源码与生产配置未改。

## 2026-11-08：降智结果分区与第三指纹渠道交互 Demo

用户要求先输出最终 Demo，确认后再实施正式改造。本轮只新增本地隔离交互原型，不把 Fingerpoint SDK、渠道 schema 或更新器接入正式服务，不改 Sub2API、Docker、计费及现有生产页面。不提交、推送或部署；其他任务的文档、Nginx 修改及无关文件保留。

| 文件 | 改动与保留要求 |
| --- | --- |
| `degradation-detector/scripts/model-preview.cjs` | 现有隔离预览额外返回 Express app，供新 Demo 复用；原端口、页面、临时数据、上游禁用和清理语义保持。 |
| `degradation-detector/scripts/fingerprint-demo.cjs`（新增） | 仅 loopback 的 Demo 启动器，复用既有真实页面与临时模拟服务，按请求叠加资源和模拟第三渠道。新增设置保存、分组模型、排队 / 手动、历史及数据检查 / 应用 / 回退接口，仅操作内存及临时库；管理与写请求沿用管理员会话和 CSRF。完整样本、候选、置信度及数据版本均为虚构演示，无 SDK 安装、外网数据下载或模型请求。 |
| `degradation-detector/scripts/fingerprint-demo/results.js`、`preview.css`（新增） | 两段提示移到降智 Tab 原筛选位置，该 Tab 去除可见平台筛选；按平台无框分区，保留原卡片、倍率 / 缓存率、柱状图、历史 / HTML 交互，取消只读分组编号。第三渠道沿用模型结果页，手机渠道导航保证选中项可见，兼容现有深色。 |
| `degradation-detector/scripts/fingerprint-demo/admin.js`（新增） | 沿用配置页增加第三渠道，配置目标模型、协议、推理强度、轮数与取样参数，分组覆盖及仅选第三渠道可保存。独立数据管理提供自动检查间隔 / 应用策略 / 来源、手动检查 / 应用 / 回退和更新记录；明确参考数据可直接更新，程序与挑战生成逻辑仍随 SDK / 镜像升级。 |
| `degradation-detector/scripts/fingerprint-demo/renderer.js`（新增） | 显示完整模拟候选、逐轮样本、挑战 / 原始回答、诊断、SDK / 参考数据版本与 JSON；部分样本不显示置信度，保留库内排名的解释，不计入降智率。更新前后历史保持其执行时数据版本。 |
| `degradation-detector/scripts/fingerprint-demo-check.cjs`、`scripts/fingerprint-demo/README.md`（新增） | 提供 Chrome 验收和原型运行说明。验证布局、现有 HTML / 两渠道交互、管理员保存与分组覆盖、模拟手动取样、仅第三渠道、自动 / 手动策略保存、数据检查 / 应用 / 回退 / 记录、历史版本不覆盖及普通用户管理访问拒绝。截图仅存系统临时目录。 |
| `CUSTOMIZATIONS.md` | 登记本轮 Demo 范围、确认前边界及验证结果，不覆盖其他任务台账。 |

验证：新 Demo 与原模型检测浏览器回归均通过，桌面 1440px、手机 390px / 320px、深色模式无未捕获页面异常或整页横向溢出；已复核平台分区、管理更新、第三渠道、结果详情及手机 / 深色截图。普通用户访问管理页面、新管理脚本、数据设置和更新请求均 403；外部浏览器请求和模拟服务的真实上游调用均为 0。`npm run check` 检查 51 个 JavaScript 文件，降智检测范围 diff --check 通过。新增流程截图在本机临时 `sub2api-fingerprint-demo-JTW6hG`，原回归在 `sub2api-model-browser-bpGmWD`。默认新预览 http://127.0.0.1:19896，结果 `/results?demo=readonly`、模型 `/results?demo=readonly#model`、配置 `/admin/config?demo=1`；数据 / 版本与结论为演示，未运行生产 API、Docker / Linux 验收或实际升级。

## 2026-11-08：修复新主站域名下画布拉取模型的跨域失败

生产主站菜单仍打开 `https://aihub.fo2.us.ci/canvas/`，从 yunhop.cc 进入也不会改变 iframe 的 origin。渠道接口填 yunhop.cc 时，浏览器向 `/v1/models` 发带 Authorization 的跨域预检，原主站 CORS 白名单为空，源站及公网都返回403；真实 Chromium 复现旧画布访问新 API 和反向访问均 Failed to fetch。地址末尾斜杠会被画布规范化，与故障无关。

- `operations-center/integrations/multi-domain/original-files/migrated-services.conf`：增加7个明确 HTTPS 主站 / 画布 origin 的映射，仅在主站 `/v1/`、`/v1beta/` 模型 API 路径接入 CORS，原菜单、登录管理 API 和其他站点不变。
- 同目录 `sub2api-main-proxy.conf`、`canvas-api-cors.conf`：原主站 location / 的代理指令提取复用，API 和 UI 保留原上游、Host、60/1860秒超时、防取消和缓冲设置；仅允许白名单 Origin 的预检，返回明确允许的方法 / Authorization、Content-Type、X-API-Key、X-Goog-Api-Key 头。不启用跨域 Cookie、通配符 Origin 或共享 Key，真实请求继续由主站验证用户 API Key。
- 同目录 `infinite-canvas.conf`：原独立画布模型 API 同样引入 CORS，并显式保留父级原安全 / 不缓存头，防止 Nginx add_header 继承规则导致丢失。未改静态代理、固定模型 Host、浏览器存储或画布源码。
- `operations-center/integrations/multi-domain/install-nginx.py`：候选校验和原子安装纳入两个 snippet，内容已相同的文件跳过写入。`original-files/validation.json`、`changes.diff` 记录新鲜生产基线、精确候选及除 CORS 之外完整业务指令 / 安全头等价结果；同目录 README、`infinite-canvas/README.md` 和部署说明同步本次兼容边界。

只在已授权的多域名兼容范围内修复 Nginx，保留现有 HTTP 回源和8443准备，不改 Cloudflare、应用镜像、容器、生产菜单 / 数据或计费规则。完整候选和生效 nginx -t 均通过、无域名冲突，已平滑重载；私有备份 `/root/sub2api-deploy/backups/yunhop-domain-20261108-140303-355769/` 保存本次实际变化的两份原配置，清单 applied=true，另保存 HTTP 验收和浏览器前后证据。两个新 snippet 已安装，其他散列相同的目标跳过写入。

116项检查全部通过：7个白名单 Origin、4类非法来源、主站 / 独立画布及新域 HTTP80 / TLS8443 和旧新公网 HTTPS，OpenAI / Gemini 预检、缺失 / 错误 Key 仍401、Cookie凭据未授权、登录管理与其他路径仍拒绝跨域、画布原安全 / 不缓存头和12个旧新服务首页。真实 Chromium 验证旧画布→新 API、新画布→旧 API 均从 Failed to fetch 变为可读取401 INVALID_API_KEY，陌生域名仍 Failed to fetch；只使用无效诊断 Key，未获取 / 使用真实用户 Key 或执行收费调用。原上游安全头与画布添加头可能同时存在，按原有最终 no-referrer / nosniff 语义验收，没有为本次改动删除既有上游头。

容器 ID / 启动时间、Nginx master、原配置与证书保护散列均保持；Xray继续443，Eshop2050和Syncthing8384均200，yunhop-services.conf继续不存在。安装工具二次检查返回 already_applied，未重复重载；文档和工具语法 / diff --check通过。未提交 / 推送本轮配置维护。

## 2026-11-08：新域名 525 只读排查与公网恢复

本轮只读复核 DNS、公网 HTTP / HTTPS、源站监听与证书；未再次修改服务器配置、重载服务、更新应用或操作 Cloudflare。失败期间抓取限定 Cloudflare 来源的 TCP / TLS 握手元数据，确认 HTTPS 请求携 yunhop.cc 主机名到达源站443（Xray），HTTP 请求到达80；Nginx80 / 8443 仍正常。用户随后说明先前看错设置，已自行将 yunhop.cc 区域设为自动 SSL/TLS，访问恢复。

重新实测公开 HTTPS：yunhop.cc、aihubpay / monitor / subopc / aihubrank / canvas.yunhop.cc 以及旧主站 aihub.fo2.us.ci 共7入口全部200。仅更新 `operations-center/docs/multi-domain-deployment.md` 和本台账，替代此前“新域公网仍525”的当前状态说明，历史记录保留。没有配置目标端口8443的 Cloudflare 源站规则，不将本次恢复等同于已切换独立8443加密回源；后续仍沿用文档中的明确切换步骤。未提交 / 推送本轮文档或进行付费业务验收。

## 2026-11-07：原文件合并域名并撤下独立入口

用户明确确认在原配置合并域名，Eshop 和 Syncthing 不新增域名，最后删除 yunhop-services.conf。本轮按授权执行服务器 Nginx 配置维护，不更新 Cloudflare、应用镜像、容器或业务数据；既有应用代码推送与镜像发布记录不变。

- `operations-center/integrations/multi-domain/original-files/`：由已审核预览改为最终安装输入，四份原文件仅追加 10 个主机名、9 处 TLS include；migrated-services.conf 末尾接收默认 TLS 拒绝入口。保留全部原业务指令及未改站点，Eshop / Syncthing 域名代理不进入最终文件。
- `operations-center/integrations/multi-domain/install-nginx.py`：安装上述四份原文件及 TLS-only snippet，最后删除独立 yunhop-services.conf，一并删除无用 yunhop-proxy.conf；加入审核候选 / 生产基线散列检查、冲突警告阻断和最终内容校验，沿用私有备份、原子替换、失败回滚和容器 / 排除配置保护。
- 删除集成目录中独立 `yunhop-services.conf`、`yunhop-proxy.conf`；根目录 `yunhop-tls.conf` 同步为 TLS-only，避免旧模板引入额外业务属性。`original-files/README.md`、`changes.diff`、`validation.json` 与 `operations-center/docs/multi-domain-deployment.md` 同步最终范围和未来仅 10 主机名的 Cloudflare 规则。

原始配置以本轮只读下载的新鲜快照为准。安装前逐文件比较完整解析树，明确剔除追加域名 / TLS include / 默认 TLS 入口后，4 份完整原业务结构相同，9 个站点业务指令差异为 0。服务器预演和实际 nginx -t 全部通过、无域名冲突，已平滑重载。实际私有备份 `/root/sub2api-deploy/backups/yunhop-domain-20261107-233235-631714/` 保存原文件、散列、容器状态及 applied=true 清单。

验收 64 项全部通过：10 新主机名分别经 HTTP 80 与可信 CA / SNI 的 TLS 8443，11 个旧 Host 源站和 10 个原公网入口，主站监控 / 画布页面及资源、跳转不暴露 8443、New API OPTIONS /api/setup 返回 403、充值 / 排行 no-store, private 均正常。15 个容器 ID / StartedAt / 配置散列、Nginx master PID1008、Xray PID3934993 的 443 监听与排除配置均不变；Eshop2050 / Syncthing8384 前后均 200，无新域名 server，两个排除主机名 TLS 均默认拒绝。yunhop.cc 公网仍观察到 525，不宣称 Cloudflare 新域业务已成功；源站两种协议通过，当前 Cloudflare 未改。

独立 yunhop-services.conf 与无用 yunhop-proxy.conf 已从生效 Nginx 和服务器操作模板目录删除，删除前副本保留在本次私有备份供回滚，临时验收脚本 / 基线也归档至该备份。根目录 TLS 模板同步，安装工具再次运行返回 already_applied、不重载或重建独立入口；外部客户端连接真实 IP8443，使用官方 CA / yunhop.cc SNI 验证 TLS1.3、HTTP200 成功。本轮不提交 / 推送这些 Nginx 后续维护文件，不新增业务测试、真实付款或付费模型请求；本地工具语法检查、结构比较和 diff --check 通过。

## 2026-11-07：原 Nginx 文件追加域名的待确认候选

用户要求除域名外其余业务属性沿用原站，随后明确选择直接在原配置追加新域名，并要求先输出完整内容、确认后才修改服务器。上一轮属性对齐只生成过本地草稿，未应用到服务器；当前独立新域名入口仍有通用模板差异，不能误报为已经与旧站逐项一致。本轮只读获取最新生产配置，以下新方案全部置于 `operations-center/integrations/multi-domain/preview-original-files/`，不接入安装工具的默认输入，不覆盖或重载生产文件。

- 候选 `migrated-services.conf`、`recharge-center.conf`、`usage-leaderboard.conf`、`infinite-canvas.conf`：仅在 9 个原 server 的 `server_name` 追加 10 个新主机名，并添加此前要求的 TLS 专用 include。保留所有原指令、层级、顺序、日志、超时、缓存、命名 upstream、维护与接口限制，未涉及的原 server 完全保持。新主域直接复用原 `aihub.fo2.us.ci` 的 server，epoint / 直连原值保留。
- 候选 `yunhop-tls.conf`：只保留证书、8443、TLS 协议 / 会话及隐藏源站跳转端口，移除此前统一业务属性和 80 监听覆盖；现有 HTTP 回源保持，证书仅用于 yunhop.cc / *.yunhop.cc。
- 候选 `yunhop-services.conf`：去除上述已经并入原文件的 9 个独立 server，避免重复 server_name / listen；保留 TLS 默认拒绝入口和原来只用 IP + 端口的 Eshop / Syncthing，后两者的既有新增代理参数不变。`yunhop-proxy.conf` 不改。
- 候选目录 `README.md`、`changes.diff`、`validation.json`：提供完整文件映射、精确差异、原文件 SHA256 和结构比对结果；`operations-center/docs/multi-domain-deployment.md` 说明本方案待确认，不把它当作已上线配置。
- 当前层的 `yunhop-services.conf` / `yunhop-tls.conf` 模板恢复至已部署内容（仅保留前一节已授权的阅读格式整理），撤下我自己尚未发布的逐站克隆尝试，避免默认工具误用未批准的新方案；保留其他本地文件。

使用临时开发依赖 NGINX Crossplane 0.5.8 重新解析完整候选，规范化新增域名 / TLS include 后，4 份原文件的完整业务指令树与生产快照相同；9 个站点、2 个附加入口的属性比较全部通过。依赖只在本机临时目录，不进入服务依赖；尚未在服务器运行候选 nginx -t，用户确认后才能备份、校验并应用。本轮没有服务器写入、Nginx 重载、镜像更新、Cloudflare 更改或推送。

## 2026-11-07：yunhop Nginx 配置阅读格式整理

用户要求服务器 `yunhop-services.conf` 参照同目录 `migrated-services.conf` 的格式，便于维护。本轮仅整理 `operations-center/integrations/multi-domain/yunhop-services.conf` 及服务器对应文件：按服务添加分隔线、名称、域名 / 后端端口，展开单行 location / if，统一空行并注明两个公用 snippet 的用途。保留所有原指令、顺序、参数和 include，不改变 80 HTTP / 8443 TLS、Cloudflare、证书、旧域名、应用版本或排除服务；无业务源码或新测试文件。

验证：忽略注释 / 空白但保留引号内参数的词法序列比较，前后 430 个 token 完全一致；候选完整 Nginx 与生产 `nginx -t` 通过，已平滑重载。安装前逐文件散列比较确认唯一内容差异为目标 conf，其他 Nginx 文件保持原内容；容器身份 / 启动时间、Nginx master 和排除配置均不变。原文件备份和清单位于 `/root/sub2api-deploy/backups/yunhop-domain-20261107-222249-430761/`，服务器工具模板已同步。`git diff --check` 通过；本次格式整理未提交 / 推送或触发镜像更新。

## 2026-11-07：新旧域名并存与 yunhop.cc 加密回源准备

用户授权兼容除 3X-UI、订阅管理和 Xray 节点之外的现有服务，并为 yunhop.cc 新增独立证书和 Nginx 8443 加密回源准备。用户随后明确保留当前 Cloudflare HTTP 回源，不修改 Cloudflare，仅将本轮代码推送到 extra main，应用镜像由用户自行更新。保留旧域名、原容器数据、计费合同和 fork 镜像通道，不修改排除服务的配置或资金数据。既有无关工作文件保持。

- `recharge-center/src/public-origins.js`、`operations-center/src/public-origins.js`、`provider-monitor/src/public-origins.js`、`usage-leaderboard/src/public-origins.js`：独立镜像内提供同样的显式浏览器 Origin 列表解析；去重、拒绝通配符、账号、路径、参数和非 HTTP(S) 地址，生产别名仅允许 HTTPS。服务端 API 基址和持久凭据不使用这些别名。
- 上述四个服务的 `src/config.js`：新增可选 `SUB2API_PUBLIC_URLS`，旧单地址继续有效；充值中心另支持 `RECHARGE_CENTER_PUBLIC_URLS`。
- `recharge-center/src/app.js`、`operations-center/src/app.js`、`provider-monitor/src/server.js`、`usage-leaderboard/src/app.js`：嵌入白名单同时包含旧主站及显式新主站；充值请求来源精确匹配合法别名，原认证、CSRF、Cookie 和权限保持。供应商监控的跨域 API 配置继续单独管理。
- `recharge-center/src/qr-service.js`：付款中转二维码接受显式充值域名列表，保留原订单路径、查询参数及凭据校验。
- 四个服务的 `.env.example` 及 `recharge-center/docs/deployment-configuration.md`：说明可选主站别名及充值别名；最小配置模板保持原必填项，旧标准地址、付款链接、内网 API 地址和认证凭据继续有效。
- 四个服务的 `tests/multi-domain.test.js`（新增）：共 13 项回归，覆盖来源解析、旧新 iframe CSP、充值双域 SSO、无 / null / 外域来源拒绝、CSRF 不放宽、host-only Cookie，以及二维码域名与订单路径约束；监控 iframe 别名不扩大跨域 API 授权。
- `infinite-canvas/docs/nginx.conf.example`、`nginx-subpath.conf.example`：画布 CSP 加入新主站，清除登录参数和子路径跳转保留当前 Host。画布业务无需重建，按域隔离的浏览器历史不会自动迁移。
- `operations-center/integrations/multi-domain/yunhop-services.conf`、`yunhop-tls.conf`、`yunhop-proxy.conf`（新增）：12 个明确新主机名同时支持原 80 HTTP 回源和独立 8443 TLS，共用相同路由，HTTP 入口直接代理，避免 Cloudflare HTTP 回源发生整站跳转循环；保留流式请求、WebSocket、主站维护与防取消配置、监控 / 画布子路径；`port_in_redirect off` 及明确的 HTTPS 子路径跳转防止公开跳转暴露源站端口或降级为 HTTP。
- `operations-center/integrations/multi-domain/install-nginx.py`、`operations-center/docs/multi-domain-deployment.md`（新增）：根用户互斥、证书配对 / CA 校验、完整候选 Nginx 校验、私有备份和原子替换 / 失败回滚；记录 DNS、源站端口规则、严格回源和镜像发布 / 回滚步骤，不在脚本或文档中保存私钥。
- `operations-center/integrations/multi-domain/install-app-env.py`（新增）：四份 `.env` 白名单候选 / 备份、完整 Compose 结构比对、保持属主权限的原子写入、并发修改保护和失败回滚；拒绝覆盖已有不同别名，不输出环境秘密，不在环境准备阶段重启容器。

验证：充值中心 160 项、运营中心 376 项、供应商监控 341 项、排行榜 81 项完整测试全部通过，共 958 项。充值 / 运营 / 排行榜 `npm run check`、监控变更文件 `node --check` 和 `git diff --check` 通过。本轮无前端视觉改动，没有真实付款、付费模型请求或资金写入。

北京时间 11-07 已安装用户在 Cloudflare 创建的 Origin 证书，SAN 为 yunhop.cc / *.yunhop.cc，有效至 2041-11-03；核对配对、官方 Origin RSA CA 签名和主机名。私钥仅位于服务器 `/etc/nginx/ssl/yunhop.cc/origin.key`（目录 0700，文件 0600），此前生成的无用私钥和 CSR 已删除。Nginx 安装成功，原始配置备份 `/root/sub2api-deploy/backups/yunhop-domain-20261107-203355-411132/before/`，最终禁止跳转暴露端口的配置备份 `/root/sub2api-deploy/backups/yunhop-domain-20261107-203549-931904/`。12 个新 Host 及主站画布 / 监控子路径的实际 SNI + CA 验证、普通 HTTPS 跳转均通过，旧主站 / 画布 / 运营 / 充值检查 200。15 个容器身份 / 启动时间、Nginx master、Xray 443、排除服务配置与证书散列均未改变。

环境工具已在真实生产 Compose 上预演，通过后仅追加四份 `.env` 的主站别名及充值专用别名，前后完整结构比较符合预期，文件仍为 root / 0600，15 个容器均未重启。候选备份 `/root/sub2api-deploy/backups/yunhop-app-env-20261107-204456-438825/`；实际安装和原配置备份 `/root/sub2api-deploy/backups/yunhop-app-env-20261107-204600-493551/`。别名只随新容器启动生效，旧进程尚不支持新增变量。

用户已授权本轮相关代码提交 / 推送，仍沿用现有 Actions / GHCR 发布，不修改发行工作流；四个生产应用镜像由用户自行更新，本轮不 pull 或重建容器。Cloudflare 配置和当前回源方式保持，部署说明将 8443 源站规则和 Full (strict) 明确为未来操作；新域名当前尚未完成边缘业务验收，源站 TLS 成功不能冒充边缘切换完成。主站菜单保留原绝对地址。新域名 HTTP 回源兼容修正、现有入口与双协议源站验证结果在本节追加。

按用户最终回源安排，修正先前只做 HTTPS 跳转的新域名 80 入口，使 80 和 8443 共享同一 Nginx server 及业务规则；`/monitor` 跳转显式保持浏览器 HTTPS 地址。完整候选与生产 `nginx -t` 均通过，平滑重载，备份 `/root/sub2api-deploy/backups/yunhop-domain-20261107-220441-826433/`。34 项真实源站 HTTP / TLS 检查全部通过，覆盖 12 主机名、监控 / 画布子路径及无端口泄漏的重定向。现有 10 个公网入口全部 200；15 个容器身份 / 启动时间、Nginx master、排除服务配置散列均不变。yunhop.cc 公网当时仍为 Cloudflare 525，Cloudflare 未调整，不将它作为已完成验收的新业务入口；新应用由用户待镜像发布成功后自行更新。部署文档补充限定四服务的拉取、完整 revision 核对及更新命令。

## 2026-11-07：结果页仅显示已配置分组的检测类型

用户要求降智检测或模型检测未配置任何分组时隐藏对应结果页签。本轮仅调整降智检测服务及本台账；以主站当前授权分组与管理员已启用的对应检测分组交集为准，不以历史条数或筛选结果判断。用户验收后明确授权提交 GitHub，本次据此提交并推送；保留其他模块和无关本地文件，不部署服务器。

| 文件 | 改动与后续保留要求 |
| --- | --- |
| `degradation-detector/src/model-store.js`、`src/model-routes.js` | 提取模型检测可见分组交集筛选，结果与页签可用性复用同一权限口径，包含分组 ID 和平台匹配；原管理员与只读 API 权限保持。 |
| `degradation-detector/src/server.js` | 原 `/api/results` 在同一次主站分组查询中返回降智 / 模型页签可用布尔值，不新增全量模型结果请求，不泄漏其他用户分组、配置或凭据。 |
| `degradation-detector/public/index.html`、`public/app.js`、`public/model-results.js` | 初始隐藏页签，成功读取后仅显示有可见启用分组的类型，保留有效选中；当前类型不可用及无效 `#model` 自动切换，两类皆空显示统一空状态并保留刷新。配置变更关闭已不可查看类型的详情，键盘跳过隐藏页签；空历史、筛选为空和请求失败不会冒充未配置。 |
| `degradation-detector/tests/model-server.test.js`、`scripts/model-browser-check.cjs` | 扩展既有回归，覆盖两类 / 单类 / 无配置、已启用但无历史、保留历史但停用、其他用户分组与撤权、深链接回退、刷新恢复、筛选为空、请求失败、键盘及详情关闭。浏览器仅操作隔离预览临时 SQLite，不连接真实上游。 |
| `degradation-detector/README.md`、`CUSTOMIZATIONS.md` | 补充结果页签的分组 / 权限 / 空状态及自动切换规则，登记本轮改动与验证。 |

验证：完整 128 项测试通过，`npm run check` 检查 46 个 JavaScript 文件，`git diff --check` 通过。真实本地服务 + Chrome / Playwright 原配置、检测、历史及只读边界回归和新增页签场景通过，已有桌面 / 390px / 320px / 深色流程无整页溢出或未捕获页面异常；新增仅模型及两类皆空截图已复核，材料位于本机临时 `sub2api-model-browser-sG4eBO`。浏览器外部请求与真实检测消费均为 0；未执行生产 API、Docker / Linux CI 或服务器更新。

## 2026-11-07：降智检测增加独立模型身份检测

用户确认沿用现有管理员设置页和最终双页签结果 Demo，要求正式实现。本轮只修改 `degradation-detector` 及本台账，不修改 Sub2API 主站、计费契约或其他服务。降智检测与模型检测配置在同一管理页，专用凭据、计划、任务、历史和结论独立；普通结果页保持只读。实现与验证完成后，用户明确授权提交 GitHub，本次据此提交并推送；不部署、不使用真实 Key 或付费检测验证，保留无关未跟踪文件。

| 文件 | 改动与后续保留要求 |
| --- | --- |
| `degradation-detector/src/model-config.js`（新增）、`src/config.js` | 独立平台 / 渠道 / 分组模型覆盖与计划 schema，默认关闭，支持 Bazaarlink Probe、CCTest 多选，GPT / Claude 对应协议；总超时 30–1800 秒、每日多时间 / 间隔。公网 HTTPS 标准端口校验、严格字段白名单，无新增必填 env，兼容旧降智配置请求。 |
| `degradation-detector/src/model-store.js`（新增） | 原 SQLite 增量增加独立模型设置、平台、分组、任务、归档、限流与提交计数表。保存加密 Key 快照，分组 + 渠道活动唯一，已知远程任务重启只续查，未知已提交结果不重发、未提交队列可恢复。历史按组 / 渠道分页与批量 / 全清，保护在途；维护每轮最多 20 个组合、每组最多 200 条归档 / 200 份响应清理并让出请求，至少保护最近 60 条。清历史不能绕过 30 次 / 小时提交上限。 |
| `degradation-detector/src/model-detection.js`（新增） | 独立串行队列和自动计划，手动不推迟自动。检测网站持异步任务，提交一次、轮询 GET 最多连续重连 5 次，整体期限包含 DNS / 退避 / 响应体；限制 2 MiB，校验返回格式 / 任务 ID。使用单独模型检测 Key 和网站 Key，不借用登录 Token；地址 / 渠道目的地改变须重填目标 Key，网站地址改变不复用原网站 Key。保留网站原结论及全部返回项，不混入降智率；demoMode 仅模拟。 |
| `degradation-detector/src/model-results.js`、`src/model-routes.js`（新增） | 普通查询实时分组交集授权；管理员资源 / 配置 / 检测 / 批量 / 清理接口沿用实时角色、CSRF 和限流。完整脱敏响应保留 0、null、警告、未知字段和全部数组项；隐藏 Key、认证头、Cookie、用户 IP / 邮箱、目标地址、远程任务 ID 与报告定位信息，不返回加密配置。 |
| `degradation-detector/src/server.js`、`src/scheduler.js`、`src/maintenance.js` | 集成模型服务生命周期、独立配置安全返回、与原降智保存同事务、受保护管理员资源及内容哈希版本，维护 / 空闲回收考虑模型任务。原降智路由和作品沙箱保持。 |
| `degradation-detector/src/review-http.js` | 公用 HTTPS 连接器可选响应体限额 / 精确秘密脱敏，未指定时保留原视觉审核 256 KiB 边界；429 安全读取 Retry-After，无任务幂等 Key 时不发送对应头，模型调用仍禁止重定向和内网 DNS。 |
| `degradation-detector/admin/model-config.js`、`admin/model-config.css`（新增）、`admin/app.js`、`admin/index.html` | 原配置编辑器下增加模型平台设置，分组下独立启用 / Key / 两渠道模型覆盖，独立自动计划和手动 / 平台批量检测。模型历史支持完整详情、在途自动刷新、最多 100 条选择、全选状态、批量删除和按渠道清空；原降智独立配置、复核、清理保留。 |
| `degradation-detector/public/model-result-renderer.js`、`public/model-results.js`、`public/model-results.css`（新增）、`public/app.js`、`public/index.html` | 原结果页增加降智 / 模型两个页签；原降智柱状图、折叠证据、HTML / 源码交互保留。模型展示全部已选渠道、逐渠道历史、Bazaarlink 每项 / 身份 / 警告 / 诊断、CCTest 全 scores / 性能 / 全轮 Token 审计及完整脱敏 JSON，空值不假 0、网站总分不重算。区分本地查询失败与网站最后状态，错误不冒充匹配；响应文本全部转义，支持手机和深色。 |
| `degradation-detector/tests/model-detection.test.js`、`tests/model-server.test.js`（新增） | 模拟两网站提交 / 轮询，覆盖双渠道协议、仅专用 Key、加密脱敏、全部项 / 0 / null / 未知字段、重复排队、5 次 GET 重连 / POST 不重发、重启恢复、ID 不一致 / 过期 / 超时 / 格式错误、独立计划、限流计数 / 分批维护 / 跨组渠道与在途保护。HTTP 验证真实会话、普通 / 匿名 / 撤角色 / CSRF / 分组撤权、配置原子性 / 旧客户端及管理员资源隔离。 |
| `degradation-detector/scripts/check.cjs`、`scripts/model-preview.cjs`、`scripts/model-browser-check.cjs`（新增）、`package.json` | 新增语法检查及真实服务隔离模拟预览 / Chrome 回归入口。预览使用临时 SQLite / 假 Key，禁用上游请求，不连接生产；检查配置持久化、独立计划与分组覆盖、手动 / 批量检测、全部项与 Token 轮次、删除、原降智预览 / 源码、普通用户隔离及桌面 / 手机 / 深色布局。截图仅存系统临时目录，不添加浏览器生产依赖。 |
| `degradation-detector/README.md`、`CUSTOMIZATIONS.md` | 记录两类 Key、目标公网地址、协议、独立计划 / 结果 / 授权 / 费用 / 保留、外部网站结论边界和本地模拟方法；入口仍为 `/admin/config` 与 `/results`。 |

验证：降智检测完整 128 项测试通过；最终 IP / 任务定位信息脱敏与 Key 故障反馈收尾后，新增 11 项模型 / HTTP 回归再次通过。`npm run check` 检查 46 个 JavaScript 文件，`git diff --check` 通过。真实服务 + Chrome / Playwright 验证每日三时间点与间隔持久化、分组模型覆盖、Key 不回显、原降智有效题目不变、手动 / 平台双渠道检测、8 条 Probe 项 / 11 个 CCTest 分项 / 6 轮审计全部展示、0 / null / 未知字段 / 转义、批量及整渠道清空、原 HTML 预览 / 源码和证据默认折叠、普通用户四类管理访问均 403。1440px / 390px / 320px 与深色布局通过，无未捕获页面异常或整页溢出；已复核桌面、手机和深色截图，最终截图在本机临时 `sub2api-model-browser-UJvMIX`。浏览器和服务的真实上游调用均为 0；未运行 Docker / Linux CI、两网站生产 API 或真实付费检测，不以模拟通过代替网站协议 / 额度可用性验收。独立预览默认 http://127.0.0.1:19895，只使用临时数据，配置入口 `/admin/config?demo=1`、只读入口 `/results?demo=readonly#model`；正式服务仍需管理员配置并保存专用 Key 后使用。

推送前 fetch 确认本地 main 与 origin/main 一致。本次仅提交上述模型检测功能、文档、测试和本节台账；沿用现有 GitHub 测试及 GHCR 镜像发布流程，构建 / 镜像是否发布须以本次完整提交 SHA 对应的 Actions 为准。提交和推送不代表服务器已更新；本轮不部署服务器，其他工程文件继续保留本地。

## 2026-11-06：充值中心管理员大额充值 Bark 提醒

用户要求在只有管理员可见的到账审核页面配置单笔大额充值提醒，固定使用 iOS Bark，参考供应商监控通知实现。本轮仅修改充值中心；实现和凭据独立，不调用或修改供应商监控、运营中心及其通知通道，不改变对账规则、主站余额或兑换记录契约。部署仍未执行；本次 GitHub 提交和推送由用户在验收后明确授权。既有无关工作继续保留。

| 文件 | 改动与保留要求 |
| --- | --- |
| `recharge-center/src/large-recharge-alert-service.js`（新增） | 实现默认关闭的开关、精确分值阈值、Bark Device Key AES-256-GCM 加密设置、掩码返回、保留 / 清除 / 更新 Key 和审计；固定官方 HTTPS 地址、时效性级别和分组，禁止自定义目标及凭据复用。完成订单严格大于阈值才唯一入队，后台租约领取、重启恢复、最多三次有限退避；发送期限覆盖响应体，64 KiB 上限，校验 HTTP / JSON 成功，不保存上游原始错误。正文完整下单邮箱只取加密订单快照并校验格式、长度及控制字符；失败不影响已完成充值。 |
| `recharge-center/src/db.js` | 版本 12 增量创建 `large_recharge_alerts` 持久队列表和索引；按订单唯一，保留原订单、兑换与审计数据。设置复用本服务现有 metadata 表并独立加密，无额外数据库或数据卷。 |
| `recharge-center/src/order-service.js`、`src/server.js` | 在既有兑换结果核验通过后的订单完成事务内入队；注入独立通知服务及后台生命周期，关闭时取消请求。排队异常记录安全审计码，不把提醒失败变为入账失败，不增加充值网络等待或再次发额度。 |
| `recharge-center/src/app.js` | 新增管理员配置 GET / PUT 和测试 POST；沿用认证、本站 Origin、CSRF 和更新限流，测试每来源 IP 15 分钟最多 5 次；严格字段白名单，普通用户和官方模式不可用，公共配置不暴露 Key。 |
| `recharge-center/public/index.html`、`public/app.js`、`public/styles.css` | 审核页增加未套卡片的提醒设置区域，提供开关、金额、密码型 Key、清除、保存、测试与最近投递状态。沿用现有颜色、图标、按钮、深色及响应式约定；自动订单轮询不覆盖未保存输入，离开会话清除 Key，过期异步响应不写入新会话。 |
| `recharge-center/tests/large-recharge-alert.test.js`、`tests/large-recharge-alert-http.test.js`（新增） | 覆盖阈值上下界与等值、完成入账口径、自动账务收入 / 支出隔离、未核验结果、配置损坏、加密及脱敏、文本注入、并发去重、重启恢复、有限重试、响应限额 / 超时，以及管理员、来源、CSRF、字段白名单和测试限流。 |
| `recharge-center/tests/database.test.js` | 更新版本及表断言；旧库迁移夹具删除新增队列表，核验升级确实重新建表且历史金额不变。 |
| `recharge-center/scripts/large-recharge-preview.cjs`、`scripts/large-recharge-browser-check.cjs`（新增） | 临时账本、模拟主站与 Bark 的 loopback 本地预览；Playwright 验证桌面、手机、窄屏和深色的保存、测试、重载持久化、无密钥回显、未保存修改保留、错误反馈、清除 / 退出、普通用户隔离及布局，截图留在系统临时目录。不会连接生产、发送真实推送或暴露实际密钥。 |
| `recharge-center/package.json` | `check` 纳入新通知模块和两个预览 / 浏览器脚本语法检查，不增加生产依赖。 |
| `recharge-center/README.md`、`docs/deployment-configuration.md`、`docs/security.md`、`docs/large-recharge-bark-guide.md`（新增） | 记录页面配置、iPhone Key 取得及各项含义、单笔实付严格大于口径、仅个人码模式、持久化与升级、故障排查、隐私及外部推送可能重复的边界；无新增必填 env，不替代原异常邮件通道。 |
| `CUSTOMIZATIONS.md` | 登记本轮实现范围、验证及未部署边界，保留既有记录。 |

验证于 11-07 完成：充值中心完整 156 项测试通过；加强旧库迁移夹具后定向 3 项、修复保存时会话过期的按钮复位后前端 6 项通过，`npm run check` 和 `git diff --check` 通过。Playwright 1440px、390px、320px 和系统深色四组页面流程通过，另验证保存时会话过期会清除未保存 Key、重新登录后按钮恢复；无未捕获页面异常或整页横向溢出。已复核桌面、窄屏及深色截图，材料位于本机临时 `sub2api-large-recharge-qa`。隔离预览为 http://127.0.0.1:19894/preview，临时账本和模拟主站 / Bark；默认模拟管理员，切换“到账审核”查看配置。没有运行 Docker / Linux CI、发送真实推送、实际付款、生产访问或部署。网络超时 / 重启在 Bark 接受后发生时可能出现重复通知，但通知不会再次触发充值。

## 2026-11-06：每日明细供应商消费手动刷新

用户要求在成本分析“每日明细 → 详情”的供应商账号消费列表最右侧增加刷新按钮，能够只重新读取所选供应商在该日的实际消费。本轮仅修改现有运营中心与供应商监控的读取 / 归档能力，不直接扣余额、不改主站计费记录、不增加配置或数据库迁移，不部署或提交 GitHub。

| 文件 | 改动与保留要求 |
| --- | --- |
| `provider-monitor/src/services/gross-profit-service.js`、`src/services/daily-cost-service.js` | 每日消费读取器支持 `connectionId` 供应商范围过滤，仍只读取启用定时检查的账号、使用上游每日汇总并保留原认证、币种、缓存及超时契约；定向请求不会混入其他供应商或旧 Key 明细。 |
| `operations-center/src/services/cost-analysis-service.js` | 增加单供应商单日消费读取，核验来源、范围、日期、时区、币种和供应商身份，异常或缺失仍返回不可用，不把失败当零。 |
| `operations-center/src/daily-profit-store.js`、`src/services/daily-profit-service.js` | 增加历史日报的手动原子快照更新。历史日期只替换目标供应商并重算该日汇总，其他供应商和主站消费保持原值；今日只更新实时结果，不提前写成历史归档；后台任务占用时拒绝覆盖；定向刷新不完整时保留最后完整归档并单独排队重试。 |
| `operations-center/src/app.js` | 增加管理员认证和 CSRF 保护的 `POST /api/cost-analysis/daily-profit/provider-refresh`，请求为 `{ date, providerId }`，校验日期、未来日期和供应商 ID。 |
| `operations-center/public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/index.html` | 详情抽屉供应商账号列表增加最右侧刷新图标按钮，点击时禁用并旋转显示 loading，成功后重新读取日报并保持详情抽屉及当前日期；更新静态资源版本和按钮样式，保留移动端表格滚动与无障碍标题。 |
| `operations-center/tests/daily-profit.test.js`、`provider-monitor/tests/daily-cost.test.js` | 覆盖供应商范围过滤、历史目标供应商原子替换、后台归档不覆盖手动结果、不完整定向刷新保留最后完整归档、今日实时刷新、管理员 / CSRF 接口、停用供应商和异常响应。 |
| `operations-center/scripts/accounting-browser-check.cjs` | 四视口实际打开历史日期详情，拦截并核对定向刷新 POST 参数，验证按钮禁用 / loading、刷新后抽屉仍打开且详情保持可见，并保留现金收支、图表、分页和布局回归。 |

验证：运营中心完整 373 项测试、供应商监控完整 338 项测试全部通过；`npm run precheck`、`npm run check`、`git diff --check` 通过。Playwright 1440px、390px、320px 和系统深色四组页面流程通过，供应商刷新请求、响应和详情状态均已验证，无未捕获页面异常或整页横向溢出。使用本地 PGlite / SQLite 和模拟上游，不代表生产金额；没有运行 Docker / Linux CI、连接生产、部署或推送 GitHub。

## 2026-11-03：主站同域 Canvas 子目录

用户明确要求服务器增加 `https://aihub.fo2.us.ci/canvas`，使画布入口与主站同域。本轮保留独立域名、原服务和另一个对话已经发布的画布浅色主题 / 顶部简化，不复用曾撤销的外观改动。

画布 fork 在其最新 `2b207f1` 基础上增加子目录能力：Vite 相对资源、可由 Nginx 定位替换的 HTML base、React Router basename，以及 logo / 本地插件的前缀解析；子目录首页直接展示画布库，独立根域名首页不变。源码、CHANGELOG、待验收清单及部署说明记录在该 fork 的 CUSTOMIZATIONS。模型地址和个人 Key 不随 UI 路由改写。

Extra 新增 `infinite-canvas/docs/nginx-subpath.conf.example`：仅在既有 aihub server 引入 `/canvas` 和 `/canvas/`，去前缀后反代原 9877 容器，仅对 HTML base 做替换，不改写主站根 assets、API、monitor 或其他路由。画布路径关闭访问日志、清理主站自动附加的登录参数，并移除传给画布容器的 Cookie / Authorization；frame-ancestors 允许同源及原有受信主站别名 `aihubdirect.fo2.us.ci`、`epoint2api.fjmooo.cn`。根 Compose 和统一拉取方式保持既有配置。模块 README 记录同域入口、主站 API Base URL、独立域名数据需导出导入，以及回滚方法。

部署前将原 Nginx 站点、根 Compose / env、镜像 ID 和 15 个容器身份备份到 `/root/sub2api-deploy/backups/canvas-subpath-20261103`，目录 0700、文件 0600。生产只在 `/etc/nginx/conf.d/migrated-services.conf` 的 aihub server 增加一条片段 include，片段为 `/etc/nginx/snippets/infinite-canvas-main.conf`；原独立域名配置不变。Nginx 重载完成后需等待新 worker 接管再验证，首次即时探测命中旧页面时脚本自动恢复原配置，补充有界等待后检查通过。

主站原生管理员 API 仅更新既有菜单 `83171c9fee9a4214` 的 URL 为 `https://aihub.fo2.us.ci/canvas/`；原 9 个其他菜单、该菜单的其他字段和全部其他返回设置前后相同，公共设置接口也已确认新地址。既有账务服务内凭据只在原容器进程内使用，原设置保存在受保护备份中，没有写入画布或仓库。

画布首次子目录构建 `b3e2bd7` 的 Actions `41572545400` 成功；后续修复 Agent 连接片段清理时的重复前缀，`e36a126` 的 Actions `41573555093` 也成功。已用独立 Playwright Chrome 在 1440×900 / 390×844 验证入口补斜杠、相对资源、创建文本节点、项目深链接刷新保存、配置页、本地插件清单及同域 `/v1/models` JSON 401，无脚本异常或画布路径资源错误。主站 CSP 下的 iframe 能读取父页面 origin，确认不再跨域；模拟主站登录参数被清理，原独立域名也能创建项目。验收脚本和截图位于本机 `sub2api-canvas-subpath-20261103`；未调用收费模型。

最终验收：生产运行 `e36a126ee44c513ab1866d0d2f51fd78a3d42e9c` 且 healthy；Agent 引导片段清理保留挂载前缀，同域 GET `/v1/models` 和 POST `/v1/responses` 均能读取 JSON 401，没有 CORS 错误或收费模型调用。主站 6 项根 assets 正常，原 14 个其他容器 ID、既有 Compose / env 与其他站点配置不变，根目录 `docker compose pull` 仍包含画布。最终片段经 `nginx -t` 和平滑重载，公网返回 200、正确 HTML base 及受信 frame-ancestors。片段示例与模块 README 同步至生产模块目录，源码配置与本节台账一并提交至 Extra main，保留独立备份和验收材料。

## 2026-11-04：成本分析历史读库、今日实时与端到端超时修复

用户在生产只读排查后要求按“历史存库、今日实时”改造并修复超时。本轮在既有运营中心及供应商监控实现；不重建数据卷，不修改主站余额或计费记录，不连接生产执行补算、不提交 / 推送或部署。本地保留生产诊断证据、原有独立维护记录及其他无关文件。

| 文件 | 改动与保留要求 |
| --- | --- |
| `operations-center/src/daily-profit-store.js` | 在原 daily-profit.sqlite 非破坏性增加 daily_profit_attempts；完整快照与最近尝试独立保存。失败 / 不完整重算保留最后完整金额及 computedAt，事务性保存失败状态和退避排期；成功后按原作用域 / 日期唯一替换，租约和 generation 防重保留。旧库无需手工迁移。 |
| `operations-center/src/services/daily-profit-service.js` | 普通查询 / 刷新只读完整历史，缺失及旧失败快照自动入队，01:00 归档和漏跑补排保留；维护重算使用显式 recalculate=1，旧 accounting 刷新兼容。live=0 只读历史和今日内存快照，正常请求合并今日实时计算；短轮询缓存最多 60 秒，不因轮询延长。单日期限覆盖读取器创建和计算，超时取消、让出工作器并退避；迟到结果及数据源变更不可写入旧归档。按日返回 notices / lastAttempt / archiveStatus / nextAttemptAt。 |
| `operations-center/src/provider-monitor-client.js`、`src/services/cost-analysis-service.js` | 监控请求的 headers / body 共用强制期限，兼容不响应 abort 的底层请求；每日读取器、SSO 创建和日查询传递取消信号。保留既有认证和错误脱敏，供应商失败原因按日期归属，不把今日故障混入历史详情。 |
| `operations-center/public/cost-accounting-ui.js`、`public/index.html` | 先读取 live=0 展示历史，再独立更新今天，页头天数与当前展示同步；旧响应 / 离页隔离，历史补算仍按原节奏轮询、今日每分钟刷新。打开中的单日详情跟随实时结果更新，仅展示该日来源和最近尝试，保留完整归档时说明最近更新失败。更新静态资源版本，原现金收支逻辑保持。 |
| `provider-monitor/src/http/request-budget.js`（新增）、`src/http/client.js` | 可取消的统一请求期限，覆盖 DNS、所有重试与退避、重定向、响应体及 SSE 回调；不等待 dispatcher.close，按请求销毁连接并异步收尾。忽略 abort 的调用也会按时返回，晚到操作不继续发请求或回调。共享报告信号支持多供应商，所有监听器和计时器正常移除。 |
| `provider-monitor/src/services/daily-cost-service.js` | 整份日汇总 8.5 秒、单供应商执行 5 秒的强制预算；供应商串行锁、凭据协调、并发排队同受整体期限限制。可取消排队票据，超时释放逻辑占用，不让单家永久堵住后续请求；保存缓存 / 凭据前检查期限和配置，保留单飞、认证冷却、启用筛选、账号日汇总及折算契约。 |
| `operations-center/tests/daily-profit.test.js`、`tests/provider-monitor-client.test.js` | 历史与挂起的今日读取隔离、旧失败自动续算、刷新不重算、保留完整快照及重启后诊断、超时让出 worker、迟到响应隔离、会话创建期限、持续短轮询过期、数据源切换和监控 headers / body / 主动取消恢复。 |
| `provider-monitor/tests/daily-cost.test.js`、`tests/http-timeouts.test.js`（新增） | 永不返回的上游、卡住的供应商锁 / 凭据协调、队列耗尽 / 释放、单家隔离、冷却后恢复、超时后的旧结果 / 轮换凭据不可覆盖；真实 HTTP 测试覆盖不返回 headers、半段 body、重定向到挂起端点、30 秒 Retry-After 和下一次正常请求，另覆盖 DNS 及无界清理。 |
| `operations-center/scripts/accounting-browser-check.cjs` | 四视口实际页面流程；拦截今日实时请求但放行历史读库，证明历史列表 / 详情可用、今日失败不污染归档和日级提示、普通刷新不发历史上游请求。调整实时结果等待条件，避开动态日期与固定 09-30 示例账碰撞，失败时保存截图和状态。保留现金 CRUD、用户分页、累计过滤、图表像素及布局检查。 |
| `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis.md`、`docs/cost-analysis-automatic-plan.md`、`docs/metrics.md`、`provider-monitor/README.md` | 同步现行归档 / 实时 / 刷新口径、自动恢复、最后完整结果保留、端到端期限、维护参数和升级说明；这次需要两个服务配套更新，无新增必填配置或依赖。 |
| `CUSTOMIZATIONS.md` | 登记本轮改造、实际验证及未部署边界；其他已有记录保留。 |

验证：完整运营中心 370 项、供应商监控 337 项测试通过；持续轮询缓存的最后修复另跑相关日报 / 消费 / 监控客户端 42 项全部通过，页头状态同步后另跑前端 / 布局 20 项通过。npm run check、供应商新增及修改 JS 语法检查、diff --check 通过。Playwright 1440px、390px、320px、系统深色四组流程通过，无未捕获页面异常或整页横向溢出；已复核桌面、手机及“今日失败但历史正常”截图，使用真实本地 SQLite、PGlite 和模拟上游，不代表生产金额。材料位于本机临时 sub2api-profit-timeout-qa。浏览器检查的前两次发现并修正测试中的 09-30 日期碰撞及子页可见性 / 拦截清理等待，未因此修改现金业务逻辑。

隔离预览为 http://127.0.0.1:19888/preview，使用临时数据目录和模拟来源；原有其他预览保留。尚未部署或补写生产历史，升级须保留原完整卷并同时更新运营中心和供应商监控；旧失败日期将按持久队列自动重试，来源已被清理的历史不能凭空恢复。没有运行 Docker / Linux CI 或宣称线上超时已恢复。

用户随后明确要求提交 GitHub。本次仅提交并推送上述历史 / 实时统计、超时修复、测试、配套文档及本节维护记录；先快进同步远端画布子目录提交，合并维护台账时保留双方内容。沿用此前已通过的完整测试与四视口浏览器验收，提交前核对暂存内容和 diff --check。独立生产诊断台账、订阅手册及其他无关文件继续保留本地。沿用现有 Actions 测试和 GHCR 镜像发布流程，构建 / 发布状态以本次 SHA 为准，不部署服务器或改写生产历史。

## 2026-11-04：生产本月供应商日消费补偿入库

用户反馈升级后本月今天之前的上游消费未恢复，授权连接服务器补偿获取并保存。本次处理窗口按请求发起时的北京时间固定为 2026-11-01 至 2026-11-03；操作及最后验收在 11-04 23:49 至 23:59 完成。两个生产服务已经运行 `aceaff4b077f0d512b5198b0d517077943a3f3b4`，无需部署、重启或修改配置。本轮未修改业务源码、测试、主站余额、使用记录或现金流水，未提交 / 推送 GitHub，保留既有独立维护记录和无关文件。

三天原快照均为升级前请求监控超时产生的 `supplier_incomplete`，供应商金额为空；原任务已失败 14 次，处于一小时退避，升级不会立即清除此排期。先使用 SQLite 在线备份 API 备份原库并验证 quick_check=ok，再核对无在途租约，通过部署中原 `DailyProfitStore.enqueueDays(..., { force: true })` 仅重排这三天缺失日期。原常驻后台工作器实际请求各上游账号每日汇总，按原作用域 / 日期唯一保存成功快照，不硬编码诊断金额或直接拼写统计 SQL。

| 日期 | 主站消费 | 供应商消费 | 消费毛利 | 利润率 |
| --- | ---: | ---: | ---: | ---: |
| 2026-11-01 | 416.30515923 | 317.60115128 | 98.70400795 | 23.71% |
| 2026-11-02 | 1815.38800276 | 1513.20734550 | 302.18065726 | 16.65% |
| 2026-11-03 | 656.74983844 | 539.24630098 | 117.50353746 | 17.89% |
| 合计 | 2888.44300043 | 2370.05479776 | 518.38820267 | 17.95% |

每一天的 ailzd、apiclub、lingsu、tuokeapi、鸡出没五家均完整成功，源为 upstream_daily_summary；三天重试任务全部删除，最近尝试无错误、无 notices。使用部署中的正式日报读取服务和只读 SQLite 连续读取两次，分别 13ms / 1ms，completeDays=3、pendingDays=0、全部 mode=archived，禁止上游访问的探针计数为 0。备份中原有的 17 天完整快照内容及 computed_at 全部相同；另有 14 天十月旧失败任务由常驻调度器按原排期独立重试，未在本次强制补偿范围，不能把其自动更新时间误称为本次改写。数据库 quick_check=ok。

11-04 23:59:47 前另经原监控集成接口验证 11-04 的五家实时汇总完整，约 2060ms，查询时点上游消费为 967.05864406；11-04 没有提前写成历史快照，仍按原北京时间 01:00 调度归档。历史 HTTP 管理员会话验收未完成：服务器只有主站管理员 API Key，没有可用于运营中心浏览器登录的密码 / JWT；没有绕过认证或修改认证配置，已验证实际部署的日报服务读库结果。

一致性备份、补排前快照 / 任务状态与最终脱敏验收保存在运营中心原持久卷 `/app/data/maintenance/daily-profit-backfill-20261104T1549Z/`，分别为 `daily-profit.before.sqlite`、`before.json`、`verification.json`，目录 0700、文件 0600。备份不包含设置密钥或新增凭据，保留原卷即可跨后续容器更新保存本次补偿结果。

## 2026-11-04：成本分析历史及当日报表超时的生产只读排查

用户授权连接服务器分析截图中的 11-01 至 11-04 超时。本轮只读检查两个容器版本、运行状态和数据库，正常 GET 查询集成接口及上游账号日汇总；不部署、重启、修改配置、补写日报或操作用户资金。两个服务均运行 `e556e3e3525f2b008172ce95877fc34dda6af014`，内网地址 `http://provider-monitor:9871`，集成认证已配置，运营中心请求超时为 10000ms。健康接口实测 7–72ms；常驻监控的今日 daily-costs 请求在独立诊断客户端等待 40 秒后仍未返回。

生产 `daily-profit.sqlite` 同一作用域保存 34 个日期，范围为 10-01 至 11-03；11-01、11-02、11-03 当前快照的主站消费完整、供应商消费为空，错误是集成请求超时，后台任务以 `DAILY_PROFIT_INCOMPLETE` 重试。用只读连接和禁止入队 / 访问上游的诊断实例读取这三天，16ms 返回、上游调用 0 次，确认页面中的历史超时文字来自已保存的失败状态，不是读取 SQLite 超时。库只保留最新快照，不能凭现存记录确认这三天过去是否曾有成功结果。

逐家从同一服务器使用已保存且仍有效的访问令牌 GET 验证 ailzd、apiclub、lingsu、tuokeapi、鸡出没，今日 profile 与日汇总均返回 200，单家汇总总耗时约 258–661ms。再以部署中的原 DailyCostService、新建独立内存请求状态、只读 SQLite 和拦截全部缓存写入 / 非 GET 的适配器验证：今日五家完整汇总约 1640ms；11-01、11-02、11-03 分别约 2165 / 1582 / 1538ms，五家全部完整，对应上游折算总消费 317.60115128、1513.20734550、539.24630098。诊断结果未写回生产，实时金额仅代表查询时刻。

已定位故障范围为常驻监控进程的日报聚合等待，而非当前上游接口普遍不可用、内网不通或缺汇率；具体最初挂起的底层调用没有现场调用栈，不能断言其触发原因。代码存在明确可靠性缺口：daily-cost-service 的供应商串行锁 / 并发队列和 Promise.all 没有端到端等待上限，HTTP 计时不覆盖前置 DNS 和结束时 dispatcher.close，因此标称 5 秒 / 8.5 秒预算不是整条调用的强制上限。另有 daily-profit-store.finish 无条件覆盖快照的问题：重算失败可以覆盖此前完整结果，且页面单日详情展示整段日期的 notices，容易混淆今日实时失败与历史归档失败。建议后续修复整体超时与任务隔离、保留最后完整历史结果并独立保存失败状态、按日展示来源提示，再补算缺失日期；本轮仅登记排查证据，没有修改这些业务实现、执行新版功能测试或声称线上恢复。原有未提交维护记录及无关文件保留。

## 2026-11-02：Infinite Canvas 独立镜像与子服务部署

用户明确授权为自己的 `fjiangming/infinite-canvas` fork 创建镜像，并在现有服务器 Extra 目录部署、配置 `canvas.fo2.us.ci` 独立域名，纳入根目录统一拉取更新。本轮使用独立工作树维护配置，不提交或覆盖原工作区的错误分析、现金统计、生产维护等无关改动。

源码仓库配置：根 `docker-compose.yml` 增加 `infinite-canvas/compose.yaml`；`compose.services.env` 支持列表增加模块，默认已启用项保留。新增 `infinite-canvas/compose.yaml`，使用 `ghcr.io/fjiangming/infinite-canvas:latest`、loopback 9877 → 3000、健康检查和轮转日志，无数据库或数据卷；新增 `infinite-canvas/docs/nginx.conf.example` 与模块 README，根 README 登记镜像和更新方式。

fork 发行：只调整 `.github/workflows/docker-image.yml`、`docker-compose.yml`、README，并新增部署说明和该 fork 的 CUSTOMIZATIONS。main / 版本标签 / 手动构建，镜像名称随仓库，default branch 发布 latest、保留短提交和完整 SHA 标签；两种原生架构成功后再合并并校验清单，原画布业务、浏览器存储、API 调用和作者信息不变。

生产接入：保留原 Compose 项目及五个已部署模块，在根 include 与原 profile 列表追加画布；根目录原无 `.env`，建立指向 `compose.services.env` 的相对软链接，使普通 `docker compose pull` 也启用画布。现有 Nginx 为 Cloudflare HTTPS 入口后的 80 端口站点，独立新增 canvas 配置并仅平滑重载；不占用已由其他服务使用的 443。画布入口清除未使用的主站登录查询参数、关闭访问日志；固定 `/v1/` / `/v1beta/` 转发到现有主站 9000，用户自行配置个人 API Key，保留原生计费，不接 SSO、不建立用户作品数据库。

主站入口：核对已部署主站版本支持设置部分更新，通过原生管理员 API 仅追加 custom_menu_items，新增用户可见“无限画布” → `https://canvas.fo2.us.ci/canvas`，ID `83171c9fee9a4214`；主站自动将该域名纳入 frame-src。前后比较原 9 个菜单及全部其他返回设置，均保持一致。管理员凭据只在原容器进程内使用，没有写入画布、仓库或部署环境文件。

部署于北京时间 11-02 至 11-03 完成：fork 提交 `7676c01526119080f5a373aff3c3cd861cc422e2` 的 Actions `41474449809` 成功，amd64 / arm64 清单与匿名拉取确认；镜像索引 `sha256:1cce2c09ad541a1f7b4edcbf4ec3d0732cdcd262ec4cd1fc59658a6e1b02a52d`，服务器实际运行版本标签一致且健康。Compose 前后结构比较原五模块及资源不变，默认 `.env` 与显式 env-file 完全一致，根 pull 预演覆盖六模块；原有 14 个容器 ID、三个 Nginx 站点文件校验和不变，nginx -t 与平滑重载成功。

公网 HTTPS 页面、config.js、JS / CSS / 图标资源正常；含模拟登录参数的入口 302 到无查询地址；无 Key 的 `/v1/models` 返回主站 JSON 401。独立 Playwright Chrome 验证 1440×900 / 390×844 新建画布、添加文本节点、刷新后 IndexedDB 数据保留，无本域资源失败或未捕获脚本异常，桌面编辑与主站来源 iframe 实际加载成功并已复核截图。原版手机项目编辑侧栏 / 工具栏拥挤，此次保留上游界面并记录限制，不宣称手机布局完善；未调用收费模型。验收截图和临时脚本在本机 `sub2api-canvas-deploy-20261102`；生产原配置及菜单受保护备份位于 `/root/sub2api-deploy/backups/infinite-canvas-20261102`。

## 2026-11-02：错误分析 Tab 正式实现与默认今天

用户确认将默认近七日改为今天后开发，本轮在现有运营中心增加正式“错误分析”Tab；保留独立现金收入、生产维护、订阅文档、无关工程和 SVG 等本地改动。功能只读主站错误日志 / 本地诊断 / 供应商历史映射，不运行推理重试、上游同步、计费核查或资金写入。无新增依赖、必填环境配置或错误分析数据库；本轮不连接生产、不提交 / 推送或部署。

| 文件 | 改动与保留要求 |
| --- | --- |
| `operations-center/src/services/request-errors-source.js`（新增） | schema 探测、只读有界 PostgreSQL 快照与跨日后续错误补取；不读取请求正文和密钥，错误体只在进程内提取有限代码，来源表缺失 / 截断 / 遥测故障与真实零值分开。 |
| `operations-center/src/services/request-errors-classifier.js`（新增） | 可信直接根 ID 与用户 / Key 身份关联、尝试链、五类最终结果与十二类失败；缺结束 / 冲突保留待判定，缺根身份单列待关联，非流式完整响应不要求 SSE terminal，恢复须完整尝试与下游终止证据。 |
| `operations-center/src/services/request-errors-service.js`（新增） | 默认今天 / 最多 31 日、期间 / 每日 / 失败类型 / 分组和 Key / 用户 / 请求与原因矩阵、分页 / 稳定分母 / 独立去重；按尝试时刻验证历史 Key，歧义或来源不可用保留账号；10 秒缓存 / 单飞 / 数据库切换拒绝旧响应。 |
| `operations-center/src/app.js`、`src/server.js` | 注入服务；新增管理员、no-store 的 options / report / requests/:id GET 接口，不增加资金或重发写入口。 |
| `operations-center/src/latency-telemetry-store.js` | 白名单接收可选用户 Key / 分组与版本 1 下游终止证据；添加开始日索引和只读直接根查询，不用客户端 / 上游别名关联，不套用资金的管理员排除规则。失败后恢复的尝试链保留 30 天，普通完成仍 7 天，沿用原有卷和容量限制。 |
| `operations-center/src/provider-monitor-client.js`、`provider-monitor/src/server.js`、`provider-monitor/src/services/latency-samples-service.js` | 增加集成 Token / 管理员 SSO 的只读历史映射接口，跨 Key 替换 / 删除保留 ID；不输出凭据或 config_json，不发上游探测 / 同步。别名明确是当前名称，缺快照不冒充历史名称。 |
| `operations-center/public/request-errors-ui.js`、`public/request-errors.css`（新增）、`public/index.html`、`public/app.js` | Tab 和样式 / 版本接入；默认今天与失败类型，十二类下钻、分组展开 Key、按用户和请求分页、详情及原因 × 全结果；显示 HTTP 200 流错误 / 无错误事件的已证实断流 / 恢复 / 证据缺口；离页取消、过期响应隔离、当日每分钟刷新和跨日更新。保留 index 中独立现金脚本版本。 |
| `operations-center/tests/request-errors-fixture.js`、`tests/request-errors.test.js`（新增）、`tests/latency-telemetry.test.js`、`tests/provider-monitor-client.test.js`、`tests/frontend-layout.test.js`、`provider-monitor/tests/latency-samples.test.js` | 隔离 PGlite / SQLite、真实 SQL、十二类型对平、身份 / 终止证据 / 重试覆盖、跨日迟到、Key 替换 / 删除 / 歧义、来源故障恢复 / 截断、缓存切换与管理员边界测试；更新新增 Tab 后的模块数量断言。 |
| `operations-center/scripts/request-errors-preview.cjs`、`scripts/request-errors-browser-check.cjs`、`scripts/check-sub2api-error-telemetry.cjs`（新增）、`operations-center/package.json` | 隔离模拟预览、五视口浏览器流程与截图；新增预览 / 页面检查 / 语法检查 / Go 集成检查脚本，npm run check 自动覆盖新文件，Playwright 复用本地运行时而非新增生产依赖。Go 标准库包正常 vet / 测试，真实主站 middleware 用临时 overlay、Windows 虚拟目录单独关闭 vet 后验证，不自动安装到主站。 |
| `operations-center/integrations/sub2api/latencytrace/delivery.go`、`delivery_test.go`（新增）、`latencytrace/trace.go`、`latency_middleware.go`、`latency_middleware_test.go`、`install.cjs` | 标准协议的有界下游观察器，在原 Write 之后检查实际成功写出的 SSE / JSON 元数据，记录完整正常终止、错误写出、已完整观察的提前断流和断开，准确 HTTP 尝试总数及用户 / Key / 分组 ID；不会缓冲转发或改变响应 / 重试。超限 / 不支持协议 / 缺证据保留未知，不导出正文。更新安装文件列表和 Go 用例，已有插桩拒绝重复安装。 |
| `operations-center/docs/request-error-analysis-plan.md`、`docs/slow-requests.md`、`operations-center/README.md`、当前会话可视化目录 `request-error-analysis.html`、本台账 | demo 与正式默认日期统一为今天；补充当前接口、实际接入条件、旧采集缺口、当前别名、无独立归档及保留期边界，更新主站模板接入说明，保留原方案与其他维护记录。 |

实际采集边界：旧版主站插桩没有完整的版本 1 终止证据。本次补齐接收 / 分类和配套主站采集模板，并用本地真实主站类型验证，但未自动修改现有主站工作区或安装 / 部署；必须合并配套采集后才有新的完整下游证据。旧日志仍不能仅凭 200 或 Recovered 标记认定成功。即使错误表无记录，可信终止采集的异常也独立计入请求，错误表行数不虚构。当前预览的三百个最终失败等数字均来自模拟数据，不是生产统计；长期派生归档仍未新增，不恢复旧挂载或重写历史。

验证：完整运营中心 363 项测试、供应商监控 330 项测试、npm run check 与 diff --check 通过。Go 标准库采集包（含终止协议分表用例）与真实主站 middleware 的 overlay 编译 / 行为测试通过；验证 502 尝试后正常输出、HTTP 200 SSE 错误、无错误事件的完整观察断流，响应内容和状态不变。错误专项另外覆盖没有错误表记录但有可信终止证据仍可计入失败，以及重试恢复保留 30 天。Playwright 1440px、1024px、390px、320px 与深色偏好五组实际页面流程通过，默认今天、十二类型 / 稳定占比、Key 下钻、用户分页搜索、HTTP 200 断流 / 重试恢复、待关联查看、原因矩阵、近七日切换、来源失败与恢复均验证；无未捕获脚本异常或整页溢出。已复核桌面、手机及详情截图，材料位于本机临时 `sub2api-request-errors-qa/`。隔离预览按页面注明模拟来源，默认端口 19892；未运行 Docker / Linux CI 或生产验收，未改生产数据、部署或安装主站插桩。

2026-11-03 用户明确要求提交 GitHub。本次将错误分析实现、配套供应商只读映射接口、主站采集模板、测试、预览脚本、规划与接入文档及本功能维护记录提交并推送 extra main；先同步远端已提交的 Infinite Canvas 配置，保留双方维护记录。独立生产诊断台账、订阅手册、其他工程与图标继续保留本地，不纳入本次提交。提交前核对暂存快照，沿用既有 Actions 测试及 GHCR 镜像发布流程；实际构建状态以本次提交 SHA 的 Actions 为准。本次不部署服务器或安装主站插桩，完整下游终止证据仍需主站配套接入。

提交前将暂存内容导出到本机临时目录隔离复核：运营中心完整 363 项、供应商监控完整 330 项测试及 npm run check 均通过；git diff --cached --check 通过。独立原型仍保留在会话可视化目录，GitHub 包含正式页面及可复现的模拟预览脚本。

## 2026-11-02：现金历史累计固定从 10 月 1 日开始

用户要求成本分析现金收支中的历史收入、历史支出、累计净结余仅统计 2026-10-01 之后的数据。本轮按资金时区 2026-10-01（含当天）至今实现；当前用户余额仍取现值，排除 ID 1 和已删除用户。仅修改现有运营中心的累计汇总，不改原收支、防重、消费毛利、主站余额或资金；此前记录保留可查，本期卡片 / 趋势 / 列表仍按页面日期。无新增配置、依赖或数据库迁移，不连接生产、提交 / 推送或部署；保留正在进行的错误分析源码 / 文档、所有独立维护台账与无关文件。

| 文件 | 改动与后续保留要求 |
| --- | --- |
| `operations-center/src/services/cash-flow-service.js` | 累计起点常量 2026-10-01；所有来源先按既有 ID / 关联防重，再按资金日筛选累计收入、支出、数量和人民币组成。累计净结余减当前非管理员用户余额，不受查询日期 / 粒度 / 搜索 / 收支 / 来源 / 分页影响。响应 from 固定起点、to 为资金时区今天；退款缺失按退款发生日判断，原收款更早不能漏掉起点后的退款，起点前退款不再阻断累计。全历史归档 / 同步保留用于历史查询和跨起点防重。 |
| `operations-center/public/cost-accounting-ui.js`、`public/index.html` | 历史三卡注明 2026-10-01 起，详情展示包含起点当天的范围，折叠规则和累计组成统一口径；更新成本脚本版本。保留同一 index.html 中其他会话新增导航 / 静态资源。 |
| `operations-center/tests/cash-flow.test.js` | 两项新增回归覆盖 09-30 23:59:59.999 / 10-01 00:00 资金时区边界、自动 / 手工 / 原 JSON 收支、正负兑换、跨起点订单防重、日期及全部列表筛选独立、旧记录修改与重启保留；验证起点前退款不阻断、早期订单在起点后退款仍缺失直到取得实际金额。 |
| `operations-center/scripts/accounting-browser-check.cjs` | 隔离示例增加 09-30 收入 999 / 支出 777，验证原期间记录可见但不进入累计；新增旧支出 / 修改 / 删除也按累计起点处理。检查三卡与下钻日期标注、切换旧日期 / 搜索累计不变，保留现金 CRUD、余额分页、图表及四视口布局回归。 |
| `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis-automatic-plan.md`、`docs/cost-analysis.md`、`docs/metrics.md` | 更新固定起点公式、包含当天 / 资金时区、独立筛选、旧账保留、退款日期及 API 范围说明，无需运维修改配置或重建账本。 |
| `CUSTOMIZATIONS.md` | 记录本轮修改与验证，原有维护记录保留。 |

验证：30 项现金测试全部通过，npm run check 及最终 diff --check 通过。Playwright 1440px、390px、320px 和深色四组页面流程通过，桌面 / 手机截图复核，无页面溢出或未捕获脚本异常；截图位于本机临时 sub2api-cumulative-cutoff-qa。未重复其他未变业务的完整测试。独立示例 http://127.0.0.1:19887/preview 已启动并返回 200，查询 9 月时累计仍从 10-01 开始，只使用模拟源与临时 SQLite，原有其他预览进程保留。没有执行生产核算、变更或部署。

用户随后要求提交 GitHub，本次仅提交并推送固定累计起点的实现、测试、五份配套说明及本节台账到 extra main。共享 README / index / 本台账按本轮内容单独暂存，错误分析的实现 / 导航 / 文档、独立生产维护记录和其他未提交文件保留本地。推送前核对远端及暂存快照；将待提交内容导出到本机临时目录隔离验证，完整 349 项测试、npm run check 通过。沿用现有 Actions 测试 / GHCR 镜像流程，发布状态以本次提交 SHA 的运行结果为准，不部署或变更生产服务。

## 2026-11-02：错误分析 Tab 规划与交互 demo

用户引用“分析502重试与下游最终响应”会话，要求先规划并提供 demo 等待确认。本轮新增 `operations-center/docs/request-error-analysis-plan.md`：按日 → 分组 → 供应商 Key → 请求链路，支持用户统计；错误原因与下游最终结果分离，互斥区分重试恢复、HTTP 失败、流式失败、客户端断开及待判定。HTTP 200、Recovered / resolved 标记和已有用量不能单独证明成功；上游 403 与下游 502 分列，跨 Key 请求的组 / 用户总数独立去重。定义跨日归属、失败尝试、历史 Key 映射、证据冲突 / 缺口及拟定只读 API、归档和验收范围。

在当前会话可视化目录新增 `request-error-analysis.html` 独立交互稿、预览包壳及本地浏览器验收材料，使用 10-27 至 11-02 的确定性示例请求，提供日期 / 分组 / 供应商筛选、每日分布、展开 Key、用户分页与详情、请求链路、结果 / 原因筛选和统计口径。与原话题跨自然日的真实数字分离，不把旧 52 条日志冒充某日结果；demo 不读取真实数据库、凭据、日志或上游。

本轮只新增规划文档与本节记录，不修改正式业务源码、导航、配置、依赖、数据库或测试。接入方案明确现有文件日志读取器不保留本页所需结束字段，且生产旧 CSV 日志挂载已撤除；缺下游证据必须保留待判定，不能承诺现有来源足以还原全部历史。保留所有独立生产维护记录、订阅手册、无关工程和图标；不连接生产、提交 / 推送或部署。

验证：独立 demo 的 Playwright 1440px、1024px、390px、320px 与深色五组流程通过；464 个模拟根请求、五类互斥结果、跨 Key 不可加性、供应商筛选下实际失败尝试、受影响用户去重、日期 / 分组筛选、用户搜索 / 分页 / 请求详情与返回、HTTP 200 流内失败、恢复及未知、空状态、无效日期和原因矩阵下钻均验证。复核桌面 / 手机 / 深色截图并调整窄屏结果详情布局，表格局部横向滚动、不撑开整页，无未捕获脚本异常或数据网络请求。使用现有本地 Lucide 静态库完成隔离浏览器检查，未添加依赖；交互稿约 56 KB。文档 diff --check 通过，正式业务未改动，未运行或声称新业务测试通过；本轮不运行生产日志分析、资金操作或部署。

用户继续反馈下游失败分析不清晰，要求在该类型下继续细分。本轮更新同一规划、独立 demo 与其浏览器检查：默认下游失败类型视图 / 仅已确认失败、期间失败首卡、可选择分析日与折叠每日概览；十二类覆盖余额不足、上游认证 / 权限、限流、服务故障、无账号、连接 / 首响应超时、本站校验、流内错误、输出中超时、提前结束、网关异常、已确认失败但根因未明。展示实际 HTTP / 流表现、是否已输出、类型请求 / 稳定占比 / 用户数、重试后仍失败 / 未重试 / 未知，类型可连续下钻分组、Key、请求或用户；详情区分无错误事件但已证实断流与仅缺结束证据。原因与结果对照保留同日全结果，不因默认失败筛选将重试恢复显示为零；从对照下钻会清除不兼容的失败类型。保持五类结果口径与跨 Key 去重，不修改正式业务、资金、配置或部署。

新版验证：Playwright 1440px、1024px、390px、320px 与深色五组流程通过。464 个示例请求中 320 个最终失败，分析日 33 个失败覆盖十二类且逐项合计对平；恢复 / 断开 / 待判定不带失败类型。验证类型 → 分组 / Key → 请求及类型 → 用户筛选保持、类型人数去重、重试证据 / 分项、稳定占比分母、502 后路由耗尽归无账号、两种超时、无错误事件但已证实断流、已确认原因未知与结果未知分离，以及旧版交互状态迁移。沿用日期 / 供应商 / 搜索分页和详情回归，复核桌面 / 手机 / 深色截图；无整页溢出、未捕获脚本异常或数据网络请求。仍为隔离交互稿约 70 KB，仅本地原型验收；正式业务接入、来源不可用状态和分类器测试等待确认后实施。

## 2026-11-02：恢复自动兑换入账与独立历史收支卡片

用户反馈更新后成本分析自动收入为零，授权连接服务器排查，并明确确认“恢复旧版兑换入账口径，排除非金额类型，并与订单防重”。本轮仅修改 extra main 的既有运营中心；保留所有独立生产维护台账、订阅手册、无关工程与 SVG，不改主站余额或资金、供应商监控、数据库结构和配置，不提交 / 推送、发布或部署。

生产只读核对：运营中心与供应商监控均为 d720cde。不是连接失败，而是上一版现金自动收入仅认已付款订单 pay_amount + paid_at；实际 8 个订单均未付款（2 EXPIRED、6 CANCELLED），因此为零。主站本月有 31 条非 ID 1、已使用的余额兑换，合计 1,851 元；全历史 677 条合计 37,996.49250992 元，包含带符号管理员余额调整。未使用及并发等非金额记录不能作为收入。

另在服务器进程内存中加载候选现金服务，与已部署服务读取同一组原始归档、旧账及只读 PostgreSQL 快照对照；没有写入脚本 / 配置、运行同步 / 初始化、重启容器或改生产 SQLite。2026-11-02 北京时间约 11:57 的快照：候选本月自动收入 1,851 元，与源 SQL 精确相同；累计收入 37,996.49250992、支出 31,400.1、当前非 ID 1 且未删除用户余额 1,382.73917372，累计净结余 5,213.65333620 元。日期 / 搜索 / 收支筛选不影响累计，未发现关联订单重复贡献。余额会随实际使用变化，此为当时快照，不是固定上线验收金额。诊断仅输出聚合，无凭据落盘或进入仓库。

| 文件 | 本轮改动与后续保留要求 |
| --- | --- |
| `operations-center/src/services/cash-flow-service.js` | 恢复已使用 balance / admin_balance 的带符号 value + used_at 入账，排除 ID 1、非金额类型、无有效日期和金额；沿用有效旧非现金 / 未支付 / 排除事实。订单与已使用余额兑换关联后，由兑换金额与日期承接一次收入，原订单只读保留并注明不再入账；无此关联的有效已付款余额 / 订阅订单继续补充。已排除的兑换也阻止迟到关联订单重新入账。兑换 / 支付 / 手工按稳定 ID 和明确来源关联防重，不凭金额、日期或同一用户猜测；已归档来源删除或外键清空仍保留。 |
| 同上 | 只有支付、兑换两类历史扫描均完成且来源可读，才展示完整自动收入；缺兑换表或只扫完部分兑换不能冒充完整零值。保留有界分批、断点、后台重试、审计、手工 CRUD、退款未知传播和人民币原数值口径；无需新配置或数据迁移。 |
| `operations-center/public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/index.html` | 现金第一行三卡：本期收入、本期支出、净现金流；独立第二行四卡：历史收入、历史支出、当前用户余额、累计净结余。历史卡片使用不含页面筛选的全历史汇总，收入 / 支出 / 净结余可查看组成，余额可打开用户分页搜索。统一自动入账名称，详情区分兑换 / 付款，折叠规则说明兑换可能含赠送 / 优惠、不是渠道实收；兼容手机两列及长金额，更新静态版本。 |
| `operations-center/tests/cash-flow.test.js` | 新增无已付款订单仍取得线下余额兑换、带符号调整 / 非金额排除、兑换与订单跨日期防重、手工及迟到兑换 / 订单合并、有效旧排除和源更正、4,001 条分批 / 缺表保护，以及真实 PGlite SQL 的未使用 / 管理员 / 非金额排除与删除保留回归。更新旧金额断言，保留 HTTP 权限 / CSRF / 只读 / 幂等 / 退款保护。 |
| `operations-center/scripts/accounting-browser-check.cjs` | 更新自动入账合计和记录数，验证本期三卡 / 历史四卡位置、历史组成及余额下钻、兑换只读及订单不再计入、搜索 / 日期独立和现金新增 / 修改 / 删除后的历史累计。沿用四种视口、图表像素、布局、旧汇率不放大、离页 / 旧响应和缺来源回归。 |
| `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis-automatic-plan.md`、`docs/cost-analysis.md`、`docs/metrics.md` | 更新当前兑换入账代理口径、正负值 / 非金额排除、订单防重、线下自动入账与手工来源关系、两行卡片及全历史独立范围；明确实付 100 得 120 额度已兑换时计 120，关联 100 不再相加，无须逐笔核算。 |
| `CUSTOMIZATIONS.md` | 登记本轮全部源码、测试、说明及只读验证，保留之前独立改动。 |

验证：完整运营中心 347 项测试、28 项现金专项、npm run check 和最终 diff --check 通过。新增的“已排除兑换 + 迟到支付”先复现 100 被重新计入的问题，再验证修复后为零且来源更正会撤销过期排除。Playwright 的 1440px、390px、320px 和深色四组实际页面回归通过，图表非空、指标与控件无整页溢出或未捕获脚本异常；桌面 / 手机截图已复核，位于本机临时 sub2api-restored-income-qa。隔离示例 http://127.0.0.1:19886/preview 已启动并返回 HTTP 200，只含模拟主站 / 上游与临时 SQLite；原有其他预览不受影响。没有运行实际 Docker / Linux CI、提交 GitHub 或部署生产，本轮更新仅需运营中心且保留原数据卷。

用户随后明确要求提交 GitHub。本次据此仅提交并推送上述自动收入修复、历史卡片布局、测试、说明和本节维护记录至 extra main；沿用已通过的 347 项测试、语法检查和四组浏览器验收，推送前 fetch 核对远端及暂存内容。其他独立生产维护台账、订阅手册、工程及 SVG 保留本地；沿用现有 Actions 测试与 GHCR 镜像流程，发布状态以本次提交 SHA 的运行结果为准，不部署服务器。

## 2026-11-02：简化现金支出表单并默认供应商付款

用户要求现金支出“记一笔”去掉项目名称、支出类型默认供应商付款。本轮在现有人民币现金收支改动上继续实现，保留无关文件和独立维护记录，不修改主站余额或资金，不连接生产、提交 / 推送或部署。

`operations-center/public/cost-accounting-ui.js`：新记账默认支出 / 供应商付款，供应商仍需明确选择，供应商汇总行入口继续预选对应供应商。支出项目输入隐藏、禁用并移除必填，提交时自动生成“供应商名称 付款”或“自定义支出”；切到收入时保留项目名称输入和必填校验。编辑历史支出且原类型 / 供应商不变时保留旧名称，更换类型或供应商后重新命名；不改后端记账 / 防重契约。`public/index.html` 更新静态脚本版本。

更新 `operations-center/scripts/accounting-browser-check.cjs` 验证默认类型 / 未误选供应商、支出无需名称可保存、收入仍必填名称、自动名称 / 编辑保留及自定义支出保存删除；沿用既有现金 CRUD、人民币累计、图表和布局回归。更新 `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis-automatic-plan.md` 操作说明。无新增配置、依赖或数据库迁移。

验证：npm run check 及本轮 diff --check 通过；Playwright 1440px、390px、320px 和深色四组完整现金页面回归通过，无未捕获脚本错误或整页 / 数值溢出。额外在现有本地示例 19885 验证默认支出表单，桌面 / 手机截图已复核，截图位于本机临时 `sub2api-cash-entry-qa/`；供应商付款、自定义支出无名称输入均能保存，修改名称保留，收入切换与必填正常。本轮无后端行为修改，未重复上一轮已通过的 341 项后端测试；使用隔离示例，不代表生产验收。

用户随后明确要求提交 GitHub。本次将本节支出表单简化及下一节人民币原数值口径一并提交并推送 extra main，包含配套测试、配置示例、文档和这两节台账；沿用已通过的 341 项测试、最新语法检查和四组浏览器验收。推送前 fetch 核对远端，其他独立生产维护记录、订阅手册及无关工程继续保留本地；沿用既有 Actions / GHCR 流程，构建发布状态以本次提交 SHA 为准，不连接或部署服务器。

## 2026-11-02：现金收支统一人民币原数值口径

用户要求现金收支不再区分 USD / CNY，并明确确认“金额不变，100 USD 按 100 元人民币统计”。本轮只修改运营中心现金模块，所有来源金额原数值统一计人民币；不套用市场汇率，不改供应商实际消费 / 余额估值的倍率汇率、主站余额、计费补记或真实资金。既有独立生产维护台账及无关文件原样保留；本轮未连接生产、提交 / 推送或部署。

源码：`operations-center/src/services/cash-flow-service.js` 去掉现金的币种分桶与现金汇率折算，期间卡片、趋势、分页列表、详情及全历史累计同口径；缺币种不再使现金未知，缺收款来源 / 实际退款金额 / 当前余额仍保留未知。新建 / 修改固定保存 CNY，兼容旧币种参数及旧 USD UUID 重试；旧 JSON、SQLite 原币种 / 已存汇率和审计不批量重写，仍按稳定 ID 防重、沿用有效旧排除 / 未支付事实。`public/cost-accounting-ui.js` 去掉币种筛选、输入和原币拆分，统一标注人民币 / 元，保留保存后自动切日期定位与 CRUD；`public/index.html` 更新现金脚本版本。

测试：更新 `operations-center/tests/cash-flow.test.js`，覆盖多币种 / 缺币种原数值合并、旧汇率不放大、四种粒度与趋势同源、旧 USD 幂等请求、原值留档、旧 JSON 和归档重启、退款未知传播。更新 `scripts/accounting-browser-check.cjs`，验证无币种控件、旧 USD 支付与手工记录按人民币展示和编辑、新增立即展示、累计金额及桌面 / 手机图表布局。

文档 / 配置示例：更新 `operations-center/.env.example`、`README.md`、`docs/cost-accounting.md`、`docs/cost-analysis-automatic-plan.md`、`docs/cost-analysis.md`、`docs/metrics.md`。`FINANCE_CASH_EXCHANGE_RATES` 仅兼容保留，不再参与现金金额计算，无新增必填配置、依赖或数据迁移；供应商监控配置仍按原规则使用。

验证：运营中心完整 341 项测试全部通过，npm run check 通过。Playwright 的 1440px 桌面、390px / 320px 手机及深色外观四组真实应用流程通过；历史 USD 订单 / 手工现金按原数值计人民币、原存档未重写，无币种筛选 / 输入，现金新增 / 修改 / 删除、跨筛选定位、累计及退款 / 重试口径均验证。图表画布非空、布局无整页 / 数值溢出或未捕获脚本错误；桌面和手机截图已复核，保存在本机临时 `sub2api-rmb-cash-qa/`。测试仅使用隔离 SQLite、PGlite 和模拟供应商，不读取生产或真实资金。

## 2026-11-02：供应商余额独立检查与逐家刷新周期

用户要求将余额检查从资产 / 日志同步中独立，并支持每家配置刷新时间。本轮只修改供应商监控；保留正在开发的运营中心现金收支、规划、订阅手册和其他无关变更，不连接生产、不提交 / 推送或部署，不执行充值、支付或扣款。

涉及源码：`provider-monitor/src/services/balance-monitor-service.js`（新增）、`src/services/sync-service.js`、`src/repositories/provider-repository.js`、`src/db/index.js`、`src/server.js`、`src/services/alert-service.js`、`src/services/automation-service.js`、`src/services/query-service.js`、`src/services/transfer-service.js`；`src/adapters/base.js`、`src/adapters/sub2api.js`、`src/services/daily-cost-service.js`、`src/services/catalog-service.js`、`src/services/checkin-service.js`、`src/services/recharge-link-service.js`；`public/app.js`、`public/index.html`。新增余额检查服务，独立每 5 秒扫描到期连接、有界并发、同供应商单飞，不占用资产队列；默认每分钟读取账号余额，成功即保存和评估余额告警 / 自动化，不等待分组、Key、日志、映射比较。全量同步先完成余额步骤，后续不再覆盖账户余额，保留原资产 / 采购 / 用量核算流程。

两类周期分别按供应商配置 1–1440 分钟；余额默认 1 分钟且无随机延迟，资产保留原值与原有随机延迟。schema v35 自动新增余额周期、排期、最后成功、错误和失败计数字段，不覆盖旧阈值、资产周期或凭据。周期和连接配置变化立即重新排期，停用停止定时检查，失败保留旧真实余额并单独标错 / 退避；限流至少 5 分钟，手动刷新可重试。新增管理员与 CSRF 保护的独立余额刷新接口，编辑页 / 供应商卡片分别展示周期和更新时间，卡片与总览支持刷新余额；复制、导入导出和备份延续周期，旧导入不重置已有余额周期。历史条数受限时保留最新样本，避免分钟级采样后预测误读旧余额。

已保存 Sub2API 会话通过同一仓库上下文协调续期，读取最新凭据并核对后原子保存，覆盖余额、全量 / 定向日志、日报、目录、签到、充值中转及使用已保存凭据的探测 / 验证 / Key 发现。凭据或连接在请求期间改变时不保存旧余额或覆盖新 Token；不承诺上游撤销后仍能自动恢复。

测试：新增 `provider-monitor/tests/balance-monitor.test.js`，更新 `tests/sync.test.js`、`tests/server.test.js`、`tests/database-migration.test.js`、`tests/frontend-behavior.test.js`。覆盖独立读取、即时两级提醒、慢同步 / 队列占满不阻塞余额、旧结果不覆盖、逐家周期与停用、退避与恢复、Token 并发续期、配置变更隔离、导入导出 / 复制、真实 HTTP 鉴权和 CSRF、旧库迁移和最新历史样本。新增 `provider-monitor/scripts/balance-monitor-preview.cjs` 与 `scripts/balance-monitor-browser-check.cjs`，使用隔离 SQLite、示例供应商和模拟 HTTP 提供本地预览及桌面 / 手机验收，不读取真实凭据或访问上游。更新 `provider-monitor/README.md` 调度与配置说明，并纠正原文中“内置规则每小时重复提醒”与既有代码不符的描述，提醒去重行为本轮不变。

验证：供应商监控最终完整 329 项测试全部通过，111 个 JS / CJS 文件语法检查、相关 diff --check 通过。Playwright 使用本机 Chrome 在 1440px、390px、320px 验证两种周期独立编辑、无效值拦截、保存 / 刷新后保留、卡片与总览直接刷新余额及布局，无页面脚本错误或整页横向溢出；截图在忽略的 `provider-monitor/data-preview/balance-monitor-qa/`，已复核桌面和手机截图。仅本地隔离数据库与模拟 HTTP，未读生产凭据、调用收费模型或写入真实资金；预览为示例服务，不代表已经部署。未改运营中心源码，本轮不将其他会话正在进行的运营中心测试计入验证结果。

用户随后要求核对影响，并在不需要手动配置时提交 GitHub。本次确认 v35 自动迁移和默认一分钟余额检查无需新增环境变量、手工建表或重设阈值 / 通知通道；原资产周期保留。余额查询频率提高，显式“连续命中”及已启用低余额 / 恢复自动化随真实快照更快触发，原去重与动作限制保持；不产生模型调用或直接扣款。仅将上述供应商监控实现、测试、预览工具、README 与本节记录提交并推送 extra main；运营中心开发、设计文档、独立生产记录和其他无关变更保留本地。沿用此前通过的 329 项完整回归及页面验收，推送前核对远端和暂存内容；Actions / 镜像发布状态以本次提交 SHA 为准，本次不部署服务器。

## 2026-11-02：实现自动消费毛利、简洁现金收支与累计净结余

用户确认最新两视图方案并要求正式开发，首先核对累计净结余扣除的余额排除系统管理员 ID 1。本轮仅在既有运营中心实现；保留原数据卷、旧账、日报和审计，不修改主站余额、计费补记或供应商监控源码，不提交 / 推送、发布或部署。此前规划章节及独立生产维护记录、订阅手册、无关文件继续保留。

| 文件 | 改动与后续必须保留的行为 |
| --- | --- |
| `operations-center/src/services/cash-flow-service.js` | 新增同模块现金服务，主站只读 SQL 按唯一订单 ID、实收 pay_amount 和 paid_at 汇总余额 / 订阅付款；包含已付款未兑换、履约失败及退款流程中的原收款，排除 ID 1。兑换只保留额度，不重复计现金。全历史有界分页、断点、并发合并与后台重试，来源更正按原 ID 替换，已同步来源删除后仍保留；删除用户或清空外键保留原身份和订单 / 兑换关联防重。 |
| 同上 | 原 JSON 收支按稳定 ID 延续，有效旧非现金 / 未支付 / 重复标记和明确实际现金退款沿用，迁移副本不重复相加。简单现金新增 / 修改 / 软删除、UUID 幂等、来源单号防重及迟到自动匹配合并，审计保留；自动来源不可改删。退款额度不按比例估现金，缺真实金额保留未知。 |
| 同上 | 当前余额 SQL 明确 `u.id<>1 AND u.deleted_at IS NULL`，再防御过滤；独立分页搜索和上游余额。累计净结余只按全历史实际现金入账减支出再减当前上述余额，独立于日期 / 粒度 / 原币 / 列表筛选，非 CNY 用实际日期现金汇率；缺来源、原币 / 汇率、退款金额或当前余额不当零。期间 / 原币现金卡片、趋势和列表同源，列表筛选不改变期间合计。 |
| `operations-center/src/accounting-store.js` | 原 accounting.sqlite 非破坏性创建现金来源、幂等表与日期索引，复用原作用域、审计和事务；来源同步进度不清空旧经营结果。旧分类、期初、政策、原始来源和审计原样保留。 |
| `operations-center/src/config.js`、`.env.example` | 可选 FINANCE_CASH_EXCHANGE_RATES，默认 []；验证正数、真实日期和同币种区间不重叠，CNY 固定 1。现金汇率独立于供应商充值倍率 / 监控展示汇率，原币收支无需该配置，无新增运行依赖。 |
| `operations-center/src/server.js`、`src/app.js` | 新现金、余额及持久额度接口沿用管理员 / CSRF / no-store 边界；现金后台随服务启停。默认消费归档不再挂载旧手工核算来源收集 / 加权分摊，不因缺期初或逐用户核算来源重拉旧日报，原 scope、SQLite 和 01:00 调度保持；旧 API 兼容保留。 |
| `operations-center/src/services/cost-analysis-service.js` | 自动日报补完整日期小计，原汇总 / 趋势 / 日表算法和未知传播保持，不拿小计冒充整期。 |
| `operations-center/public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/app.js`、`public/index.html` | 仅消费毛利 / 现金收支，移除精细核算、期初、分类、核验、政策和分摊表单。保留月内 / 按日默认、日表分页、供应商汇总 / 日来源、充值用户 / 兑换和余额搜索分页。现金四卡最后为全历史累计净结余，桌面在净现金流右侧、手机两列，详情展示组成 / 原币 / 快照；大金额按实际可用宽度调整且不换行。简单记账默认 CNY，供应商行直达，保存自动切日期 / 币种并定位，修改 / 删除即时汇总。说明折叠，来源失败自动重试、不造手工核验待办；辅助数据独立、旧响应失效、离页停轮询；历史补算轮询仍每分钟读取今日实时数据。静态资源版本更新。 |
| `operations-center/tests/cash-flow.test.js` | SQLite + 真实 PGlite + 管理员 HTTP 覆盖余额 ID 1 / 已删除排除、累计对全部筛选独立、支付 / 订阅 / 状态 / 兑换防重、并发 UUID / 单号 / 迟到匹配、历史重启 / 删除 / 外键与关联保留、旧账 / 旧分类 / 退款、原币 / 现金汇率 / 缺失、分批 / 缓存 / 作用域及主站只读 / 权限。 |
| `operations-center/scripts/accounting-preview.cjs`、`scripts/accounting-browser-check.cjs`、`package.json` | 隔离模拟主站、上游与真实接口 / SQLite，接入现金生命周期，不连接真实凭据。Playwright 验证 1440px、390px、320px 与系统深色偏好下的实际应用，指标 / 分页 / 下钻、供应商现金新增 / 修改 / 删除、自动记录只读、累计位置 / 日期与外币独立、慢辅助源和旧响应、缺成本及今天刷新，检查画布像素和图例间距、无整页 / 数值溢出及未捕获脚本异常。新服务加入语法门禁。 |
| `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis-automatic-plan.md`、`docs/cost-analysis-redesign.md`、`docs/cost-analysis.md`、`docs/metrics.md` | 现行两视图、实际现金与兑换额度区别、累计公式 / 非管理员余额、可选日期现金汇率、兼容 / 备份和 API；旧四视图方案明确归档，设计状态改为用户已确认并已本地实现。 |
| `CUSTOMIZATIONS.md` | 本节登记所有源码、配置、测试、文档与验证，不覆盖之前的独立维护记录。 |

验证：运营中心完整 339 项测试、20 项现金专项、npm run check 及 diff --check 通过；四组 Playwright 流程和截图复核通过，截图位于本机临时 sub2api-automatic-cash-qa。读源 / 归档 / 现金为隔离模拟及 PostgreSQL 兼容 SQL 验证，不冒充真实服务器金额或上线验收；本轮未运行 Docker / Linux CI、连接生产、修改资金或部署。

升级只需运营中心（供应商监控须已具备原账号日汇总 / 余额接口），保留 cost-ledger.json、daily-profit.sqlite、accounting.sqlite 和完整卷。CNY 收支无新增必填配置；有外币现金且历史未保存真实汇率时，按 README 配置可选日期现金汇率后重启，原币收支仍可使用，累计不得擅自用供应商倍率折算。主站只有额度而无现金证据的线下充值不能自动推断实收，保留简单收付录入；首次同步前已清理的历史无法恢复。

用户随后明确要求提交 GitHub。本次据此仅提交并推送上述成本分析实现、规划、测试、配套文档和相关台账，沿用已通过的 339 项测试、现金专项、语法检查和四组浏览器验收；推送前 fetch 核对远端，保留其他独立改动与生产维护记录。沿用现有 Actions 测试及 GHCR 镜像流程，构建 / 发布状态以本次提交 SHA 为准；不更新服务器、修改真实资金或部署。

## 2026-11-02：成本分析自动统计与简洁现金收支规划和 demo

用户要求去掉所有手动核算，重新制作规划与 demo，随后补充保留原有简单收支记录与现金流统计，等待其确认。本轮新增 `operations-center/docs/cost-analysis-automatic-plan.md`，更新 `docs/cost-analysis-redesign.md` 的后续方案索引；仅提供下一轮设计，不修改正式业务源码、配置、数据库或测试，不连接生产、不提交 / 推送或部署。保留之前独立维护记录、订阅手册和其他无关文件。

方案移除精细核算、期初、核算起点、逐笔分类、凭证核验和订阅 / 费用摊销；保留消费毛利与现金收支两个视图。前者展示非 ID 1 主站消费、启用供应商实际消费、消费毛利和毛利率，充值额度及当前余额独立展示。后者自动汇总线上订单实收与简单手工收付，支持供应商支出和自定义项目，默认 CNY、原币分开，不把兑换额度当现金或重复扣除供应商付款与实际消耗。原收支账按稳定 ID 延续、审计保留，旧日报不受核算起点限制；线下金额不能推断，允许实际收付后记一笔，不恢复财务待办流程。缺成本保留未知与完整日期小计，不用自动化之名把缺失改零。

在当前会话可视化目录新增独立 `cost-analysis-automatic.html` 交互 demo，使用示例用户、兑换和供应商日汇总，支持日期 / 粒度、日表分页、供应商汇总、用户搜索 / 分页 / 兑换下钻、余额与旧账原始快照和数据缺失情境。按用户补充增加现金卡片 / 趋势、收支搜索 / 过滤 / 分页、简单新增 / 修改 / 确认删除、供应商行直接记支出，以及保存后自动切换超出筛选的日期 / 币种并定位记录。订单及关联兑换单号重复录入会拦截，提交幂等；自动记录只读。新增同目录 `cost-analysis-automatic-qa.cjs` 与预览包壳，截图保存于 `automatic-qa/`；不纳入业务源码。demo 不连接主站或上游，不写真实资金。

用户进一步要求在净现金流右侧增加累计净结余。本轮同步修改方案、同一 demo 及其验收脚本：累计净结余 = 全历史累计现金入账 - 全历史累计现金支出 - 当前未删除且非 ID 1 用户余额，独立于页面日期、粒度、原币、搜索和列表筛选；四张卡片桌面同排、手机两列。点击累计卡片展示全历史收支、当前余额、原币拆分及快照时间；收支新增 / 编辑 / 删除即时更新。累计值统一 CNY，demo 的 USD 现金按明确示例历史现金汇率 7.2 换算，与供应商充值倍率无关；方案规定真实历史汇率 / 收支完整性 / 当前余额缺失时不展示伪造累计值，采用独立全历史汇总而非当前分页累加。不新增人工核算或修改主站余额，仍仅改规划与示例。

验证：1440px 桌面、390px / 320px 手机、1024px 深色 Playwright 流程通过，已复核截图。覆盖默认本月按日、上月 31 天分页、日 / 周 / 月 / 年同源汇总、自定义日期校验、用户 / 记录分页与搜索返回状态、删除用户记录保留但当前余额排除、只读旧账、单家成本 / 主站缺失、完整日期小计、零分母与亏损、自动重试后恢复及页面宽度。现金流程验证新增即时展示、默认 CNY、编辑 / 取消删除 / 确认删除、重复提交 / 来源订单及兑换防重、搜索不改变期间总额、旧收支延续、订阅付款及已付尚无兑换订单、原币隔离、跨筛选自动定位、供应商直接记账、现金 / 消费算法独立及自动收款来源失败时保留未知，无未捕获脚本错误。图表通过画布像素检查，HTML 小于 1 MB、无数据网络请求，依赖只加载允许的静态资源；验收以本地静态库替代 CDN 响应。修正预览沙箱中的表单事件和窄屏表格 / 抽屉尺寸。文档 diff --check 通过；本轮没有正式业务改动，未运行或声称通过新业务回归，正式开发等待用户确认。

累计卡片追加验收覆盖四种视口中的相对位置、全历史范围大于本月、公式与独立当前余额一致、外币现金折算、点击组成不改日期、日期 / 粒度 / 币种 / 搜索不改变累计值、跨筛选收支变更正确更新累计值，以及收款来源失败时累计净结余为空。修正窄屏大金额尾数换行，按卡片实际可用宽度适配数值字号，保留完整金额。

## 2026-11-01：新版待核验排查与自动统计入口

用户要求连接服务器排查大量待核验，并希望恢复打开即可查看的统计体验。本轮使用已授权的 SSH，只读检查镜像、主站 PostgreSQL 和运营中心 SQLite；SQLite 使用 readonly / query_only，主站 SQL 使用 READ ONLY 事务，凭据仅在进程内使用，不输出或写入文件。通过既有集成客户端正常读取当日供应商日汇总与余额，监控按原逻辑维护缓存；没有部署、重启、修改生产配置 / 分类 / 期初或用户资金。

北京时间 23:31–23:38 核验：两服务均运行 b72ec37，健康；核算起点 11-01，零已确认期初。94 条凭证全部待分类，其中 71 条原供应商支出（67 条 CNY / 4 条 USD）、23 条当日 balance 兑换；18 位消费用户被期初来源不足拦截。当日结果共 115 条问题，包含旧支出重复进入当日核验提示。主站只有一条取消支付订单，无已支付订单可直接证明兑换的现金实收；不能把兑换值自动改成已确认现金。实测当前启用的 ailzd、apiclub、lingsu、tuokeapi、鸡出没五家日汇总及余额均正常。正常只读计算当日主站消费 364.19605106、上游消费 272.51210767、消费毛利 91.68394339、毛利率 25.17%，不需要期初或分类；实时金额会继续变化。旧 10 月归档仍在，部分历史存在已知倍率覆盖缺口。

用户明确选择默认自动统计口径。本轮修改 `operations-center/public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/app.js`、`public/index.html`：默认自动统计主站消费、启用供应商实际消费、消费毛利及毛利率，趋势和每日列表复用原 `/api/cost-analysis/daily-profit` 与持久历史，不受精细核算起点约束，不要求分类和期初。充值额度和当前用户余额独立加载，失败不遮挡已取得的消费统计；自动充值下钻直接查询原主站接口，精细核算仍查已同步归档。原经营视图更名精细核算，与现金和核对入口保留可选；余额辅助查看不强制进入核算。补强切换期间旧请求隔离，保留轮询及离页失效，更新静态资源版本。无后端、数据结构、配置或供应商监控源码变化，无新环境变量或迁移。

扩展 `operations-center/scripts/accounting-browser-check.cjs`，验证默认不调用精细核算接口、核算起点前 31 天历史照常展示、充值 / 余额慢请求及失败不阻断统计、快速切换的旧核算响应不覆盖自动视图、两种充值用户分页 / 搜索 / 记录下钻、日表分页、图表非空及图例留白、原记账可见性 / 默认 CNY / 期初核对、供应商成本缺失仍不输出毛利。更新 `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis-redesign.md`、`docs/cost-analysis.md`、`docs/metrics.md`，明确自动统计无需人工核算，以及消费毛利和现金实收利润的差异。

验证：运营中心完整 319 项测试、`npm run check`、`git diff --check` 通过；Playwright 在 1440px / 390px / 320px 完整流程通过，无页面脚本错误或整页横向溢出，桌面和手机截图已检查。本轮未改供应商监控，未重复其完整测试。测试使用隔离 SQLite / PGlite 和模拟上游，不连接生产，不写真实资金；本地示例预览仅供查看。

限制：自动消费毛利含赠送及订阅计费额度，未扣其他运营费用，不作为现金利润；缺真实成本、历史倍率或用量时仍为空并自动重试，不能为消除提示捏造零值。旧分类、期初、手工账与日统计均保留；主站已清理且未归档的数据不能恢复。本轮不提交 / 推送或部署，不改写服务器账目；保留之前独立生产记录、订阅手册及其他无关变更。

用户随后明确要求提交 GitHub。本次将上述自动统计改造、浏览器回归、配套文档及本节记录提交并推送 extra main，沿用此前已通过的 319 项测试、语法检查及三种视口验收。推送前 fetch 核对远端；独立生产维护记录、订阅手册、其他工程及无关图标保留本地，不纳入本次提交。沿用现有 Actions 门禁与 GHCR 镜像流程，构建 / 发布状态以本次提交 SHA 的 Actions 为准；本次不部署服务器或修改生产资金 / 配置。

## 2026-11-01：成本分析经营核算实现

用户明确要求开发成本分析改版。本轮继续已有未提交实现，在既有 operations-center 中增加经营分析、现金收支、余额与核对及记账抽屉；保留自动额度用户与兑换记录下钻，不直接修改主站余额或使用记录，不连接生产、不部署。保留全部无关变更，包括订阅手册、诊断记录、其他项目和图标。

涉及文件：`operations-center/src/accounting-store.js`、`src/services/accounting-source.js`、`src/services/accounting-service.js`、`src/app.js`、`src/server.js`、`src/provider-monitor-client.js`、`src/services/cost-analysis-service.js`、`src/services/daily-profit-service.js`；`public/cost-accounting-ui.js`、`public/cost-accounting.css`、`public/app.js`、`public/index.html`；`provider-monitor/src/server.js`、`src/services/daily-cost-service.js`。独立 accounting.sqlite 保存源记录、分类、期初、规则、结果及审计，原账本保留；主站只读，供应商余额只读已有监控快照。优惠充值采用每日加权实收分摊，费用按自然日归属，缺来源 / 成本时不输出完整利润，核算不再减去当前余额。

测试与工具：新增 `operations-center/tests/accounting.test.js`，使用真实 SQLite、PGlite SQL、管理员 HTTP 会话及 CSRF 验证核算、持久化和接口；更新 `tests/frontend-layout.test.js`、`tests/provider-monitor-client.test.js`、`provider-monitor/tests/daily-cost.test.js`。新增 `operations-center/scripts/accounting-preview.cjs` 及 `scripts/accounting-browser-check.cjs`，提供隔离示例和桌面 / 手机浏览器验收；`operations-center/package.json` 增加对应命令及语法检查，无新生产依赖。趋势图明确顶部滚动图例及绘图区留白，避免日期标签重叠；抽屉截图按可见视口检查。

防重补强：线下兑换直接确认收款与手工关联收款双向互斥，UUID 重试幂等；后续同步发现对应线上支付时，早先手工凭证转为待核验，分类为关联已有业务后才恢复完整核算。旧手工收入分类为赠送时携带零实收价值，避免迁移后额度池错误未知。消费分配保留八位金额并守恒，订阅终止退款停止后续分摊，退款关联原收款且累计不超实收；负向兑换与退款不能重复减核算额度。

文档：新增 `operations-center/docs/cost-accounting.md` 作为新版权威操作、迁移和核算说明；更新 `operations-center/docs/cost-analysis-redesign.md` 实施状态、`docs/cost-analysis.md` 旧版兼容说明、`docs/metrics.md` 指标口径及两服务 README，保留原有 CMD Token、内部地址 / 域名和故障排查说明。

验证：运营中心完整 319 项、供应商监控完整 316 项全部通过，共 635 项；新增核算测试 27 项包括跨月继承、按实收消费、赠送、订阅、未付费用及年费分摊、退款、防重、已删除用户、来源变化、成本缺失、旧账迁移和真实只读 SQL。运营中心 npm run check、本轮供应商模块 node --check、git diff --check 通过。1440px / 390px / 320px Playwright 流程覆盖趋势非空及图例留白、31 天分页合计、额度用户分页 / 搜索 / 兑换下钻、默认 CNY、新增即展示及筛选外自动切日、期初保存即时刷新、HTML 转义、上游异常后利润未知；无脚本错误或整页横向溢出，截图已复核。浏览器验收用临时数据库、模拟用户和供应商，验收进程已关闭。

边界：需两服务配套更新并保留数据卷，无新环境变量。首次需核验旧分类与用户期初；未同步且已清理的历史无法恢复，缺少精确历史时点快照不展示历史期初 / 期末，当前余额仅独立展示。初始赠送、邀请返利等缺兑换来源时需凭证补录；自动订阅仍需核验真实服务期；混合赠送池不声称能逐笔还原赠送消耗。上游余额是当前倍率折算估值，过期 / 缺汇率时未知。本轮不提交 / 推送、不更新服务器，既有无关改动原样保留；本地预览只用示例数据。

用户随后明确授权提交 GitHub。本次将上述经营核算实现、配套供应商余额接口和等价折算修复、测试、文档及本节维护记录提交并推送 extra main。推送前 fetch 确认本地与远端一致；独立生产诊断 / 维护记录、订阅手册、其他项目与无关图标继续保留本地，不纳入提交。沿用已有 Actions 测试门禁及 GHCR 镜像发布流程，构建 / 发布状态以本次 SHA 的 Actions 为准；不部署服务器，不变更生产资金或配置。

## 2026-11-01：成本分析页面改版规划

用户要求重新规划设计成本分析页面。本轮新增 `operations-center/docs/cost-analysis-redesign.md` 规划稿，并在当前会话的可视化目录制作示例数据交互稿，明确这不是已上线功能。方案将页面划分为经营分析、现金收支、余额与核对，区分确认收入、消费额度、现金收付和预付 / 预收存量；定义费用所属期间、收入分类关联、历史数据待分类、缺失数据待核验和受影响日期重算，保留用户 / 兑换记录下钻、默认当月按日及凌晨一点归档设计。

本轮仅新增设计文档和本节记录；不改业务源码、配置、测试、原账本或生产数据，不连接服务器、不提交 / 推送或部署。独立交互稿使用示例数据，浏览器验收不代表业务功能已完成。

验证：独立交互稿通过桌面、390px / 320px 手机宽度及深色外观检查；视图切换、用户搜索与兑换下钻、供应商充值不计经营成本、费用付款日与所属日期分离、未知成本 / 收入保留空值、日详情及周趋势交互通过，无页面脚本异常或整页横向溢出。仅执行交互稿验收及文档差异检查，不把它等同运营中心业务回归。

用户随后明确要求提交 GitHub，本次只提交上述设计文档及本节维护记录到 extra main。交互示例保留会话目录，业务功能尚未实现；其他生产诊断记录、订阅手册及无关文件保留本地，不纳入提交，不部署服务器。

## 2026-11-01：apiclub 登录验证与 Token 自动续期诊断

用户要求从服务器连接 apiclub，确认账号登录拦截原因、评估免交互登录及 Token 自动续期方案。本轮只查询诊断和分析方案，没有修改业务源码、生产配置、凭据或会话；不部署 / 重启服务、不提交 / 推送。SQLite 使用 readonly / query_only，凭据仅在服务器进程内解密做字段格式与 JWT 时效布尔检查，不输出 Token、密码、邮箱或绑定指纹。外部仅查询公开设置，并各发送一次使用合成不存在账号 / 合成无效 Refresh Token 的认证请求，不使用真实 Refresh Token 发起轮换或重试登录。

核验时刻约北京时间 2026-11-01 17:15–17:22。监控运行 revision `6ea7df90c4f43a0ba2642c451588be6f39219bce`；apiclub 启用，认证模式 `token_pair`，定时检查间隔 15 分钟。公开 `/api/v1/settings/public` HTTP 200 且 `turnstile_enabled=true`；缺少人机验证的 `/api/v1/auth/login` 在验证密码前返回 HTTP 400 / `TURNSTILE_VERIFICATION_FAILED`。这是上游应用的登录验证码要求，不是整个域名不可达或简单请求头不匹配。未发现可依赖的纯 HTTP 免验证登录路径；稳定接入应使用上游认可的集成策略，或人工验证后使用官方 Token 刷新流程，不把验证码绕过作为保证。

现有 Access Token 寿命 86400 秒，于北京时间 10-31 22:47:23 到期；保存的 Token 对格式正常，没有首尾空白、包裹引号、把 Access 填入 Refresh 等明显错误。监控最后成功为 10-31 22:38；22:54 首次自动刷新失败，至本次查询共 65 条 `AUTH_EXPIRED`，明确信息为 Refresh Token 无效 / 已轮换。凭据最后变动为 10-31 09:47 的人工录入，没有之后成功轮换的保存时间。合成无效 Token 请求官方 `/api/v1/auth/refresh` 得到 HTTP 401 / `REFRESH_TOKEN_INVALID`，未要求 Turnstile；运行日志同类远端错误由真实现有适配器映射，不能把它写成“未实现自动刷新”或单纯 Access Token 过期。

上游正常轮换会立即作废旧 Refresh Token，浏览器与监控共用同组令牌、浏览器退出登录、上游撤销 / 清理等均可能导致此现象；仅监控端证据不能确认具体消费或撤销方。JWT 含非空 `bnd`，但未确认上游当前是否强制执行会话绑定；本次错误为无效 Refresh Token，不能直接归因为绑定失败。若后续明确返回 `SESSION_BINDING_MISMATCH`，应由上游按认可策略提供适合服务器的会话，不能保证复制浏览器令牌跨 IP / UA 永远可用。

现有 `provider-monitor/src/adapters/sub2api.js` 已在请求前检查 Access 有效期，并在临近过期或认证失败时用 Refresh Token 调官方刷新端点，回调加密保存新 Token 对；无效 Refresh Token 在 Token 对模式下不退回账号密码。恢复建议：从独立浏览器配置 / 无痕会话重新人工登录并取得同一会话的两个新 Token，录入“OAuth Token 对”，关闭该整个独立会话但不要点退出，日常网页登录使用另一独立会话。已经无效的 Refresh Token 不能靠定时脚本自行恢复，必须先重新授权。

可靠性补强方案（仅设计，未实现）：在既有监控服务内统一按供应商协调刷新，覆盖资产同步、日报、目录及充值登录等所有入口；提前续期、合并并发、版本核对后原子保存新 Token 对，认证失效停止无效重试并提示重新授权，避免单独外部 cron 与内置逻辑争用单次 Refresh Token。现有同步与日报各自单飞但未共享全入口刷新协调，属于后续风险，不把它推断为本次故障的已证实原因。上游若撤销或使 Refresh Token 失效，仍需人工再授权，不能承诺永久免登录。

验证：本地现有 `tests/adapter-contracts.test.js` 23 项通过，包含成功刷新并保存轮换 Token、无效 Refresh 不回退密码、Turnstile / 会话绑定分类及回调不泄露 Refresh。真实上游本轮未获得新 Token 对，因此不宣称已经恢复账号、成功完成实际 Token 轮换或绕过验证码；本轮只追加此维护记录。

## 2026-10-31：服务器日报待核验与供应商日消费诊断

用户明确要求连接服务器排查部分供应商无法获取实际消费及日报待核验。本轮仅查询诊断，不改生产源码、配置、历史倍率或资金，不部署 / 重启服务；保留全部既有本地变更。SSH 复用用户已授权的连接，认证信息不写文件或诊断输出；SQLite 使用 readonly / query_only，只选择报表、队列、供应商启停及脱敏倍率字段。上游适配器诊断仅用已有 Access Token，禁止 Refresh Token 轮换及凭据写回；另通过运营中心既有客户端执行一次正常当天只读报表查询（由运行服务照常更新其汇总缓存），不手动改写账本。

核验时间约北京时间 2026-10-31 14:27–14:36。运营中心、供应商监控均为 `6ea7df90c4f43a0ba2642c451588be6f39219bce`，健康并从 14:23 起运行；资金与用量时区均为 Asia/Shanghai，内部地址、集成 Token 及持久管理员认证已配置。监控汇率 USD=1 / CNY=1 可用。本月 10-01 至 10-30 已归档的 30 日主站消费全部已核验，均为供应商不完整；队列存在且按退避重试，不是旧镜像、缺汇率或主站消费查询失败。

| 供应商 / 范围 | 实测证据与结论 |
| --- | --- |
| `aikangs` | 唯一在昨日及当天无法取得日汇总的启用供应商；旧归档所有日期均为超时。诊断直接读取 `/api/v1/user/profile` 等待 15 秒仍超时；公开首页无凭据请求亦在 TCP 约 10ms、TLS 约 32ms 建连后 12 秒无 HTTP 首字节。确认从此服务器访问该上游的 HTTP 链路不通畅，不能仅凭此认定具体是 CDN、源站或访问拦截；现有 Token 也已于北京时间 10-28 02:14 过期，链路恢复后仍需有效刷新 / 登录。没有通过延长生产超时或写入新 Token 掩盖故障。 |
| `ailzd`、`apiclub`、`lingsu`、`tuokeapi`、`鸡出没` | 两真实日期 10-30 / 10-31 的 profile 和日汇总均 HTTP 200，单个请求约 36–254ms，取得实际金额与请求数。正常运营中心当天查询也确认这五家可折算且完整；当天汇总仍因 aikangs 未知而保持待核验，不以部分成本推断利润。 |
| `tuokeapi` 的 10-25、10-28、10-29 | 上游已返回非零实际消费，失败点是历史倍率覆盖；账号 10-29 09:33 接入，首条已确认倍率从该时刻开始，之前以及接入日零点至该时刻没有完整历史。需依据真实充值记录补齐历史后重算，不能把保存当前倍率自动视为覆盖过去。 |
| `鸡出没` 的 10-14 至 10-24 | 日消费接口正常；账号 10-24 13:27 接入，唯一已确认倍率历史从该时刻开始，之前有非零消费而缺少历史，故无法确认现金成本。更早的零消费日可以确认零成本，不代表已有过去全部倍率。 |
| `apiclub` 的 10-29 | 程序存在过度保守的误判：当天两个历史段 multiplier 均为 1，付款币种字段从 CNY 变为空（回退 USD）；在实际 USD=1 / CNY=1 下，复用真实 convertCost 两段折算 CNY 的单位系数同为 1。现实现比较 multiplier / currency 元组数量，误提示“当日充值倍率发生变化”；应比较完整覆盖后的实际目标币种系数并区分币种变化，不绕过真正缺失的历史。该日实际消费 1.3497645706 已成功读取，并非上游故障。本轮仅确认缺陷，未修改或部署修复。 |
| 未启用的四家 | `ai.max66.xyz`、`ai2api`、`hubway`、`wanfaai` 按用户要求排除，即使存在旧汇总也不计入新日报；这不是获取失败。 |

结论：当前总额待核验的首要阻塞是 aikangs；历史另有接入前倍率缺口和 apiclub 等价折算误判三类独立原因。建议分别恢复上游访问 / 认证、凭实际记录确认历史倍率、修正等价折算判断，完成后重算对应日期。此诊断不保证未接入或被停用上游已覆盖所有主站请求。本轮仅新增本地维护记录，不提交、推送或部署，不把历史缺口回填为假定成本。

## 2026-10-31：每日真实收入归档与统一趋势

用户要求排除未启用定时检查的供应商，按资金时区每日 01:00 统计前一日并入库，当日实时查询，历史列表读取本地归档，并将原余额消费趋势替换为同口径的主站消费、供应商消费和真实收入。实现及测试期间不连接生产、不部署、不操作余额，保留无关变更。

| 文件 | 本轮改动与必须保留的约定 |
| --- | --- |
| `provider-monitor/src/services/daily-cost-service.js`、`tests/daily-cost.test.js` | 账号日汇总仅查询 `enabled=1`（启用定时检查）的供应商，停用且仍有历史采购台账、汇总缓存的供应商不请求、不计入。响应新增 `providerFilter=scheduled_enabled`；全部未启用时保持待核验，不凭空认定零成本。测试覆盖停用供应商已有历史数据与异常的排除。 |
| `operations-center/src/daily-profit-store.js`（新增） | 独立 `daily-profit.sqlite` 保存按数据源 / 时区 / 日期唯一的日报、持久补算队列及日程游标，使用 WAL / FULL。任务版本与五分钟租约阻止旧计算覆盖新重算，失败退避一分钟至最多一小时，重启后恢复；不写主站资金、原成本台账或明文凭据。 |
| `operations-center/src/services/daily-profit-service.js`（新增） | 按 `FINANCE_TIMEZONE` 每日 01:00 排队统计前一天，启动及定期检查补排漏日。历史缺口立即返回待统计并后台每批最多补算三天；零点至一点的昨日延至一点，未来日期不请求。当日普通查询 / 刷新强制实时读取，同日并发合并；历史进度轮询复用最近一次当天结果。刷新历史异步唯一覆盖，失败保存待核验并重试；历史保留统计时的供应商范围、倍率、汇率和完整性。后台监控读取器按身份 / 凭据隔离复用五分钟，错误失效，不将浏览器 Token 写入归档。 |
| `operations-center/src/services/cost-analysis-service.js` | 保留既有单日计算器，新增统一日报、合计及日 / 周 / 月 / 年趋势构造，金额使用 Decimal、保留八位小数，未知向周期传播，利润率以合计计算。严格验证供应商启用筛选声明，公开同契约读取器供后台复用；`include_consumption=0` 允许页面跳过已停用图表的历史用量 SQL。主站全部消费仍排除 ID 1，真实收入为主站消费减供应商消费，不扣手工台账或当前余额。 |
| `operations-center/src/server.js`、`src/app.js`、`package.json` | 在既有进程中初始化归档库并启停日报服务，后台停止时只等待当前日，HTTP 退出后再关闭数据库；日报路由保留管理员认证与 no-store。新归档、服务和计算器纳入语法检查，无新增依赖或环境变量。 |
| `operations-center/public/app.js`、`public/index.html` | 将原余额消费趋势替换为主站消费、供应商消费和真实收入，列表与趋势使用同一日报。展示今日实时 / 已归档 / 待统计及重试状态和计算时间；后台补算期间仅轮询日报，不反复读取手工台账或当天上游。保留请求版本检查、离页 / 退出取消轮询与手机表格滚动，更新 app.js 资源版本。 |
| `operations-center/tests/daily-profit.test.js`（新增）、`tests/cost-consumption.test.js`、`tests/cost-analysis-ui.test.js`、`tests/frontend-layout.test.js` | 覆盖真实 SQLite 持久化、历史查询不计算、当天实时 / 并发 / 轮询、未来日期、01:00 / 夏令时 / 停机补排、凭据轮换隔离及短期 SSO 复用、失败退避 / 重启 / 幂等替换、租约 / 旧任务拒绝、真实 HTTP 鉴权与 no-store、各粒度未知传播、跳过旧 SQL 和列表 / 图表一致性。 |
| `operations-center/README.md`、`docs/cost-analysis.md`、`docs/metrics.md`、`provider-monitor/README.md` | 说明启用筛选、归档与实时边界、后台补算 / 刷新 / 重试、认证与资金时区、历史配置快照、数据卷备份及两服务配套更新。 |
| `operations-center/data-preview/daily-summary-qa-20261031.cjs` 及 `daily-archive-*.png`（忽略的本地验收文件）、`CUSTOMIZATIONS.md` | 扩展既有隔离浏览器验收并记录结果；真实 PGlite SQL、SQLite 监控与归档、两种真实适配器及本地 HTTP，模拟上游、不使用公网或生产凭据。保留全部无关变更。 |

验证：运营中心完整 291 项、供应商监控完整 313 项测试全部通过，运营中心 `npm run check`、监控日汇总服务 `node --check` 及 `git diff --check` 通过。1440px 桌面 / 390px 手机浏览器验收验证首次待统计到后台自动更新、停用供应商排除、持久历史读取、日 / 月趋势与列表一致，以及重算失败后利润待核验；无页面脚本错误或整页横向溢出，手机表格内部滚动，截图已复核。隔离环境已归档三日报告读取分别约 6.04ms / 3.60ms，无上游请求或主站 usage SQL；仅为本地验收测量，不代表生产性能。验收服务、浏览器和临时数据库均已关闭并清理。

更新要求：两服务配套更新以支持新筛选声明，保留运营中心数据卷和新增日报库；无人值守需可用集成 Token 或持久管理员认证，单次浏览器 SSO 不保证凌晨可用。首次访问缺失历史会后台补算，历史结果在重算前保持保存时口径；已清理的源明细无法靠重算恢复。本轮未提交、推送、发布或部署。

用户随后明确授权提交 GitHub。本次据此将每日真实收入归档、供应商启用筛选、统一趋势及相关测试 / 文档和本节台账提交并推送 extra main；推送前 fetch 确认与远端同步。沿用现有 Actions 测试门禁和 GHCR 镜像发布流程，构建 / 发布状态以本次提交 SHA 的 Actions 为准。订阅配置手册、独立生产维护台账及无关工程 / 文件保留本地，不纳入本次提交；不更新服务器或操作资金。

## 2026-10-31：上游账号每日消费汇总

用户要求成本分析直接读取上游每日消费汇总，兼容 Sub2API 与 New API。本轮仅本地实现与隔离测试，保留已有未提交改动；不部署、不扣余额、不改生产账本。供应商账号日汇总与原 Key 明细账本分开，日报只使用一种来源，避免重复叠加。

| 文件 | 本轮改动与必须保留的约定 |
| --- | --- |
| `provider-monitor/src/adapters/base.js`、`src/adapters/sub2api.js`、`src/adapters/one-api-family.js` | 增加账号日汇总能力及严格数值校验。Sub2API 使用用户身份和 `/api/v1/usage/stats` 的 `total_actual_cost`，不取标价；New API 使用 `/api/log/self/stat` 的消费 `quota / quota_per_unit`，验证真实额度单位，结束秒排除次日零点，不把 RPM / TPM 当全天总量。仅 API Key 的 Sub2API 及其他适配器明确不支持，不回退 Key 日志。 |
| `provider-monitor/src/services/daily-cost-service.js`、`src/services/gross-profit-service.js`、`src/server.js` | 新服务接管集成与管理员每日成本接口，沿用原认证和参数 / 汇率校验，返回 `source=upstream_daily_summary`、`scope=account`。按资金日读取账号全部 Key 消费，原采购账本、毛利和计费核查不叠加或改写。覆盖完整且已确认的历史充值倍率、币种和汇率才折算现金成本；日内倍率变化、历史缺口、重复账号及无效金额保留待核验，只有有效零消费确认为零。一并保留原明细统计中有界复用时区日期格式器的性能修复。 |
| `provider-monitor/src/db/index.js` | 版本 34 自动新增 `provider_daily_cost_summaries`，按供应商 / 日期 / 时区唯一覆盖保存原始汇总和账号 / 配置 HMAC，不存明文身份或凭据，不改旧采购台账。 |
| `operations-center/src/services/cost-analysis-service.js`、`src/provider-monitor-client.js`、`public/app.js`、`public/index.html` | 只接受新账号汇总来源，按资金日逐日查询，一份报表只交换一次 SSO 会话、会话不跨用户缓存；单日失败保留成功日期，连续三次失败或全局错误有界停止，按错误码提示原因且不暴露上游错误。页面显示账号范围和汇总时间，刷新按钮传 `refresh=1`；以递增请求标识丢弃过期响应及错误，避免慢整月查询覆盖最新日期筛选。更新 app.js 资源版本。 |
| `provider-monitor/tests/daily-cost.test.js`、`tests/database-migration.test.js`、`tests/gross-profit.test.js` | 新增两真实适配器契约、无 Key / 日志拉取、独立快照替换及持久化、跨午夜 / 夏令时、刷新失效、历史倍率 / 汇率、重复账号、凭据变更 / 安全轮换、失败预算 / 冷却 / 脱敏、迁移与真实 HTTP 鉴权测试，保留旧账本回归。 |
| `operations-center/tests/cost-consumption.test.js`、`tests/provider-monitor-client.test.js`、`tests/cost-analysis-ui.test.js` | 验证新来源及账号范围、拒绝旧账本响应、日期筛选和强制刷新传递、供应商更新时间，以及旧日期请求晚到或失败不覆盖新结果。 |
| `operations-center/README.md`、`docs/cost-analysis.md`、`docs/metrics.md`、`provider-monitor/README.md` | 记录上游端点、完整账号范围、凭据要求、时间边界、缓存 / 刷新、历史倍率及汇率、失败排查、v34 自动迁移和两服务配套更新。 |
| `operations-center/data-preview/daily-summary-qa-20261031.cjs` 及截图（忽略的本地验收文件）、`CUSTOMIZATIONS.md` | 真实 PGlite 主站 SQL、SQLite 监控、两真实适配器与本地集成 HTTP 的桌面 / 手机验收，模拟上游响应，不使用真实凭据或公网请求；维护本轮实施与验证记录。 |

读取与可靠性：当天缓存 60 秒、历史日期 1 小时，跨午夜重取前一日完整汇总；刷新绕过成功缓存，失败使旧快照失效，不用旧金额冒充成功。并发相同读取合并，供应商串行处理自身令牌轮换，沿用有界全局并发；单家最多 5 秒、整份监控请求约 8.5 秒读取预算、不自动重试，超时 / 限流 / 认证 / 验证码失败冷却 30 秒。失败保留其他供应商数据，缺失成本及利润不当零。返回脱敏原因，不返回地址、凭据、账号 HMAC 或原始上游错误；上游账号混有其他业务也会纳入，未接入供应商无法自动发现。

验证：供应商监控完整 312 项、运营中心完整 279 项测试全部通过，共 591 项；运营中心 npm run check、本轮服务 / 适配器 / 迁移语法检查及 git diff --check 通过。1440px 桌面 / 390px 手机 Playwright 验证三日主站消费、两上游实际汇总、历史倍率与汇率、亏损及零分母、默认折叠明细 / 更新时间、刷新失败后待核验、最新日期请求优先；放入大额旧采购账本仍不重复计入，无未捕获页面错误或整页横向溢出，手机表格内部滚动。截图已复核，验收浏览器、两个本地服务和临时数据库均已关闭 / 清理。

边界：本轮不连接生产，不变更生产配置、已保存凭据或资金；无需新增环境变量或依赖，沿用已有监控地址、Token / SSO、账号凭据、历史倍率和汇率，数据库自动迁移。上线需配套更新运营中心和供应商监控；本轮不部署，不代表真实供应商接口已全部完成现场验证。

用户随后明确授权提交 GitHub，本次据此将账号日汇总改造、相关逐日查询 / SSO / 错误提示修复、测试、文档和本节台账提交并推送 extra main。推送前 fetch 确认本地与远端一致，沿用现有 Actions 测试门禁及 GHCR 镜像流程，构建 / 发布结果以本次 SHA 的 Actions 为准。订阅配置手册、独立生产维护记录及无关工程 / 文件保留本地，不纳入本次提交；不更新服务器或操作资金。

## 2026-10-31：三条不降智线路共享订阅操作手册

用户要求在已核对 Sub2API 源码的基础上输出配置手册，接受满额正利润，不再要求 15%。新增 `operations-center/docs/subscription-three-lines-setup.md`，描述一个 composite 订阅组、一份 199 记账额度、199 元 / 30 天售价、三个账号归属别名和 10% / 2% / 1% 优惠；列出当前九个账号的归属快照、18 条每百万 Token 价格、272k 长上下文区间、用户范围 Standard 档位过滤、CNY 实付核对、测试验收、成本暂停线与恢复步骤。手册位于既有运营中心文档目录；没有新增运营脚本或把编排移入核心。

本轮服务器仅只读查询账号、模型价卡和支付数值，不写生产配置、凭据或资金，不发收费模型请求。保留核心和 extra 两仓库既有未提交改动；本轮只新增手册及本台账说明，没有修改业务源码、运行配置或测试。按最高采购倍率 0.11 / 0.17 / 0.20、2% 手续费及 7 元分摊和预留复算，最差满额余款约 15.42 元；明确该费用分摊是测算假设，现有文本订阅缺少通用在途预占，不能宣称绝对成本硬封顶。

验证：源码与表单单位核对、18 条价格和盈亏公式复算、文档格式检查通过；补充执行核心现有 Fast 全档位过滤、用户规则优先级、区间倍率、服务档位分项计费和订阅 CNY 直付的定向 Go 测试通过。完整配置后的真实请求、额度耗尽、上游账单及支付回调验收仍待配置人员执行；未提交、推送、发布或部署。

## 2026-10-31：逐日读取供应商消费与逐家验证

用户要求验证按日查询并逐一核对供应商消费。沿用已授权的服务器只读排查，不部署或重启服务、不改生产账本或凭据；上游验证只请求已有账号的 Key 目录与用量日志，不发模型请求，不轮换已保存的 Refresh Token，诊断过程中获得的临时登录信息不写入数据库。

| 文件 | 本轮改动与约定 |
| --- | --- |
| `operations-center/src/services/cost-analysis-service.js` | 供应商消费按资金日逐日请求，每次 from=to，日期不重叠；单日失败保留其他日期结果，连续失败有界停止，身份或接口全局错误立即停止，不以缺失数据推断利润。 |
| `operations-center/src/provider-monitor-client.js` | 增加报表内复用的每日消费读取器，SSO 每份报表只换取一次监控会话，避免逐日重新登录触发 20 次 / 15 分钟限制；会话不跨用户或全局缓存，原 getDailyCosts 契约保留。 |
| `provider-monitor/src/services/gross-profit-service.js` | 有界复用日期时区格式化器，去除每条账本记录创建 Intl 对象的性能瓶颈；保持资金日、日周月分桶、历史倍率、汇率与完整性核验口径。 |
| `operations-center/tests/cost-consumption.test.js`、`tests/provider-monitor-client.test.js`、`provider-monitor/tests/gross-profit.test.js` | 验证逐日无重叠、成功日期保留、失败隔离与有界停止、一次 SSO 和用户隔离、时区 / 夏令时边界及格式化资源复用。 |
| `operations-center/README.md`、`operations-center/docs/cost-analysis.md`、`provider-monitor/README.md`、`CUSTOMIZATIONS.md` | 更新逐日读取与认证说明，区分实时上游日志可读、已同步成本可读与完整利润已核验，记录本地及生产只读验证结果。 |

验证：运营中心完整 276 项、供应商监控完整 298 项测试全部通过，共 574 项；运营中心 npm run check、三个修改源码文件 node --check 及 git diff --check 通过。没有新增环境变量、依赖或数据库迁移。

生产只读验证：从运营中心容器使用真实集成客户端、现有 Token 和默认 10 秒超时，对 2026-10-01 至 10-31 发出 31 次 from=to 的日请求，全部成功并通过日期 / 来源 / 范围核对，最慢 5035ms；未优化的现有服务串行合计 43095ms。接口成功不代表成本已核验，现存同步缺口仍使各日完整利润不可确认。

金额一致性：在监控容器独立只读 Node 进程、同一 SQLite 快照和固定报表时刻下，仅在内存加载本地实际修改的日期格式化函数。2026-10-30 原实现 1633ms、优化后 209ms，完整 JSON 完全一致；优化后的整月计算 4200ms，31 次逐日合计 4272ms，全部日期的金额、供应商拆分、已记录成本、请求数和完整性状态与整月返回逐项完全一致，两个结果 SHA-256 相同。未改服务器源文件、运行服务或账本。

逐家上游只读验证窗口为 2026-10-31 00:00 至 00:56:25（Asia/Shanghai），只查询受监控 Key 的目录与日志：ai.max66.xyz、ai2api、ailzd、hubway、tuokeapi、wanfaai、鸡出没这 7 家在该窗口完整可读；lingsu 部分 Key 限流，结果截断；aikangs 请求超时；apiclub 要求验证码。该窗口可读不代表历史已完整同步，尤其 ailzd / lingsu 已有截断，其他历史覆盖缺口也未补齐；不得把缺失成本当零或宣称全部供应商整月利润准确。

本轮修复仅本地完成，未提交、推送或部署；生产无文件、配置、账本或已保存凭据变更。

## 2026-10-31：服务器只读排查每日消费不可用

用户明确授权连接服务器排查。本轮 SSH 只读核对容器镜像 revision、有效配置、真实集成 HTTP、SQLite 查询计划和同步覆盖；不保存登录密码、集成 Token 或供应商凭据，不部署、不重启、不改生产配置或资金数据。与下节较早的本地汇率复现区分：服务器当前两服务均为 `e93ab60313e24d1ec896ebabfd7c26fa8c5d00e6`，实际汇率已经是 USD=1 / CNY=1，供应商目录 200，因此当前服务器故障不能再归因为缺 CNY 汇率或只更新一个服务。

实际运营中心集成请求超时为 10000ms；默认整月消费请求复现 `PROVIDER_MONITOR_TIMEOUT`，独立只读探测把客户端等待延长到 35 秒仍超时，不能仅靠略增超时解决。2026-10-30 单日接口实测 1485ms 返回 200，但因供应商同步覆盖不完整仍为待核验。只读账本中约 45.8 万条有效费用、10 月约 36.1 万条；查询计划已使用 `provider_cost_profit_window` 索引。定位到现有 `gross-profit-service.js` 为每条费用重新构造 `Intl.DateTimeFormat`：在独立只读 Node 进程、同一 SQLite 快照和固定报表时刻下，单日原实现 1625ms / 12535 次格式器构造，临时复用格式器后 223ms / 3 次构造，单日完整 JSON 完全一致，复用后的整月只读计算 5286ms。对照只影响诊断进程内对象，未修改运行服务或服务器文件；正式性能修复尚未实现或部署。

同时发现 `ailzd` / `lingsu` 日志同步截断，`aikangs` 最后成功同步停留在 10 月 27 日并存在超时，`apiclub` 需要验证码且日志覆盖停留在 10 月 28 日，另有供应商仅覆盖部分日期或没有日志同步状态。即便接口超时解决，这些缺口仍会使对应成本 / 利润保持未知，不能通过汇率设置或把缺失当零来解决。发现充值倍率并非全部为 1（如 hubway=10、ai.max66.xyz=1.1），保留实际检测与历史冻结记录，不按口述情况擅自覆盖。

## 2026-10-31：每日供应商消费失败原因与汇率排查

用户反馈服务器可展示供应商但每日消费提示不可用。本轮先以隔离数据库和本地 HTTP 复现：默认显示 USD、汇率仅 USD=1 时，供应商列表返回 200，CNY 每日消费返回 400 / CURRENCY_RATE_MISSING；旧实现 catch 将其吞成通用提示。该复现不等于已确认生产原因，本轮不连接或变更生产、不修改汇率或真实账本。

| 文件 | 改动与必须保留的约定 |
| --- | --- |
| `operations-center/src/services/cost-analysis-service.js` | 按稳定错误码与 HTTP 状态区分缺汇率、缺地址 / 认证、接口旧版或响应不兼容、超时、连接及上游异常，给出明确处理入口；不暴露上游原始错误、URL 或凭据，不把失败或不完整消费变成零。 |
| `operations-center/tests/cost-consumption.test.js`、`provider-monitor/tests/gross-profit.test.js` | 验证错误分类和脱敏，复现同一 Token 下供应商列表可读但 CNY 消费缺汇率，并核对补全测试汇率后接口可读；全部使用隔离数据。 |
| `operations-center/README.md`、`operations-center/docs/cost-analysis.md`、`provider-monitor/README.md` | 说明供应商目录与每日成本接口、同步账本与实时上游读取的区别，补齐汇率方向及缺 CNY 的排查步骤，核对实际导航为“设置与备份 → 运行设置”；不擅自调整默认币种或配置实际汇率。 |
| `CUSTOMIZATIONS.md` | 记录本轮改动、复现证据、验证及本地 / 生产边界，保留既有未提交维护记录和无关工程。 |

验证：运营中心完整 273 项、供应商监控完整 297 项测试全部通过；运营中心 npm run check、消费服务 node --check 及 git diff --check 通过。隔离 HTTP 测试确认同一 Token 可读取供应商目录，但默认配置请求 CNY 消费得到 400 / CURRENCY_RATE_MISSING，补齐测试汇率后接口返回 200 且正确折算金额，缺同步覆盖时成本仍为 null。服务测试覆盖错误分类、上游错误脱敏、旧版或异常响应与重复日期；保留主站消费，失败时不伪造供应商成本或利润。没有新增环境变量、依赖或前端资源改动，本轮未提交、推送、发布或部署，尚未确认服务器实际错误原因。

## 2026-10-30：成本分析每日真实收入

用户要求用当前日期范围的每日主站实际消费减各供应商实际消费，替换原周期明细。本轮仅本地实现和隔离验证，保留本文件既有未提交生产维护记录、其他工程与无关文件；不部署、不连接生产或执行资金写入。原计费核查、CSV 后台任务和主站原生资金事务不变。

| 文件 | 改动与必须保留的约定 |
| --- | --- |
| `operations-center/src/services/cost-analysis-service.js` | 新增逐日利润只读报表；主站消费为所选资金日内全部 `usage_logs.actual_cost`，排除用户 ID 1，包含余额与订阅使用记录，不因删除用户抹除消费；与原有余额消费趋势分开。供应商成本来自已同步采购台账，数据或币种未核实时不把成本当零、不推断利润；不重复扣手工台账。 |
| `operations-center/src/provider-monitor-client.js`、`src/app.js` | 复用既有集成 Token 或管理员 SSO，增加供应商每日消费读取与管理员每日利润 API，保留超时和认证边界。 |
| `provider-monitor/src/services/gross-profit-service.js`、`src/server.js` | 复用原有采购台账的 active / comparable 仲裁、历史充值倍率与配置汇率，新增脱敏只读每日成本；按运营中心资金时区聚合，返回供应商拆分、同步覆盖和未确认金额状态，不调用模型或触发同步。新接口严格要求源 / 目标币种有确认汇率，不沿用显示币种变化时的 USD 默认 1；缺费用、负费用或未确认倍率不算已核验。原毛利接口行为保留。 |
| `operations-center/public/index.html`、`public/app.js`、`public/styles.css` | 移除周期明细，固定逐日展示日期、主站消费、供应商消费、利润、利润率、请求数与核验状态，支持供应商拆分复核；粒度不改变每日列表。仅更新本次涉及的资源版本。 |
| `operations-center/tests/cost-consumption.test.js`、`cost-analysis-ui.test.js`、`provider-monitor-client.test.js`、`server.test.js`、`frontend-layout.test.js`；`provider-monitor/tests/gross-profit.test.js` | 验证真实 SQL、日界线 / 时区、管理员排除、订阅与删除用户、供应商去重 / 倍率 / 汇率 / 缺失 / 截断覆盖、鉴权、逐日列表与手机展示；不操作真实余额。 |
| `operations-center/data-preview/daily-profit-qa-20261030.cjs`（忽略的本地验收脚本与截图） | 隔离 PGlite 主站、SQLite 供应商监控、真实只读集成 HTTP 和浏览器端到端核验；只绑定本地临时端口，完成后关闭两个服务并清理临时数据库，不连接生产或发送推理。 |
| `operations-center/README.md`、`docs/cost-analysis.md`、`docs/metrics.md`、`provider-monitor/README.md`、`CUSTOMIZATIONS.md` | 记录每日公式、真实采购成本、同步覆盖与同币种要求、兼容及配套更新范围。验证完成后补充结果。 |

验证：运营中心完整 271 项、供应商监控完整 297 项测试通过；运营中心 npm run check 及本轮新增接口 / 服务文件 node --check 通过；git diff --check 通过。供应商监控原有 key-probe 恢复间隔测试首次全量偶发失败，单独 9 项及第二次完整 297 项均通过，未修改无关探测逻辑。1440px 桌面 / 390px 手机 Playwright 使用真实 PGlite SQL、SQLite 采购账本和新供应商 HTTP 接口验证管理员排除、订阅消费、历史倍率 / 汇率、亏损和零分母、按月查询仍保留日表、供应商详情、截断后利润待核验；无未捕获页面错误或整页横向溢出，手机表格内部滚动，说明和详情默认折叠。截图已复核，保存在忽略的 operations-center/data-preview/daily-profit-*.png；两个验收服务及临时数据库均已关闭 / 清理。

边界：沿用主站 CNY 额度金额约定，列表仅 CNY；监控只能核验已配置供应商，未接入上游无法自动发现。今日日志未覆盖当前时刻或历史日期缺完整覆盖时仍为待核验，不把有一部分账本记录误认为全天完整。需要运营中心与供应商监控配套更新，沿用既有地址、Token / SSO、倍率与汇率配置，无新环境变量或数据库迁移。当前仅本地实现，未提交、推送、发布或部署，不代表生产已更新。

用户随后明确授权提交 GitHub。本次只将本节每日真实收入实现、测试和文档提交并推送 extra main；推送前 fetch 核对远端，沿用原有 Actions 测试与 GHCR 镜像流程，构建 / 发布结果以本次提交 SHA 的 Actions 为准。此前独立生产维护台账、无关工程和文件保留本地，不纳入本次提交；本次不部署或操作生产资金。

## 2026-10-25：修复满血 AI HTML 审核 HTTP 400 与管理员诊断

用户要求修复降智检测审核不可用，并随后授权提交 GitHub。本轮只提交降智检测及对应台账，保留运营中心、独立生产台账及其它无关未提交改动；推送至 main 后沿用现有 Actions 构建镜像，不部署，不改 Sub2API 源码、生产配置或历史记录。

根因：满血 AI 当前公开 API 文档已与旧教程不同。`pelican` 用于上游生成，提交已有作品必须使用 `html` 模式，并携带 `base_url`、`api_key`、固定 `model=gpt-6-astra`。旧格式实际返回 HTTP 400 / `model is required and must be gpt-6-astra for pelican, creative and html`。官方文档明确 HTML 模式是源码分类器，不调用上游、不消耗上游 Token，也不是真正的截图视觉判断。

| 文件 | 本轮改动与后续必须保留的约定 |
| --- | --- |
| `degradation-detector/src/visual-config.js`、`src/config.js` | 仅识别官方 HTTPS origin 与 `/api/v1/tests` 路径，将已有配置自动归一为 HTML 分类与固定模型字段；生成模型不变，非官方兼容接口保留原协议与可配置基准。无新增环境变量或迁移。 |
| `degradation-detector/src/visual-review.js` | 提交已保存 HTML，固定发送非真实的 URL / Key 占位值满足官方格式校验，不转发用户或分组生成凭据，不进入上游生成模式；轮询校验实际 HTML 基准、任务 ID 和最终结论，正常 / 疑似降智 / 无法判定映射不变。HTTP 400 / 422、401、403、404、413、429、重定向与 5xx 分别给出通用错误，不误记正常或降智，不自动重发提交。 |
| `degradation-detector/src/review-http.js` | 非成功响应仅限时 2 秒读取最多 8 KiB JSON，提取错误码和最多 300 字符说明；过滤已知凭据、Key 模式、长令牌、URL、邮箱、控制字符及包含源码的消息。保留 HTTP 状态，不保存整段正文；DNS 固定公网、禁止重定向及原总超时保持。 |
| `degradation-detector/src/server.js`、`src/store.js` | 脱敏审核诊断只加入现有管理员分组历史，沿用实时角色及分组授权；普通用户结果列表、详情及预览不返回诊断。公开结果仅新增安全枚举 `method=source_classifier` 标识实际方法，旧记录的 HTTP 状态可供管理员查看，缺失说明不编造。 |
| `degradation-detector/admin/app.js`、`public/app.js` | 官方接口的基准与模型字段自动填充且只读，其它兼容模型字段可编辑；管理员历史展示转义后的提交 / 查询、状态码及脱敏说明。结果详情明确显示源码分类及其依据，保留原有折叠证据、HTML 预览、人工复核及只读结果页边界。 |
| `degradation-detector/tests/visual-review.test.js`、`tests/server.test.js` | 更新官方真实请求契约与 HTML 基准；覆盖旧配置归一、不发送真实生成凭据、兼容旧异步服务和同步 HTML 服务、两种有效结论、HTTP 分类 / 大小限制 / 脱敏、管理员专有诊断、普通用户隔离与角色撤销；保留任务不匹配、超时与不重复提交回归。 |
| `degradation-detector/README.md`、`CUSTOMIZATIONS.md` | 说明新格式、固定占位值、源码分类的实际能力、旧配置兼容、管理员诊断入口和原历史不自动重判。 |

验证：降智检测完整 117 项测试通过；本机用无真实凭据的示例 HTML 调用公开 API，旧格式得到上述 400，新格式返回 202 并轮询至 succeeded；修复后的实际 VisualReviewer 模块也取得 completed / degraded，生成模型保持不变。仅圆形 SVG 的简化示例被分类为疑似降智符合其输入，不代表用户的真实分组结论。1280px 桌面 / 390px 手机 Playwright 验证固定与自定义模型控件、管理员诊断、源码分类依据、默认折叠证据及 iframe 内 SVG 渲染，无页面错误或横向溢出；使用隔离演示数据库且不发生成请求，测试服务已关闭。截图留在忽略的 `degradation-detector/data-preview/manxue-protocol-20261025/`。生产 SSH 接口探测仍被自动审批拒绝，因此没有生产侧复测或重启；不把本机实测称为服务器已修复。

## 2026-10-23：运营中心计费核查

配套 `fjiangming/sub2api` dev，核心基线 `dba770d56a0ee0ae5bad1b3dc5e11614d323163c`。
后续 AI 修改源码/配置/测试时同步记录，禁止用原作者更新覆盖本功能。核心事务、发行源和可靠性边界见相邻 `sub2api/CUSTOMIZATIONS.md`。

| 文件 | 需保留的功能 |
| --- | --- |
| `operations-center/src/services/billing-recovery-service.js` | 原生 admin API 代理、查单与用量差异、版本 CAS、补记/确认/结算编排、后台单飞、重启恢复；不写余额、不重发推理。 |
| `operations-center/src/app.js` | 管理员会话和所有变更的 CSRF，复用现有 SSO/持久认证。 |
| `operations-center/src/server.js` | 已有进程中启停恢复线程，无额外服务。 |
| `operations-center/src/config.js`、`.env.example` | OPERATIONS_CENTER_BILLING_RECOVERY_ENABLED 默认 true；没有持久管理员认证则后台不运行。 |
| `operations-center/public/index.html`、`public/app.js` | 计费核查 tab 与现有导航、刷新、退出生命周期。 |
| `operations-center/public/billing-recovery-ui.js`、`.css` | 异常列表、详情、查单差异、历史价格凭据、原生多模态记录、核查确认、结算、审计历史及手机布局。 |
| `operations-center/tests/billing-recovery.test.js` | 会话/CSRF、唯一性/历史映射、拒绝余额差额、单飞、失败隔离、重启读取持久待办。 |
| `operations-center/tests/frontend-layout.test.js` | 新增 tab 对应的导航计数。 |
| `operations-center/package.json` | 新源码纳入语法检查。 |
| `operations-center/README.md` | 入口、配置与操作边界。 |
| `operations-center/docs/billing-recovery-update.md` | 基于服务器只读核验的更新步骤：保留冻结数据库/Redis、已有网络及数据卷，修改目标服务镜像与 pull_policy，备份、按主站→运营中心顺序更新及回滚。无密码/Token，不依赖服务器 Git。 |
| `AGENTS.md`、`CUSTOMIZATIONS.md` | 未来集成时维护个性化改动。 |

每 30 秒读取核心 state=pending 的到期待办，最多 100 条。重复执行依靠核心原生 dedup 防止重复扣费；重试次数/退避在核心数据库中，12 次失败转人工核查。
只拥有浏览器 SSO 时可人工重试，后台需要持久管理员认证。查单复用 provider-monitor 的业务同步样本，不发测试推理。唯一 request ID、历史映射、未截断才确定匹配；相似时间/模型/token 不能授权扣费。
首次补记为 review，确认后 prepared，再调用原生事务写 usage_logs 和扣费。已结算案例提交最终累计用量，由核心生成差额子记录；进一步差额基于最新已结算子节点继续。没有历史价格时运营填写并提供证据。
验证：运营中心 npm test、npm run check；桌面及 390px 手机验证保存→确认→结算，无未捕获脚本错误和整页横向溢出。本次不连接生产，不补扣真实用户。

后续推送轮次只读核验了部署环境：实际主站二进制 0.2.17，冻结镜像保留 0.1.160 元数据；运营中心持久管理员认证和供应商监控集成已配置。GitHub 首次 ARM64 构建遇到 QEMU Illegal instruction，重跑已成功，未因此改动源码。更新手册只提供命令，未执行部署、数据库迁移或真实补扣。

## 2026-10-23：构建检查与核查范围说明

`.github/workflows/docker-publish.yml` 在既有测试门禁中加入运营中心 npm ci / check / test，使用与其 Docker 基础镜像相同的 Node 22.20.0；测试失败不发布各服务镜像。

`operations-center/docs/billing-recovery-update.md` 首次切换改用主站 latest 与运营中心 operations-center-latest，增加 OCI revision 与远端分支完整 SHA 核对，明确 latest 代表最新成功发行以及固定版本的可选方式；后续只需 pull / up，不需要服务器源码。`operations-center/docs/billing-recovery-behavior.md` 与 README 明确已同步样本、手动查单、四类 Token 差额、历史价格核定、后台只恢复 prepared / 缓存待办、缺少全量自动对账及金额比较的现状。此次不改变计费或查单代码，不操作生产余额。

验证：运营中心 158 项测试与 npm run check 通过，更新手册全部 6 个 Bash 命令块通过 bash -n，工作流 YAML 的运营中心测试依赖关系通过校验。

更新手册补充 latest 通道的准确回滚：备份运行容器的镜像 ID，回滚时为旧 ID 创建本地标签并将目标服务 image 固定到它、pull_policy=never。不能仅恢复 image:latest 的 Compose 来回退版本。此轮仅文档，6 个 Bash 块继续通过语法检查；未在 VPS 执行这些更新或回滚命令。

## 2026-10-23：正式镜像部署与 2FA 后台认证适配

用户授权更新生产。主站切换到 fork 0.2.17000501 / ad94ed860，配套运营中心沿用原数据卷。备份统一放在 /root/sub2api-deploy/backups/billing-fix-20261023072212，包含原 Compose / env / Nginx 配置、旧镜像身份、数据库与角色、应用和 Redis 数据、校验清单及部署事件。隔离网络的完整数据库副本恢复、迁移和两个镜像的健康检查通过后才暂停流量；在途请求归零并静置后备份和切换。PostgreSQL / Redis 容器没有重建或重启。原生 90 天保留任务在启动时清理了 5 条过期零元历史记录，已从最终备份按原 ID、原字段原样恢复；余额和已计费总额不变，未修改原保留策略，未补扣用户。

实际认证探测发现原持久邮箱密码属于开启 2FA 的账号，配置存在不代表后台能登录。`operations-center/src/sub2api-client.js` 最小增加原生 admin- 管理员 API Key 的 x-api-key 认证；凭据验证和跨来源写入前的只读探测使用受保护 admin/system/version。显式浏览器 Authorization / X-Api-Key 不叠加持久管理员凭据，保留 JWT / SSO 及写请求不跨来源重放的规则。配置沿用 SUB2API_ADMIN_TOKEN，部署复用既有 Key，不轮换其他服务的密钥，不关闭 2FA。README、更新手册同步记录认证要求、90 天保留策略和专用备份路径。6 项认证回归覆盖原生 Key、拒绝无效 Key、凭据恢复、浏览器覆盖隔离以及不重放写入；需运行全部运营中心测试和语法检查后再发布镜像。

验证：运营中心 164 项测试、npm run check 和修改后的更新手册 6 个 Bash 块语法检查通过。新增角色备份及 pg_restore --list 校验步骤，避免仅备份单库后无法在空实例重建运营中心角色权限。主站恢复接单后，生产请求已形成 settled 恢复记录、cache_pending 为 false；unknown 仍等待上游最终结果，不自动按相似请求扣费。

## 2026-10-23：所有上游超时的持久查单、用户归属与核查草稿

此轮仅本地实现，未提交 / 推送 / 发布 / 部署，未补扣真实用户，不重发推理。配套主站新增同步转上游 SSE 和历史价格快照；无供应商 / 域名限定。保留前述核心恢复、人工 review → prepared → 原生使用记录与资金同事务的约定。

| 文件 | 本轮改动及后续必须保留的行为 |
| --- | --- |
| `operations-center/src/billing-recovery-store.js`（新增） | WAL / FULL SQLite 保存异常镜像、用户 / Key / 上游账号归属、观察用量、查单结果、退避、5 分钟租约及各状态发现游标。重启续跑；已验证的部分账单在核心版本 / 用量证据变化后重新核查，原证据不丢。 |
| `operations-center/src/services/billing-recovery-usage.js`（新增） | Anthropic / Chat / Responses / Gemini / xAI / Bedrock 等数值别名、缓存 / thinking 语义；未知不当零，无效维度不当最终用量。仅可信 dispatch / 上游响应 ID 可匹配；拒绝调用方复用 ID 及其回显。 |
| `operations-center/src/services/billing-recovery-service.js` | 用户 / Key / 账号 / 请求 / 超时筛选；后台分页发现 unknown / review / incomplete 并入持久队列。每轮最多查 20 条，按历史映射定向刷新上游日志，保留费用 / 币种 / 覆盖 / 差额；有效最终标准 Token 用历史只读 quote 生成 review 草稿，不批准或扣款。原 prepared / cache_pending 继续原生重试。 |
| `operations-center/src/server.js` | 已有进程中初始化、注入、关闭 `<dataDir>/billing-recovery/billing-recovery.sqlite`，不新建服务或资金账本。 |
| `operations-center/src/provider-monitor-client.js` | 复用集成 Token 或 SSO + CSRF 调用有界的 billing-samples 刷新；不将短期浏览器 token 当后台凭据。 |
| `operations-center/src/app.js` | 新增 `/api/billing-recovery/:id/draft`，保留管理员鉴权和 CSRF；不接受余额差额。 |
| `operations-center/public/index.html`、`billing-recovery-ui.js`、`billing-recovery.css` | 展示用户 / Key / 上游账号 / 分组快照、独立的已观察 Token 与本地使用记录、完整 / 部分状态、同步 / 流式 / 断开元数据、保存的查单证据 / 费用 / 差额；筛选和草稿入口及手机布局。 |
| `operations-center/package.json` | 新增文件进入现有语法检查，无新增运行依赖。 |
| `operations-center/tests/billing-recovery.test.js`、`billing-recovery-durable.test.js`（新增） | 持久重启 / 退避 / 游标 / 租约、用户归属、Token 归一化、反回显误匹配、上游不可用 / 冲突 / 缺价阻止扣费、SSO CSRF、自动发现部分账单；后台生成草稿不审批。 |
| `provider-monitor/src/services/sync-service.js` | 按历史映射 Key 定向读取真实业务日志，串行限量 / 冷却 / 连接互斥，复用原样本与采购成本持久化，不将定向读取冒充全供应商同步。无模型调用。 |
| `provider-monitor/src/adapters/base.js` | 为账单完整性提供严格 Token 整数判定，禁止把小数、布尔、负数和异常字符串变成已确认计数。 |
| `provider-monitor/src/adapters/sub2api.js` | until 窗口、受控并发与分页间隔、按排序窗口提前停止、明确最终用量完整性；不支持的日志端点仍报不可用。 |
| `provider-monitor/src/adapters/one-api-family.js` | until 窗口保留毫秒覆盖语义、分页间隔、定向查询只接受 Key ID 归属，避免同名 Key 混入；无效或未支持的缓存 / 媒体等维度不确认为最终用量。 |
| `provider-monitor/src/services/latency-samples-service.js` | 返回费用、币种、usage_complete 与 billingCoverageComplete；历史映射有效、同步成功且覆盖完整、查询未截断才允许唯一账单匹配。 |
| `provider-monitor/src/server.js` | 集成 Token / 管理员 SSO 边界增加定向刷新接口；SSO 写操作继续受现有 CSRF 保护。 |
| `provider-monitor/src/db/index.js` | schema 33 仅新增可空 usage_complete，旧样本原计数保留而完整性未知，不伪造旧记录已验证。 |
| `provider-monitor/tests/adapter-contracts.test.js`、`billing-recovery.test.js`（新增） | 定向窗口 / 归属 / 无推理、覆盖 / 冷却 / 限流、迁移保旧、授权、严格计数及现有适配器契约回归。 |
| `.github/workflows/docker-publish.yml` | 现有镜像 build 再依赖供应商监控测试 job；使用 Docker 一致的 Node 20，运营中心仍用 Node 22.20.0；不绕过既有检查。 |
| `operations-center/docs/billing-recovery-behavior.md`、`operations-center/README.md`、`provider-monitor/README.md` | 重写已过时的“仅人工 / 仅读缓存 / 不返回金额”说明，写明新自动范围、历史价格 / 特殊维度边界、SQLite 一致性备份与三镜像升级。 |
| `operations-center/docs/billing-recovery-update.md` | 保留原首次部署步骤，补充供应商监控的同目录备份 / 原镜像 / 卷、三服务配套更新、schema 33 及生产现有超时覆盖保留；仅文档未执行。 |
| `CUSTOMIZATIONS.md` | 本节改造清单、验证、边界及后续集成依据。 |

后台查单需要已配置的主站持久管理员凭据和供应商监控集成 Token。每 30 秒原生待办最多 100 条；异常发现每状态一页 100 条，未知请求超过保护期限加 60 秒且最近一分钟无更新才处理，查单退避最长 6 小时。供应商日志定向读取按连接并发 1、分页延迟 300ms、上限 1000 条，普通冷却至少 60 秒 / 限流至少 5 分钟。查询缺覆盖、无唯一 ID、无历史映射或无最终用量均不能自动核定费用。

原生 HTTP / SSE 最终用量可独立于供应商监控生成历史标准 Token 草稿；上游单独提供最终账单时必须唯一可信匹配，且缺少缓存时长、特殊价格 / 多模态或数值冲突则转人工。上游实际费用只作证据，不当售卖费用。已结算但不完整的记录核对出差额时保留原账，由管理员向最后已结算节点补最终累计使用记录，核心生成差额子记录；后台不直接补扣。

运营中心新增 SQLite 位于已有数据卷；运行中备份应使用在线备份 API，或停止写入后归档完整目录，不能只复制主库遗漏 WAL。主站 PostgreSQL、供应商监控 SQLite、运营中心核查 SQLite 三者均需保留。新增列 / 索引不删除历史数据；更新生产只拉三个配套 fork 镜像，不拉源码，不轮换现有 Secret。历史无意图丢单不能凭相近时间 / 模型猜测用户；没有最终上游证据时只能保留已知数值待核查。

验证：运营中心 172 项、供应商监控 287 项全量测试全部通过，运营中心 check 与两服务全部 80 个 JS 源文件语法检查通过；桌面 / 390px 手机的查单 → 草稿 → 核查 → 结算交互使用本地模拟数据通过，无整页横向溢出或未捕获脚本错误。CI YAML 的 Node 20 / build 依赖与更新手册 8 个 Bash 块解析 / 语法验证通过。核心计费回归、真实 PostgreSQL 3 项和 Windows 二进制构建通过，原 service 全量 Windows 时间精度失败如核心台账所述。未运行 Docker 构建、Linux CI、真实上游推理或生产资金操作。保留无关的 `usage-leaderboard/public/assets/leaderboard.svg`，未修改它。

核心最终额外运行与 GitHub CI 相同版本的 golangci-lint 2.14.0，四个相关完整包为 0 issues，随后计费回归与 server 构建通过。两仓库最终 diff --check 通过；保留既有独立生产超时配置文档及其他未提交改动。

## 2026-10-23：CSV 自动匹配、扣费预览与确认补记

此轮仅本地实现，未提交 / 推送 / 发布 / 部署，不连接上游、不重发推理、不操作生产资金。保留此前未提交的所有功能和无关 `usage-leaderboard/public/assets/leaderboard.svg`。核心仅新增历史来源预留和列表日期过滤，见相邻核心台账；运营流程仍由本服务负责。

| 文件 | 本轮改动和后续必须保留的语义 |
| --- | --- |
| `operations-center/src/services/billing-import-csv.js`（新增） | 使用 csv-parse 解析引号 / BOM / 中英文表头及显式映射，Luxon 解析时区 / 起止时间 / 时钟修正；严格整数和大小限制，未知缓存保留未知。供应商身份摘要保留原始时间的小数精度，不随运营时区 / 时钟 / 输入缓存解释变化；重复行保守标记。 |
| `operations-center/src/services/billing-import-source.js`（新增） | 已有只读 PostgreSQL + 主站恢复列表读取原版错误、原生用量和持久意图，按账号 / ID / 模型 / 开始时间生成候选；区分多次尝试、未知耗时，合并同一次请求的多种来源。只读取无正文的关联 / 数值元数据；SQL 对 JSON null / 非数组错误列表安全处理。查询截断失败阻断，多候选不猜用户，同本地请求多行争用标记冲突。已有用量或缺本地关联 / 归属时不能整笔补扣。 |
| `operations-center/src/billing-import-store.js`（新增） | 与既有核查队列共用 SQLite WAL / FULL；新增 import_batches / import_rows，保存原 CSV、选项、轻量元数据、匹配、冻结预览、核心案件及回执。SQL 分页 / 汇总 / 预览占用查询，避免对 15000 行反复完整解析；版本 CAS、5 分钟确认租约，失败 / 已开始确认冻结匹配配置，重启可按原预览续办。没有新增资金表。 |
| `operations-center/src/services/billing-import-service.js`（新增） | 导入 / 匹配 / 预览 / 确认编排；支持手工历史模型价格、缓存时长核定及核心冻结售价只读 quote。Decimal 计算金额，最终金额按原生 float64 乘法后再量化到 8 位，避免半单位边界预览不一致。已有最终观察数值冲突、特殊维度或不支持的快照阻止预览。归属、价格证据和最终用量必须核对；预留 → usage review → prepared → 原生 settle，丢回包后重读状态，绝不直接改余额。 |
| `operations-center/src/server.js` | 初始化导入 store / source / service，复用同一数据库与现有只读池、恢复客户端，没有新服务或计划任务。 |
| `operations-center/src/app.js` | 新增 `/api/billing-imports` 的 inspect / options / detail / match / preview / confirm；保持管理员会话、no-store 和 CSRF。仅上传 / 表头检查使用大 JSON parser，且在鉴权和 CSRF 后执行；其他接口保持原 64 KiB 限制。 |
| `operations-center/src/services/billing-recovery-service.js` | 原有列表代理接受 from / to 日期，用于限定批次源查询；保留此前查单 / 草稿 / 恢复行为。 |
| `operations-center/public/index.html`、`billing-import-ui.js`（新增）、`billing-recovery-ui.js`、`billing-recovery.css` | “计费核查”内新增 CSV 补记子页，编码 / 字段 / 上游账号映射、时间配置、候选详情、历史价、逐笔和按用户汇总预览、确认和续办、筛选 / 分页。显示用户 ID / Key / 账号、原生来源与时间、倍率、余额 / 订阅类型和核心回执；更改配置 / 价格禁用旧确认，退出清除当前 DOM 中的批次信息。供应商字段全部转义，表格手机内滚动不撑开整页。 |
| `operations-center/package.json`、`package-lock.json` | 新增 csv-parse 7.0.3+、Luxon、decimal.js；新源码 / 演示 / 浏览器检查纳入语法检查，增加隔离预览与检查命令。锁文件仅定向升级既有传递依赖 ip-address 到 10.7.4+，修复 GHSA-rxp7-6hxx-x8q5，不关闭审计或执行 force 更新。 |
| `operations-center/tests/billing-import.test.js`、`billing-import-source.test.js`（新增） | CSV 格式 / 时间 / 精度 / 计数 / 未知缓存 / 重复行、125s 本地错误对 174s 上游、并发用户、多次尝试、已有账单、无关联 ID、争用归属、预览无扣费、价格缺失 / 快照冲突、原生结算 / 丢回包 / 重启 / 租约 / CAS / 并发确认、筛选、鉴权及上传 CSRF；源 SQL 用真实 PGlite 验证。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs`（新增） | 只绑定本地的隔离模拟数据预览，无真实 DB / 凭据 / 供应商连接，结算仅改演示状态。可选外部 Playwright 包验证桌面 / 手机导入至确认、重载恢复和无页面溢出，不把浏览器加进生产依赖或镜像。 |
| `operations-center/docs/billing-csv-import.md`（新增）、`docs/billing-recovery-behavior.md`、`README.md` | 操作步骤、Lingsu 导出例子、原版日志与 fork 执行边界、手工历史价格需按实际用户 / 分组分别核定、20 笔批次确认、幂等 / 中断 / 备份 / 部署限制。修正历史“无 CSV 导入”的说明。 |
| `CUSTOMIZATIONS.md` | 本节改动、验证和个性化契约。 |

处理限制：每批 8 MiB / 20000 行 / 100 列 / 单行 64 KiB、31 天、最多 20 个上游 Key 映射；每类原生源 / 持久案件最多 20000 条，超限必须缩小范围，不能把截断样本当完整核对。每次预览 / 确认最多 20 笔，候选超过 30 个不批准。时间匹配即使唯一也需核对；多个候选要明确选择和归属依据。缺缓存 / 时长 / 历史价不能当零猜测。手工模型价格应用于当前所选行，历史用户 / 分组价格不同须分别选取生成预览，不能把一组价格静默套所有用户；核心冻结快照则按请求独立报价。

同内容回到原批次，核心对上游账单与本地请求双重唯一预留，预览摘要不可在确认中变化。已有记录但用量不同只标出核查，不再收整笔；有持久案件的差额继续使用原有累计补记链，仅有原版使用记录的差额不在本轮自动建账。原日志已清理或全部本地关联 ID 丢失时，CSV 不能凭上游 Key 名恢复用户。Lingsu 无逐条日志 API 不影响人工 CSV 输入，但仍需最终账单、可核对本地归属及历史售价；CSV 导入不会自动读取供应商监控。

验证：实际上游导出 15100 行全部解析有效，38 条重复候选保守标记，解析 / SQLite 保存 / 首屏分页约 619ms（未连接生产匹配用户）；运营中心 197 项全量测试通过，包含 25 项 CSV / 原版源 SQL 专项，check 与生产依赖审计通过（0 vulnerabilities）。1440px / 390px 浏览器完成真实本地 HTTP 上传、自动匹配、预览、确认模拟结算、刷新读取回执、筛选和布局验证，无页面横向溢出和未捕获脚本错误，最终截图已复核；截图为本地 Temp/sub2api-csv-billing-ui-qa。主站回归、4 项真实 SQL、server 构建及最终 lint 0 issues 见核心台账，两仓库 diff --check 通过。尚未进行 Docker / Linux CI、真实上游推理和生产补扣，部署必须另行授权。

## 2026-10-23：授权提交与推送计费修复

用户授权提交并推送本轮持久核查、供应商定向查单与 CSV 补记功能，extra 使用 `main`，配套核心使用 `dev`。保留镜像构建前的运营中心和供应商监控等测试门禁；无关的 `usage-leaderboard/public/assets/leaderboard.svg` 继续保留本地，不纳入本轮提交。暂存新增文件后发现并移除 `operations-center/tests/billing-import.test.js` 末尾多余空行，仅调整空白；复核暂存区 diff --check。不连接或更新服务器，不执行生产数据迁移及真实扣费，等待用户后续通知再部署。

## 2026-10-23：修正生产 Compose 镜像拉取通道

用户明确授权修改服务器 `/root/sub2api-extra/<服务名>/compose.yaml`。北京时间 22:50:03 完成五份生产配置调整：`provider-monitor`、`recharge-center`、`usage-leaderboard`、`degradation-detector` 从 `migration20261021/sub2api-<服务名>:frozen` / `pull_policy: never` 改为 `ghcr.io/fjiangming/sub2api-extra:<服务名>-latest` / `pull_policy: always`；`operations-center` 保留同仓库 `operations-center-latest`，仅将 `missing` 改为 `always`。

上述是服务器迁移遗留覆盖的修正，不用本地模板整体覆盖生产配置。本地五份 Compose 模板已使用正确的 GHCR 默认镜像，本轮未修改模板或业务源码。保留生产 build 字段、环境、端口、网络、卷及运行参数；后续升级可直接拉取镜像，无须拉取源码。真正部署时应使用 `--no-build` 防止本地构建，并配套验证主站、运营中心、供应商监控版本，不能把配置切换视为计费新功能已上线。

原始五份文件、候选、逐行差异、前后完整 Compose 解析、容器快照、受保护文件散列、GHCR 标签摘要及执行回执统一保存在 `/root/sub2api-deploy/backups/extra-image-channel-20261023225003/`，目录 0700，目标文件原 0600 / root 属主保持。验证 GHCR 五个标签均已发布且包含 linux/amd64；完整 Compose 前后仅有 image / pull_policy 差异；14 个运行容器的 ID、镜像、启动时间、重启次数、运行和健康状态完全一致。根 Compose、各 .env、主站 Compose 与 Nginx 配置散列保持一致。Compose `--dry-run pull` 五项均预演 Pulling / Pulled，未再按原策略 Skipped；这不是实际下载或运行新镜像的验收。

本轮没有实际 pull / up / restart、更新数据库或补扣用户；仅追加本台账及核心配套台账和服务器改动清单，不提交、推送或触发 GitHub 发布。

## 2026-10-24：修正 CSV 漏计费匹配与历史取消请求归属

用户要求修改匹配逻辑并与此前服务器检测结果自测对比。本轮只改本地运营中心，extra 保持 `main`；核心保持 `dev` 且没有源码改动。未连接或变更生产，没有提交 / 推送 / 发布 / 部署，也没有预留或补扣用户。保留本台账原有生产镜像通道记录、核心已有文档改动，以及无关未跟踪的 `usage-leaderboard/public/assets/leaderboard.svg`。

| 文件 | 改动与后续必须保留的约定 |
| --- | --- |
| `operations-center/src/services/billing-import-matcher.js`（新增） | 从原 source 模块分离纯匹配。先以同账号 / 模型的完整四类 Token、原生用量时间和 ID 排除已有账单，再找未占用的精确时间候选；开始 / 结束两种时间均用于防误补扣。每 Key 至少 3 个有区分度样本、90% 一致才自动校准，显式时间设置冲突阻止补记。缺耗时的四小时区间不再淹没精确候选，也不允许仅靠区间生成扣费预览。区分用户归属唯一与具体 dispatch 唯一；一笔本地收费不能排除多笔不同上游账单。ID 与 Token 矛盾、用量差异及一对多冲突单列核查。算法版本为 2。 |
| `operations-center/src/services/billing-import-source.js` | SQL 只读读取原生 dedup 热表和归档，按 request_id + api_key_id 核实处理证明，缺表不冒充已扣费。保留已有用量的零费 / 未核实状态，区分 prepared 使用草稿与 settled。合并原生使用记录时保留持久意图的真实开始时间，附原生结束时间、三种模型别名及缓存 TTL 明细。读取范围兼容两种 CSV 时间解释；整次源读取失败或截断仍停止。接入可选文件日志并只对同一原生请求归属补全开始时间。 |
| `operations-center/src/services/billing-import-logs.js`（新增） | 可选只读流式读取主站结构化 `.log` / `.log.gz`，只保留时间、请求 ID、用户 / Key / 分组 / 账号、模型、流式和状态元数据，丢弃正文和错误明文；通过同一服务端 ID 的唯一账号选择、用户归属和访问结束关联历史取消请求。不递归 / 不跟随文件链接，128 文件 / 1 GiB 解压数据 / 600000 事件 / 64 KiB 单行上限，超限或损坏失败而非使用部分证据。文件日志不声明完整覆盖；仅文件日志不能伪造原生错误或成为直接扣费来源。 |
| `operations-center/src/services/billing-import-service.js` | 默认自动时间校准，持久化匹配诊断和修正后的开始时间；新增归属 / 未核实扣费筛选。预览前、首次确认前重新读源，阻止已有账单、候选变化、过多候选、时间证据变化和旧算法预览；冻结证据摘要。已开始的新版本确认保留原生预留幂等与失败续办，不增加第二套结算。 |
| `operations-center/src/billing-import-store.js` | 原 JSON 表结构中增加已定位用户 / 扣费待核查 / 时间不足 / 争用记录状态筛选，无数据库迁移或资金表。 |
| `operations-center/src/config.js`、`.env.example`、`src/server.js` | 可选 `OPERATIONS_CENTER_BILLING_LOG_DIR`，未配置不读文件日志，显式挂载不可读则阻断匹配并给出原因；只在现有进程中注入读源。 |
| `operations-center/public/index.html`、`public/billing-import-ui.js` | 展示时间校准证据、各类数量、原生扣费是否核实、零实际费及用户 / Key / 分组，未知费用保留未知；新增已定位 / 扣费待核查筛选，禁止仅文件来源和时间不足项被勾选补扣。旧匹配要求重跑，未匹配不再显示“时间匹配待确认”，退出清理诊断文本。保留价格核定和原生计费流程。 |
| `operations-center/scripts/billing-import-replay.cjs`（新增） | 从外部审计文件离线回放，断言旧误报排除、完整用量保护、文件日志用户一致、完整 Token / 原生扣费证明和一对一排除。没有 DB / API / 预留 / 结算调用，真实源文件不入 Git。 |
| `operations-center/tests/billing-import-matching.test.js`、`billing-import-logs.test.js`（新增）、`billing-import-source.test.js`、`billing-import.test.js` | 匿名回归覆盖错误时间含义、4 条类零费场景、实际 SQL dedup / 归档 / 错 Key 排除、模型别名 / 缓存 TTL、四小时区间、同用户并发与跨 Key / 分组冲突、一笔记录争用、多来源合并、gzip / 损坏 / 限制 / 秘密字段剔除、旧预览、预览后新账单 / 新候选、文件来源禁止预留及原确认幂等 / 重启 / 租约。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 隔离演示扩展已收费 / 文件归属 / 零费用状态，桌面 / 手机验证新增筛选与不可扣费项。浏览器测试使用 OS 分配临时端口；手动演示探测占用端口后递增，避免 Windows 下读到本机旧演示。所有测试创建的服务均关闭，不停止已有演示进程。 |
| `operations-center/package.json` | 新模块和离线脚本纳入原 check，原 test glob 自动运行新测试，无新增依赖或发行工作流改动。 |
| `operations-center/docs/billing-csv-import.md`、`README.md` | 改正实际 Lingsu CSV 的 Time 为结束时间；说明新状态、自动校准、读源 / 确认防重、仅文件日志的原生预留限制、可选只读日志挂载及旧批次重匹配。挂载示例仅文档，本轮不修改生产 Compose 或权限。 |
| `CUSTOMIZATIONS.md` | 本节登记全部改动及验证；不覆盖前轮维护记录。 |

资金边界保持原约定：已有用量但未核实扣费不能按 CSV 再建整笔消费；少计用量在已有原生案件差额链核查。仅文件日志可定位用户，但当前核心导入 API 仅接受原生恢复案件或 ops_error_logs，故保留待核查，不向原生错误表造记录，不改余额。含原生候选的同用户并发也需具体请求归属证据，不能随机选择一个 dispatch。旧算法的已开始确认批次先核对核心预留 / 回执，不绕过冻结另建批次。

验证：运营中心全量 216 项测试、npm run check、1440px / 390px Playwright 导入 → 自动校准 → 新筛选 / 禁选 → 报价预览 → 原生模拟结算 → 刷新回执全部通过，无未捕获脚本错误、按钮溢出或整页横向溢出。使用此前保存的生产快照离线回放 14,480 行：旧 24 条误报全部正确排除；此前 13,045 条已有关联用量全部保护，其中 4 条无扣费证明单列异常；此前 761 条文件日志归属逐条一致。新结果 13,176 已核实扣费、1,111 已定位用户待核查（757 仅文件、354 含原生来源）、5 条唯一原生时间候选、4 条扣费未核实、16 条用量差异、122 条多归属、12 条时间不足、34 条重复。新增排除项也逐条验证四类完整 Token、原生处理证明及一对一关系。上游支出不能当已确认损失或用户补扣金额。只读挂载未配置时不能复现文件归属结果。

详细本机验证报告位于用户 Downloads 的 `sub2api-billing-audit-20261023/MATCHING-FIX-VALIDATION.md`；真实快照仅位于该外部目录，未加入仓库。没有运行 Docker 构建、GitHub CI 或真实资金结算；核心无需新迁移。

用户随后明确授权提交 GitHub。本次仅提交并推送上述运营中心匹配修复、配置示例、文档、匿名测试及离线回放脚本到 `fjiangming/sub2api-extra` 的 `main`，沿用既有测试门禁和镜像自动构建；本地验证结果见上文，发布结果以本次 SHA 的 GitHub Actions 为准。此前生产镜像通道维护记录、核心两份文档及无关 SVG 继续保留本地未提交，真实 CSV、服务器快照、日志和凭据不进入 Git；本次不更新服务器或执行生产补扣。

## 2026-10-24：CSV 扣费预览增加上游余额差额

用户授权实现、验证后提交并推送 GitHub。本轮只修改 `sub2api-extra/operations-center`，保持 `main`；主站核心无需修改、迁移或重新发行。上游多扣余额差额定义为 CSV 的实际上游 USD 支出减本站拟补扣，负差额显示“本站拟多收”；仅为金额比较，不表示已回款或判定供应商错扣，不能把上游费用当作用户补扣金额。

| 文件 | 改动及后续保留要求 |
| --- | --- |
| `operations-center/src/services/billing-import-service.js` | 在详情返回时为已有预览派生 `costComparison`，Decimal 计算并返回 8 位定点金额。接受非负十进制、USD / 美元符号和规范千分位；缺失、负数、其他币种或无法识别的金额返回未知。订阅只返回支出与用量金额，余额差额为空。兼容旧持久预览；不写入预览、摘要或主站，不改变定价 / 预留 / 幂等 / 确认事务。 |
| `operations-center/public/billing-import-ui.js`、`public/index.html`、`public/billing-recovery.css` | 增加逐笔差额列、本页所选合计和按用户汇总的上游支出 / 本站拟补记 / 差额。前端以 8 位定点整数汇总，正负差额明确区分；余额与订阅单列，已知支出与未知条数同时保留，费用不完整则合计差额未知。勾选变化立即更新；表格在手机内部横向滚动，不撑宽整页。 |
| `operations-center/tests/billing-import.test.js` | 增加实际费用与售卖价正负 / 零差额、规范金额 / 非法金额、半单位舍入、未知不当零、订阅不当余额、旧预览重启可读、只读派生不改变原生结算的回归。 |
| `operations-center/scripts/billing-import-browser-check.cjs` | 验证桌面 / 手机及正差额 / 缺上游费用四组隔离模拟流程，核对逐笔、按用户和所选合计、取消勾选、订阅隔离、原生模拟结算及刷新回执。没有新增生产依赖。 |
| `operations-center/docs/billing-csv-import.md`、`CUSTOMIZATIONS.md` | 记录操作、金额公式、范围和验证；保留先前未提交的生产镜像通道维护记录。 |

验证：运营中心完整 219 项测试、`npm run check`、四组 Playwright 模拟流程全部通过，1440px 桌面 / 390px 手机没有整页或按钮溢出、没有未捕获脚本错误，截图已复核。前端和详情读取均未触发补扣；原生模拟确认仍只结算一次。浏览器测试依赖仅安装在本机临时目录，不改锁文件或镜像依赖。沿用 GitHub 既有测试和镜像构建流程，发行结果以本次 SHA 的 Actions 为准；本轮不连接或更新生产、不补扣真实用户，无关 SVG 和核心已有文档继续保留本地。

## 2026-10-24：修复跨日测试和 ARM64 镜像构建失败

用户要求修复 GitHub 构建失败，沿用此前提交 / 推送授权；本轮仅修改 extra 的测试及发布工作流，不更新服务器、不补扣用户、不改变主站源码或资金契约。保留原有未提交的生产镜像通道维护记录、核心文档及无关 SVG。

完整 Actions 日志确认两处不同原因：`b6522e4` 的供应商监控测试在 UTC 00:34 运行，相对当前时间的 40 / 20 / 10 分钟样本跨越 UTC 午夜，趋势实际为 2 天，测试却固定断言 1 天；`9b5ddb8` 的运营中心在 `linux/arm64` 的依赖安装阶段触发 `qemu: uncaught target signal 4 (Illegal instruction)` / 132，AMD64 阶段已成功。不能将测试失败解释为 CSV 计费功能失败，也不能将失败发行的 latest 当作新版本。

| 文件 | 改动及后续保留要求 |
| --- | --- |
| `provider-monitor/tests/account-monitor.test.js` | 将同窗口成本比较用例的完整时钟固定，复用既有断言覆盖白天和实际失败的 UTC 跨午夜时间；核对趋势日期、请求合计和所有原有金额 / 覆盖 / 归属保护。不放宽生产匹配，不移除或重试失败测试。 |
| `.github/workflows/docker-publish.yml` | 四类测试使用固定 Ubuntu 24.04。七个服务分别使用 `ubuntu-24.04` / `ubuntu-24.04-arm` 原生构建 AMD64 / ARM64，移除 QEMU；缓存按服务及架构隔离。先按 digest 推送候选，在各原生 runner 校验 Node 架构、SQLite 原生模块和完整 OCI revision，成功后导出当前运行专用 digest；所有构建完成后再合并双架构并更新原 latest / 分支 / SHA / 版本标签，检查最终架构。PR 保留测试和双架构构建但不推送；测试和构建失败不推进正式标签，保留 provenance 和原有 GHCR 仓库 / 标签契约。 |
| `CUSTOMIZATIONS.md` | 本节记录原因、改动和验证；不纳入此前独立生产维护记录。 |

验证：Linux / Node 20.20.2 完整 288 项供应商监控测试全部通过，Windows 两个固定时钟用例通过；actionlint、14 个原生构建矩阵项 / 7 个发布项 / 原四类测试门禁关系及 14 个 Bash 步骤语法检查通过，diff --check 通过。本机 Docker daemon 未运行，镜像原生构建 / 运行检查及正式标签发布结果以本次 SHA 的 GitHub Actions 为准，推送后继续核验；不能将推送成功声明为发布成功或生产已上线。

## 2026-10-24：简化 CSV 补记并自动读取主站售价

用户同意简化流程，并要求自动读取服务器主站模型价格、尽量不手配售卖规则。本轮 extra 保持 `main`，核心配套改动保持 `dev`，仅本地实现及隔离验证。没有连接生产、推送、发行、部署、预留或补扣真实用户。保留既有未提交的生产镜像通道记录、核心服务器改动清单及无关 SVG。

| 文件 | 本轮改动及后续必须保留的约定 |
| --- | --- |
| `operations-center/src/services/billing-import-service.js` | 默认自动调用原生 imports/quote；历史快照优先，缺失时主站当前模型 / 渠道价及用户 / 原分组倍率，显示来源 / 时间。人工规则仅可选；报价失败不估价。预览只读资金，不再要求先勾选最终确认，确认时统一核对归属 / 最终用量 / 价格来源 / 金额；冻结每行费用与摘要后按原预留 → usage review → prepared → settle 执行。支持管理员核对的完整文件日志来源，保留原生防重与丢回包恢复；匹配证明纳入选定关系及整批唯一分配摘要。 |
| `operations-center/src/services/billing-import-matcher.js` | MATCH_VERSION=3。完整且可用的精确候选按连通分量做整批一对一分析，只选所有完整分配中都必需的边，不选最近请求。分量超过 160 行 / 400 来源、触及不确定来源或无法完整分配保持核查；同用户和跨用户仍存在的歧义不强行解开。 |
| `operations-center/src/services/billing-import-logs.js` | 完整的唯一账号选择 / 访问结束 / 一致用户-Key-分组关联可生成管理员核对来源，含稳定 log:服务端ID、失败状态 / 时间 / 耗时与 sanitized 事件 SHA-256，不伪造原生错误，不保存正文或密钥。 |
| `operations-center/src/services/billing-import-source.js` | 只读核对文件来源对应的现存 Key / 用户 / 原分组，补邮箱、分组名与余额 / 订阅类型；已删除或不一致实体阻断。保留原生已有账单排除及多来源合并。 |
| `operations-center/src/billing-import-store.js` | 从最近 50 个批次读取相同表头 / Key 集合最近成功分析的映射与时间设置，导入后仍展示供核对。已开始批次禁止更改选项；允许原选项重新分析其余未开始行，不覆盖已预留 / 失败 / 结算中 / 已结算行、冻结预览或回执。无新表 / 迁移。 |
| `operations-center/public/index.html`、`public/billing-import-ui.js` | 主操作“分析账单并生成预览”，时间 / 缓存配置及人工售价折叠；默认自动报价，不输入价格。主筛选简化为可补记 / 待核查 / 已核平 / 已补记 / 全部记录；当前页最多 20 条唯一候选自动报价，单个最终确认包含价格来源。展示历史快照 / 当前主站价格与报价时间；报价全失败显示待核查与原因，确认完可查看已补记。保留金额差额、订阅隔离、输入变化后重报及转义。 |
| `operations-center/tests/billing-import.test.js` | 自动原生报价、来源 / 时间与归属、当前价格与历史价格区分、报价失败阻断、确认冻结费用、文件日志原生预留及结算、不制造 ops_error_logs、记忆映射、原选项重分析保留回执；适配预览只读 / 单次确认语义。 |
| `operations-center/tests/billing-import-matching.test.js`、`billing-import-source.test.js` | 只有强制唯一的整批关系才选定，歧义 / 来源不足不猜测；完整日志来源、真实 PGlite 的用户 / Key / 分组核对及订阅类型。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 模拟 2 条原生请求和 1 条完整文件日志的自动报价；验证无需填价格、历史 0.7 与当前分组 0.9 / 账号 0.79 区分、单次最终确认、金额差额、订阅隔离、重载回执及桌面 / 手机布局。只连接本地演示，没有真实 DB 或供应商凭据。 |
| `operations-center/docs/billing-csv-import.md`、`docs/billing-recovery-behavior.md`、`README.md` | 重写简化操作、自动当前价与历史价、整批唯一分配、文件来源的管理员信任边界、未开始行重分析、核心和运营中心同时升级要求。 |
| `CUSTOMIZATIONS.md` | 本节登记改动、验证及当前行为，历史章节中的仅文件不可预留 / 必须手配价格要求以本节为准。 |

本轮没有把 CSV 上游支出当售价，也没有按上游倍率反推下游价格。自动价格由主站复用原生模型、渠道、用户 / 原分组倍率计算；账号倍率不再次乘入用户费用。有不可用的历史价格快照仍阻断，当前报价不冒充历史价格、不写回已有快照；严格历史价可用可选人工规则核定。报价和预览不预留、不写使用记录或资金，最终确认使用冻结金额。未知缓存不能当零，有创建总数但无 TTL 时仍须核定缓存时长，这不需要填写价格。

完整文件日志是运营中心读取并由管理员确认的结构化来源声明，SHA-256 不是签名；核心不独立认证原文件。日志仍须完整关联和唯一匹配，核心在原事务锁下再核对身份、原请求期限、用量、持久意图和 dedup / 归档。没有日志挂载、日志已缺失、同用户并发仍不唯一、缺价格或特殊维度不能强行补扣。部署需配套更新核心和运营中心，现有 CSV schema 无新增迁移；供应商监控原查单流程不受改变。

验证：运营中心完整 225 项测试、npm run check、1440px / 390px / 正差额 / 未知上游费四组 Playwright 流程通过，截图复核无整页溢出或未捕获脚本错误。无需输入售卖价即可分析并预览 3 条模拟补记，确认后仅生成模拟原生结算回执；新预览的价格来源、金额冻结和重复确认行为均验证。

旧生产快照的离线回放保留 13,176 条已核实计费和此前排除的 24 条误报。14,480 行中，147 条唯一时间候选可进入核价（上游支出合计 47.23870787 USD，不是已确认补扣金额）、969 条已定位用户仍待具体请求核查（615 仅文件 / 354 原生）、122 条歧义、16 条用量差异、12 条时间不足、4 条扣费未核实及 34 条重复；此前 13,045 条已有关联用量和 761 条文件归属均通过保护断言。无法把此前 1,111 条全部宣称为可扣费。回放仅读外部快照，自动价格与确认使用隔离模拟；未执行实际服务器价格读取、资金结算、Docker / Linux CI 或 GitHub 发布。

配套核心定价 / 导入 / 结算专项、4 项真实 PostgreSQL 回归、Windows server 构建通过；新增 Key 迁组和报价空依赖回归通过，原 CI 默认配置的三个完整核心包 golangci-lint 为 0 issues。两仓库最终 diff --check 通过。隔离本地预览 HTTP 为 200，确认包含自动分析与主站报价选项；不影响此前运行中的旧预览进程，无新增生产配置或运行依赖。

用户随后授权验证后推送 GitHub。本次仅将上述 CSV 简化、自动报价、完整日志来源、测试与说明提交到 main，核心配套提交到 dev。推送前 fetch 确认与远端同步，复核验证记录与暂存差异；保留现有镜像构建门禁，发布结果以本次 SHA 的 Actions 为准。此前独立生产镜像通道维护台账和无关 usage-leaderboard SVG 继续保留本地未提交，不纳入本轮；没有更新服务器、预留或补扣真实用户。

## 2026-10-24：按 CSV 请求时段重构计费核查匹配

用户要求按最终讨论流程实施，以 CSV 对应请求时段的历史证据为准，不能绑定昨天或以未来新增日志字段补历史。本轮只修改 extra 既有运营中心，保留 main 及主站 dev；没有修改主站源码、数据库迁移、生产文件 / 余额，没有提交、推送、发布或部署。保留此前独立生产镜像通道台账、主站两份文档及无关 SVG。

| 文件 | 改动及后续集成须保留的行为 |
| --- | --- |
| `operations-center/src/services/billing-import-source.js` | 提取共享 `billingImportWindow`，按有效、非重复、已映射 CSV 的时间 / 时钟修正和完整耗时计算证据范围，同时读取两种时间含义；支持任意日期、跨日和超过四小时的请求。未提供耗时仅增加读源余量，不增加归属确定性。原生 SQL、核心案件和文件日志共用范围；返回时间 / 来源诊断，保留原有查询上限及失败阻断。 |
| `operations-center/src/services/billing-import-matcher.js` | MATCH_VERSION=4。相同四类 Token 先按开始 / 结束时间缩小范围，再做已有用量的一对一分析，避免要求全天 Token 唯一而漏排已扣费项。时间校准每个独立原生请求最多一票；已计费与未记账分阶段复用有界强制分配，冲突 / 超限 / 无完整分配的分量转核查，不选择最近请求。返回匹配依据、请求起止及阶段汇总；未知耗时、用量差异、无扣费凭据不当作新整笔消费。 |
| `operations-center/src/billing-import-store.js` | 共用原表与参数化 SQL，增加跨整批的待核查用户分组和分页用户筛选，包含 Key / 上游账号数量；不创建资金表或新迁移，不改变冻结回执和唯一预览约束。 |
| `operations-center/src/services/billing-import-service.js` | 验证用户筛选；报价前和首次确认前复查来源身份、时间 / 状态 / 计费类型及文件摘要，摘要变化即停止。新匹配版本要求未开始预览重跑；已进入 confirming / failed 的版本 3 补记按原冻结预览及原生预留幂等续办，禁止因此另建扣款。自动报价 / 原生使用记录 / review → prepared → settle 资金契约不变。 |
| `operations-center/public/index.html`、`public/billing-import-ui.js`、`public/billing-recovery.css` | 展示 CSV 时间、读取时段 / 时区、来源数量 / 留存范围、每行的请求起止与匹配依据；已核平改名已计费。待核查按用户集中筛选 / 翻页，归属唯一但请求不唯一仍显示待核查；恢复中的版本 3 保留可选确认。沿用自动报价、金额对比和单次最终人工确认，不将候选费用冒充已回收金额。 |
| `operations-center/tests/billing-import-matching.test.js`、`billing-import-source.test.js`、`billing-import.test.js` | 新增重复 Token 跨时段 / 唯一分配、同一本地请求不得提供多票、任意历史日期 / 跨日七小时的真实 PostgreSQL 读源、时钟偏移 / 无效与未映射不扩范围、整批用户分页、文件摘要变化阻断及版本 3 恢复回归。保留已有预览只读、原生幂等、并发确认 / 租约和历史用量保护测试。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 隔离模拟显示同一范围诊断；桌面 / 手机增加按用户筛选及禁选已有账单，桌面验证旧版已开始记录可恢复。演示返回本地服务实例供测试操作，不增加 HTTP 测试接口；不连接真实凭据、DB 或上游。 |
| `operations-center/scripts/billing-import-replay.cjs` | 外部历史快照按与正式源相同的 CSV 范围过滤后回放，保留 24 条误报排除、13,045 条原生用量和 761 条文件归属保护断言。仅读本地文件，无主站 / 供应商请求或资金动作。 |
| `operations-center/docs/billing-csv-import.md`、`README.md`、`CUSTOMIZATIONS.md` | 记录按文件时段、两阶段核对、新状态和按用户核查、旧预览 / 在途兼容及部署范围。具备现有自动报价 / 文件来源接口时，只需更新运营中心。 |

验证：运营中心完整 233 项测试、npm run check 及四组 1440px / 390px Playwright 模拟导入、自动报价、金额差额、用户筛选、确认 / 刷新通过；版本 3 已开始补记的恢复通过，桌面 / 手机截图已复核。真实快照离线回放 14,480 行：13,262 已计费（较前版多排除 86 条）、148 唯一请求候选待报价、961 用户归属已定位但具体请求待核查、9 多归属、27 已有记录争用、8 未记账来源争用、16 用量差异、11 时间不足、4 扣费待核查、34 重复。此前误报 / 原生用量 / 文件归属断言全部通过。148 条上游支出合计 47.47758491 USD，只是报价候选的采购支出，不是确定的用户补扣金额；未执行生产报价或扣费。真实快照不进入 Git。

## 2026-10-24：自动关联候选证据与并发组核查

用户继续要求通过程序自动匹配候选。本轮仍在 extra main 实现，主站 dev 源码不变；沿用现有主站自动报价 / 导入 / 原生使用记录与资金事务，无新服务、配置或数据库迁移。没有提交 / 推送 / 发布 / 部署、连接生产、预留或补扣真实用户。保留既有未提交的前一轮匹配改造、独立生产台账、主站文档和无关 SVG。

| 文件 | 本轮改动及后续必须保留的约定 |
| --- | --- |
| `operations-center/src/services/billing-import-source.js` | 同账号 / 用户 / Key / 分组 / 模型下，用共同服务端请求 ID 或上游请求 ID 关联多份证据，记录来源引用及文件 SHA-256。客户端可复用 ID 和相近时间不能合并；多个 dispatch 案件分别保留，同账号重复尝试缺独立 ID 不压成一个。复用原有 Token 归一化读取已观察标准用量；缓存拆分未知的含缓存输入不假设缓存为零。 |
| `operations-center/src/services/billing-import-matcher.js` | MATCH_VERSION=5。先按可靠的最终计数一致 / 未完成计数下限排除不符候选，再复用整批强制唯一分配；请求 ID 与观察用量冲突时核查。对未解决的连通组自动返回账单数、候选来源数 / 类型、归属是否一致、是否存在完整分配、原始行号及关联 ID 缺口；数量相等不证明实际调用已完整覆盖。不会用同用户或任意完整分配假装逐笔确定，也不自动执行整组补扣。 |
| `operations-center/src/services/billing-import-service.js` | 关联来源摘要、已观察用量、组分析和排除关系纳入冻结匹配证明；预览及首次确认均检查证据变化。未开始的旧预览须重分析；版本 3 / 4 已开始确认可按原冻结预览 / 原生幂等继续，不另建资金事件。原报价和 review → prepared → settle 不变。 |
| `operations-center/public/billing-import-ui.js`、`public/billing-recovery.css` | 展示自动组分析、观察用量排除数量、每行组账单 / 来源数和原因、已关联证据份数与已有观察 Token。结果列最小 220px，表内横向滚动，手机上不把长原因挤成几字一行；不会把待核查组计为可补记。 |
| `operations-center/tests/billing-import-matching.test.js`、`billing-import.test.js` | 共同服务端 / 上游 ID、多 dispatch 保留、同账号多次尝试、复用客户端 ID / 分组隔离、最终 / 部分 / 无效 / 含缓存未知用量、同归属 / 跨归属 / 来源不足组、同组不得自动收费、关联文件和观察用量变化、版本 3 / 4 在途恢复回归。旧的观察用量冲突测试改为核对更早的证据变化阻断，并确认无第二次报价。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 隔离演示增加可关联错误证据和可被观察用量排除的并发案件；浏览器验证组诊断、来源证据份数、自动报价和版本 4 续办，增加桌面 / 手机待核查截图。仅模拟数据，无真实资金或 HTTP 测试后门。 |
| `operations-center/scripts/billing-import-replay.cjs` | 离线输出自动候选组和观察用量排除统计，保留原有误报 / 已扣费 / 历史归属保护断言。 |
| `operations-center/docs/billing-csv-import.md`、`README.md`、`CUSTOMIZATIONS.md` | 记录自动分析和仍需核查的条件、没有整组资金功能、快照实际结果、版本 5 和旧在途兼容、只升级运营中心的条件。 |

验证：运营中心完整 242 项测试及 npm run check 通过，四组桌面 / 手机 Playwright 导入、证据关联、观察 Token 排除、组诊断、自动报价、确认 / 刷新和旧版续办通过；截图复核及最终 diff --check 通过。真实快照 14,480 行回放仍有 13,262 条已计费、148 条唯一候选（上游 47.47758491 USD）、961 条同用户候选（上游 262.18099088 USD，607 仅文件 / 354 含原生）。旧案件缺关联 ID / 最终用量，本次不能编造证据提高可扣费数量。整批自动核查 279 组，其中 274 组归属一致、4 组不同归属、1 组来源不足，组分析不构成扣费许可；1 条原时间不足记录因取消不可靠客户端 ID 合并改为未匹配，其余金额与保护断言保持一致。没有执行生产报价、实际 Docker 构建或 GitHub 发行。

## 2026-10-25：CSV 整组报价等价核查、原子认领与跨批次防重

用户要求改造自动核查和去重。本轮 extra 保持 `main`，主站配套保持 `dev`。仅修改本地代码、文档和隔离测试，不提交、推送、发布、部署、连接生产或补扣真实用户。保留此前版本 4 / 5 的未提交改动、独立生产台账及无关文件。

| 文件 | 本轮增量与后续集成须保留的约定 |
| --- | --- |
| `operations-center/src/services/billing-import-matcher.js` | MATCH_VERSION=6。先按主站认领排除已结算账单、标记未完成原案件；候选来源及关联别名被其他账单认领时清除选择并转核查。完整一对一同归属余额历史组、2–20 独立来源、标准 Token / 缓存时长完整且无组外可能来源才标 group_candidate；稳定分配按账单摘要 / 来源排序，不称为历史精确对应。未接入完整历史认领接口时不开组功能。 |
| `operations-center/src/services/billing-import-source.js` | 按 CSV 证据时段逐账号读取主站 `/imports/claims`，验证账号、账单摘要和完整列表；404 / 503 保留旧逐笔流程并关闭组功能，多账号失败不能残留部分认领。原生异常分页同时检查总数稳定、完整页数及无重复案件，避免缺页被当完整覆盖。无效、截断或其他读取故障阻止匹配，不能降级为无重复。 |
| `operations-center/src/services/billing-import-groups.js`（新增） | 预览只读核对全组，逐账单检查每个可能来源的原生当前报价，计费维度 / 金额不等价或 Key / 账号额度导致时间分配不等价则阻断，不能用人工售价绕过。SQLite 原事务保存全组冻结预览；最终确认须显式包含所有成员，整组取得 CAS 租约，调用主站事务预留后才逐笔原生结算。丢回包、部分结算和重启沿原案件续办；无已提交认领的失败重试必须重新核对证据。 |
| `operations-center/src/services/billing-import-service.js` | 路由整组预览 / 确认；detail 返回触及组的全部 relatedRows 供跨页展示；原逐笔结算提取复用，不直扣余额。确认最多 400 条组成员、逐笔仍最多 20；请求不能混入其他批次。版本 3 / 4 / 5 已开始结算可按旧冻结预览续办，未开始须重分析。 |
| `operations-center/src/billing-import-store.js` | 原筛选包含整组待报价 / 认领状态；复用现有 preview JSON 保存组清单和摘要，无 SQLite 新表或迁移。保留现有双唯一、CAS 和在途记录保护。 |
| `operations-center/public/billing-import-ui.js`、`public/index.html`、`public/billing-recovery.css` | 默认自动分析 / 主站报价，整组选中带齐跨页成员；展示全组 CSV 时间、用户 / Key、模型、输入 / 输出 / 缓存 Token、费用、状态及原预览合计。区分稳定记账分配和历史对应，已成功成员在续办时完整展示但不纳入剩余扣费汇总。表内滚动及组表最小宽度防止手机压缩，确认仍须管理员勾选。 |
| `operations-center/tests/billing-import-groups.test.js`（新增） | 确定排序、隐藏来源 / 订阅 / 缓存 / 大小阻断、认领与别名防重、所有对应报价等价、人工规则不可绕过、跨页完整确认、预览无资金、并发操作、认领回包丢失、重启 / 部分成功续办、重导不重复及失败后证据变化阻断。使用隔离 SQLite 和模拟主站。 |
| `operations-center/tests/billing-import-source.test.js` | 完整多账号认领、旧主站部分响应清空、无效 / 超限结果和读取故障阻断。保留此前真实 PostgreSQL 时段 / 来源测试。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 独立模拟主站组认领 / 回执并加入两笔同用户历史错误；CLI 演示含组，旧四种浏览器场景保留，增加桌面 / 手机整组展示、联动选择、原生认领及确认模拟。无真实凭据、供应商或生产数据。 |
| `operations-center/scripts/billing-import-replay.cjs` | 输出组阻断原因；可选 `--saved-balance-context` 从外部已保存无订阅案件推断文件来源类型，明确标记为离线推断，不能当现存 Key / 配额 / 价格或认领验证。保留此前误报、原生用量及历史归属保护断言，真实数据不进入 Git。 |
| `operations-center/package.json` | npm run check 的 precheck 纳入新增组编排模块语法检查，不改依赖和锁文件。 |
| `operations-center/docs/billing-csv-import.md`、`README.md`、`CUSTOMIZATIONS.md` | 更新版本 6 全组操作、资金 / 非精确分配边界、快照实际结果及主站 / 运营中心配套升级要求，取代前轮“本次只升运营中心”的条件。 |

配套主站仅增加可选整组认领 / 历史认领接口、新组回执表迁移，以及冻结用量和额度保护；详细源码清单位于主站 `CUSTOMIZATIONS.md` 同日章节。主站 PostgreSQL 的账号锁、同账单 / 同来源双唯一和原生 usage + dedup + 资金事务才是最终防重依据，SQLite 并非资金账本。组认领全成或全回滚，资金仍逐笔提交，失败保留原映射，不重新配对或直接扣余额。启用功能需同时更新两个组件，无新增机器、服务、生产依赖或供应商 API 凭据。

历史快照实际回放：14,480 行仍为 13,262 已计费、148 唯一请求报价候选（上游采购支出 47.47758491 USD）、961 同用户待核查（采购支出 262.18099088 USD）、34 重复，其余差异 / 冲突 / 时间不足保持原样。新增可整组报价为 0；原快照缺文件来源的余额类型，即使补入同快照无订阅案件推断，仍有 108 组缺共同关联 ID、170 组有组外无耗时错误重叠、1 组来源不足。原生错误最长四小时范围不能凭数量相等排除。不能宣称 961 条已确定可补扣；补扣金额要以未来实际主站核价和管理员确认为准。24 条旧误报、13,045 条既有关联用量及 761 条文件归属断言全部保持通过。

验证：完整运营中心 252 项测试、npm run check 和两仓库 diff --check 通过。六组 Playwright 覆盖 1440px / 390px、正差额 / 未知上游费、旧版在途恢复和新增整组联动选择 / 全成员展示 / 认领 / 模拟结算；截图复核后将组表和汇总移到确认按钮之前，手机组表保持水平滚动、不压缩长字段。核心计费专项、5 项 PostgreSQL/PGlite SQL、三个完整包的默认配置 golangci-lint 0 issues 和最终 Windows 构建通过。两种历史回放均只读本地快照；没有生产报价、预留或资金写入，没有实际 Docker / Linux CI 或 GitHub 发布。所有本轮改动保留本地待审核，未推送或部署。

用户随后明确授权提交并推送 GitHub。本轮将上述匹配版本 4 / 5 / 6、整组编排、界面、测试和文档提交到 extra main，主站配套原子认领 / 防重接口和迁移提交到 dev。推送前 fetch 确认两仓库均与远端同分支同步；独立生产镜像通道台账、无关 SVG 和其他项目文件继续保留本地。沿用现有测试门禁和 GHCR 镜像发布流程，构建与发布结果以此次提交 SHA 的 Actions 为准；本次不部署服务器、预留请求或补扣真实用户。完整功能升级需主站和运营中心同时更新。

## 2026-10-27：生产运营中心历史日志只读挂载

用户撤回自动读取实现，明确授权连接服务器，仅增加只读日志挂载与日志目录环境变量，不重启主站。本轮没有修改业务源码、测试、发行或仓库 Compose 模板，没有提交 / 推送 GitHub、拉取镜像或执行 CSV 分析 / 资金操作；保留此前未提交的独立生产台账和无关文件。

服务器仅修改 `/root/sub2api-extra/operations-center/compose.yaml`：新增 `OPERATIONS_CENTER_BILLING_LOG_DIR=/app/billing-evidence`，增加 `/root/sub2api-deploy/billing-log-evidence/2026-10-23` 到该容器路径的只读 bind、`create_host_path=false`，保留原 `/app/data` 卷和其他解析配置。以原 `sub2api-extra` 项目 / 环境文件，仅 `up --no-deps --no-build --pull never --force-recreate operations-center`，沿用相同镜像 ID，不改主站、网络或其他服务。

重新检查发现之前四个档案中前三个已轮转清理，未用残缺目录冒充全量。由上次只读排查实际保存的 `live-log-events.json` 生成独立 `sub2api-saved-metadata-2026-10-23.log.gz`，仅序列化原允许字段，不推断事件；同目录 `evidence-manifest.json` 明确原文件、摘要、账号 356 / CSV 时间窗口、非全站档案和不保证完整覆盖。122160 个原事件经正式读取器产生的 1365 个候选及每个字段 / digest 与原保存数据完全一致；不得同扫描重叠原档案或称为恢复了完整原始文件。目录 UID / GID 1000、0750，文件 0600，容器 UID1000 可读，不需特权或改原日志权限。

备份统一位于 `/root/sub2api-deploy/backups/operations-center-billing-logs-20261027-215116`，含修改前 Compose / 环境 / 设置、容器身份、SQLite 在线一致性备份及 quick_check、剩余原档案、候选配置、证据和验收。操作与改动详情见该目录 `SERVER-CHANGES.md`；本机副本在 Downloads 的 `sub2api-csv37-audit-20261027/deployment/`，真实日志与脚本不纳入 Git。

验收：只有运营中心容器身份 / StartedAt 变化，主站、PostgreSQL、Redis 及其他容器未重启；两服务健康，原镜像 / 数据卷和持久设置摘要保留。导入库仍 1 批 / 14480 行且各状态不变。容器正式只读加载 `status=read`、1 文件、34153036 解压字节、122160 事件、1365 候选，摘要一致。管理员需在原 CSV 批次重新“分析账单并生成预览”，旧预览不直接确认；148 条唯一报价候选不等于最终通过报价的补扣数。历史证据目录不会自动覆盖其他日期，本轮未实现自动读取功能。

## 2026-10-27：修复生产 CSV 重分析 SQLite 临时空间不足

用户反馈挂载后仍显示旧条数。生产日志定位 `BillingImportStore.configure` 批量更新抛 `SQLITE_FULL`，整批事务回滚，旧诊断仍 `not_configured`；挂载本身已生效。主磁盘剩余约 116 GB、SQLite 页数未达上限，但容器仅 32 MiB `/tmp`，SQLite `TEMP_STORE=1`。此前只验证读取而未验收完整写入。本轮使用隔离在线备份副本复现：原临时目录失败，数据卷临时目录同一 14480 行更新成功 / 主动回滚；完整正式匹配与保存也通过。

沿用用户授权的生产配置工作，仅在服务器 `/root/sub2api-extra/operations-center/compose.yaml` 原环境中增加 `SQLITE_TMPDIR=/app/data/sqlite-tmp`，原卷内新目录 UID/GID1000、0700；保留原 tmpfs、只读根目录、日志只读挂载和所有其他解析配置。仅重建运营中心，原镜像 / 卷不变，无主站 / 其他容器重启，不修改业务源码或实现自动读取。后续更新服务器 Compose 须保留此覆盖，否则大批次仍可能失败。

完整副本正式 `BillingImportService.match` 结果 148 条唯一请求候选、961 条同用户待核查，与之前排查一致。配置生效后以同一方法重新分析原批次，仅更新派生匹配并清除未开始的旧预览，核心请求仅 GET；没有报价、预留、创建补记案件、使用记录或扣费。最终生产保存：148 候选、1070 待核查（含 34 重复）、13262 已计费，共14480；日志诊断 `read`，数据库 quick_check=ok，设置 / 收支 / 消息摘要不变。148 中 4 条缺缓存 TTL 拆分，核价时仍须核查，不能把148当最终可扣费数。

本次配置 / 在线 SQLite 备份、复现、副本匹配、生产匹配及验收位于 `/root/sub2api-deploy/backups/operations-center-sqlite-temp-20261027-230922`，详情 `SERVER-CHANGES.md`；隔离演练目录已归档到该备份，不留在生产数据卷。真实数据与维护脚本仅保留服务器受限备份及 Downloads 的审计目录，不入 Git；本轮未推送或发布，保留既有未提交维护记录及无关文件。

## 2026-10-28：CSV 扣费预览支持整批分批处理

用户希望生成扣费预览时不再只覆盖默认条数。本轮仅修改运营中心，沿用 `main` 分支；不修改主站或结算契约，不连接生产，不报价真实请求、不预留或扣费。用户随后授权提交并推送本节实现；生产部署仍需单独授权。

| 文件 | 改动与保留要求 |
| --- | --- |
| `operations-center/public/billing-import-ui.js` | 自动模式分页读取整批“可补记”记录，筛出已有确定匹配的请求并以最多 20 行分块调用既有预览 API；整组只提交一个入口，避免跨块重复处理成员。显式选择也不再静默 `slice(0,20)` 丢弃其余选择，而是同样分块处理。逐块顺序执行并保留成功结果；批次切换或离开时停止后续请求。单个 API 请求大小和最终确认限制不变。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 添加 21 条可报价样本，验证完整扫描 20 + 1 两个请求并保存所有预览；保持现有桌面 / 手机与整组流程回归。演示数据不连接生产或真实主站。 |
| `operations-center/docs/billing-csv-import.md` | 更新自动整批报价、手动选择分批及确认仍需逐笔分批的说明。 |
| `CUSTOMIZATIONS.md` | 记录本次实现、测试及不可放宽的单次确认界限。 |

API 每请求最多 20 行；前端串行分块以控制负载。最多 20,000 行的批次仍受既有 CSV / 源读取限制。确认端仍只接受每次最多 20 笔逐笔，整组确认上限仍为 400 个成员；“全批生成预览”不代表自动批准或自动扣款。进程中断时已保存的预览保留，重新打开同一批次只会处理仍处于可补记状态的行。验证：运营中心完整 252 项测试、`npm run check`、桌面 / 手机和整组 Playwright 回归通过；21 条待补记样本分成 20 + 1 两批全部生成预览，无预留或结算。未部署生产。

## 2026-10-29：CSV 确认回执与跨页选择

用户要求排查“确认补记并扣费”无反应，并支持跨页选择后生成预览。本轮只改 extra main 的运营中心；主站仍保留 dev 和既有原生资金事务，不改迁移、价格或匹配标准。实现与验证完成后，用户明确要求提交 GitHub，本次据此提交并推送；不部署或补扣生产用户。保留此前独立生产台账、核心两份文档、其他工程和无关 SVG。

生产只读核对：运营中心运行 b77ec22，主站实际二进制 0.2.18001201。北京时间 10/29 00:33 复查的 80 条预览均未过期，重新读取完整来源后 80 条匹配证明全部相同；该 CSV 所有行 case_id 为空，尚无 confirming / failed / settled，确认流程没有留下认领或结算结果。运营中心 Nginx 关闭访问日志，不能从缺少访问记录推断按钮是否发出请求或当次报错原因。代码确认存在长时间自动报价期间无明确说明的禁用状态、仅在上方显示错误、HTTP 200 内逐行失败只提示零成功，以及确认后先自动报价才提示回执的问题；本次修正反馈和调用顺序，不声称已复现生产的某个特定提交错误。

| 文件 | 改动和后续保留要求 |
| --- | --- |
| `operations-center/public/billing-import-ui.js` | 按批次缓存选择与行快照，翻页 / 筛选保留勾选和取消；增加全选当前筛选所有页、清空选择和跨页金额 / 用户汇总。选择变化重置最终确认；切换批次 / 重新分析 / 退出清除，浏览器刷新不持久化选择。普通歧义候选组不合并预览入口；只有已核查整组 / 冻结预览组去重。预览请求只携带当前块的价格和归属，避免大批量请求体超限。 |
| 同上 | 确认前只读刷新跨页行并核对版本 / preview ID；所选须全部有预览，过期 / 在途租约 / 设置变更显示阻断原因。最多 20 个成员一块串行确认，整组始终完整，遇错停止后续块；成功和失败均刷新原回执，不自动重试不确定的资金请求。显示进度、已核实消费笔数、余额金额、订阅用量和失败原因；确认后不启动剩余项目自动报价。保留 preview / failed / confirming 的原冻结金额和核心幂等续办。 |
| `operations-center/public/index.html`、`public/billing-recovery.css` | 增加跨页选择控制、禁用原因和按钮下方的可访问状态 / 错误回执；表内及手机保持既有滚动布局，核查明细仍在确认前展示，无新增弹窗。 |
| `operations-center/src/services/billing-import-service.js`、`src/app.js` | 新增管理员 + CSRF 保护的 POST /billing-imports/:id/rows，只读返回最多 400 个所选行及冻结组完整成员 / 金额，校验所属批次。没有预留、报价、结算或余额写入；原确认 API 限制和原生 review → prepared → settle 保持不变。 |
| `operations-center/tests/billing-import.test.js`、`billing-import-groups.test.js` | 验证跨页读取不扣费、版本 / 回执 / 金额、跨批次拒绝、请求上限、认证 / CSRF 和只选一个入口仍披露全部组成员；保留已有丢回包、租约、幂等、用量 / 证据变化保护。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 纯模拟账本增加独立消费记录、余额和单次扣费计数；浏览器覆盖 21 行跨页选择 / 取消 / 筛选 / 全选、20 + 1 预览 / 确认、跨页完整组、过期重报、双击、部分失败 / 原案件续办、确认 HTTP 回包丢失后读回执。仅隔离本地数据，不连接生产或真实上游。 |
| `operations-center/docs/billing-csv-import.md`、`CUSTOMIZATIONS.md` | 更新跨页步骤、选择生命周期、自动分块确认、原位回执、过期和部分成功行为；此节取代前节需管理员手动拆分确认的 UI 说明。 |

验证：运营中心完整 253 项测试、语法检查及 11 组桌面 / 手机 Playwright 流程通过；21 笔模拟消费 / 余额和重复确认仅扣一次、跨页整组的 19 + 2 完整分批、过期、双击、部分失败及回包丢失场景通过。新增组读取专项通过；截图复核后去除预览 / 确认的浮动长消息，保留原位回执，避免手机提示遮住结果。主站既有 BillingRecovery / BillingImport 专项和 5 项真实 PostgreSQL / PGlite SQL 回归通过，没有修改主站文件。最终 diff --check 通过。独立本地演示 http://127.0.0.1:19879/preview 返回 200，仅模拟数据，可查看新版界面，不连接生产。未进行实际 Docker 构建、GitHub 发布或生产资金结算。

本次提交仅包含上述运营中心源码、测试、文档与本节台账；此前生产镜像通道 / 只读日志挂载 / SQLite 临时目录维护章节保留本地，不纳入源码发行。沿用既有 GitHub 测试门禁和 GHCR 镜像构建流程，发布以本次完整提交 SHA 对应的 Actions 为准；提交 / 推送成功不代表镜像已经发布或服务器已更新。本次无需修改或重新发行主站。

## 2026-10-29：可补记全部展示与显式报价

用户反馈分页 / 自动报价卡顿，要求可补记记录一次展示，全选生成预览后确认原生使用记录与扣费。本轮仅修改 extra main 的运营中心；主站 dev、匹配版本 6、来源核查和原生 reserve → restore → review → settle 契约不变。实现和验证完成后，用户明确要求提交 GitHub，本轮据此提交并推送；未部署或操作生产资金，保留既有独立维护台账和无关文件。

| 文件 | 改动和后续保留要求 |
| --- | --- |
| `operations-center/public/billing-import-ui.js`、`public/index.html` | 可补记筛选使用只读 view=all 一次展示整批可操作记录，表头直接选择全部，不逐页读取。其他筛选保留分页和跨页选择。“分析账单”仅匹配；报价只在显式点击“生成所选扣费预览”时执行，切换筛选 / 打开批次 / 翻页不再隐式报价。保持默认主站自动定价，无需售卖规则。更新静态资源版本。 |
| 同上 | 报价失败转待核查的行取消勾选，避免已隐藏但仍选中的未报价行阻断成功项确认。确认分块后读取原持久回执，核对 settled、核心案件 ID、冻结金额才继续；不完整或失败停止后续块。成功计数和金额仅基于上述回执，保留重复点击、过期、失联和原案件续办保护，不把 HTTP 200 等同结算成功。 |
| `operations-center/public/billing-recovery.css` | 列表在有界高度内滚动、表头固定，避免全量列表把确认操作推到页面末尾；复用既有样式变量及手机水平滚动。 |
| `operations-center/src/services/billing-import-service.js` | 仅 actionable 支持 view=all（最大 20,000 行，等于现有 CSV 行数上限），默认 API 分页兼容。整组关联成员按 ID 读取并检查所属批次，避免为少量成员解析整批 JSON。只读展示不核价、不取主站证据、不预留或扣费。 |
| `operations-center/src/services/billing-import-groups.js` | 普通逐笔预览在确认没有整组入口后直接返回，避免每 20 条都无条件解析整批行；实际整组核查和资金语义不变。 |
| `operations-center/tests/billing-import.test.js`、`scripts/billing-import-browser-check.cjs`、`scripts/billing-import-preview.cjs` | 验证 148 条完整展示、默认分页兼容、列表无报价和资金效果、逐笔不走全库 JSON 解析、显式报价 / 全选 / 失败项移出 / 完整组 / 回执及去重；演示支持指定样本数，桌面 / 手机各验证 148 笔完整报价、使用记录及独立模拟余额，无生产连接。 |
| `operations-center/docs/billing-csv-import.md`、`CUSTOMIZATIONS.md` | 更新简化后的分析 → 全选 → 预览 → 确认步骤和失败 / 回执边界；本节取代前节自动打开时整批报价的界面行为。 |

另外复用 Intl.DateTimeFormat，选择汇总用 ID Set 替代重复扫描整表，降低全部展示时的格式化与勾选开销。每块报价和首次确认仍重新读取对应 CSV 时段的完整主站证据，保留当前全局一对一分配 / 重复计费核查，未为加速复用过期资金证据。真实主站核查和逐笔原生结算仍需等待网络与数据库响应。

验证：运营中心完整 255 项测试、53 项计费专项和 npm run check 通过。15 组 Playwright 场景覆盖桌面 / 390px 手机、148 条一次读取和本地全选、148 笔全量报价 / 模拟使用记录 / 余额变化、20 + 1 / 19 + 2 完整分块、报价失败项移出后继续确认、过期、重复点击、部分失败续办、回包丢失及回执金额不符即停止下一块；每笔模拟余额仅扣一次。148 行模拟切回列表约 55–91ms，全选约 50–110ms，此为本地演示观测，不代表生产主站证据读取或结算延迟。截图保留在本机临时 QA 目录。生产使用效果以部署后原生回执为准，本地模拟不冒充真实用户扣款。

本次只提交上述运营中心实现、测试、操作文档和本节台账；此前生产配置维护章节及无关文件继续保留本地。推送至 fjiangming/sub2api-extra main 后沿用原有 GitHub 测试与 GHCR 构建流程，镜像发布结果须按此次完整提交 SHA 核对；服务器仅需在发布成功后更新运营中心，无需更新主站。本次不部署。

## 2026-10-30：CSV 长时间预览与确认改为后台任务，修复 524

用户反馈新版全选可补记后生成预览仍返回 524。本轮仅改 extra main 的既有运营中心；不改主站 dev、匹配版本 6、价格规则、原生 reserve → restore → review → settle 和数据库资金事务。只读连接生产排查，没有真实预留、补记、扣费或配置改动；没有提交、推送、发布或部署本轮代码。保留此前独立生产维护台账和无关文件。

生产核对运行镜像为 `9d71d32903d3f4cbf7ce1d44e0f8c8cb6922e99c`，不是未更新。Nginx `proxy_read_timeout 600s`、无该站错误日志；站点关闭访问日志，无法引用本次 524 的精确访问轨迹。当前块已保存 16 条预览、4 条缺缓存 TTL 拆分转核查，case_id 全空，尚无补扣。保存时间显示逐笔核价约 6–8 秒；只读测量完整来源读取 13.866 秒、匹配 7.485 秒、单条主站报价 7.214 秒，20 条串行报价加全量复核足以超 Cloudflare 等待时限。前轮快速模拟未覆盖这个生产延迟；本轮补充阻塞读源 / 核价 / 原生结算验证，不通过放宽计费检查或仅增加反代超时解决。

| 文件 | 改动与后续集成须保留的行为 |
| --- | --- |
| `operations-center/src/services/billing-import-tasks.js` | 新增同进程后台任务执行，提交立即 202、短 GET 读取进度与终态。同任务 UUID / 同参数幂等返回，改参数拒绝；单实例一次一个任务，不将凭据 / 操作参数落盘。启动标记旧在途任务中断，不自动重放资金命令；正常退出等待当前块。 |
| `operations-center/src/billing-import-store.js` | 在原 SQLite / 原数据卷新增 import_tasks 与索引，保存身份、参数摘要、进度、终态和结果，同批次仅一条活动任务；不改原导入行、历史预览、原生认领或资金数据。 |
| `operations-center/src/services/billing-import-service.js` | 提取原预览 / 确认校验供任务复用，执行仍走原完整来源复核和资金契约。同步 / 后台操作共用批次互斥，匹配不能覆盖正在处理的预览；detail 披露最后任务以便刷新续看。新增逐笔进度，保留预览过期、版本 CAS、租约、证据变化阻断和原生去重。 |
| `operations-center/src/services/billing-import-groups.js` | 增加整组核价 / 结算进度钩子；每个可能对应的财务等价检查、全组冻结 / 原子认领、完整成员与部分成功续办保持原样。 |
| `operations-center/src/app.js`、`src/server.js` | 同管理员 / CSRF 边界新增提交与状态 API，启动识别中断、退出在关闭 SQLite 前等待任务。旧同步接口兼容保留，新页面不再使用它们执行长任务。 |
| `operations-center/public/billing-import-ui.js`、`public/index.html` | 预览 / 确认每块改提交任务并轮询，显示阶段和逐笔进度；刷新原批次恢复当前块，不新建重复任务。回包丢失只读原任务，轮询短暂失败只重试读取，失败刷新持久行结果；连续失联明确提示核对。运行中禁改匹配 / 归属 / 核价与重复确认，保留完整组、跨页选择、部分成功停止后续块和真实回执校验。静态资源版本更新。 |
| `operations-center/tests/billing-import-tasks.test.js` | 验证读源 / 报价阻塞时快速 202 和可轮询、同 ID 幂等 / 改参数拒绝、认证 / CSRF / 跨批次 / 原上限、原生已提交后回包丢失只扣一次、实际 SQLite 关闭重开后中断恢复、部分成功后异常保留及退出等待 / 拒绝新任务。 |
| `operations-center/scripts/billing-import-preview.cjs`、`billing-import-browser-check.cjs` | 演示加入任务生命周期，原 15 场景适配后台接口；增加桌面 / 390px 手机慢报价与已提交结算期间刷新恢复、无重复提交 / 扣费和进度布局。全部仅隔离模拟，不连接生产。 |
| `operations-center/package.json`、`README.md`、`docs/billing-csv-import.md`、`CUSTOMIZATIONS.md` | 语法门禁纳入新模块，记录后台步骤、同 ID 重读、刷新 / 重启 / 凭据过期与部分成功边界、仅运营中心更新范围，无新依赖或生产配置。 |

多块仍由页面串行提交，当前块不依赖浏览器连接，离开后未提交的后续块不会自动扣费；管理员重新打开后核对原结果再续办。强制终止可能中断当前块，已保存预览 / 主站回执保留，原 5 分钟租约未到期时须等待，不能把任务表当资金账本。新任务本身不会缩短真实主站的核查 / 结算耗时；故障、缺完整 Token / TTL 或证据变化仍须阻断。单实例 / 单进程使用原数据卷，不支持多个运营中心进程共享 SQLite 同时执行。

验证：完整运营中心 261 项测试（含 6 项新增后台任务回归）、npm run check 和 diff --check 通过；17 组 Playwright 覆盖原 15 场景及新增桌面 / 390px 手机后台报价和原生已提交结算期间刷新恢复。148 条一次展示 / 全选、20 + 1 / 19 + 2 完整分块、回包丢失、部分失败 / 原案件续办和回执金额不一致停止后续块仍通过；每笔模拟余额只扣一次。桌面 / 手机进度截图已复核，无页面溢出或遮挡。延迟使用可控阻塞模拟，未将其宣称为真实 Cloudflare 端到端验收；真实生产只进行了前述只读诊断。本轮未进行 Docker / Linux CI、GitHub 发布、生产补扣或部署。

用户随后明确要求提交 GitHub，本次据此将上述 524 后台任务修复、测试、文档和本节台账提交并推送 extra main。推送前 fetch 核对远端和当前分支，沿用现有测试门禁与 GHCR 镜像工作流；构建 / 发布结果须按本次 SHA 的 Actions 核实。此前独立生产配置维护台账、主站已有文档和无关未跟踪文件继续保留本地，不纳入本次提交；不更新服务器或操作真实用户资金。

## 2026-10-30：用户授权清理计费核查临时材料

用户确认已完成补记，要求清理不影响运行的相关文件。本轮无业务源码 / 测试 / 发行修改，仅追加本台账；主站配套清单位于 `docs/server-cleanup-2026-10-30.md`。没有提交 / 推送 GitHub、拉取镜像、执行新的匹配 / 报价 / 预留或补扣，不删除本地无关工程或文件。

生产仅修改 `/root/sub2api-extra/operations-center/compose.yaml`，删除 `OPERATIONS_CENTER_BILLING_LOG_DIR=/app/billing-evidence` 和该路径的历史日志只读 bind；完整 Compose 前后只变这两项。保留 `SQLITE_TMPDIR=/app/data/sqlite-tmp` / 原目录，原环境、设置 / 密钥、网络 / 卷和安全参数保持。使用原项目 / 环境文件 `up --no-deps --no-build --pull never --force-recreate --wait operations-center`，镜像 ID 与 revision d440edf 保持；其余 13 个容器没有重启。正式日志读取返回 not_configured，不会读取已删除目录；后续正常持久计费不依赖此临时挂载。

先备份当前完整 PostgreSQL（pg_restore --list 校验）、在线一致性 SQLite（quick_check / 全部导入行摘要 / 压缩 SHA-256 校验）、当前配置和必要历史证据，统一留在权限 0700 的 `/root/sub2api-deploy/backups/billing-audit-cleanup-20261030-231306/`。将七个旧维护备份目录的配置 / 清单 / 日志合并归档后删除原目录及 `/root/sub2api-deploy/billing-log-evidence/2026-10-23`，排除重复旧数据库快照和 isolated-probe 演练，原占用 3,451,846,656 字节，新增必要备份约 536 MiB，净释放约 2.69 GiB。旧快照不再保留，旧 rollback 路径失效，未来不能照旧文档直接执行。没有删除 Docker 镜像、卷、正常日志、在用 SQLite / WAL / SHM、认领或防重表。

验收：执行前后无 CSV 在途任务 / 结算行，14,480 条导入状态 / 版本 / 预览 / 结果摘要相同，144 条已补记合计 52.03179180 USD，与主站 settled、每笔唯一 usage / claim、原生 dedup / archive 全部一致。受保护配置 / 价格 / 收支 / 消息摘要不变，运营中心和主站本地及外部健康 HTTP 200。仍保留未决候选及原 CSV / 回执，但再核查文件来源时须从历史归档恢复日志和只读挂载，再重新核查；撤挂载不会恢复过去未扣的资金，也不表示全部候选已经获准扣费。
## 2026-11-24：成本分析扣除充值抽奖奖励

用户要求核对并改造抽奖中心对成本分析的影响。本轮沿用运营中心现有对账模块和 Sub2API 原生兑换记录，不修改余额、不新增资金扣减路径，也不连接服务器或部署。活动中心产生的充值抽奖奖励按兑换记录 `used_at` 的资金日识别，自动收入排除奖励；每日真实收入和消费毛利按“主站消费 - 启用供应商实际消费 - 当日抽奖所得”计算；固定起点累计净结余按“历史收入 - 历史支出 - 历史抽奖所得 - 当前用户余额”计算，余额继续排除 ID 1 和已删除用户。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/services/activity-reward.js` | 统一识别新旧 28 / 48 位活动奖励码、活动奖励备注和 `affiliate_balance` 历史回执；SQL 识别通过 `to_jsonb` 读取可选 `code` 字段，兼容旧兑换表结构。 |
| `operations-center/src/services/cost-analysis-service.js` | 自动收入排除活动奖励；每日查询增加 `lotteryReward`，按 `used_at` 资金日聚合并从利润扣除；兑换表缺失或读取失败时保持待核验，不把未知奖励当零。 |
| `operations-center/src/services/daily-profit-service.js` | 日报快照增加抽奖字段；旧快照自动排队补算，补算期间保留已知主站 / 供应商金额并将利润置为待核验；强制重算继续展示原快照。 |
| `operations-center/src/services/cash-flow-service.js` | 累计现金报告增加历史抽奖所得及交易数，累计净结余扣除历史抽奖奖励；保留本地快照回退和源记录防重。 |
| `operations-center/public/app.js`、`public/cost-accounting-ui.js`、`public/index.html`、`public/cost-accounting.css` | 每日明细、趋势、指标卡、累计下钻及状态展示新增抽奖所得；静态资源版本更新，历史卡片桌面端调整为五列。 |
| `operations-center/tests/cost-consumption.test.js`、`tests/cash-flow.test.js`、`tests/cost-analysis-ui.test.js` | 覆盖按资金日扣除活动奖励、排除管理员 / 未使用奖励、累计净结余、缺少兑换表待核验、旧 UI 列数和趋势序列。 |
| `operations-center/docs/cost-analysis.md`、`docs/cost-accounting.md`、`docs/cost-analysis-automatic-plan.md`、`docs/cost-analysis-redesign.md`、`docs/metrics.md`、`README.md` | 补充抽奖奖励识别、每日利润、现金累计、历史兼容和故障边界，并同步归档方案与指标文档的抽奖扣除公式及五项指标说明。 |

验证：专项成本消费、日报、现金流、前端及历史 `affiliate_balance` 回退测试共 103 项全部通过；此前运营中心完整测试 810 项全部通过；`npm run check` 和 `git diff --check` 通过。新增活动奖励日报回归通过，`to_jsonb` 兼容缺少 `code` 字段的旧测试 schema。未提交 GitHub、未构建镜像、未部署服务器。

补充：现金流同步同时归档符合活动奖励契约的历史 `affiliate_balance` 记录，使抽奖奖励聚合在实时 SQL 失败时仍可从本地快照回退；该类型仍不会进入自动收入或充值用户下钻。新增现金流回退回归测试。

## 2026-11-24：稳定 Provider Monitor CI 超时隔离测试

GitHub Actions 运行 `45390778277` 的镜像流程在 `Provider monitor billing sample tests` 中失败，失败集中在永不返回上游读取和迟到超时读取两个时序用例；Dockerfile、镜像矩阵及运营中心源码未进入失败路径。本机 Node 24 全量运行和 Node 20 关键用例复核均证明业务超时隔离逻辑正常，问题是测试对单次事件循环让步和 700ms 固定窗口过于敏感。

- `provider-monitor/tests/daily-cost.test.js`：增加异步工作排空辅助函数；超时返回断言保留一秒报告截止时间的两倍上限，给共享 CI runner 留出调度余量；迟到读取和凭据刷新场景排空多个事件循环回合后再检查资源释放、快照不被覆盖和新凭据不被回写。未放宽供应商超时、报告截止时间、配置版本核验或快照防覆盖逻辑。

验证：Provider Monitor Node 24 全量 **359 项通过**；Node 20.18.1 关键超时隔离用例 **3 项通过**；`git diff --check` 通过。仅修改测试稳定性，不改运行时配置或生产数据；未提交 GitHub、未构建镜像、未部署服务器。

## 2026-11-25：历史重新归档保留供应商消费，并恢复被清零的日报

用户反馈更新后重新归档使上游已清理的旧消费返回零，要求超过两天的日期复用原库值。核对发现原 `DailyProfitService.calculateDay` 不区分日期，所有重算（含旧抽奖字段升级）均传 `refresh=1` 重查监控；上游成功返回零会被认定为完整并覆盖原正数，而原失败保护仅拦截失败 / 不完整结果，不能拦截这种零值覆盖。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/services/daily-profit-service.js` | 按资金时区日历日期锁定早于前天、已有日报的供应商消费；历史重算直接提供原供应商读源，绕过监控会话与网络，仍重新核验主站及抽奖并计算利润；保留原供应商范围、零值和部分成功 / 未知状态。历史详情刷新返回原值及 `reused=true`，缺少对应历史供应商返回 409；最近两天、今日及首次无归档补算保留原上游查询。 |
| `operations-center/src/daily-profit-store.js` | 后台归档和手动保存失败时，除完整旧日报外，也保护不完整日报中已知的供应商合计或单个供应商金额，避免错误占位行抹去可恢复来源。保留原作用域、队列代次、租约及失败退避。 |
| `operations-center/public/cost-accounting-ui.js`、`public/index.html` | 历史供应商刷新提示已读取归档，更新静态资源版本。 |
| `operations-center/tests/daily-profit.test.js`、`tests/cost-consumption.test.js` | 验证过期上游返回零不覆盖原正数、确认零仍完整、最近两天边界 / 夏令时、局部已知值保留、历史手动刷新不触网、不完整旧日报失败保留，以及真实 PGlite 来源中旧抽奖字段补算正确扣奖且只读取一次供应商。 |
| `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis.md`、`provider-monitor/README.md` | 记录日历边界、首次缺口补算、原监控直连接口仍可重查的边界、恢复优先级、逐供应商比对及一致性备份要求。此次生产逻辑只需更新运营中心，无新增配置或依赖。 |

生产排查与补救：用户确认 `154.36.173.220` 为已停止服务的旧服务器，新服务器为 `216.227.169.198`。只读比对同一完整 scope / 日期 / 供应商 ID，确认新服务器 `lingsu` 在 2026-11-01 至 11-13 的消费被 11-25 重算清零，原归档仍在旧机，共少计供应商成本 **17,486.17853581 CNY**。先在隔离 SQLite 中模拟恢复并检查重复执行无新增修改，再在新机创建权限 0700 的 `/root/sub2api-deploy/backups/cost-history-recovery-20261125T024818Z/`，保存运营中心一致性 SQLite 备份（quick_check=ok）、监控日汇总表逻辑备份、旧机供应商来源及前后清单。按原正数恢复这 13 天的单个供应商并重算合计 / 利润；另从当前主站按现有活动奖励 SQL 只读核验 11-14 抽奖为零，补齐该日新字段且保留原供应商消费，解除该日无效重试。监控同时按供应商 / 日期 / 时区及相同上游账号哈希修复对应 14 条原始汇总，不改凭据或倍率。

验收：14 条日报更新，其他 41 条归档原样；当前主站消费、已确认抽奖、现金流水和用户余额未变，未调用上游或模型、未修改主站业务数据、未重启或部署容器。使用服务器正在运行的报表聚合代码读取 11-01 至 11-24，24 天均完整：主站消费 35,941.11134584、供应商消费 29,574.835866、抽奖 30.5、利润 6,335.77547984、利润率 17.63%。10-25 / 10-28 / 10-29 为原有历史缺口，仍保留待核验，没有以零冒充补齐。服务器防覆盖代码尚未部署，更新本次运营中心后才生效；未提交 / 推送 GitHub。前轮 Provider Monitor CI 测试修改和无关审计文档保留。

本地验证：运营中心完整 **829 项测试全部通过**；成本消费 / 日报 / 界面 / 现金流专项 **94 项全部通过**，覆盖已确认零值及数字字符串成本的失败保护。`npm run check` 与 `git diff --check` 通过。此次防覆盖代码仍仅在本地，未提交、推送或部署。

## 2026-11-25：供应商消费仅在首次归档前一天时拉取

用户进一步要求取消最近两天补查窗口，将历史上游拉取限定到当天归档前一天这一入口，防止上游清理记录后历史重算覆盖成本。本节收紧并取代前节的两天边界；当天页面实时查询继续保留。不连接或修改服务器、不部署、不提交或推送，保留此前恢复的数据和无关变更。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/daily-profit-store.js` | 原任务表非破坏性增加 `fetch_supplier`，旧任务默认禁止历史拉取；保存首次归档授权及失败重试状态，强制重算清除授权，轮询不会给现有任务增加授权。保留原租约、代次、防重和已知供应商失败保护。 |
| `operations-center/src/services/daily-profit-service.js` | 仅当天 01:00 后归档前一天的初始任务允许拉取；已完整供应商值优先读取原库，初始部分失败仅查询尚未知的账号。跨日后即使原任务仍重试也只复用本地值。所有历史显式重算、规则迁移及详情刷新（包括昨天）只读归档，更早首次缺口保持未知；仍重新计算主站、抽奖和利润。关键位置明确注释历史读取约束，缓存按日期隔离且每次使用重验日期。 |
| `operations-center/src/services/cost-analysis-service.js` | 共享供应商读取器默认禁止历史请求，仅明确的前一天归档授权可通过；认证前及发请求前再次核验资金日，禁止历史、多日和未来请求隐式回退到网络。延迟认证避免被拒绝的请求触发登录，支持同一天归档重试复用读取器。更新历史来源提示。 |
| `operations-center/tests/daily-profit.test.js`、`tests/cost-consumption.test.js`、`tests/accounting.test.js` | 更新旧“两天可补查”断言；新增昨天重算 / 刷新不触网、旧缺口不补零、初始归档只补缺失账号且保留已知成本、持久授权 / 强制撤销 / 旧表迁移、跨日及认证跨日拒绝请求和今日刷新；聚合测试显式注入模拟保存来源，真实来源集成测试统一时钟。 |
| `operations-center/scripts/accounting-preview.cjs` | 本地演示显式准备模拟供应商历史归档，再由真实统计代码补算主站和利润，遵守历史不得拉取上游的生产约束，不为演示放宽日期限制。 |
| `operations-center/README.md`、`docs/cost-accounting.md`、`docs/cost-analysis.md`、`provider-monitor/README.md` | 说明仅前一天首次归档、同一天自动重试、全部历史刷新读原库、缺口从备份恢复及旧任务默认禁止拉取。只需更新运营中心，无新配置或依赖；监控直接 API 契约不变。 |

验证：运营中心完整 **839 项测试全部通过**；成本消费 / 日报 / 核算 / 现金流 / 界面专项 **131 项全部通过**；`npm run check`、最终变更模块语法检查及 `git diff --check` 通过。本地真实存储演示重新归档保留供应商成本 18.5、消费毛利 121.5，新增上游查询 **0 次**。未提交、推送或部署。

用户随后明确要求提交 GitHub，本次据此提交并推送上述成本分析历史保护、前一天首次归档限制、配套测试、演示和文档至 `origin/main`。此前独立 Provider Monitor CI 测试、发布复核记录及无关审计文档继续保留本地，不纳入本次提交。沿用原 GitHub 测试和 GHCR 镜像工作流，构建发布结果须按本次完整 SHA 核对；服务器仅需更新运营中心，无新增配置，本次不部署。

## 2026-11-26：JSONL 双路上传与后台清理加速

用户要求在不提高容量水位、不阻断新日志保存和不改主站的前提下优化推送。运营中心 JSONL 推送默认启用最多两路并行上传，每个文件继续使用独立租约、UploadId、分片回执、SHA-256 校验和 Complete 成功后清理；保留 `active` 兼容字段、watchdog、取消、恢复和 SQLite 忙锁让步。共享数据库连接的短 busy timeout 改为引用计数，避免两路上传互相恢复错误的锁等待参数。清理批次从 4 MiB / 64 条 / 10 ms 提高到 32 MiB / 256 条 / 40 ms，仍检查前台优先级、读取租约和忙锁，不做容量水位调整。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/services/conversation-jsonl-service.js` | 增加默认双上传槽、独立活动任务集合、并行调度、兼容旧 `active` 状态读取、批量取消 / watchdog / stop 等生命周期处理；直接 `tick()` 仍等待自身任务，后台 worker 释放槽位后立即补位。 |
| `operations-center/src/conversation-push-cleanup-store.js` | 提高清理批次的字节、记录和时间预算，保留 SQLite 写锁快速失败和前台工作让步。 |
| `operations-center/tests/conversation-jsonl.test.js` | 新增延后入队的历史日志目录回归，以及默认双路上传、独立租约和并行完成回归。 |
| `operations-center/tests/conversation-push-cleanup.test.js` | 更新加速清理的批次间隔回归。 |
| `operations-center/docs/conversation-jsonl-push.md`、`operations-center/docs/conversation-logs.md`、`operations-center/README.md` | 同步双路 JSONL 在途、每文件限速、清理批次和不增加容量水位的运维说明。 |
| `CUSTOMIZATIONS.md` | 记录本次源码和测试改动。 |

历史日志的对象键仍由日志自身的 `metadata.at` 和模型名计算：`前缀/原始日期/模型目录/带时间戳文件.jsonl`。因此历史任务后来入队或重试时不会按任务创建日期归档，也不会落入 `test` 目录；本轮新增测试覆盖跨日延后入队场景。没有新增容量配置、没有连接服务器、没有部署或提交 GitHub。

## 2026-11-26：推送策略可配置后台清理批次并取消容量压力封卷

用户要求在不阻断新日志保存、不过度占用主站资源的前提下提高清理速度；明确不在容量接近上限时自动封卷上传。本轮只修改运营中心，不修改主站、不增加服务器配置、不连接或部署服务器。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/services/conversation-push-policy.js` | JSONL 策略新增 `cleanupBatchMiB`，默认 48、允许整数 32–64；旧策略缺字段自动补默认值，越界值拒绝保存。 |
| `operations-center/src/conversation-push-cleanup-store.js` | 默认清理字节预算与策略默认值统一为 48 MiB，保留 256 条、40ms 和 SQLite 1ms 忙锁让行限制；兄弟目标后续送达时提前唤醒已延后的清理队列，避免无谓等待 30 秒。 |
| `operations-center/src/services/conversation-push-service.js` | 每轮后台清理读取主 S3 JSONL 策略的批次值，并按实际预算计算下一轮间隔；配置异常回退安全默认值。 |
| `operations-center/src/conversation-jsonl-store.js` | 容量预留不足时只暂缓当前新增汇总，不再封存已有开放 JSONL 文件；正常满卷、定时、跨日、手动和保留期规则不变。 |
| `operations-center/public/conversation-platforms-ui.js`、`operations-center/public/index.html` | S3 平台设置增加 32–64 MiB 清理批次输入和资源 / 封卷边界说明，更新静态资源版本；附加平台保留同字段以兼容统一编辑器。 |
| `operations-center/tests/conversation-push.test.js`、`tests/conversation-push-cleanup.test.js`、`tests/conversation-jsonl.test.js`、`scripts/conversation-push-browser-check.cjs` | 覆盖旧策略迁移、边界校验、策略预算传递 / 清理间隔、兄弟送达唤醒清理、容量不足不封开放卷、UI 默认值 / 保存 / 重载。 |
| `operations-center/docs/conversation-jsonl-push.md`、`docs/conversation-logs.md`、`README.md` | 说明配置位置、32–64 MiB / 默认 48 MiB、主要资源影响、采集优先让行和不按容量压力自动封卷。 |

验证：推送 / 清理 / JSONL 专项 **105 项全部通过**，运营中心完整 `npm run check`、静态语法检查、推送策略浏览器回归（桌面 / 手机 / 窄屏 / 深色）和 `git diff --check` 通过；本轮尚未提交 GitHub 或部署服务器。

## 2026-11-26：JSONL 边汇总边 Multipart 上传安全模式

用户确认开始按推荐方案改造“边汇总边上传”。本轮只改运营中心，不修改主站采集链路、计费契约或服务器配置，不部署、不提交 GitHub。新增策略开关默认关闭；开启后开放的日期 / 模型 JSONL 文件达到完整 8 MiB 分片才开始低优先级 Multipart 上传，仍遵守原 10 GB 文件上限、定时 / 跨日 / 手动封卷规则，不因容量接近上限自动封卷。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/services/conversation-push-policy.js` | JSONL 策略增加 `streamingUpload` 布尔字段，旧策略缺失时默认 `false`，沿用严格策略校验和加密保存。 |
| `operations-center/public/conversation-platforms-ui.js`、`public/conversation-push-ui.js`、`public/index.html` | S3 平台编辑器增加“边汇总边上传（安全模式）”开关及边界说明；文件列表增加“边汇总边上传”状态；更新静态资源缓存版本。 |
| `operations-center/src/conversation-jsonl-store.js` | 开放卷达到 8 MiB 后可领取为 `streaming`；追加成员、封卷、容量不足、重启 / 租约恢复、分片回执、取消 / 重试和积压统计兼容该状态。未封卷失败可恢复为 open；策略关闭时先封卷再按静态文件路径重试；不同 S3 平台按各自开关判断。新增升级兼容：旧 worker 已创建 UploadId 但仍处于 open，或重启后留下无租约 streaming 状态的卷，在关闭边汇总开关后先安全封卷，再以普通文件方式沿用原 UploadId / 已确认分片续传，不删除本地正文。 |
| `operations-center/src/services/conversation-jsonl-service.js` | 流式任务读取最新文件快照，持续等待新成员并周期续租；约五秒无新增时释放上传槽位，保留 upload ID / 分片进度，避免低流量文件阻塞已封卷历史；清理残留 Multipart 时排除正在 streaming 的文件。 |
| `operations-center/src/services/conversation-jsonl-transport.js` | Multipart 创建时标记 streaming，动态校验最新字节 / 记录数；只上传完整分片，未封卷尾部不上传；封卷后最终校验 SHA-256、字节和记录数再 Complete，断点恢复沿用已确认分片且不提前发布对象。 |
| `operations-center/tests/conversation-jsonl.test.js`、`tests/conversation-push.test.js` | 覆盖完整分片提前上传、追加成员、封卷后 Complete、Complete 前无远端对象、默认 / 旧策略迁移、开关保存、升级时旧 open UploadId 的安全封卷续传，以及容量不足不封开放卷。既有断点 / 租约 / 清理专项继续回归。 |
| `operations-center/scripts/conversation-push-browser-check.cjs` | 增加 UI 开关默认关闭、保存开启和策略持久化检查；保留原桌面 / 手机 / 窄屏 / 深色推送回归。 |
| `operations-center/docs/conversation-jsonl-push.md`、`docs/conversation-logs.md`、`README.md` | 记录安全模式、8 MiB 启动阈值与分片大小、Complete 前不可读、本地正文保留、空闲让出槽位及 CPU / I/O 影响边界。 |

安全边界：单个分片成功不能授权删除本地原文，也不计为已送达；只有整个 JSONL 完成 Complete、最终内容校验通过且所有目标送达，既有“送达后清理”才会删除本地日志。开放卷空闲让出 worker 槽位会带来少量重复读取 / SHA-256 计算，但不进入主站用户请求链路，不能承诺严格零 CPU / I/O 影响。

验证：`npm run check:conversation-jsonl` 通过；JSONL 专项 **39 项通过**，断点 / 租约专项 **46 项通过**，推送与清理专项 **68 项通过**，新增流式完整性与升级兼容回归通过；运营中心 `npm run check` 和 `git diff --check` 通过。未执行浏览器回归（本机未安装 Playwright），未连接服务器、未改服务器配置、未部署或提交 GitHub。

## 2026-11-27：供应商分组异常兼容与低收益率消息提醒

用户要求排查 11 月 25、26、27 日供应商分组消费中的“全天归属待核对”“历史归档冲突”“上次快照”等状态，并在运营中心增加收益率监控和消息提醒。本轮已完成生产只读分析，未修改服务器、主站业务数据或部署；代码变更仍在本地工作区。

排查结论：11 月 25 日旧归档生成时尚未保存 `providerAccountTotals`，属于字段升级前的历史快照；“全天归属待核对”主要由主站 `accounts.updated_at` 被普通业务访问刷新导致，不能单独视为凭据变化；“历史归档冲突”来自历史重试把 Provider Monitor 的 stale / partial 返回与已冻结金额比较；“上次快照”表示上游适配器超时后沿用上一版数据，只能展示已知金额，不能用于完整差额或收益率判断。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/supplier-group-store.js`、`src/services/supplier-group-service.js` | 首次观察不再因晚更新的 `updated_at` 单独阻断有效账号；重新观察时会清理旧规则留下的同身份晚更新 false positive，后续实际身份 / 名称变化仍标记待核对。stale 上游保留旧快照且不制造归档冲突；旧快照缺少账号日汇总时公开为 `legacy`；历史重试跳过 stale / archive conflict；保存后对可信分组执行低收益率通知。 |
| `operations-center/src/provider-monitor-client.js`、`src/app.js`、`src/server.js` | 增加 Provider Monitor 消息渠道的列表、增改删、测试及通知派发代理，支持集成 Token 与管理员 SSO/CSRF；低收益通知沿用当前采集请求的 SSO 凭据，未配置集成 Token 时手动刷新仍可提醒。 |
| `provider-monitor/src/server.js` | 增加集成 Token 保护的消息渠道管理和通知派发接口，复用既有 `NotificationService` 与加密凭据存储。 |
| `operations-center/public/index.html`、`public/app.js`、`public/styles.css` | 系统设置增加消息提醒渠道管理面板，支持渠道配置 JSON、加密凭据录入、测试和删除；更新静态资源缓存版本。 |
| `operations-center/public/supplier-group-ui.js`、`public/cost-accounting-ui.js`、`public/cost-accounting.css` | 供应商分组及消费毛利明细增加收益率列；按可配置阈值高亮；分组设置增加开关、阈值和多选通知渠道；初始化成本分析分组抽屉内容，避免出现 `undefined`；异常、stale、历史冲突及不可比较数据不触发提醒。 |
| `operations-center/src/supplier-group-store.js` | 新增 `sg_margin_alerts` 去重表，按日期、分组、阈值和渠道集合去重；没有可用渠道、派发全部失败或异常时释放记录允许重试。 |
| `operations-center/tests/supplier-groups.test.js`、`tests/provider-monitor-client.test.js`、`tests/frontend-layout.test.js`、`provider-monitor/tests/integration-providers-api.test.js` | 覆盖首次及旧记录稳定性修复、stale/归档兼容、低收益通知去重、集成 Token / SSO 通知派发、渠道代理、集成 Token 接口脱敏和前端设置/收益率结构。 |

配置说明：`marginAlert.enabled` 默认开启，`threshold` 默认 10（百分比），`channelIds` 默认空数组；选择渠道后，分组数据完整可比较且收益率低于阈值时发送通知，服务间集成 Token 和管理员 SSO 均可用于派发。收益率 = `(主站消费 - 供应商分组消费) / 主站消费 × 100%`，异常数据不会用不完整金额触发提醒。

验证：专项测试 `operations-center/tests/supplier-groups.test.js`、`provider-monitor-client.test.js`、`frontend-layout.test.js`、`cost-analysis-ui.test.js`、`provider-monitor/tests/integration-providers-api.test.js` 及既有通知测试均通过；目标文件 `node --check`、`npm run check` 和 `git diff --check` 通过。未提交 GitHub，未部署服务器。
## 2026-12-22：对话日志外发补充 HTTP 状态码（JSON v6）

用户要求在保存后的导出、Webhook、S3 JSON 和日期 / 模型 JSONL 推送中带上采集时保存的 HTTP 状态码。本轮仅修改运营中心，不改主站采集链路、不改服务器配置、不部署或提交 GitHub；旧 v1–v5 在途任务和已确认分片继续按原字节续传。

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/services/conversation-envelope.js` | 新增外发 v6；在 `request_id`、`request_time`、`request`、`response` 之间增加 `status_code`，严格校验整数 0–599；缺失 / 无效时抛出 `EXPORT_STATUS_CODE`。旧 v1–v5 保持兼容。 |
| `operations-center/src/conversation-push-store.js`、`src/conversation-jsonl-format.js`、`src/services/conversation-jsonl-priority.js`、`src/conversation-jsonl-store.js` | 查询并传递 `status`，精确计算 v6 JSONL 行字节；状态码不合法时不入卷、不上传；固定时间校验覆盖 v6；自动扫描同时识别旧 v4 / v5 任务，升级不重复入队。 |
| `operations-center/src/services/conversation-export-data.js`、`conversation-export-worker.js`、`conversation-push-transport.js`、`conversation-jsonl-service.js`、`conversation-push-service.js` | 导出和各推送路径使用状态码；对不可重试的状态码错误保留正文并明确报告。 |
| `operations-center/public/conversation-push-ui.js` | 增加 `EXPORT_STATUS_CODE` 的中文错误提示。 |
| `operations-center/tests/conversation-logs.test.js`、`conversation-envelope.test.js`、`conversation-export.test.js`、`conversation-jsonl*.test.js`、`conversation-push*.test.js`、`conversation-multi-push.test.js` | 验证状态码先持久化到归档行再投影为 `status_code`；更新 v6 字段断言，覆盖状态码正常输出、缺失 / 非整数 / 越界失败、JSONL 规划与断点续传、Webhook / S3、旧 v5 自动任务去重。 |
| `operations-center/README.md`、`docs/conversation-logs.md`、`docs/conversation-jsonl-push.md` | 记录 v6 五字段格式、`status_code` 来源与校验、接收方兼容和旧任务续传边界。 |

验证：归档保存回归 `node --test tests/conversation-logs.test.js` **15 项通过**；`node --test tests/conversation-envelope.test.js tests/conversation-push.test.js tests/conversation-jsonl.test.js` **110 项通过**；导出、规划、断点恢复、调度和多平台专项 `node --test tests/conversation-export.test.js tests/conversation-jsonl-planning.test.js tests/conversation-jsonl-resume.test.js tests/conversation-push-schedule.test.js tests/conversation-multi-push.test.js` **131 项通过**；完整 `npm run check` 和 `git diff --check` 通过。未提交、推送或部署。
# 2026-12-30 号池保障正式接入与分时提醒

新增运营中心号池保障服务、页面、SQLite 状态 / 发件箱、质量检测签名入口、隔离 PGlite 测试、预览和浏览器检查。补充冷备版本同意、人工变更漂移识别、巡检并发闸门、预算 / 冷却预检、证据失效处理和通知启用后的告警重新布线；新增 docs/pool-guard.md、README 链接与 package 校验脚本。所有默认仍为只读、冻结、关闭真实通知 / 巡检 / 条件写。

主站 dev 增加受限单字段条件写接口和可选终态采集接入。operations-center/integrations/sub2api/install.cjs 对当前源码做重复安装与不兼容检测；主站保留 Request ID、client/usage 关联和取消语义，采集不读正文、不改响应或计费。仅使用隔离测试和 dry-run，未部署、推送、发送真实消息、探测真实账号或修改生产数据。

新增 operations-center/docs/pool-guard-operations.md 与 operations-center/docs/pool-guard-deployment.md，记录页面操作、告警含义、迁移兼容配置、只读模式边界和受限自动调度启用步骤。未写入真实 IP、密码、Token 或生产配置。

为当前 Docker 编排增加 POOL_GUARD_ALLOW_INTERNAL_HTTP 显式开关，仅允许单段私有服务名（例如 sub2api、provider-monitor、degradation-detector）使用 HTTP；公网地址仍强制 HTTPS，避免迁移时把内部地址写死为服务器 IP。

## 2026-12-30：逐次 OAuth 401 实时提醒

用户要求监控范围内的 OAuth 账号每一次上游 401 都触发提醒。本轮仅在 `sub2api-extra/operations-center` 实现，不改变主站业务、计费或调度请求路径：

| 文件 | 变更 |
| --- | --- |
| `operations-center/src/latency-telemetry-store.js` | 在已提交的阶段采集事务后识别新的 `response_headers` 401，按 `attemptId` 关联账号，回调逐次 OAuth 401 观察项；新增独立去重标记表，即使 128 条轨迹上限丢弃了普通阶段事件，401 仍可提醒；同一请求序号重复上报不重复回调，保留原终态回调。 |
| `operations-center/src/services/pool-guard/service.js`、`src/pool-guard-store.js`、`src/services/pool-guard/settings.js` | 增加默认开启的逐次提醒和可选 OAuth 账号范围；过滤非 OAuth、影子账号、未纳入启用分组的账号，逐条写入 P1 审计事件并使用全站“401 撤销”渠道投递；首次快照尚未完成时暂存事件，旧配置自动补默认值。 |
| `operations-center/public/pool-guard-ui.js` | 全站设置展示“每一次 OAuth 401 都单独提醒”和“全部正常 OAuth 账号 / 仅指定 OAuth 账号”范围选择。 |
| `operations-center/tests/latency-telemetry.test.js`、`tests/pool-guard.test.js` | 覆盖逐次 attempt、重复序号去重、范围过滤、非 OAuth 过滤、关闭真实投递仍保留审计及渠道送达。 |
| `operations-center/docs/pool-guard.md`、`docs/pool-guard-operations.md` | 更新逐次提醒、范围、渠道和旧快照复报说明。 |

验证：`node --test tests/latency-telemetry.test.js tests/pool-guard.test.js` **30 项全部通过**；新增 OAuth 401 定向测试 4 项通过；目标文件 `node --check`、`npm run check:pool-guard` 与 `git diff --check` 通过。未连接服务器、未发送真实消息、未探测真实账号、未推送或部署。

# 2026-12-30：号池维护页签内部对齐离线 Demo 交互

保留运营中心顶部主导航和既有号池维护 API，仅重做页签内部呈现：总览、OAuth 账号、额度提醒、调度策略、质量巡检、模拟回放和消息审计统一使用 Demo 的标题区、平台筛选条、面板和批量复选卡；账号列表继续只展示 OAuth，并保留 5h / 7d、鹈鹕、指纹、优先级及经营数据列。分组选择支持按当前平台全选 / 清空，不再依赖下拉框；移动端账号表提供卡片化标签。未删除运营中心原有模块，也未提交 Demo、截图或临时预览文件。

验证：`npm run check`、`node --test tests/pool-guard.test.js tests/frontend-layout.test.js`、`git diff --check` 通过；已在隔离预览中检查主导航、额度提醒和 OAuth 账号页面，无浏览器控制台错误。自动 Playwright 检查因本机未安装 `playwright` 未执行。

首次推送后运营中心镜像流水线已启动；降智检测配置测试发现 `.env.example` 已包含号池保障签名配置但测试白名单未同步。本次只补充 `degradation-detector/tests/config.test.js` 的期望变量列表，不改变运行逻辑；本地配置测试 298 项通过。上一轮镜像流水线在该陈旧断言处失败，修复后将以新的提交重新推送并等待完整镜像流水线。

# 2026-12-23 Provider Monitor 当日分组消费实时核验与 Key 生命周期兼容

按用户要求，本轮只修改 `provider-monitor` 工程，不改 `operations-center` 业务代码、前端或计费逻辑。今日分组消费在默认 `PROVIDER_MONITOR_GROUP_LIVE_CACHE_MS=0` 下每次请求都会尝试上游读取；分组读取使用独立的供应商 / 报告超时预算，Sub2API 增量记录上限提高到 1,000,000，New API Key 日志上限提高到 100,000。实时读取失败不再把同日旧金额伪装为实时值，而是返回待核对状态；限流、超时和网络不可达按供应商指数退避。

`provider-monitor/src/services/group-daily-cost-service.js` 以供应商、上游账号和稳定 `groupRef` 做分组核验，多个 Key 指向同一上游分组时各保留 Key 明细并只计一次上游记录；同一账号被配置到多个供应商时拒绝自动重复分摊。已成功核验后被删除或轮换的 Key，当天保留 `retired` 历史行，后续日期不再统计；新增 Key 不反推历史。`provider-monitor/src/adapters/sub2api.js` 和 `one-api-family.js` 扩展分页与兼容读取，严格校验记录覆盖、日期、Key、分组、金额和请求数。

同步更新 `.env.example`、`tests/group-daily-cost.test.js`，覆盖实时刷新不命中旧缓存、完整覆盖、限额分页、缺失数据待核对以及删除 Key 保留当日已核验消费。Provider Monitor 专项测试 35 项通过；其余全量测试在提交前复核。未修改运营中心源码；运营中心仅由部署侧读取 Provider Monitor 集成接口。

# 2026-12-31：OAuth 主动鹈鹕 / Fingerpoint 安全代理（不改主站）

按用户确认的安全方案，本轮只改 `sub2api-extra` 的 Provider Monitor、Degradation Detector 和 Operations Center；`E:\workspace\interestspace\sub2api` 主站工作区零改动。OAuth 主动质量检测不让降智检测服务读取 Token、供应商 URL 或 credentials，而是由 Provider Monitor 复用主站已有的管理员账号测试接口，并通过内网 HMAC 代理返回脱敏检测文本与耗时。独立探测 Secret 未配置时接口保持 404 / 关闭，不回退到直连。

| 工程 | 变更 |
| --- | --- |
| `provider-monitor` | 新增 `POST /api/internal/pool-guard/oauth-probe`；校验 OAuth 类型、平台、分组、状态和版本，加入时间戳、nonce 持久化防重放、并发 / 冷却 / 超时 / 响应上限；`Token revoked (401)` 归一化为 `OAUTH_TOKEN_REVOKED`，不返回 Token、URL、请求头或凭据。 |
| `degradation-detector` | OAuth 授权规则禁止填写供应商 URL，使用独立 Provider Monitor HMAC Secret；鹈鹕通过代理取文本后交现有 Manxue 分类，Fingerpoint 直接复用本地 `lmfpd-sdk` 指纹库并进行严格多轮样本分析；安全错误码仅保留 `OAUTH_TOKEN_REVOKED`。 |
| `operations-center` | 向定向检测签名请求传递账号类型 / 平台；主动检测收到 OAuth 401 时写入独立 P1 事件并沿用已配置提醒渠道。生产请求的 OAuth 401 继续使用现有 telemetry 链路逐次提醒，默认每次提醒，可限制到明确账号范围；质量巡检页面同步说明 OAuth 需要 Provider Monitor Secret；原有运营中心模块未删除。 |
| Compose / 文档 / 测试 | 三个服务使用外部 Compose 网络的服务名互联，不写死服务器 IP；补充 Secret、迁移和操作说明，保留未追踪 Demo 文件不纳入提交。 |

安全边界：主站仍不新增接口或代码；Provider Monitor 是唯一接触主站 OAuth 测试能力的服务，内部端点只接受独立 HMAC 签名并校验一次性 nonce。浏览器、运营中心和降智检测端均不接触 OAuth Token。Provider Monitor 未配置 `PROVIDER_MONITOR_POOL_GUARD_*` Secret 时端点保持关闭；含 OAuth 规则但未配置 `POOL_GUARD_PROVIDER_MONITOR_*` Secret 时，降智检测配置校验拒绝加载，不会退回直连；Key 账号既有检测路径不变。

# 2026-12-31：OAuth 质量巡检改为全量动态授权

针对新增 OAuth 账号需要重复修改 `POOL_GUARD_DETECTOR_GRANTS` 的问题，降智检测新增 `POOL_GUARD_DETECTOR_OAUTH_ALL=true`。部署时可完全省略 `POOL_GUARD_DETECTOR_GRANTS`（空数组也兼容），并用 `POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET` 设置统一每日预算；每次签名巡检请求实时读取只读主站数据库，不再依赖静态账号白名单。仍保留 API Key 精确白名单及 OAuth 的状态、过期、并发、模型映射、父子账号和单组校验；不符合条件的账号继续 fail-closed。新增配置与 OAuth 动态校验测试，更新降智检测与号池维护部署文档。部署前本地 Degradation Detector 测试曾发现并修正测试夹具缺少默认平台字段，专项回归已通过。

验证：Provider Monitor 全量 **410 项通过**；Degradation Detector 全量 **318 项通过**；Operations Center 定向号池 / 语法检查通过，独立导出并发测试 **36 项通过**。Operations Center 全量 **1195 项通过、1 项时序波动失败**，失败用例单独重跑 **36 项全部通过**；三个 Compose `config --quiet` 及 `git diff --check` 通过。未修改主站、未连接服务器、未提交或推送 GitHub、未部署或探测真实账号。

# 2026-12-31：号池维护分组仅显示 OAuth 分组

额度提醒、调度策略、质量巡检及模拟回放的分组选择器只展示至少包含一个 OAuth 账号的分组；平台筛选同步隐藏无 OAuth 分组的平台，并在刷新或切换页签时自动清理失效选择。消息审计等非号池策略范围仍保留原有分组目录。

验证：`npm run check:pool-guard` 与 `node --test --test-concurrency=1 tests/frontend-layout.test.js` 通过；未修改主站、未连接服务器、未提交或部署。

# 2026-12-31：OAuth 账号列表支持列显示控制

账号列表的可选数据列可通过列头的隐藏按钮快速隐藏，也可通过「列设置」菜单恢复；账号选择和完整账号名称固定保留，移动端隐藏列同步生效。列显示状态仅保存在当前运营中心页面会话中，不影响后端数据或其他模块。

验证：`node --check public/pool-guard-ui.js`、`npm run check:pool-guard` 与前端布局测试通过；未修改主站、未连接服务器、未提交或部署。

# 2027-01-01：质量巡检超时与证据时效单位调整

质量巡检任务超时仍保留原有正向输入要求，但移除 300 秒上限；证据时效改为以分钟填写和计算，允许填写 0 分钟并迁移旧配置中的小时字段。降智检测接收端同步取消 300 秒任务超时上限。Codex 全局规范新增约束：除非对话明确要求，不私自为输入增加限制。

验证：`node --check public/pool-guard-ui.js`、`npm run check:pool-guard`、号池服务测试与降智检测账号质量测试通过；未更新服务器。

# 2027-01-01：号池账号列表分页、排序与列头批量设置

额度提醒、质量巡检、调度策略和 OAuth 账号列表统一支持每页 50 / 100 / 200 / 500 条或单页全部展示，右下角显示当前范围、页码和总数据量；账号数据列支持点击表头排序。巡检授权、额度范围、冷备启用、常开调优和人工锁定等可编辑列增加列头批量设置，应用前选择当前页或当前范围全部数据，并继续遵守账号资格、分组过滤和互斥约束。未修改后端协议或主站。

验证：`node --check public/pool-guard-ui.js`、`npm run check:pool-guard`、前端布局测试和号池服务测试通过；已启动本地隔离预览，等待确认后再提交 GitHub，未更新服务器。

# 2027-01-01：修复多分组质量巡检保存范围校验

质量巡检合并多个维护分组时，账号范围先按每个目标分组的成员关系过滤；如果某个目标分组没有命中账号，不再把 `probe.enabled=true` 和空账号范围提交给服务端触发“启用轮询前先选择巡检范围”，而是自动关闭该分组的定时轮询并提示已按分组范围保存。实际没有勾选任何账号时仍保留服务端校验，避免误开启空巡检计划。

验证：`node --check public/pool-guard-ui.js`、`npm run check:pool-guard` 与前端布局测试通过；未修改主站、未连接服务器、未部署。

# 2027-01-01：多选维护分组允许按账号所属组选择巡检范围

质量巡检的定向账号范围不再要求账号同时属于全部已选维护分组；只要账号属于任一已选分组且满足 OAuth、直连、非影子和未锁定条件即可勾选。保存时继续按每个目标分组的实际成员过滤账号 ID，避免把账号写入不属于它的分组；额度提醒和调度策略仍保留原有的全选分组编辑保护。

验证：`npm run check:pool-guard`、号池维护与前端布局测试通过；未修改主站、未连接服务器、未部署。

# 2027-01-01：多选维护分组展示全量 OAuth 账号

额度提醒、调度策略、质量巡检会将所有已勾选分组的 OAuth 账号合并后按账号 ID 去重展示，并显示账号所属分组。仅属于部分已选分组的账号保留为只读展示，避免批量保存时把其他分组不存在的账号 ID 写入目标分组；保存时按各分组成员范围过滤账号配置并提示被忽略的范围。后端主站和调度协议未修改。

验证：`node --check public/pool-guard-ui.js`、`npm run check:pool-guard` 与前端布局测试通过；未修改主站、未连接服务器、未提交或部署。

# 2027-01-01：取消调度与质量巡检次数限制

移除每分钟变更上限、24 小时变更上限和质量巡检全站 / 单组日请求预算，旧配置字段继续兼容读取但不参与运行时拦截。页面保留「同时异常暂停扩容 ≥ 组」作为唯一全局阈值；达到阈值时新增一次性 P1 服务事件，沿用已配置的服务提醒渠道投递，恢复后发送恢复消息。开启定时轮询但未勾选账号时明确提示先选择巡检范围。

验证：`npm run check:pool-guard`、号池维护与前端布局测试通过；未修改主站或 Provider Monitor。

# 2026-12-31：维护分组选中后允许保存

额度提醒、调度策略、质量巡检和模拟回放的维护分组选中会初始化当前分组配置并启用保存按钮；多选分组后保存会将当前编辑配置应用到全部勾选分组。选择范围状态与实际字段修改分开跟踪，避免选组后保存按钮一直置灰。

验证：`node --check public/pool-guard-ui.js`、`npm run check:pool-guard` 与前端布局测试通过；未修改主站、未连接服务器、未提交或部署。
