# 🐟 SecretPaperReader · 摸鱼论文阅读器

手头有篇论文想看，但是领导一直在你的身后晃悠？打开SPR，把界面设置成你工作页面的颜色，调低透明度，美美阅读论文，不再烦恼于导师的催促。

Got a paper you want to read, but your boss keeps hovering behind you? Open SPR, match the interface color to your work screen, dial down the opacity, and read in peace — no more worrying about your advisor's nagging.

**[下载 Windows 版 exe/Download](https://github.com/LinkyuW/SecretPaperReader/releases/latest)**


https://github.com/user-attachments/assets/59dd14e0-a262-4f4d-8859-35a210a5300e

## 小窗里能做什么

- **📄 拖进 PDF 就开读**。在本机解析论文文字和插图，将pdf文本和图片重排到窗口里。看图、公式或复杂表格时，可以随时切回原PDF。
- **🌏 英文论文免费译成中文**。本项目采用MyMemory提供免费额度，可以进行划词翻译，全文翻译和中英段落对照。同时支持Azure AI Translator Key，课使用 Azure 的免费服务，一个月额度管够。
- **🖍️ PDF高光同步**。选中文字，右键点「高光并保存到 PDF」，批注同步写入原文件。
- **🎨 和工作页面用同一个背景色**。点「屏幕取色」后到工作页面点一下，小窗立刻和工作页面同样颜色。还可以调整窗口透明度和大小，设置置顶，隐藏工具栏。
- **📚 译到哪儿，下次接着看**。重开同一份 PDF，先前翻译的文本仍然保留，让宝贵的翻译额度不白白浪费。

- 📄 Drag in a PDF and start reading. Text and figures are parsed locally and reflowed inside the window. Switch back to the original PDF any time for images, equations, or complex tables.
- 🌏 Translate English papers into Chinese for free. The project uses MyMemory's free quota for selection translation, full-text translation, and side-by-side Chinese–English paragraphs. You can also bring your own Azure AI Translator key and use Azure's free service — a month's quota is more than enough.
- 🖍️ Highlights synced to the PDF. Select text, right-click "Highlight and save to PDF", and the annotation is written back into the original file.
- 🎨 The same background color as your work page. Click "Screen color picker", then click your work page — the mini window instantly matches its color. You can also adjust opacity and size, pin it on top, and hide the toolbar.
- 📚 Pick up where you left off. Reopen the same PDF and your earlier translations are still there, so your precious translation quota doesn't go to waste.
## 四步开读

1. 在 Windows 10 或 11 上下载并双击 exe。项目包含一个示例，可以线性体验。
2. 把论文拖进窗口，按 `←`、`→` 翻页。在阅读区右键可打开全文翻译、跳到指定页码或找回工具栏。
3. 用 `Ctrl+,` 打开「外观」，试试取色和透明度。拖动窗口边缘或角落可以调整大小，拖顶部空白处可以移动窗口。
4. 最小化、全屏和退出按钮均隐藏，鼠标移动到相应位置会有一块变黑，点击即可。谨记点击右上角退出。

PDF 在本机解析。在线翻译会把所选段落或可提取的全文文字发给当前翻译服务，译文留在本机。可在「全文翻译 → 译文缓存」清除本篇或全部译文。

## 从源码构建

需要 Windows PowerShell、Node.js 22 或更新版本，以及用于运行程序的 Microsoft Edge WebView2 Runtime。构建脚本会下载固定版本的 PDF.js 与 WebView2 SDK，再用 Windows 自带的 .NET Framework C# 编译器生成单个 exe。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

构建产物在 `dist\PaperWindow.exe`。程序使用 WinForms、WebView2 和 PDF.js，译文缓存在本机的 IndexedDB。PDF.js、WebView2 SDK 及字体的许可文件随资源打包。
