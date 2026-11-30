# 🐟 SecretPaperReader · 摸鱼论文阅读器

手头有篇论文想看？开个小窗，放在工作页面旁边。取一下屏幕颜色，再把窗口调得淡一点。一边上班，一边赶论文进度。

**[下载 Windows 版 EXE](https://github.com/LinkyuW/SecretPaperReader/releases/latest)**


https://github.com/user-attachments/assets/59dd14e0-a262-4f4d-8859-35a210a5300e

## 小窗里能做什么

- **📄 拖进 PDF 就开读**。在本机解析论文文字和插图，双栏正文可以重排到窄窗口里。看图、公式或复杂表格时，随时切回 PDF 原页。
- **🌏 英文论文免费译成中文**。MyMemory 提供免费额度，划词和全文都能翻译。想通读就选「全中文」，想核对术语就选「中英对照」，每段英文下面跟一段中文。也可接入自己的 Azure AI Translator Key，使用 Azure 的 F0 免费档。
- **🖍️ PDF高光同步**。选中文字，右键点「高光并保存到 PDF」，批注就写进原文件。换个 PDF 阅读器打开也能看到，高光要求原文件可写。
- **🎨 和工作页面用同一个背景色**。点「屏幕取色」后到工作页面点一下，喜欢的颜色立刻用在小窗上。窗口透明度、大小和置顶都可以调，工具栏也能收起来。
- **📚 译到哪儿，下次接着看**。重开同一份 PDF，已译段落和显示方式会恢复。额度用完时可以晚点继续，已完成的段落会自动跳过。

## 四步开读

1. 在 Windows 10 或 11 上下载并双击 EXE。想先试试手感，可以直接看内置示例。
2. 把论文拖进窗口，按 `←`、`→` 翻页。在阅读区右键可打开全文翻译、跳到指定页码或找回工具栏。
3. 用 `Ctrl+,` 打开「外观」，试试取色和透明度。拖动窗口边缘或角落可以调整大小，拖顶部空白处可以移动窗口。
4. 最小化、全屏和退出按钮均隐藏，鼠标移动到相应位置会有一块变黑，点击即可。谨记点击右上角退出。

PDF 在本机解析。在线翻译会把所选段落或可提取的全文文字发给当前翻译服务，译文留在本机。扫描版 PDF 会显示原页，划词需要文字层。可在「全文翻译 → 译文缓存」清除本篇或全部译文。

## 从源码构建

需要 Windows PowerShell、Node.js 22 或更新版本，以及用于运行程序的 Microsoft Edge WebView2 Runtime。构建脚本会下载固定版本的 PDF.js 与 WebView2 SDK，再用 Windows 自带的 .NET Framework C# 编译器生成单个 EXE。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

构建产物在 `dist\PaperWindow.exe`。程序使用 WinForms、WebView2 和 PDF.js，译文缓存在本机的 IndexedDB。PDF.js、WebView2 SDK 及字体的许可文件随资源打包。
