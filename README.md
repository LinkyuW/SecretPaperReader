# 🐟 Moo摸鱼论文阅读器-SecretPaperReader

手头有篇论文想看，但上班很难摸鱼？打开Moo，把界面设置成你工作页面的颜色，调低透明度，美美阅读论文，best paper向你招手。

Got a paper you want to read, but your boss keeps hovering behind you? Open SPR, match the interface color to your work screen, dial down the opacity, and read in peace.

**[下载 Windows 版 EXE / Download for Windows](https://github.com/LinkyuW/SecretPaperReader/releases/latest)** · [v1.1 发布说明 / Release notes](https://github.com/LinkyuW/SecretPaperReader/releases/tag/v1.1)

https://github.com/user-attachments/assets/59dd14e0-a262-4f4d-8859-35a210a5300e


### 小窗里能做什么

- **📄 拖进 PDF 就开读**。PDF.js 在本机提取文字和插图，把双栏论文重排到窄窗口。看复杂表格、公式或扫描页时，可以切到「原页」。
- **🧮 MinerU 精准解析**。在「设置 → PDF 解析（MinerU 精准）」填入 API Token，可选 **Pipeline** 或 **VLM**，两种解析结果分别缓存在本机。小窗会用 PDF.js 补回能定位的符号，并用 KaTeX 排版行内公式。无法确认的符号可点开对照原 PDF。
- **🌏 英文论文译成中文**。支持划词翻译、全文翻译、纯中文和逐段中英对照。可以使用 MyMemory 的免费额度，也可以填入自己的 Azure AI Translator Key。额度由相应服务提供。
- **🖍️ 高光和笔记写回原 PDF**。选中文字，右键高光或添加笔记。带笔记的高光旁会出现一个黄色小气泡，点一下就能打开那条笔记。双语模式下气泡跟随原文，也可以右键查看「本页笔记」。
- **🎨 和工作页面用同一个背景色**。用「屏幕取色」匹配背景，还可以调透明度和窗口大小、置顶、隐藏工具栏。隐身模式会在鼠标移出时隐藏窗口，移回时恢复显示。
- **📚 读到哪儿，下次接着看**。重开同一份 PDF 会恢复页码和滚动位置，也会加载之前保存的译文和 MinerU 版式。
- **👻 隐身模式**。设置内可打开隐身模式，只有鼠标移动到当前窗口位置才会显示内容。

### 四步开读

1. 在 Windows 10 或 11 上下载并双击 EXE。打开后可以先试读内置示例。
2. 把论文拖进窗口，按 `←`、`→` 翻页。在阅读区右键可跳到指定页码、打开全文翻译或找回工具栏。
3. 用 `Ctrl+,` 打开设置，试试取色和透明度。拖动窗口边缘或角落可以调整大小，拖顶部空白处可以移动窗口。
4. 把鼠标移到右上角可找到最小化、最大化和关闭区域。「隐身与快捷键」里可开启隐身模式，默认按 `Shift+F` 立即退出。

### 从源码构建

需要 Windows PowerShell、Node.js 22 或更新版本，以及用于运行程序的 Microsoft Edge WebView2 Runtime。构建脚本会下载固定版本的 PDF.js、KaTeX 和 WebView2 SDK，再用 Windows 自带的 .NET Framework C# 编译器生成单个 EXE。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

构建产物在 `dist\PaperWindow.exe`。程序使用 WinForms 和 WebView2，译文缓存在本机的 IndexedDB。PDF.js、KaTeX、WebView2 SDK 及字体的许可文件随资源打包。


### What the mini reader can do

- **📄 Drag in a PDF and start reading.** PDF.js extracts text and figures locally and reflows two-column papers into a narrow window. Switch to the original PDF view for complex tables, equations, or scanned pages.
- **🧮 Parse complex layouts with MinerU.** Enter your API token under 「设置 → PDF 解析（MinerU 精准）」 (Settings → PDF Parsing) and choose **Pipeline** or **VLM**. Results are cached locally for each mode. The reader uses PDF.js to recover symbols it can locate and KaTeX to typeset inline equations. Click an unconfirmed symbol to check it against the original.
- **🌏 Translate English papers into Chinese.** Translate a selection or the full text, then read in Chinese or see each English paragraph paired with its Chinese translation. Use MyMemory's free quota or bring your own Azure AI Translator key. Quotas are set by each service.
- **🖍️ Save highlights and notes to the PDF.** Select text, then right-click to highlight it or add a note. Click the small yellow bubble next to a highlight to open its note. In bilingual view, the bubble follows the original text. You can also open the page's notes from the right-click menu.
- **🎨 Match your work page.** Pick the background color from your screen, adjust the opacity and window size, pin the reader on top, or hide the toolbar. Stealth mode hides the window when your mouse leaves it and shows it again when you move back.
- **📚 Pick up where you left off.** Reopen the same PDF to restore the page and scroll position, along with cached translations and the MinerU layout.
- **👻 Incognito Mode**. You can turn on Incognito Mode in the settings, and the content will only show when the mouse moves over the current window.

### Get started in four steps

1. Download and open the EXE on Windows 10 or 11. A sample paper is included.
2. Drag a paper into the window. Use `←` and `→` to turn pages. Right-click in the reading area to jump to a page, open full-text translation, or restore the toolbar.
3. Press `Ctrl+,` to open Settings and try the screen color picker or opacity control. Drag an edge or corner to resize, or drag the blank strip at the top to move the window.
4. Hover at the top right to find the minimize, maximize, and close controls. Enable stealth mode in the shortcuts settings. The default quick-exit shortcut is `Shift+F`.


### Build from source

Use Windows PowerShell and Node.js 22 or later. Running the app requires the Microsoft Edge WebView2 Runtime. The build script downloads pinned versions of PDF.js, KaTeX, and the WebView2 SDK, then packages a single EXE with the .NET Framework C# compiler included with Windows.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

The output is `dist\PaperWindow.exe`. The app uses WinForms and WebView2 and caches translations in local IndexedDB storage. License files for PDF.js, KaTeX, the WebView2 SDK, and the bundled fonts are included in the package.
