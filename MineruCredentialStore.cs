using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

internal sealed class MineruCredentialStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("PaperWindow.MineruToken.v1");
    private readonly string path;

    internal MineruCredentialStore(string root)
    {
        path = Path.Combine(root, "mineru-token.bin");
    }

    internal bool Exists { get { return File.Exists(path); } }

    internal string Read()
    {
        byte[] encrypted;
        try
        {
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
            using (var reader = new BinaryReader(file))
            {
                if (file.Length <= 0 || file.Length > 65536) throw new InvalidDataException("Invalid stored credential size.");
                encrypted = reader.ReadBytes((int)file.Length);
            }
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }

        byte[] plain = ProtectedData.Unprotect(encrypted, Entropy, DataProtectionScope.CurrentUser);
        try
        {
            string token = Encoding.UTF8.GetString(plain);
            if (!MineruParser.IsValidToken(token)) throw new InvalidDataException("Invalid stored credential.");
            return token;
        }
        finally { Array.Clear(plain, 0, plain.Length); }
    }

    internal void Save(string token)
    {
        if (!MineruParser.IsValidToken(token)) throw new MineruException("请输入有效的 MinerU API Token。");
        byte[] plain = Encoding.UTF8.GetBytes(token);
        byte[] encrypted;
        try { encrypted = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser); }
        finally { Array.Clear(plain, 0, plain.Length); }

        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string pending = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        const uint replaceExisting = 1, writeThrough = 8;
        try
        {
            File.WriteAllBytes(pending, encrypted);
            if (!MoveFileEx(pending, path, replaceExisting | writeThrough))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        finally { File.Delete(pending); }
    }

    internal void Clear() { File.Delete(path); }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool MoveFileEx(string existing, string destination, uint options);
}
