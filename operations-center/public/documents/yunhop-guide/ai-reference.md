# YunHop 接入说明：给用户和协助配置的 AI

这份资料用于指导配置，不需要登录信息。先问用户：使用哪个操作系统、哪款软件和版本，想用来做什么？然后在[客户端配置清单](./software-recipes.json)里找到同名软件，一次只介绍一条适合它的路径。找不到设置时，可以请用户描述字段名称，不要让用户发送密钥页截图。

## 三个不能混用的字段

| 软件里的字段 | 应填写 |
| --- | --- |
| Base URL / API Host | 接口的基础地址，不是控制台、模型广场或登录页。以用户在 [YunHop 密钥页](https://yunhop.cc/keys)点击“使用密钥”所见配置为准。专用前缀不能随意删。 |
| API Key | 用户自行在可信软件的凭据框或本机环境变量中填写。给出的示例只能用占位符。不要索要 Key、密码、会话链接、带密钥的导入链接或完整配置文件。 |
| Model / Model ID | 当前密钥实际有权使用的完整模型 ID。保留大小写和后缀，不用分组名、供应商名称或自己猜测的型号。 |

## 先选协议，再填地址

下面是没有专用前缀时的**标准路径**，不是所有分组都支持的功能清单。不要把右栏的完整路径粘贴到会自动补路径的基础地址栏。

| 客户端使用的协议 | 常见基础地址 | 最终请求路径（在 yunhop.cc 下） |
| --- | --- | --- |
| OpenAI Chat Completions | https://yunhop.cc/v1 | POST /v1/chat/completions |
| OpenAI Responses（例如 Codex CLI） | https://yunhop.cc/v1 | POST /v1/responses |
| Anthropic Messages（例如 Claude Code） | Claude Code 填 https://yunhop.cc | POST /v1/messages |
| Gemini 原生，仅限已开放的分组 | Gemini CLI 通常填 https://yunhop.cc | POST /v1beta/models/{model}:generateContent |

不同软件补的后缀不同。Chatbox 若把 API Path 固定为 `/v1/chat/completions`，Host 只填根地址；WorkBuddy 的“自定义协议”开关关闭时填基础地址，开启后才填完整聊天地址。Claude Code 的地址不要套用到所有叫“Anthropic”的设置框。优先保留 YunHop 为这把密钥生成的配置。

## 给新手的操作顺序

1. **按模型选推荐工具**：GPT 模型推荐用 Codex（桌面版或 CLI），Claude 模型推荐用 Claude Code Desktop（或 CLI），国产模型（国模）推荐用 DeepSeek Harness（dsh）。需要传统通用聊天客户端也可看 Cherry Studio 或 Chatbox。
2. **用 CC Switch（CCS）时**：优先从用户自己的 YunHop 密钥行点击“导入到 CC Switch（CCS）”，在目标客户端页（Codex / Claude Code / Claude Desktop）确认并启用，然后**完全退出并重开桌面端/终端**再测试。导入到 Codex 不会同时配置 Claude Code。
3. **手动填写软件设置时**：按软件列出从哪里进设置、选哪种协议、地址如何写、在哪里选择模型。与界面不一致就先核对版本，不要猜按钮。
4. 由用户自行保存设置和决定是否测试。在新会话选新配置的供应商和模型，关闭自动执行，不打开真实项目，手动发一次：“请只回复：收到。”生成文字也可能计费。
5. 同时满足两个条件才算连通：客户端收到回复；[YunHop 使用记录](https://yunhop.cc/usage)有时间和模型相符的调用。仅能列出模型不等于消息能发出。不要替用户操作账户、修改文件或执行请求。

## 给需要看接口的人

使用标准 OpenAI 兼容分组时，`GET /v1/models` 用于查询当前密钥可见模型；`POST /v1/chat/completions` 用于普通聊天。鉴权是 HTTP Bearer，凭据由用户自己的客户端添加。下例仅展示请求体结构，不会执行。请把占位符替换为实际可用的模型 ID。

```json
{
  "model": "YOUR_MODEL_ID",
  "messages": [{"role": "user", "content": "请只回复：收到。"}],
  "stream": false
}
```

[OpenAPI 文件](./openapi.json)仅描述以上两个接口和非流式纯文字示例，不代表全站能力。能聊天不能证明模型能读取图片、调用工具、生图或生成视频。

## 想看图、生图或做视频时

- 读图与生图是不同能力。读图要先确认软件支持图片输入、模型支持理解图像；由用户选择一张不含隐私的小图，问一个能核对答案的问题。
- 生图或改图先核对分组、尺寸、张数和价格。改图还需要原图。没有确认可用的媒体入口或参数时，回到控制台核查，不要把聊天地址当成绘图地址。
- 视频生成通常是异步任务。用户决定并确认费用后才可提交；保留任务编号再查进度，遇到超时先核对原任务，不要重复创建。另见[图片与视频](./index.html#media)。
- **使用无限画布（Infinite Canvas）**：访问 `https://canvas.yunhop.cc`（建议电脑桌面浏览器使用）打开节点式可视化画布，进行生图、参考图编辑与视频创作。在画布渠道设置中，API Base URL 填 `https://yunhop.cc`，API Key 填用户本人的 YunHop API 密钥（不能用网页登录令牌替代）；OpenAI 格式读取 `/v1/models`，Gemini 格式读取 `/v1beta/models`。工程、素材与渠道配置默认保存在当前浏览器本地（按域名隔离，不随主站账号自动同步），用户可通过导出工程或配置自己的 **WebDAV** 服务跨设备同步；进阶用户也可按开源项目说明在本机启动 **Canvas Agent / MCP**，让 Codex CLI、Claude Code 等本地编程助手协同读取和编排画布节点。另见[无限画布说明](./index.html#infinite-canvas)。

## 如果失败

- **401**：在本机确认填的是 API 密钥，不是登录密码；核对地址是否属于 YunHop、密钥是否仍有效。不要把密钥发来排错。
- **403 或提示无模型权限**：在控制台核对这把密钥的分组、权限和额度。换客户端不能获得新权限。
- **404、模型不存在或端点不支持**：先核对协议，再核对最终路径有没有重复的 `/v1`、模型 ID 是否完整；不要把 Responses 软件强行指向聊天端点。
- **429**：看返回提示是频率限制还是额度问题；先停下重试，必要时稍后再试。
- **客户端有回复，本站无记录**：核对当前选中的供应商和模型；重开旧进程，排除仍走软件自带服务的情况。

[打开图文教程](./index.html#software-guides) · [CC Switch](./index.html#cc-switch) · [资料索引](./llms.txt)
