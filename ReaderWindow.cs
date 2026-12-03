using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using CancellationTokenSource = System.Threading.CancellationTokenSource;

internal sealed partial class ReaderWindow : Form
{
    private const string HomePage = "https://paper-window.local/index.html";
    private readonly WebView2 browser = new WebView2();
    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private readonly string profileFolder;
    private readonly string appFolder;
    private bool pickingColor;
    private bool choosingFile;
    private readonly Dictionary<Guid, CancellationTokenSource> azureRequests = new Dictionary<Guid, CancellationTokenSource>();
    private readonly Dictionary<Guid, CancellationTokenSource> mineruRequests = new Dictionary<Guid, CancellationTokenSource>();
    private readonly MineruParser mineru = new MineruParser();
    private readonly MineruCredentialStore mineruCredentials;
    private string pdfFileId;
    private string pdfFilePath;
#if SMOKE_TEST
    private readonly AzureTranslator azure = new AzureTranslator(new AzureFixtureHandler());
#else
    private readonly AzureTranslator azure = new AzureTranslator();
#endif

    public ReaderWindow(string root, string package)
    {
        profileFolder = Path.Combine(root, "web");
        appFolder = Path.Combine(package, "web");
        mineruCredentials = new MineruCredentialStore(root);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "论文小窗";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(220, 195);
        ClientSize = new Size(392, 520);
        browser.Dock = DockStyle.Fill;
        Controls.Add(browser);
        InitializeChrome();
        stealthTimer.Tick += (sender, e) => UpdateStealthVisibility();
        Shown += async (sender, e) => await StartWebView();
    }

    private async Task StartWebView()
    {
        try
        {
#if SMOKE_TEST
            File.AppendAllText("smoke-progress.txt", "Window shown\n");
#endif
            var environment = await CoreWebView2Environment.CreateAsync(null, profileFolder);
            if (IsDisposed) return;
#if SMOKE_TEST
            File.AppendAllText("smoke-progress.txt", "Environment created\n");
#endif
            await browser.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
#if SMOKE_TEST
            File.AppendAllText("smoke-progress.txt", "Control ready\n");
#endif
            var core = browser.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.SetVirtualHostNameToFolderMapping("paper-window.local", appFolder,
                CoreWebView2HostResourceAccessKind.DenyCors);
            core.NavigationStarting += (sender, args) => { args.Cancel = args.Uri != HomePage; };
            core.NewWindowRequested += (sender, args) => { args.Handled = true; };
            core.WebMessageReceived += HandleMessage;
#if SMOKE_TEST
            core.NavigationCompleted += async (sender, args) =>
            {
                File.AppendAllText("smoke-progress.txt", "Navigation completed: " + args.IsSuccess +
                    ", WebView2 status: " + args.WebErrorStatus + "\n");
                for (int i = 0; i < 45 && !IsDisposed; i++)
                {
                    string content = await core.ExecuteScriptAsync(
                        "document.querySelector('#paper h1')?.innerText || document.querySelector('#paper p')?.innerText || ''");
                    if (content.Contains("Compact Reading") || i == 44)
                    {
                        try
                        {
                            File.WriteAllText("smoke-result.txt", content + "\nTopMost=" + TopMost + "\n");
                            await CheckAppearance(core);
                            await CheckArrowKeys(core);
                            await CheckPdfHighlight(core);
                            await CheckAzureTranslation(core);
                        }
                        catch (Exception error) { File.WriteAllText("startup-error.txt", error.ToString()); }
                        finally { Close(); }
                        return;
                    }
                    await Task.Delay(400);
                }
            };
#endif
            core.Navigate(HomePage);
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
#if SMOKE_TEST
            File.WriteAllText("startup-error.txt", error.ToString());
            Close();
            return;
#else
            Controls.Remove(browser);
            browser.Dispose();
            Controls.Add(new Label {
                Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Padding = new Padding(24),
                Text = "阅读界面加载失败。请检查 Windows 的 Microsoft Edge WebView2 Runtime。\n\n" + error.Message
            });
#endif
        }
    }

    private async void HandleMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!String.Equals(args.Source, HomePage, StringComparison.Ordinal)) return;
        Dictionary<string, object> message;
        try { message = json.Deserialize<Dictionary<string, object>>(args.WebMessageAsJson); }
        catch (ArgumentException) { return; }
        object type, value;
        if (message == null || !message.TryGetValue("type", out type)) return;
        switch (type as string)
        {
            case "pin":
                if (message.TryGetValue("pinned", out value) && value is bool) TopMost = (bool)value;
                break;
            case "appearance":
                if (message.TryGetValue("opacity", out value) && value is int)
                    SetVisibleOpacity(Math.Max(20, Math.Min(100, (int)value)) / 100.0);
                if (message.TryGetValue("color", out value))
                {
                    string hex = value as string;
                    int rgb;
                    Color color = hex != null && hex.Length == 7 && hex[0] == '#' &&
                        Int32.TryParse(hex.Substring(1), System.Globalization.NumberStyles.AllowHexSpecifier,
                            System.Globalization.CultureInfo.InvariantCulture, out rgb)
                        ? Color.FromArgb(255, Color.FromArgb(rgb)) : DefaultWindowColor;
                    SetWindowColor(color);
                }
                break;
            case "stealth":
                if (message.TryGetValue("enabled", out value) && value is bool) SetStealthMode((bool)value);
                break;
            case "exit-shortcut":
                UpdateExitShortcut(message);
                break;
            case "pick-color":
                if (!pickingColor) await PickScreenColor();
                break;
            case "open-pdf":
                if (!choosingFile) await ChoosePdf();
                break;
            case "azure-translate":
                await TranslateWithAzure(message);
                break;
            case "azure-cancel":
                Guid request;
                CancellationTokenSource cancellation;
                if (message.TryGetValue("id", out value) && Guid.TryParse(value as string, out request) &&
                    azureRequests.TryGetValue(request, out cancellation))
                    cancellation.Cancel();
                break;
            case "mineru-parse":
                await ParseWithMineru(message);
                break;
            case "mineru-token":
                ManageMineruToken(message);
                break;
            case "mineru-cancel":
                if (Guid.TryParse(MessageText(message, "id"), out request) && mineruRequests.TryGetValue(request, out cancellation))
                    cancellation.Cancel();
                break;
            case "dropped-pdf":
                try
                {
                    if (args.AdditionalObjects.Count != 1 || !(args.AdditionalObjects[0] is CoreWebView2File))
                        throw new ArgumentException("No local PDF was supplied.");
                    SendPdfFile(((CoreWebView2File)args.AdditionalObjects[0]).Path);
                }
                catch (Exception error) { ReportPdfOpenError(error); }
                break;
        }
    }

    private static string MessageText(Dictionary<string, object> message, string key)
    {
        object value;
        return message.TryGetValue(key, out value) ? value as string : null;
    }

    private async Task TranslateWithAzure(Dictionary<string, object> message)
    {
        string id = MessageText(message, "id");
        Guid request;
        if (!Guid.TryParse(id, out request) || azureRequests.ContainsKey(request)) return;

        using (var cancellation = new CancellationTokenSource())
        {
            azureRequests.Add(request, cancellation);
            string text = null, code = null, error = null;
            try
            {
                text = await azure.Translate(MessageText(message, "text"), MessageText(message, "key"),
                    MessageText(message, "region"), cancellation.Token);
            }
            catch (AzureTranslationException problem) { code = problem.Code; error = problem.Message; }
            catch (HttpRequestException) { code = "network"; error = "无法连接 Azure 翻译，请检查网络后重试。"; }
            catch (OperationCanceledException) { code = "network"; error = "连接 Azure 翻译超时，请稍后重试。"; }
            catch (Exception) { code = "service"; error = "Azure 翻译暂时不可用，请稍后重试。"; }
            finally { azureRequests.Remove(request); }

            if (!cancellation.IsCancellationRequested && !IsDisposed && browser.CoreWebView2 != null &&
                browser.CoreWebView2.Source == HomePage)
                browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {
                    type = "azure-result", id = id, text = text, code = code, error = error
                }));
        }
    }

    private void ManageMineruToken(Dictionary<string, object> message)
    {
        string id = MessageText(message, "id");
        Guid request;
        if (!Guid.TryParse(id, out request)) return;
        string action = MessageText(message, "action");
        string error = null;
        bool configured = false;
        try
        {
            switch (action)
            {
                case "status":
                    configured = mineruCredentials.Read() != null;
                    break;
                case "save":
                    mineruCredentials.Save(MessageText(message, "token"));
                    configured = true;
                    break;
                case "clear":
                    mineruCredentials.Clear();
                    break;
                default: return;
            }
        }
        catch (MineruException problem) { error = problem.Message; }
        catch (Exception)
        {
            error = action == "status" ? "无法读取已保存的 MinerU Token，请重新输入。" :
                action == "save" ? "无法在此 Windows 用户下加密保存 Token。" : "无法删除已保存的 Token，请重试。";
        }
        PostMineruMessage(new { type = "mineru-token-result", id, configured, stored = mineruCredentials.Exists, error });
    }

    private async Task ParseWithMineru(Dictionary<string, object> message)
    {
        string id = MessageText(message, "id");
        Guid request;
        if (!Guid.TryParse(id, out request) || mineruRequests.ContainsKey(request)) return;
        string fileId = MessageText(message, "fileId");
        if (fileId == null || fileId != pdfFileId)
        {
            PostMineruMessage(new { type = "mineru-result", id, error = "请重新打开当前 PDF 后再解析。" });
            return;
        }
        string token = null;
        try { token = mineruCredentials.Read(); }
        catch (Exception) { }
        if (token == null)
        {
            PostMineruMessage(new { type = "mineru-result", id, tokenUnavailable = true,
                stored = mineruCredentials.Exists, error = "请先在设置中保存有效的 MinerU Token。" });
            return;
        }

        string model = MessageText(message, "model") ?? "pipeline";
        using (var cancellation = new CancellationTokenSource())
        using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation.Token))
        {
            mineruRequests.Add(request, cancellation);
            timeout.CancelAfter(TimeSpan.FromMinutes(15));
            string layout = null, error = null;
            var progress = new Progress<string>(status => {
                if (mineruRequests.ContainsKey(request) && !cancellation.IsCancellationRequested)
                    PostMineruMessage(new { type = "mineru-progress", id, status });
            });
            try
            {
                layout = await mineru.Parse(pdfFilePath, MessageText(message, "digest"), token,
                    progress, timeout.Token, model);
            }
            catch (MineruException problem) { error = problem.Message; }
            catch (OperationCanceledException) { error = "等待 MinerU 解析超时，请稍后重试。"; }
            catch (HttpRequestException) { error = "无法连接 MinerU，请检查网络后重试。"; }
            catch (InvalidDataException) { error = "MinerU 返回的解析压缩包无法读取。"; }
            catch (IOException) { error = "无法读取本地 PDF 或 MinerU 解析结果。"; }
            catch (Exception) { error = "MinerU 暂时无法解析这份 PDF。"; }
            finally { mineruRequests.Remove(request); }

            if (!cancellation.IsCancellationRequested &&
                !PostMineruMessage(new { type = "mineru-result", id, layout, error }) && layout != null)
                PostMineruMessage(new { type = "mineru-result", id, error = "窗口无法接收此 MinerU 解析结果。" });
        }
    }

    private bool PostMineruMessage(object message)
    {
        if (IsDisposed || browser.CoreWebView2 == null || browser.CoreWebView2.Source != HomePage) return false;
        var serializer = new JavaScriptSerializer { MaxJsonLength = Int32.MaxValue };
        try
        {
            browser.CoreWebView2.PostWebMessageAsJson(serializer.Serialize(message));
            return true;
        }
        catch (System.Runtime.InteropServices.COMException) { return false; }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        stealthTimer.Dispose();
        foreach (var request in new List<CancellationTokenSource>(azureRequests.Values)) request.Cancel();
        foreach (var request in new List<CancellationTokenSource>(mineruRequests.Values)) request.Cancel();
        base.OnFormClosed(e);
    }

    protected override bool ProcessCmdKey(ref Message message, Keys keyData)
    {
        if ((keyData == Keys.Left || keyData == Keys.Right) && !browser.ContainsFocus &&
            browser.CoreWebView2 != null && browser.CoreWebView2.Source == HomePage)
        {
            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {
                type = "page-key", offset = keyData == Keys.Left ? -1 : 1
            }));
            return true;
        }
        return base.ProcessCmdKey(ref message, keyData);
    }

    private async Task ChoosePdf()
    {
        choosingFile = true;
        try
        {
            await Task.Yield();
            if (IsDisposed) return;
            using (var picker = new OpenFileDialog {
                Title = "打开 PDF", Filter = "PDF 文件 (*.pdf)|*.pdf",
                CheckFileExists = true, Multiselect = false, RestoreDirectory = true
            })
            {
                if (picker.ShowDialog(this) == DialogResult.OK) SendPdfFile(picker.FileName);
            }
        }
        catch (Exception error) { ReportPdfOpenError(error); }
        finally { choosingFile = false; }
    }

    private void SendPdfFile(string path)
    {
        if (!String.Equals(Path.GetExtension(path), ".pdf", StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("Only PDF files can be opened.");
        if (IsDisposed || browser.CoreWebView2 == null || browser.CoreWebView2.Source != HomePage) return;
        var core = browser.CoreWebView2;
        var handle = core.Environment.CreateWebFileSystemFileHandle(path, CoreWebView2FileSystemHandlePermission.ReadWrite);
        pdfFilePath = path;
        pdfFileId = Guid.NewGuid().ToString("N");
        core.PostWebMessageAsJson(json.Serialize(new { type = "pdf-file", fileId = pdfFileId }), new List<object> { handle });
    }

    private void ReportPdfOpenError(Exception error)
    {
        System.Diagnostics.Debug.WriteLine(error);
        if (!IsDisposed && browser.CoreWebView2 != null)
            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {
                type = "pdf-open-error", error = "无法访问这个 PDF，请检查文件是否存在，然后重新打开。"
            }));
    }

    private async Task PickScreenColor()
    {
        pickingColor = true;
        await Task.Yield();
        if (IsDisposed) return;
        string hex = null;
        string error = null;
        Hide();
        try
        {
            using (var picker = new ScreenColorPicker())
            {
                picker.ShowDialog();
                if (picker.Position.HasValue)
                {
                    // Let the desktop redraw after the picker closes before reading the pixel.
                    await Task.Delay(90);
                    Point position = picker.Position.Value;
                    Color color = await Task.Run(() => DesktopColor.ReadPixel(position));
                    hex = String.Format("#{0:X2}{1:X2}{2:X2}", color.R, color.G, color.B);
                }
            }
        }
        catch (Exception diagnostic)
        {
            System.Diagnostics.Debug.WriteLine(diagnostic);
#if SMOKE_TEST
            File.AppendAllText("smoke-result.txt", diagnostic.ToString() + "\n");
#endif
            error = "无法读取这个位置的颜色，可重试或输入色值。";
        }
        finally
        {
            pickingColor = false;
            if (!IsDisposed)
            {
                Show();
                Activate();
            }
        }
        if (!IsDisposed && browser.CoreWebView2 != null)
            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { type = "screen-color", color = hex, error = error }));
    }

#if SMOKE_TEST
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowStyle(IntPtr window, int index);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point);

    [System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true)]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static extern bool GetLayeredWindowAttributes(IntPtr window, out uint key, out byte alpha, out uint flags);

    private async Task CheckAppearance(CoreWebView2 core)
    {
        if (HitTestChrome(new Point(40, Padding.Top - 3)) != HtCaption ||
            HitTestChrome(captionButtons[2].Location) != HtClient)
            throw new InvalidOperationException("Caption drag or button hit testing failed.");
        if (captionButtons[2].FlatAppearance.MouseDownBackColor.GetBrightness() >= BackColor.GetBrightness())
            throw new InvalidOperationException("Missing caption press feedback.");
        const int frameStyles = 0x00c40000; // WS_BORDER, WS_DLGFRAME and WS_THICKFRAME
        if ((GetWindowStyle(Handle, -16) & frameStyles) != 0)
            throw new InvalidOperationException("The window still has a system border.");
        CheckMouseResize();
        File.AppendAllText("smoke-result.txt", "VirtualScreen=" + SystemInformation.VirtualScreen + "\n");
        captionButtons[0].PerformClick();
        if (WindowState != FormWindowState.Minimized) throw new InvalidOperationException("Minimize failed.");
        WindowState = FormWindowState.Normal;
        captionButtons[1].PerformClick();
        if (WindowState != FormWindowState.Maximized) throw new InvalidOperationException("Maximize failed.");
        captionButtons[1].PerformClick();
        if (WindowState != FormWindowState.Normal) throw new InvalidOperationException("Restore failed.");

        using (var background = new Form {
            FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual,
            ShowInTaskbar = false, TopMost = true, Bounds = Bounds, BackColor = Color.FromArgb(58, 86, 133)
        })
        using (var clickPicker = new Timer { Interval = 250 })
        {
            background.Show();
            Activate();
            BringToFront();
            Point sample = browser.PointToScreen(new Point(10, browser.Height - 10));
            clickPicker.Tick += (sender, args) =>
            {
                foreach (Form form in Application.OpenForms)
                {
                    if (!(form is ScreenColorPicker)) continue;
                    var point = form.PointToClient(sample);
                    var location = new IntPtr((point.X & 0xffff) | ((point.Y & 0xffff) << 16));
                    clickPicker.Stop();
                    SendMessage(form.Handle, 0x0201, new IntPtr(1), location);
                    SendMessage(form.Handle, 0x0202, IntPtr.Zero, location);
                    break;
                }
            };
            clickPicker.Start();
            await core.ExecuteScriptAsync("document.querySelector('#appearance-button').click();document.querySelector('#pick-screen-color').click();");
            await Task.Delay(1600);
            string outcome = await core.ExecuteScriptAsync("document.querySelector('#color-value').value+' '+document.querySelector('#appearance-status').textContent");
            File.AppendAllText("smoke-result.txt", "PickedColor=" + outcome + "\n");
            if (!outcome.Contains("#3A5685") || BackColor != background.BackColor || !Visible || pickingColor)
                throw new InvalidOperationException("The selected desktop color was not applied.");
            string modal = await core.ExecuteScriptAsync("document.querySelector('#appearance').open");
            if (modal != "false") throw new InvalidOperationException("The appearance dialog remained open after sampling.");
            await core.ExecuteScriptAsync("const slider = document.querySelector('#window-opacity'); slider.value = '60'; slider.dispatchEvent(new Event('input'));");
            await Task.Delay(300);
            uint key, flags;
            byte alpha;
            if (!GetLayeredWindowAttributes(Handle, out key, out alpha, out flags) || alpha != 153 || (flags & 2) == 0 ||
                Math.Abs(Opacity - .6) > .001)
                throw new InvalidOperationException("The native window alpha did not update.");
            var corner = resizeGrips[ResizeEdge.Right | ResizeEdge.Bottom];
            var position = corner.PointToScreen(new Point(corner.Width / 2, corner.Height / 2));
            File.AppendAllText("smoke-result.txt", "Opacity=" + Opacity + " corner target=" +
                WindowFromPoint(position) + " test backdrop=" + background.Handle + "\n");
            background.Hide();
            await Task.Delay(150);
            CheckMouseResize();
        }
    }

    private static IntPtr MouseCoordinates(Point point)
    {
        return new IntPtr((point.X & 0xffff) | ((point.Y & 0xffff) << 16));
    }

    private void CheckMouseResize()
    {
        BringToFront();
        var original = Bounds;
        CheckGripDrag(ResizeEdge.Bottom | ResizeEdge.Right, 15, 20,
            new Rectangle(original.Left, original.Top, original.Width + 15, original.Height + 20));
        Bounds = original;
        CheckGripDrag(ResizeEdge.Left, -17, 0,
            new Rectangle(original.Left - 17, original.Top, original.Width + 17, original.Height));
        Bounds = original;
        CheckGripDrag(ResizeEdge.Right, MinimumSize.Width - original.Width - 20, 0,
            new Rectangle(original.Left, original.Top, MinimumSize.Width, original.Height));
        Bounds = original;
        File.AppendAllText("smoke-result.txt", "Native edge and corner drag verified at opacity " + Opacity + ".\n");
    }

    private void CheckGripDrag(ResizeEdge edge, int dx, int dy, Rectangle expected)
    {
        Control grip = resizeGrips[edge];
        Point local = new Point(grip.Width / 2, grip.Height / 2);
        Point screen = grip.PointToScreen(local);
        IntPtr target = WindowFromPoint(screen);
        if (target != grip.Handle && target != Handle)
            throw new InvalidOperationException("The native grip did not receive the window hit test for " + edge +
                ". Target=" + target + ", form=" + Handle + ", grip=" + grip.Handle + ", point=" + screen + ".");
        Control owner = target == Handle ? this : grip;
        local = owner.PointToClient(screen);
        SendMessage(target, 0x0201, new IntPtr(1), MouseCoordinates(local));
        if (resizeOwner != owner || !owner.Capture)
            throw new InvalidOperationException("The native grip did not capture the drag.");
        SendMessage(target, 0x0200, new IntPtr(1), MouseCoordinates(new Point(local.X + dx, local.Y + dy)));
        var release = owner.PointToClient(new Point(screen.X + dx, screen.Y + dy));
        SendMessage(target, 0x0202, IntPtr.Zero, MouseCoordinates(release));
        if (Bounds != expected || resizeOwner != null || owner.Capture)
            throw new InvalidOperationException("The native drag did not resize correctly for " + edge + ". Bounds: " + Bounds);
    }

    private async Task CheckPdfHighlight(CoreWebView2 core)
    {
        string path = Path.GetFullPath("original-highlight-test.pdf");
        File.Copy(Path.Combine(appFolder, "sample.pdf"), path, true);
        long originalLength = new FileInfo(path).Length;
        await core.ExecuteScriptAsync("document.querySelector('#paper h1')?.replaceChildren('Opening test file…')");
        SendPdfFile(path);
        for (int i = 0; i < 48; i++)
        {
            string ready = await core.ExecuteScriptAsync(
                "document.querySelector('#viewport').getAttribute('aria-busy')==='false' && " +
                "document.querySelector('#paper h1')?.textContent.startsWith('Compact Reading')");
            if (ready == "true") break;
            if (i == 47) throw new InvalidOperationException("The original file did not open through its handle.");
            await Task.Delay(150);
        }
        await core.ExecuteScriptAsync(@"(() => {
            const title = document.querySelector('#paper h1');
            const node = title.firstChild;
            const range = new Range();
            range.setStart(node, 8);
            range.setEnd(node, 15);
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            title.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 140 }));
            document.querySelector('#highlight').click();
        })()");
        for (int i = 0; i < 45; i++)
        {
            string status = await core.ExecuteScriptAsync("document.querySelector('#reader-status').textContent");
            if (!status.Contains("正在把高光保存到 PDF"))
            {
                File.AppendAllText("smoke-result.txt", "PDF save status=" + status + "\n");
                if (!status.Contains("已保存到原 PDF")) throw new InvalidOperationException("PDF save failed: " + status);
                break;
            }
            if (i == 44) throw new InvalidOperationException("PDF save timed out.");
            await Task.Delay(180);
        }
        byte[] saved = File.ReadAllBytes(path);
        string content = System.Text.Encoding.ASCII.GetString(saved);
        if (saved.Length <= originalLength || !content.Contains("/Subtype /Highlight") || !content.Contains("/QuadPoints"))
            throw new InvalidOperationException("The on-disk PDF has no standard highlight.");
        string highlighted = await core.ExecuteScriptAsync("document.querySelector('#paper mark')?.textContent");
        if (highlighted != "\"Reading\"") throw new InvalidOperationException("The reflowed selection was inaccurate: " + highlighted);
        File.AppendAllText("smoke-result.txt", "Standard highlight written to the original path. Reflow: " + highlighted + "\n");
    }

    private async Task CheckArrowKeys(CoreWebView2 core)
    {
        foreach (Keys key in new[] { Keys.Right, Keys.Left })
        {
            var caption = captionButtons[0];
            caption.Focus();
            var message = Message.Create(caption.Handle, 0x0100, new IntPtr((int)key), IntPtr.Zero);
            if (!caption.PreProcessMessage(ref message))
                throw new InvalidOperationException("The native arrow key was not handled.");
            string title = key == Keys.Right ? "Reading Order Across Two Columns" : "Compact Reading";
            for (int attempt = 0; attempt < 35; attempt++)
            {
                string content = await core.ExecuteScriptAsync("document.querySelector('#paper').textContent");
                if (content.Contains(title)) break;
                if (attempt == 34) throw new InvalidOperationException("The native arrow key did not turn the page.");
                await Task.Delay(150);
            }
        }
        File.AppendAllText("smoke-result.txt", "Unmodified arrow keys turn pages with native caption focus.\n");
    }

    private async Task CheckAzureTranslation(CoreWebView2 core)
    {
        await core.ExecuteScriptAsync(@"(() => {
            document.querySelector('#open-paper-translation').click();
            const provider = document.querySelector('#translation-provider');
            provider.value = 'azure';
            provider.dispatchEvent(new Event('change'));
            const key = document.querySelector('#azure-api-key');
            key.value = 'paper-window-fixture-key';
            key.dispatchEvent(new Event('input'));
            document.querySelector('#azure-region').value = 'East US';
            document.querySelector('#apply-azure').click();
            document.querySelector('#close-paper-translation').click();
            const title = document.querySelector('#paper h1');
            const range = new Range();
            range.setStart(title.firstChild, 0);
            range.setEnd(title.firstChild, 7);
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            title.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 140 }));
            document.querySelector('#translate').click();
        })()");
        for (int i = 0; i < 35; i++)
        {
            string translated = await core.ExecuteScriptAsync("document.querySelector('#translation-text').textContent");
            if (!translated.Contains("正在翻译"))
            {
                if (translated != "\"紧凑\"")
                    throw new InvalidOperationException("The native Azure bridge did not deliver the fixture translation.");
                break;
            }
            if (i == 34) throw new InvalidOperationException("The native Azure bridge timed out.");
            await Task.Delay(150);
        }
        string credentialCleared = await core.ExecuteScriptAsync(
            "document.querySelector('#azure-api-key').value==='' && document.querySelector('#translation-source').textContent.includes('Azure')");
        if (credentialCleared != "true") throw new InvalidOperationException("Azure was not selected or its Key remained in the input.");
        try
        {
            await azure.Translate("quota", "paper-window-fixture-key", "", System.Threading.CancellationToken.None);
            throw new InvalidOperationException("Azure quota errors were not returned.");
        }
        catch (AzureTranslationException error)
        {
            if (error.Code != "quota") throw;
        }
        File.AppendAllText("smoke-result.txt", "Azure native bridge verified with a fixture response, including endpoint, headers, POST body, and quota error.\n");
    }

    private sealed class AzureFixtureHandler : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,
            System.Threading.CancellationToken cancellationToken)
        {
            if (request.Method != HttpMethod.Post ||
                request.RequestUri.AbsoluteUri != "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=en&to=zh-Hans" ||
                request.Content.Headers.ContentType.MediaType != "application/json")
                throw new InvalidOperationException("Unexpected Azure request format.");
            System.Collections.Generic.IEnumerable<string> keys;
            if (!request.Headers.TryGetValues("Ocp-Apim-Subscription-Key", out keys) ||
                String.Join("", keys) != "paper-window-fixture-key")
                throw new InvalidOperationException("The fixture subscription header is missing.");
            string content = await request.Content.ReadAsStringAsync();
            System.Collections.Generic.IEnumerable<string> regions;
            bool hasRegion = request.Headers.TryGetValues("Ocp-Apim-Subscription-Region", out regions);
            if (content == "[{\"Text\":\"quota\"}]" && !hasRegion)
                return new HttpResponseMessage(System.Net.HttpStatusCode.Forbidden) {
                    Content = new StringContent("{\"error\":{\"code\":403001}}")
                };
            if (content != "[{\"Text\":\"Compact\"}]" || !hasRegion || String.Join("", regions) != "eastus")
                throw new InvalidOperationException("The fixture text or region was unexpected.");
            return new HttpResponseMessage(System.Net.HttpStatusCode.OK) {
                Content = new StringContent("[{\"translations\":[{\"text\":\"紧凑\",\"to\":\"zh-Hans\"}]}]",
                    System.Text.Encoding.UTF8, "application/json")
            };
        }
    }
#endif
}
