using System;
using System.Drawing;
using System.Runtime.InteropServices;

internal static class DesktopColor
{
    public static Color ReadPixel(Point position)
    {
        Color? color = ReadFromDeviceContext(IntPtr.Zero, position);
        if (color.HasValue) return color.Value;

        // Some Windows sessions permit reading the visible target window, but not the desktop DC.
        IntPtr window = WindowFromPoint(position);
        NativeRectangle bounds;
        if (window != IntPtr.Zero && GetWindowRect(window, out bounds))
        {
            Point local = new Point(position.X - bounds.Left, position.Y - bounds.Top);
            color = ReadFromDeviceContext(window, local);
            if (color.HasValue) return color.Value;
        }
        throw new InvalidOperationException("The selected pixel is unavailable.");
    }

    private static Color? ReadFromDeviceContext(IntPtr window, Point point)
    {
        IntPtr context = window == IntPtr.Zero ? GetDC(IntPtr.Zero) : GetWindowDC(window);
        if (context == IntPtr.Zero) return null;
        try
        {
            uint pixel = GetPixel(context, point.X, point.Y);
            if (pixel == UInt32.MaxValue) return null;
            return Color.FromArgb((int)(pixel & 255), (int)((pixel >> 8) & 255), (int)((pixel >> 16) & 255));
        }
        finally { ReleaseDC(window, context); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRectangle
    {
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr window, out NativeRectangle bounds);
    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")]
    private static extern IntPtr GetWindowDC(IntPtr window);
    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr window, IntPtr context);
    [DllImport("gdi32.dll")]
    private static extern uint GetPixel(IntPtr context, int x, int y);
}
