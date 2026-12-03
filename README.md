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

### 功能使用指南

#### 打开论文、翻页和续读

- 点「打开 PDF」、按 `Ctrl+O`，或把本地 PDF 拖到小窗。「阅读」把正文和插图重排到窄窗口，点击插图可放大。「原页」保留 PDF 版面，适合查看公式、表格和扫描页。
- 用 `←`、`→` 翻页，用 `↑`、`↓` 滚动。在阅读区右键也可选「上一页」「下一页」或「跳转到页码」。翻回上一页时会从页尾接着读。
- 重新打开同一份论文会恢复页码、页内位置和阅读模式，同时加载已缓存的译文和 MinerU 版式。

#### 添加高光和笔记

- **高光。** 选中原文，右键点「高光并保存到 PDF」。高光会写入原 PDF。
- **笔记。** 选中原文，右键点「添加笔记」，输入内容后点「保存到 PDF」。备注和高光一起写入原 PDF。点高光右侧的黄色小气泡可打开那条笔记，也可以在阅读区空白处右键选「本页笔记」。
- 双语模式里的气泡跟随原文。纯中文模式可从「本页笔记」查看。重排文字无法定位时，切到「原页」重新选中文字。写回批注需要原 PDF 有写入权限。

#### 调整颜色、透明度和隐身

- **取色。** 用齿轮或 `Ctrl+,` 打开「设置」，点「屏幕取色」，然后在屏幕上单击想要的颜色。按 `Esc` 可取消，也可在「背景颜色」输入 `#RRGGBB` 色值。
- **透明度。** 拖动「窗口不透明度」滑块，数值越低越透。点「恢复默认」可还原颜色和不透明度。
- **窗口和工具栏。** 拖顶部空白处移动小窗，拖边缘或角落缩放。点「置顶」让小窗保持在其他窗口上方。取消勾选「显示工具栏」可隐藏工具栏，在阅读区右键可重新显示。
- **隐身和快速退出。** 在「设置 → 隐身与快捷键」勾选「开启隐身模式」。鼠标移出小窗时隐藏，移回原位置时显示。默认全局退出键为 `Shift+F`，修改组合后点「应用」。

#### 使用 MinerU 精准解析

1. 登录 MinerU，在 API 管理中生成 API Token。[MinerU 官网](https://mineru.net/) · [MinerU API 文档](https://mineru.net/apiManage/docs)
2. 打开要解析的 PDF，在「设置 → PDF 解析（MinerU 精准）」填入 Token。点「保存」可在当前 Windows 用户下长期保存，点「清除」可删除。
3. 在「解析方式」选择 **Pipeline**（默认）或 **VLM**，点「解析当前 PDF」。这一步会把当前 PDF 上传到 MinerU，应用支持最多 200 MB、200 页的文件。等待期间可点「停止等待」。解析完成后，小窗会用 PDF.js 对照能定位的文字和符号。
4. 两种结果分别缓存在本机。点「切回本机解析」可恢复 PDF.js 重排，同时清除当前论文的 MinerU 版面缓存。

#### 划词翻译、全文翻译和缓存

- **划词翻译。** 选中英文，右键点「在线翻译成简体中文」。可在译文窗口一键复制。
- **全文翻译。** 在阅读区右键选「全文翻译」，点「开始全文翻译」。可在「原文」「全中文」「中英对照」之间切换，中英对照按段落配对。可随时暂停和继续，未译段落会先显示原文。
- **MyMemory 是什么？** 它是小窗默认使用的在线翻译记忆库和翻译 API，无需填写 API Key 即可使用服务方提供的免费额度。可在「全文翻译 → 免费额度设置」选填邮箱以提高额度，邮箱会随请求发给 MyMemory。[MyMemory 官网](https://mymemory.translated.net/) · [API 说明](https://mymemory.translated.net/doc/spec.php)
- **换用 Azure。** 在「全文翻译 → 翻译服务」选择 Azure AI Translator，填写自己的 Translator API Key 和资源区域，全局资源可留空区域。点「应用 Azure Key」后可用于划词和全文翻译，Key 仅在本次运行中保留。[Azure AI Translator 官方文档](https://learn.microsoft.com/azure/ai-services/translator/)
- **译文缓存。** 在线翻译会发送选中文字或待译段落，全文译文保存在本机。重开同一份 PDF 或换用翻译服务后，已有译文仍可使用。在「全文翻译 → 译文缓存」可选「清除本篇」或「清除全部」。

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


### Feature guide

#### Open a paper, turn pages, and resume reading

- Click 「打开 PDF」 (Open PDF), press `Ctrl+O`, or drag a local PDF into the window. 「阅读」 (Reading) reflows the text and figures for a narrow window. Click a figure to enlarge it. 「原页」 (Original page) preserves the PDF layout for equations, tables, and scanned pages.
- Use `←` and `→` to turn pages and `↑` and `↓` to scroll. Right-click the reading area for previous page, next page, and jump-to-page commands. When you go back a page, the reader lands at the end of it.
- Reopen the same PDF to restore the page, scroll position, and reading mode. Cached translations and the last applied MinerU layout load with the paper.

#### Add highlights and notes

- **Highlight.** Select original text, right-click, and choose 「高光并保存到 PDF」 (Highlight and save to PDF). The highlight is written to the original file.
- **Add a note.** Select original text, right-click 「添加笔记」 (Add note), enter your note, and click 「保存到 PDF」 (Save to PDF). Click the yellow bubble beside the highlight to read the note, or right-click a blank spot and select 「本页笔记」 (Page notes).
- In bilingual view the bubble follows the original text. Use Page notes in Chinese-only view. If a reflowed selection cannot be located in the original PDF, switch to Original page and select it again. The original file must be writable to save annotations.

#### Set the window color, opacity, and stealth mode

- **Match a screen color.** Open Settings with the gear button or `Ctrl+,`. Click 「屏幕取色」 (Pick screen color), then click a color on your screen. Press `Esc` to cancel, or enter a `#RRGGBB` value in 「背景颜色」 (Background color).
- **Adjust opacity.** Drag the 「窗口不透明度」 (Window opacity) slider. A lower value makes the window more transparent. 「恢复默认」 (Restore defaults) resets the color and opacity.
- **Move, resize, or pin.** Drag the blank strip at the top to move the window and an edge or corner to resize. Click 「置顶」 (Always on top) to pin it above other windows. Uncheck 「显示工具栏」 (Show toolbar) to hide it, and right-click the reading area to bring it back.
- **Stealth and quick exit.** In Settings, open 「隐身与快捷键」 (Stealth and shortcuts) and check 「开启隐身模式」 (Enable stealth mode). The window hides when the pointer leaves and reappears when it returns. The default global exit shortcut is `Shift+F`. To change it, choose a combination and click 「应用」 (Apply).

#### Set up MinerU for complex PDFs

1. Sign in to MinerU and generate an API token in its API management page. [MinerU website](https://mineru.net/) · [MinerU API documentation](https://mineru.net/apiManage/docs)
2. Open a PDF and enter the token under 「设置 → PDF 解析（MinerU 精准）」 (Settings → PDF Parsing). Use 「保存」 (Save) to keep it for the current Windows user or 「清除」 (Clear) to remove it.
3. Choose **Pipeline** (default) or **VLM**, then click 「解析当前 PDF」 (Parse current PDF). This uploads the PDF to MinerU. The app accepts files up to 200 MB and 200 pages. Click 「停止等待」 (Stop waiting) if needed. After parsing, the reader checks the PDF.js text layer for text and symbols it can locate.
4. Results are cached on your computer for each mode. Click 「切回本机解析」 (Switch back to local parsing) to return to PDF.js reflow and clear this paper's MinerU layout cache.

#### Translate a selection or a full paper

- **Translate a selection.** Select English text and right-click 「在线翻译成简体中文」 (Translate to Simplified Chinese). You can copy the result from the translation panel.
- **Translate the full paper.** Right-click the reading area, choose 「全文翻译」 (Full-text translation), and click 「开始全文翻译」 (Start translation). Switch among Original, Chinese only, and Bilingual, which pairs English and Chinese paragraph by paragraph. You can pause and resume. Pending paragraphs show the original text.
- **What is MyMemory?** It is the reader's default online translation memory and translation API. It works without an API key within the service's free quota. Under Full-text translation, open 「免费额度设置」 (Free quota settings) to optionally send your email address to MyMemory with requests for a higher quota. [MyMemory website](https://mymemory.translated.net/) · [API documentation](https://mymemory.translated.net/doc/spec.php)
- **Use Azure AI Translator.** Under 「全文翻译 → 翻译服务」 (Full-text translation → Translation provider), select Azure AI Translator. Enter the API key and region from your Translator resource. Leave the region blank for a global resource. Click 「应用 Azure Key」 (Apply Azure Key) to enable it for selection and full-text translation. The key is kept for the current session. [Azure AI Translator documentation](https://learn.microsoft.com/azure/ai-services/translator/)
- **Manage the translation cache.** The provider receives the selected text or paragraphs to translate. Full-text translations are stored locally and stay available when you reopen the PDF or switch providers. Under Full-text translation, open 「译文缓存」 (Translation cache) to clear this paper or all papers.

### Build from source

Use Windows PowerShell and Node.js 22 or later. Running the app requires the Microsoft Edge WebView2 Runtime. The build script downloads pinned versions of PDF.js, KaTeX, and the WebView2 SDK, then packages a single EXE with the .NET Framework C# compiler included with Windows.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

The output is `dist\PaperWindow.exe`. The app uses WinForms and WebView2 and caches translations in local IndexedDB storage. License files for PDF.js, KaTeX, the WebView2 SDK, and the bundled fonts are included in the package.
