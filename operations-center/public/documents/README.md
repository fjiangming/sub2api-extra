# 公开文档目录

本目录专门保存可公开访问的用户文档，随运营中心镜像一起发布，与工程内部的 `operations-center/docs/` 分开维护。

## 入口

- 文档中心：`/documents/`。
- YunHop 新手手册：`/documents/yunhop-guide/`，也支持 `index.html`。
- AI 资料：手册同目录下的 `ai-reference.md`、`software-recipes.json`、`openapi.json` 和 `llms.txt`。
- 运营中心界面不提供文档入口。后续由用户在 Sub2API 主站单独配置模块，指向运营中心公开域名下的上述路径；不要附加管理员会话或 Token。

## 新增与更新

每份文档使用独立、稳定的英文目录名，例如 `documents/<slug>/index.html`；图片、脚本、样式和附件放在各自目录并使用相对路径。将公开入口加入本目录 `index.html`，不要覆盖运营中心首页，也不要将内部审计资料移到此处。

`yunhop-guide/` 来源于用户提供的 `yunhop-guide.zip`（2026-12-04）。保留正文、搜索、复制、软件教程、AI 附件、图片和许可证；把正文顶部的“文档中心”面包屑接回上级目录，并在不超过 390px 的窄屏缩短控制台链接文字，避免按钮换行挤压页头。更新时完整替换该子目录的公开文件并重新验证相对链接和交互。

所有文件无需管理员登录即可读取，禁止放置真实密钥、密码、会话链接、个人资料或内部运维记录。文档路由不执行 SSO；误带 `token` 或 `access_token` 参数时只跳转到无查询参数的文档地址，不创建会话。

沿用运营中心严格 CSP，只加载同源脚本和样式，不使用内联脚本、内联事件或外部 CDN。页面为 `no-store`，资源为 `no-cache`，浏览器每次校验更新。不存在的文档返回 404，不回退管理员页面。

Dockerfile 已复制整个 `public/`，`.dockerignore` 为本目录保留 Markdown 附件。只需在用户自行更新运营中心镜像后访问相应路径，无新增环境变量、依赖或数据迁移；本轮不部署服务器。

本地可执行 `npm run preview:documents`，使用隔离配置在 loopback 临时端口预览，不读取 `.env`、不连接主站或启动后台任务。`npm run check:documents-ui` 验证桌面 / 手机交互，需要本机已有 Playwright；可通过 `PLAYWRIGHT_MODULE_PATH` 和 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定现有安装。
