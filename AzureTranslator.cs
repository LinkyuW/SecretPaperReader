using System;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class AzureTranslationException : Exception
{
    public string Code { get; private set; }

    public AzureTranslationException(string code, string message) : base(message)
    {
        Code = code;
    }
}

internal sealed class AzureTranslator
{
    private static readonly Uri Endpoint = new Uri(
        "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=en&to=zh-Hans");
    private readonly HttpClient http;

    public AzureTranslator()
        : this(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
    }

    internal AzureTranslator(HttpMessageHandler handler)
    {
        http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(25) };
    }

    public async Task<string> Translate(string text, string key, string region, CancellationToken cancellation)
    {
        if (String.IsNullOrWhiteSpace(text) || text.Length > 16000)
            throw new AzureTranslationException("input", "Azure 翻译需要长度适中的英文文本。");
        if (String.IsNullOrEmpty(key) || !Regex.IsMatch(key, @"\A[!-~]{1,256}\z"))
            throw new AzureTranslationException("credentials", "请输入 Azure 门户里的 Translator API Key。");
        if (region == null || !Regex.IsMatch(region, @"\A(?:[a-z][a-z0-9]{0,31})?\z"))
            throw new AzureTranslationException("credentials", "请填写 Azure 资源区域，如 eastus。");

        var json = new JavaScriptSerializer();
        using (var request = new HttpRequestMessage(HttpMethod.Post, Endpoint))
        {
            request.Headers.Add("Ocp-Apim-Subscription-Key", key);
            if (region.Length > 0) request.Headers.Add("Ocp-Apim-Subscription-Region", region);
            request.Content = new StringContent(json.Serialize(new[] { new { Text = text } }), Encoding.UTF8, "application/json");
            using (HttpResponseMessage response = await http.SendAsync(request, cancellation).ConfigureAwait(false))
            {
                string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                if (!response.IsSuccessStatusCode)
                    throw ResponseError(response.StatusCode, body, json);
                AzureResult[] result;
                try { result = json.Deserialize<AzureResult[]>(body); }
                catch (ArgumentException) { result = null; }
                catch (InvalidOperationException) { result = null; }
                string value = result != null && result.Length == 1 && result[0] != null &&
                    result[0].translations != null && result[0].translations.Length > 0 && result[0].translations[0] != null
                    ? result[0].translations[0].text : null;
                if (String.IsNullOrWhiteSpace(value))
                    throw new AzureTranslationException("service", "Azure 返回了空译文，请稍后重试。");
                return value.Trim();
            }
        }
    }

    private static AzureTranslationException ResponseError(HttpStatusCode status, string body, JavaScriptSerializer json)
    {
        if ((int)status == 429)
            return new AzureTranslationException("quota", "Azure 翻译额度或请求速率已达限制，请稍后继续。");
        if (status == HttpStatusCode.Unauthorized || status == HttpStatusCode.Forbidden)
        {
            try
            {
                var result = json.Deserialize<AzureErrorResult>(body);
                if (result != null && result.error != null && result.error.code == 403001)
                    return new AzureTranslationException("quota", "Azure 翻译月额度已用完，请等额度恢复。");
            }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            return new AzureTranslationException("credentials", "Azure 鉴权失败，请检查 API Key、资源区域和资源状态。");
        }
        if (status == HttpStatusCode.BadRequest)
            return new AzureTranslationException("input", "Azure 拒绝了这次翻译请求，请核对资源区域后重试。");
        return new AzureTranslationException("service", "Azure 暂时无法提供翻译，请稍后重试。");
    }

    private sealed class AzureResult
    {
        public AzureText[] translations { get; set; }
    }

    private sealed class AzureText
    {
        public string text { get; set; }
    }

    private sealed class AzureErrorResult
    {
        public AzureError error { get; set; }
    }

    private sealed class AzureError
    {
        public int code { get; set; }
    }
}
