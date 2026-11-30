using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class Program
{
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr LoadLibrary(string filename);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string name);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [STAThread]
    private static void Main()
    {
        try
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string root = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PaperWindow");
#if SMOKE_TEST
            string testFolder = Environment.GetEnvironmentVariable("PAPER_WINDOW_TEST_DATA");
            if (!String.IsNullOrEmpty(testFolder)) root = testFolder;
#endif
            string package = Unpack(Path.Combine(root, "app"));
            AppDomain.CurrentDomain.AssemblyResolve += (sender, eventArgs) =>
            {
                string name = new AssemblyName(eventArgs.Name).Name;
                if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms")
                    return null;
                return Assembly.LoadFrom(Path.Combine(package, name + ".dll"));
            };
            string loader = Path.Combine(package, "native", RuntimeArchitecture(), "WebView2Loader.dll");
            if (LoadLibrary(loader) == IntPtr.Zero)
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            RunReader(root, package);
        }
        catch (Exception error)
        {
#if SMOKE_TEST
            File.WriteAllText("startup-error.txt", error.ToString());
#else
            MessageBox.Show("论文小窗启动失败。\n\n" + error.Message, "论文小窗",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
#endif
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void RunReader(string root, string package)
    {
        Application.Run(new ReaderWindow(root, package));
    }

    private static string Unpack(string parent)
    {
        Assembly assembly = Assembly.GetExecutingAssembly();
        string destination = Path.Combine(parent, assembly.ManifestModule.ModuleVersionId.ToString("N"));
        if (Directory.Exists(destination)) return destination;

        Directory.CreateDirectory(parent);
        string staging = Path.Combine(parent, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (Stream stream = assembly.GetManifestResourceStream("reader-package.zip"))
            using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                archive.ExtractToDirectory(staging);
            try { Directory.Move(staging, destination); }
            catch (IOException) { if (!Directory.Exists(destination)) throw; }
            return destination;
        }
        finally
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
        }
    }

    private static string RuntimeArchitecture()
    {
        IntPtr module = GetModuleHandle("clr.dll");
        if (module == IntPtr.Zero) throw new InvalidOperationException("无法识别 Windows 运行环境。");
        int header = Marshal.ReadInt32(module, 0x3c);
        int machine = Marshal.ReadInt16(module, header + 4) & 0xffff;
        if (machine == 0xaa64 || machine == 0xa641 || machine == 0xa64e) return "arm64";
        if (machine == 0x8664) return "x64";
        if (machine == 0x014c) return "x86";
        throw new PlatformNotSupportedException("此 Windows 架构暂不支持。");
    }
}
