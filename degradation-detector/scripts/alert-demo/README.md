# 降智检测提醒 Demo

这是一个隔离的交互评审稿，用来确认“智商检测 / Fingerpoint 不通过提醒”的页面结构和规则行为。它只服务本目录下的静态文件，不调用检测服务、主站、Provider Monitor 或外部消息 API。

## 运行

在 `degradation-detector` 目录执行：

```powershell
node scripts/alert-demo/preview.cjs
```

打开控制台输出的 `http://127.0.0.1:端口/index.html`。也可以设置 `PORT=19968` 指定端口。

## 体验路径

1. **分组策略**：编辑 OpenAI 主力，关闭提醒或切换检测类型 / 通道，观察表格即时更新。
2. **渠道与分时**：调整时段，尝试制造重叠；在当前级别预览中切换模拟时间，验证跨午夜和固定级别覆盖。
3. **模拟检测**：选择 Fingerpoint 评测组 + 指纹检测 + 不通过，运行两次，第二次会命中 15 分钟冷却并标记为已去重。
4. **保存草稿**：只写入浏览器 `localStorage`，不写服务端；“恢复示例”可清除本地草稿。

完整产品设计见 [`docs/alert-notifications-design.md`](../../docs/alert-notifications-design.md)。

## 浏览器检查

如果本机安装了 Playwright，可运行：

```powershell
node scripts/alert-demo/browser-check.cjs
```

检查脚本覆盖桌面、390px 和 320px 视口、分组编辑、分时重叠校验、当前级别预览、失败提醒和冷却去重，并拦截所有外部请求。

