# 飞羽 · 桌面 AI 助手

Feiyu Desktop 是 Windows 上常驻置顶的提问条。打开软件或网页时，点击输入条或按 Alt+Q 就能提问，其他应用获得焦点后，飞羽和已展开的回答仍留在原处。

## 界面截图

悬浮提问栏

![飞羽悬浮提问栏](./docs/images/desktop-composer.png)

模型与桌面设置

![飞羽模型与桌面设置界面](./docs/images/desktop-settings.png)

## 使用

1. 启动后在屏幕右下角找到飞羽。拖动左侧「飞羽」可以移动，位置会记住。
2. 右键系统托盘的飞羽图标，打开「设置」。DeepSeek Flash 和 Pro 共用官方地址与 DeepSeek API Key。选「自定义模型」时填写接口地址、模型名称，以及接口要求的 API Key。两套配置分开保存。
   使用 DeepSeek 官方接口时，选 Pro 发送图片会自动使用 Flash。自定义接口的模型须自行支持图片。
3. 输入文字，按 Enter 发送。Snipaste 运行时，点击「截图」框选并复制，也可以照常按 F1 截图。回到输入框按 Ctrl+V，确认缩略图再发送。点「移除」可撤下附件。
4. 「截窗口」尝试截取刚才使用的整个窗口，并作为图片附件；「截图」则用 Snipaste 自选区域。两种方式都先预览，点发送才发给 AI。
5. 回答默认简短，固定高度，长内容可以用鼠标滚轮查看。支持 Markdown 排版、追问、停止生成和复制代码。按 Esc 或点击「收起」回到输入条。悬浮条的「清空」会清除当前对话、输入草稿与待发送图片。
6. 「设置」按「模型与连接」和「桌面」分组。已保存的密钥可点「修改」，颜色可点色样预览。便携版支持开启「登录 Windows 后自动启动」。移动程序后，打开一次新位置的程序可以更新飞羽的自启路径。

## 启动和打包

适用于 Windows x64。开发需要 Node.js 22.12 以上、npm 和 Windows 自带的 .NET Framework 4.x C# 编译器。

    git clone https://github.com/yangfei-c/feiyu-desktop.git
    cd feiyu-desktop
    npm install
    npm start

打包时运行：

    npm run build

打开 release/Feiyu-Desktop-0.1.5-portable.exe 即可使用。建议先放在固定目录，再在设置中开启自启。

## 目录与 JSON

| 位置 | 用途 |
| --- | --- |
| release/ | 可直接运行的 Windows 便携包 |
| src/ | 应用源码，包含界面、主进程、图标和 Windows 辅助程序 |
| scripts/ | 编译与打包脚本 |
| .cache/ 和 node_modules/ | 构建缓存与依赖，由开发命令生成 |
| package.json | 项目版本、依赖和命令，也是 Electron 的启动与打包配置 |
| package-lock.json | 锁定实际安装的依赖版本，保证重复构建时使用同一套依赖 |
| 用户数据目录的 config.json | 私有设置，保存加密密钥、模型、悬浮条颜色和位置，不随源码分发 |

## 实现和数据

- Electron 主进程管理置顶窗口、托盘、API、配置和剪贴板。界面使用原生 HTML、CSS、JavaScript，通过有限接口与主进程通信。
- Windows 辅助程序跟踪前台窗口句柄，按需尝试捕获对应窗口的一帧。兼容性回退使用 Electron 的窗口视频源并立即关闭视频轨道。受保护或最小化的窗口可能无法捕获，可以使用系统截图后粘贴。
- API Key 用 Electron safeStorage 加密保存在 Windows 用户配置目录的 config.json。API 地址、模型、颜色和悬浮条位置也保存在这里。开机自启由 Windows 启动项记录。
- 问题和图片只在点击发送后发往你配置的接口。图片和对话仅在会话中保留，后续文字追问带近期的文字上下文。要精确追问一处图像，可再次附上对应图片。
