# YunHop 接入指南

**本地阅读：** 直接用浏览器打开同目录的 `index.html`。正文、插图、目录、搜索和复制按钮都不需要联网。访问控制台、安装软件等外部链接时才需要网络。教程不接收密钥，不发送模型请求。

**内容结构：** 01–03 仍是创建密钥、连接聊天软件、验证回复。04 演示 CC Switch 导入和手动配置，05 提供交给 AI 的提示词与附件，06 按软件列出 Codex CLI、Claude Code、Hermes Agent、Cursor、WorkBuddy、DeepSeek Harness 和 ZCode 的设置。

**发布到网站：** 将整个目录放在静态托管位置，保留 `index.html`、`style.css`、`guide.js`、`assets/` 和下列四份资料的相对位置。无需安装依赖或编译，也不需要替换站点首页。发布后，从控制台的文档入口指向公开的教程地址，不要附加账号或令牌参数。

| 随包资料 | 作用 |
| --- | --- |
| [ai-reference.md](./ai-reference.md) | AI 可阅读的接入与排错说明 |
| [software-recipes.json](./software-recipes.json) | 按软件列出配置入口、字段、协议与来源 |
| [openapi.json](./openapi.json) | 供开发工具导入的接口子集：列模型、非流式文字聊天 |
| [llms.txt](./llms.txt) | 上述资料的相对链接索引 |

从本机或第三方预览打开教程时，提示词让用户上传前两份附件，不会包含本机文件路径。在 `https://yunhop.cc` 或其 HTTPS 子域发布时，提示词自动使用同目录的公开资料链接，不复制页面查询参数。

**维护内容：** 模型、价格和权限以 YunHop 当前账户为准。建议在分组协议或产品界面调整后，用站长自己的低额度密钥人工复核一次普通文字对话；不要把密钥放进本目录。

**资料出处**

- [YunHop 官网](https://yunhop.cc/) 和 [模型广场](https://yunhop.cc/model-plaza)：品牌标识、站点入口与模型目录。
- [参考站的公开快速入门](https://xcmapi.org/docs/QuickStart.html)：参考新手接入主题，正文、示意图与界面另行编排。
- [Cherry Studio 自定义服务商](https://cherryai.com.cn/docs/zh-cn/pre-basic/providers/zi-ding-yi-fu-wu-shang/) 和 [模型服务设置](https://cherryai.com.cn/docs/zh-cn/pre-basic/settings/providers/)：客户端字段及启用步骤。
- [Chatbox 自带密钥](https://chatboxai.app/zh/guide/byok) 和 [自定义 OpenAI 兼容提供方示例](https://chatboxai.app/zh/guide/byok/zenmux)：提供方类型及地址、路径的拆分方式。
- [CC Switch 官方中文主界面](https://github.com/farion1231/cc-switch/blob/main/assets/release-notes/v4.0.0/main-zh.png)：教程节选顶部和供应商列表，压缩为 WebP，保留 [MIT 许可证](./assets/cc-switch-license.txt)。
- [DeepSeek Harness 官方配置表单](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers-custom-form.zh.png)：缩放为 WebP，保留 [MIT 许可证](./assets/deepseek-harness-license.txt)。
- 七款软件的操作步骤附对应官方说明；截图只说明字段位置，不代表已用真实账户完成联调。
- 界面图标来自 Lucide，许可见 `assets/lucide-license.txt`。请求路径插图为本教程原创。
