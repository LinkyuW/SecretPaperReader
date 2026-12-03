using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class MineruException : Exception
{
    public MineruException(string message) : base(message) { }
}

internal sealed class MineruParser
{
    private const string Api = "https://mineru.net/api/v4/";
    private const int MaxPdfBytes = 200 * 1000 * 1000;
    private const int MaxLayoutBytes = 32 * 1024 * 1024;
    private readonly HttpClient http;
    private readonly TimeSpan pollInterval;

    public MineruParser() : this(new HttpClientHandler {
        AllowAutoRedirect = false, UseCookies = false,
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
    }, TimeSpan.FromSeconds(3)) { }

    internal MineruParser(HttpMessageHandler handler, TimeSpan pollInterval)
    {
        http = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        this.pollInterval = pollInterval;
    }

    internal static bool IsValidToken(string token)
    {
        return token != null && Regex.IsMatch(token, @"\A[!-~]{1,4096}\z");
    }

    public async Task<string> Parse(string path, string digest, string token, IProgress<string> progress,
        CancellationToken cancellation, string model = "pipeline")
    {
        if (model != "pipeline" && model != "vlm")
            throw new MineruException("请选择 Pipeline 或 VLM 解析方式。");
        if (!IsValidToken(token))
            throw new MineruException("请输入有效的 MinerU API Token。");
        if (digest == null || !Regex.IsMatch(digest, @"\A[a-f0-9]{64}\z"))
            throw new MineruException("请重新打开 PDF 后再解析。");

        string batchId;
        using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 81920, true))
        {
            if (file.Length == 0 || file.Length > MaxPdfBytes)
                throw new MineruException("MinerU 单个 PDF 的大小上限为 200 MB。");
            if (!String.Equals(await FileDigest(file, cancellation).ConfigureAwait(false), digest, StringComparison.Ordinal))
                throw new MineruException("磁盘上的 PDF 已变更，请重新打开后再解析。");

            var input = new { files = new[] { new { name = "paper.pdf" } }, model_version = model,
                enable_formula = true, enable_table = true };
            var ticket = await ApiRequest<UploadTicket>(HttpMethod.Post, "file-urls/batch", token, input, cancellation)
                .ConfigureAwait(false);
            batchId = ticket.batch_id;
            if (batchId == null || !Regex.IsMatch(batchId, @"\A[a-zA-Z0-9_-]{1,128}\z") || ticket.file_urls == null ||
                ticket.file_urls.Length != 1)
                throw new MineruException("MinerU 未返回有效的上传任务。");

            progress.Report("正在上传当前 PDF…");
            file.Position = 0;
            using (var upload = new HttpRequestMessage(HttpMethod.Put, StorageUrl(ticket.file_urls[0])))
            {
                upload.Content = new StreamContent(file);
                using (var response = await http.SendAsync(upload, HttpCompletionOption.ResponseHeadersRead, cancellation)
                    .ConfigureAwait(false))
                    if (!response.IsSuccessStatusCode) throw new MineruException("PDF 上传失败，请稍后重试。");
            }
        }

        progress.Report("已上传，等待 MinerU 解析…");
        while (true)
        {
            await Task.Delay(pollInterval, cancellation).ConfigureAwait(false);
            var batch = await ApiRequest<BatchResult>(HttpMethod.Get, "extract-results/batch/" + batchId, token, null, cancellation)
                .ConfigureAwait(false);
            var item = batch.extract_result == null ? null : batch.extract_result.FirstOrDefault();
            if (item == null) continue;
            if (item.state == "failed") throw new MineruException("MinerU 未能解析此 PDF，请检查文件后重试。");
            if (item.state == "done")
            {
                progress.Report("正在读取 MinerU 解析结果…");
                return await DownloadLayout(StorageUrl(item.full_zip_url), cancellation).ConfigureAwait(false);
            }
            if (item.state == "running") progress.Report("MinerU 正在识别正文、公式和插图…");
        }
    }

    private async Task<T> ApiRequest<T>(HttpMethod method, string endpoint, string token, object input,
        CancellationToken cancellation) where T : class
    {
        var json = new JavaScriptSerializer();
        using (var request = new HttpRequestMessage(method, Api + endpoint))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            if (input != null) request.Content = new StringContent(json.Serialize(input), Encoding.UTF8, "application/json");
            using (var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation)
                .ConfigureAwait(false))
            {
                if (response.StatusCode == HttpStatusCode.Unauthorized || response.StatusCode == HttpStatusCode.Forbidden)
                    throw new MineruException("MinerU 鉴权失败。请检查 Token 是否正确或已过期。");
                if ((int)response.StatusCode == 429)
                    throw new MineruException("MinerU 请求已达限制，请稍后再试。");
                using (var body = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                using (var memory = new MemoryStream())
                {
                    await CopyLimited(body, memory, 1024 * 1024, cancellation).ConfigureAwait(false);
                    ApiResponse<T> value;
                    try { value = json.Deserialize<ApiResponse<T>>(Encoding.UTF8.GetString(memory.ToArray())); }
                    catch (ArgumentException) { value = null; }
                    catch (InvalidOperationException) { value = null; }
                    string code = value == null ? null : Convert.ToString(value.code);
                    if (response.IsSuccessStatusCode && code == "0" && value.data != null) return value.data;
                    switch (code)
                    {
                        case "A0202": case "A0211":
                            throw new MineruException("MinerU Token 无效或已过期。");
                        case "-60005": case "-60006":
                            throw new MineruException("MinerU 每个 PDF 最多支持 200 MB、200 页。");
                        case "-60009":
                            throw new MineruException("MinerU 的任务队列已满，请稍后重试。");
                        default:
                            throw new MineruException("MinerU 暂时无法处理请求，请稍后重试。");
                    }
                }
            }
        }
    }

    private async Task<string> DownloadLayout(Uri uri, CancellationToken cancellation)
    {
        using (var response = await http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, cancellation).ConfigureAwait(false))
        {
            if (!response.IsSuccessStatusCode) throw new MineruException("无法下载 MinerU 解析结果，请稍后重试。");
            string temp = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".mineru.zip");
            using (var archiveFile = new FileStream(temp, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None,
                81920, FileOptions.Asynchronous | FileOptions.DeleteOnClose))
            using (var data = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
            {
                await CopyLimited(data, archiveFile, 512L * 1024 * 1024, cancellation).ConfigureAwait(false);
                archiveFile.Position = 0;
                using (var archive = new ZipArchive(archiveFile, ZipArchiveMode.Read, true))
                {
                    var layout = archive.Entries.FirstOrDefault(entry => entry.Name == "layout.json") ??
                        archive.Entries.FirstOrDefault(entry => entry.Name.EndsWith("_middle.json", StringComparison.Ordinal));
                    if (layout == null || layout.Length > MaxLayoutBytes)
                        throw new MineruException("MinerU 未返回可读取的论文版面数据。");
                    using (var memory = new MemoryStream())
                    {
                        using (var content = layout.Open())
                            await CopyLimited(content, memory, MaxLayoutBytes, cancellation).ConfigureAwait(false);
                        return Encoding.UTF8.GetString(memory.ToArray()).TrimStart('\uFEFF');
                    }
                }
            }
        }
    }

    private static Uri StorageUrl(string url)
    {
        Uri uri;
        if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || uri.Scheme != Uri.UriSchemeHttps ||
            !uri.IsDefaultPort || uri.UserInfo.Length != 0 ||
            !(uri.Host == "cdn-mineru.openxlab.org.cn" || uri.Host == "oss-mineru.openxlab.org.cn" ||
              uri.Host == "mineru.oss-cn-shanghai.aliyuncs.com" || uri.Host.EndsWith(".mineru.net", StringComparison.Ordinal)))
            throw new MineruException("MinerU 未返回受支持的文件地址。");
        return uri;
    }

    private static async Task<string> FileDigest(Stream source, CancellationToken cancellation)
    {
        using (var sha = SHA256.Create())
        {
            byte[] buffer = new byte[81920];
            int count;
            while ((count = await source.ReadAsync(buffer, 0, buffer.Length, cancellation).ConfigureAwait(false)) != 0)
                sha.TransformBlock(buffer, 0, count, buffer, 0);
            sha.TransformFinalBlock(new byte[0], 0, 0);
            return BitConverter.ToString(sha.Hash).Replace("-", "").ToLowerInvariant();
        }
    }

    private static async Task CopyLimited(Stream input, Stream output, long limit, CancellationToken cancellation)
    {
        byte[] buffer = new byte[81920];
        long total = 0;
        int count;
        while ((count = await input.ReadAsync(buffer, 0, buffer.Length, cancellation).ConfigureAwait(false)) != 0)
        {
            total += count;
            if (total > limit) throw new MineruException("MinerU 返回的解析数据过大。");
            await output.WriteAsync(buffer, 0, count, cancellation).ConfigureAwait(false);
        }
    }

    private sealed class ApiResponse<T>
    {
        public object code { get; set; }
        public T data { get; set; }
    }

    private sealed class UploadTicket
    {
        public string batch_id { get; set; }
        public string[] file_urls { get; set; }
    }

    private sealed class BatchResult
    {
        public Result[] extract_result { get; set; }
    }

    private sealed class Result
    {
        public string state { get; set; }
        public string full_zip_url { get; set; }
    }
}
