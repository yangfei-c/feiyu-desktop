# 飞羽 · 桌面 AI 助手

飞羽是 Windows 上常驻置顶的 AI 提问条。使用软件或浏览网页时，可以直接提问、粘贴图片或截取当前窗口。

[下载 Windows x64 便携版](https://github.com/yangfei-c/feiyu-desktop/releases/latest)。下载后双击运行。

## 实际界面

| 悬浮问答 | 模型与桌面设置 |
| --- | --- |
| <img src="./docs/images/desktop-composer.png" width="360" alt="飞羽悬浮条与示例问答"> | <img src="./docs/images/desktop-settings.png" width="360" alt="飞羽模型与桌面设置界面"> |

## 快速上手

- **配置模型**　右键系统托盘图标，打开「设置」。可选 DeepSeek Flash、Pro 或自定义接口，也可调整颜色和开机自启。
- **文字与图片**　按 `Alt+Q` 唤起，`Enter` 发送，`Ctrl+V` 粘贴图片。「截图」包含 Snipaste 框选（`F1`）和截取当前窗口。
- **贴边收纳**　拖住「飞羽」到屏幕边缘，松手后会收成细线。点击细线或按 `Alt+Q` 展开。贴边后点「飞羽」即可收回，收起时也能直接拖动细线调整位置。
- **查看回答**　长回答可滚动，代码块支持复制。「清空」会清掉当前对话、草稿和待发图片。

截图和问题会在点击发送后提交给所配置的模型接口。API Key 加密保存在本机。

## 本地开发

需要 Windows x64、Node.js 22.12+ 和 .NET Framework 4.x C# 编译器。

```powershell
npm ci
npm start
npm run build
```

便携包生成在 `release/`。
