using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

internal static class CaptureXD {
    private delegate bool ChildCallback(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, ChildCallback callback, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int maxLength);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }

    private static string ProcessName(IntPtr hwnd) {
        uint pid; GetWindowThreadProcessId(hwnd, out pid);
        IntPtr process = OpenProcess(0x1000, false, pid);
        if (process == IntPtr.Zero) return "";
        try {
            StringBuilder name = new StringBuilder(32768); int length = name.Capacity;
            return QueryFullProcessImageName(process, 0, name, ref length) ? Path.GetFileName(name.ToString()) : "";
        } finally { CloseHandle(process); }
    }
    private static bool IsXD(IntPtr hwnd) { return ProcessName(hwnd).Equals("XD.exe", StringComparison.OrdinalIgnoreCase); }
    private static bool IsXDFrame(IntPtr hwnd) {
        if (!ProcessName(hwnd).Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)) return false;
        StringBuilder title = new StringBuilder(2048);
        GetWindowText(hwnd, title, title.Capacity);
        string text = title.ToString().Trim();
        return text.Equals("Adobe XD", StringComparison.OrdinalIgnoreCase) || text.EndsWith("- Adobe XD", StringComparison.OrdinalIgnoreCase);
    }
    private static int Main() {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            SetProcessDPIAware();
            IntPtr window = GetForegroundWindow();
            if (window == IntPtr.Zero) throw new InvalidOperationException("The capture process cannot read an active desktop window. Check that it is running in the interactive desktop session.");
            if (IsIconic(window)) throw new InvalidOperationException("Adobe XD must be open and in the foreground.");
            bool found = IsXD(window) || IsXDFrame(window);
            if (!found) {
                ChildCallback callback = delegate(IntPtr child, IntPtr unused) {
                    if (IsXD(child)) { found = true; return false; }
                    return true;
                };
                EnumChildWindows(window, callback, IntPtr.Zero);
                GC.KeepAlive(callback);
            }
            if (!found) throw new InvalidOperationException("Adobe XD is not the foreground window. Bring XD to the front and retry.");
            Rect rect;
            if (DwmGetWindowAttribute(window, 9, out rect, Marshal.SizeOf(typeof(Rect))) != 0 && !GetWindowRect(window, out rect)) throw new InvalidOperationException("Could not read Adobe XD window bounds.");
            int width = rect.Right - rect.Left, height = rect.Bottom - rect.Top;
            Rectangle screen = SystemInformation.VirtualScreen;
            if (width <= 0 || height <= 0 || width > 8192 || height > 8192 || rect.Left < screen.Left || rect.Top < screen.Top || rect.Right > screen.Right || rect.Bottom > screen.Bottom)
                throw new InvalidOperationException("Adobe XD window must be fully visible on the desktop.");
            using (Bitmap bitmap = new Bitmap(width, height))
            using (Graphics graphics = Graphics.FromImage(bitmap))
            using (MemoryStream stream = new MemoryStream()) {
                graphics.CopyFromScreen(rect.Left, rect.Top, 0, 0, new Size(width, height));
                bitmap.Save(stream, ImageFormat.Png);
                Console.Write("{\"width\":" + width + ",\"height\":" + height + ",\"image\":\"" + Convert.ToBase64String(stream.ToArray()) + "\"}");
            }
            return 0;
        } catch (Exception ex) { Console.Error.Write(ex.Message); return 1; }
    }
}



