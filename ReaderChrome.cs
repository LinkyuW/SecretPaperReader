using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class ReaderWindow
{
    private const int WmNcCalcSize = 0x0083;
    private const int WmNcHitTest = 0x0084;
    private const int WmSetCursor = 0x0020;
    private const int WmGetMinMaxInfo = 0x0024;
    private const int HtClient = 1;
    private const int HtCaption = 2;
    private const int GripSize = 8;
    private const int CaptionHeight = 25;
    private static readonly Color DefaultWindowColor = Color.FromArgb(244, 245, 241);
    private Button[] captionButtons;
    private readonly Dictionary<ResizeEdge, Control> resizeGrips = new Dictionary<ResizeEdge, Control>();
    private Control resizeOwner;
    private ResizeEdge activeResizeEdge;
    private Point resizeStart;
    private Rectangle resizeBounds;

    [Flags]
    private enum ResizeEdge { None = 0, Left = 1, Right = 2, Top = 4, Bottom = 8 }

    protected override CreateParams CreateParams
    {
        get
        {
            const int minimizeBox = 0x00020000;
            const int maximizeBox = 0x00010000, systemMenu = 0x00080000;
            var parameters = base.CreateParams;
            parameters.Style |= minimizeBox | maximizeBox | systemMenu;
            return parameters;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        const int renderPolicy = 2, cornerPreference = 33, borderColor = 34;
        int disabled = 1, square = 1;
        int noBorder = unchecked((int)0xfffffffe);
        DwmSetWindowAttribute(Handle, renderPolicy, ref disabled, sizeof(int));
        DwmSetWindowAttribute(Handle, cornerPreference, ref square, sizeof(int));
        DwmSetWindowAttribute(Handle, borderColor, ref noBorder, sizeof(int));
        SetExitShortcut(exitModifiers, exitKey);
    }

    private void InitializeChrome()
    {
        captionButtons = new[] {
            CreateCaptionButton("最小化", () => WindowState = FormWindowState.Minimized),
            CreateCaptionButton("最大化或还原", ToggleMaximized),
            CreateCaptionButton("关闭", Close)
        };
        foreach (Button button in captionButtons)
        {
            Controls.Add(button);
            button.BringToFront();
        }
        AddResizeGrip(ResizeEdge.Left, Cursors.SizeWE);
        AddResizeGrip(ResizeEdge.Right, Cursors.SizeWE);
        AddResizeGrip(ResizeEdge.Top, Cursors.SizeNS);
        AddResizeGrip(ResizeEdge.Bottom, Cursors.SizeNS);
        AddResizeGrip(ResizeEdge.Top | ResizeEdge.Left, Cursors.SizeNWSE);
        AddResizeGrip(ResizeEdge.Top | ResizeEdge.Right, Cursors.SizeNESW);
        AddResizeGrip(ResizeEdge.Bottom | ResizeEdge.Left, Cursors.SizeNESW);
        AddResizeGrip(ResizeEdge.Bottom | ResizeEdge.Right, Cursors.SizeNWSE);
        SetWindowColor(DefaultWindowColor);
        LayoutChrome();
    }

    private void AddResizeGrip(ResizeEdge edge, Cursor cursor)
    {
        var grip = new Panel { Cursor = cursor, TabStop = false };
        grip.MouseDown += (sender, args) => StartResize(grip, edge, args);
        grip.MouseMove += (sender, args) => ContinueResize(grip, args.Location);
        grip.MouseUp += (sender, args) => EndResize(grip, args.Button);
        grip.MouseCaptureChanged += (sender, args) => ResizeCaptureChanged(grip);
        resizeGrips.Add(edge, grip);
        Controls.Add(grip);
        grip.BringToFront();
    }

    private static Button CreateCaptionButton(string name, Action action)
    {
        var button = new Button {
            AccessibleName = name, FlatStyle = FlatStyle.Flat, UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.Click += (sender, e) => action();
        return button;
    }

    private void ToggleMaximized()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    private void SetWindowColor(Color color)
    {
        if (color == BackColor && captionButtons[0].BackColor == color) return;
        BackColor = color;
        browser.DefaultBackgroundColor = color;
        Color hover = BlendButton(color, .08);
        Color pressed = BlendButton(color, .15);
        foreach (Button button in captionButtons)
        {
            button.BackColor = color;
            button.FlatAppearance.MouseOverBackColor = hover;
            button.FlatAppearance.MouseDownBackColor = pressed;
        }
    }

    private static Color BlendButton(Color color, double amount)
    {
        int target = color.GetBrightness() < .12 ? 255 : 0;
        return Color.FromArgb(
            (int)Math.Round(color.R + (target - color.R) * amount),
            (int)Math.Round(color.G + (target - color.G) * amount),
            (int)Math.Round(color.B + (target - color.B) * amount));
    }

    private int ScaleChrome(int pixels)
    {
        return (int)Math.Round(pixels * DeviceDpi / 96.0);
    }

    private void LayoutChrome()
    {
        if (captionButtons == null) return;
        int edge = WindowState == FormWindowState.Normal ? ScaleChrome(GripSize) : 0;
        int height = ScaleChrome(CaptionHeight);
        int buttonWidth = ScaleChrome(43);
        var padding = new Padding(edge, edge + height, edge, edge);
        if (Padding != padding) Padding = padding;
        for (int i = 0; i < captionButtons.Length; i++)
            captionButtons[i].SetBounds(ClientSize.Width - edge - (captionButtons.Length - i) * buttonWidth,
                edge, buttonWidth, height);
        foreach (KeyValuePair<ResizeEdge, Control> grip in resizeGrips)
        {
            bool left = (grip.Key & ResizeEdge.Left) != 0, right = (grip.Key & ResizeEdge.Right) != 0;
            bool top = (grip.Key & ResizeEdge.Top) != 0, bottom = (grip.Key & ResizeEdge.Bottom) != 0;
            int x = left ? 0 : right ? ClientSize.Width - edge : edge;
            int y = top ? 0 : bottom ? ClientSize.Height - edge : edge;
            int width = left || right ? edge : Math.Max(0, ClientSize.Width - 2 * edge);
            int heightOfGrip = top || bottom ? edge : Math.Max(0, ClientSize.Height - 2 * edge);
            grip.Value.SetBounds(x, y, width, heightOfGrip);
            grip.Value.Visible = edge > 0;
        }
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        LayoutChrome();
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        LayoutChrome();
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == WmHotKey && exitHotKeyId != 0 && message.WParam.ToInt32() == exitHotKeyId)
        {
            Close();
            message.Result = IntPtr.Zero;
            return;
        }
        if (message.Msg == WmNcCalcSize)
        {
            message.Result = IntPtr.Zero;
            return;
        }
        if (message.Msg == WmSetCursor && message.WParam == message.HWnd)
        {
            Control grip;
            if (resizeGrips.TryGetValue(ResizeEdgeAt(PointToClient(Cursor.Position)), out grip))
            {
                Cursor.Current = grip.Cursor;
                message.Result = new IntPtr(1);
                return;
            }
        }
        base.WndProc(ref message);
        if (message.Msg == WmNcHitTest && message.Result.ToInt32() == HtClient)
        {
            long coordinates = message.LParam.ToInt64();
            var screen = new Point((short)(coordinates & 0xffff), (short)((coordinates >> 16) & 0xffff));
            message.Result = new IntPtr(HitTestChrome(PointToClient(screen)));
        }
        if (message.Msg == WmGetMinMaxInfo)
        {
            // Keep a maximized window inside the current monitor's work area.
            Screen screen = Screen.FromHandle(message.HWnd);
            var info = (MinMaxInfo)Marshal.PtrToStructure(message.LParam, typeof(MinMaxInfo));
            info.MaxPosition = new Point(screen.WorkingArea.X - screen.Bounds.X, screen.WorkingArea.Y - screen.Bounds.Y);
            info.MaxSize = screen.WorkingArea.Size;
            Marshal.StructureToPtr(info, message.LParam, false);
        }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        StartResize(this, ResizeEdgeAt(e.Location), e);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        ContinueResize(this, e.Location);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        EndResize(this, e.Button);
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        base.OnMouseCaptureChanged(e);
        ResizeCaptureChanged(this);
    }

    private ResizeEdge ResizeEdgeAt(Point point)
    {
        if (WindowState != FormWindowState.Normal || !ClientRectangle.Contains(point)) return ResizeEdge.None;
        int inset = Padding.Left;
        var horizontal = point.X < inset ? ResizeEdge.Left :
            point.X >= ClientSize.Width - inset ? ResizeEdge.Right : ResizeEdge.None;
        var vertical = point.Y < inset ? ResizeEdge.Top :
            point.Y >= ClientSize.Height - inset ? ResizeEdge.Bottom : ResizeEdge.None;
        return horizontal | vertical;
    }

    private void StartResize(Control owner, ResizeEdge edge, MouseEventArgs args)
    {
        if (edge == ResizeEdge.None || args.Button != MouseButtons.Left || WindowState != FormWindowState.Normal) return;
        resizeStart = owner.PointToScreen(args.Location);
        resizeBounds = Bounds;
        activeResizeEdge = edge;
        resizeOwner = owner;
        owner.Capture = true;
    }

    private void ContinueResize(Control owner, Point location)
    {
        if (resizeOwner != owner || !owner.Capture) return;
        Point pointer = owner.PointToScreen(location);
        ApplyResize(activeResizeEdge, pointer.X - resizeStart.X, pointer.Y - resizeStart.Y);
    }

    private void EndResize(Control owner, MouseButtons button)
    {
        if (resizeOwner == owner && button == MouseButtons.Left) owner.Capture = false;
    }

    private void ResizeCaptureChanged(Control owner)
    {
        if (resizeOwner == owner && !owner.Capture) resizeOwner = null;
    }

    private void ApplyResize(ResizeEdge edge, int dx, int dy)
    {
        int left = resizeBounds.Left, right = resizeBounds.Right;
        int top = resizeBounds.Top, bottom = resizeBounds.Bottom;
        if ((edge & ResizeEdge.Left) != 0)
            left = Math.Min(right - MinimumSize.Width, left + dx);
        if ((edge & ResizeEdge.Right) != 0)
            right = Math.Max(left + MinimumSize.Width, right + dx);
        if ((edge & ResizeEdge.Top) != 0)
            top = Math.Min(bottom - MinimumSize.Height, top + dy);
        if ((edge & ResizeEdge.Bottom) != 0)
            bottom = Math.Max(top + MinimumSize.Height, bottom + dy);
        Bounds = Rectangle.FromLTRB(left, top, right, bottom);
    }

    private int HitTestChrome(Point position)
    {
        if (position.Y >= Padding.Top || captionButtons == null) return HtClient;
        if (position.Y < Padding.Left || position.X < Padding.Left ||
            position.X >= ClientSize.Width - Padding.Right) return HtClient;
        foreach (Button button in captionButtons)
            if (button.Bounds.Contains(position)) return HtClient;
        return HtCaption;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo
    {
        public Point Reserved;
        public Size MaxSize;
        public Point MaxPosition;
        public Size MinTrackSize;
        public Size MaxTrackSize;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
}
