using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class ReaderWindow
{
    private const int WmHotKey = 0x0312;
    private const uint NoRepeat = 0x4000;
    private readonly Timer stealthTimer = new Timer { Interval = 50 };
    private bool stealthEnabled;
    private double visibleOpacity = 1;
    private int exitModifiers = 4;
    private int exitKey = 'F';
    private int exitHotKeyId;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnregisterHotKey(IntPtr window, int id);

    private void SetStealthMode(bool enabled)
    {
        stealthEnabled = enabled;
        stealthTimer.Enabled = enabled;
        UpdateStealthVisibility();
    }

    private void SetVisibleOpacity(double opacity)
    {
        visibleOpacity = opacity;
        UpdateStealthVisibility();
    }

    private void UpdateStealthVisibility()
    {
        if (IsDisposed) return;
        if (stealthEnabled && (resizeOwner != null || Control.MouseButtons != MouseButtons.None)) return;
        bool hide = stealthEnabled && Visible && WindowState != FormWindowState.Minimized &&
            !choosingFile && !pickingColor && !Bounds.Contains(Cursor.Position);
        double opacity = hide ? 0 : visibleOpacity;
        if (Math.Abs(Opacity - opacity) > .001) Opacity = opacity;
    }

    private bool SetExitShortcut(int modifiers, int key)
    {
        bool supportedKey = (key >= 'A' && key <= 'Z') || (key >= '0' && key <= '9') ||
            (key >= (int)Keys.F1 && key <= (int)Keys.F12);
        if (!supportedKey || modifiers < 1 || modifiers > 7 || !IsHandleCreated) return false;
        if (exitHotKeyId != 0 && modifiers == exitModifiers && key == exitKey) return true;

        int nextId = exitHotKeyId == 1 ? 2 : 1;
        if (!RegisterHotKey(Handle, nextId, (uint)modifiers | NoRepeat, (uint)key)) return false;
        if (exitHotKeyId != 0) UnregisterHotKey(Handle, exitHotKeyId);
        exitHotKeyId = nextId;
        exitModifiers = modifiers;
        exitKey = key;
        return true;
    }

    private void UpdateExitShortcut(Dictionary<string, object> message)
    {
        object modifiers, key;
        bool available = message.TryGetValue("modifiers", out modifiers) && modifiers is int &&
            message.TryGetValue("key", out key) && key is int && SetExitShortcut((int)modifiers, (int)key);
        if (IsDisposed || browser.CoreWebView2 == null || browser.CoreWebView2.Source != HomePage) return;
        browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {
            type = "exit-shortcut-result", available, registered = exitHotKeyId != 0,
            modifiers = exitModifiers, key = exitKey
        }));
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (exitHotKeyId != 0 && IsHandleCreated) UnregisterHotKey(Handle, exitHotKeyId);
        exitHotKeyId = 0;
        base.OnHandleDestroyed(e);
    }
}
