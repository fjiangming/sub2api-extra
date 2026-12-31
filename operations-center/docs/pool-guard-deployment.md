# 号池保障部署配置

本服务不依赖固定服务器 IP。迁移服务器时只替换环境变量和密钥，不改代码。

当前服务器使用 sub2api-extra Compose 项目：Operations Center 9872、Provider Monitor 9871、Degradation Detector 9873，三者通过 sub2api-deploy_sub2api-network 访问主站。迁移时应保留 Compose 服务名和外部数据卷名，不要把 172.x 地址或宿主机 IP 写入配置。

## 最小只读配置

```dotenv
OPERATIONS_CENTER_BIND_HOST=0.0.0.0
OPERATIONS_CENTER_PORT=9872
OPERATIONS_CENTER_AUTH_MODE=local
OPERATIONS_CENTER_ADMIN_PASSWORD=<长度至少16的随机密码>
OPERATIONS_CENTER_DATA_DIR=/var/lib/sub2api-operations

SUB2API_BASE_URL=https://sub2api.example.com
SUB2API_DATABASE_URL=postgresql://readonly:<password>@db:5432/sub2api?sslmode=require

PROVIDER_MONITOR_BASE_URL=https://provider-monitor.example.com
PROVIDER_MONITOR_INTEGRATION_TOKEN=<独立随机Token>

POOL_GUARD_SITE=primary
POOL_GUARD_DETECTOR_URL=
POOL_GUARD_DETECTOR_TOKEN=
POOL_GUARD_WRITER_URL=
POOL_GUARD_WRITER_KEY=
POOL_GUARD_WRITER_GRANTS=[]
POOL_GUARD_WRITER_OAUTH_ALL=false
# 页面默认关闭；开启后仅在真实调度 / 自动分组中按巡检失败关闭调度
# autoDisableQuality 通过「号池保障 → 全站设置」配置，不是环境变量
POOL_GUARD_EXCLUDE_API_KEY_IDS=
# Private compose DNS only; never use this for a public hostname.
POOL_GUARD_ALLOW_INTERNAL_HTTP=true
```

## 开启质量巡检

```dotenv
POOL_GUARD_DETECTOR_URL=https://degradation-detector.example.com
POOL_GUARD_DETECTOR_TOKEN=<至少32字节随机Token>
```

降智检测服务同时配置相同的 POOL_GUARD_SITE 和 POOL_GUARD_DETECTOR_TOKEN。Key 规则仍在 POOL_GUARD_DETECTOR_GRANTS 中逐账号授权，必须包含账号 ID、分组 ID、模型、原账号 URL、到期时间、每日预算和允许的方法。OAuth 可以使用 `"type":"oauth"` 和 `"platform"` 的逐账号规则；如果不希望新增账号时重复改配置，只设置 `POOL_GUARD_DETECTOR_OAUTH_ALL=true` 和可选的 `POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET=60`，`POOL_GUARD_DETECTOR_GRANTS` 可以完全省略或设为空数组。全量模式会在每次签名请求时实时复核主站账号和目标分组，不会放行 API Key、影子账号、过期 / 非 active / 不可并发或模型映射不符的账号；跨组 OAuth 以请求分组为目标进行复核。

## 开启 OAuth 主动质量检测

Provider Monitor 与降智检测服务使用同一份、独立于其它集成的 HMAC Secret。推荐用 Docker Secret 文件，不要在页面或镜像中写入：

```dotenv
# provider-monitor/.env
PROVIDER_MONITOR_POOL_GUARD_TOKEN_FILE=/run/secrets/pool_guard_probe_token

# degradation-detector/.env
POOL_GUARD_PROVIDER_MONITOR_URL=http://provider-monitor:9871
POOL_GUARD_PROVIDER_MONITOR_TOKEN_FILE=/run/secrets/pool_guard_probe_token
# All eligible OAuth accounts, including accounts added later; no grant list is needed.
POOL_GUARD_DETECTOR_OAUTH_ALL=true
POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET=60
```

两个容器加入同一内部 Compose 网络后使用服务名，不要填写容器 IP。包含 OAuth 规则或开启 OAuth 全量模式时，两端 Secret 都是启动校验要求；缺失时该授权配置会被拒绝，不会退回直连或暴露凭据。Provider Monitor 代理只调用主站已有的账号测试接口；主站不需要新增代码或开放公网接口。

## 开启受限自动调度

```dotenv
POOL_GUARD_WRITER_URL=https://sub2api.example.com
POOL_GUARD_WRITER_KEY=<独立受限密钥>
# 全量 OAuth 模式不需要逐账号授权；需要精确白名单时改回 JSON 数组
POOL_GUARD_WRITER_GRANTS=[]
POOL_GUARD_WRITER_OAUTH_ALL=true
```

POOL_GUARD_WRITER_URL 必须与 SUB2API_BASE_URL 完全相同。默认只允许授权列表中的账号和字段；设置 POOL_GUARD_WRITER_OAUTH_ALL=true 后，受限写入器可覆盖所有非影子 OAuth 账号，但仍只允许 `schedulable` / `priority` 两个字段，API Key 和其它类型永远不会被该模式放行。跨组 OAuth 账号的 `schedulable` 变更使用账号级作用域，一次写入会影响全部绑定分组；`priority` 仍要求单组独立账号。显式授权列表仍可同时使用，但不会把共享账号的单组授权扩大成全组授权。
如果使用当前 Docker 网络中的 sub2api、provider-monitor 或 degradation-detector 服务名，可显式设置 POOL_GUARD_ALLOW_INTERNAL_HTTP=true；该开关只接受单段 Docker 服务名，不接受公网域名。公网部署应使用 HTTPS。

配置受限写入后，在「号池保障 → 全站设置」打开“巡检不通过自动关闭调度”即可启用质量触发的自动关调度。该开关默认关闭，且仍受全站冻结、真实调度、变更渠道验证、分组自动模式和账号白名单约束；跨组 OAuth 账号一次关闭全部绑定分组，影子账号和共享 API Key 不支持。

## 主站接入选择

仅做额度、401、钱包和消息监控时，可以不修改主站代码，运营中心只读连接主站数据库即可。OAuth 主动质量检测也不修改主站代码，由 Provider Monitor 复用已有管理员测试接口。

要实现可靠的实时错误率、单字段安全自动调度和调度回执，建议启用本仓库提供的两个可选主站接入：

- POST /api/v1/admin/accounts/:id/conditional-update：版本校验的单字段条件写。
- LATENCY_TELEMETRY_URL / LATENCY_TELEMETRY_TOKEN：请求终态采集。

这两个接入默认关闭；没有配置时，号池保障只提供告警、建议、模拟和人工操作，不会降级为不受限的管理员写入。

如果启用主站终态采集，主站容器使用 LATENCY_TELEMETRY_URL=http://operations-center:9872/api/latency/ingest，并配置与运营中心相同的独立 LATENCY_TELEMETRY_TOKEN。该地址走 Compose 内网，不写宿主机 IP。

## 迁移检查

迁移后依次执行：

1. 检查数据库只读连接和 Provider Monitor 目录。
2. 检查站点标识保持不变。
3. 保持 frozen=true，访问 /pool-guard。
4. 运行模拟与渠道测试。
5. 确认消息送达后，再开启巡检。
6. 最后按分组开启条件写或自动模式。
