import { TranslationError, translateChunk, translationChunks } from "./translation.mjs";

const providerKey = "paperWindowTranslationProvider";
const providerNames = { mymemory: "MyMemory", azure: "Azure AI Translator" };
const byId = id => document.getElementById(id);

function azureClient(host) {
  const pending = new Map();

  host?.addEventListener("message", ({ data }) => {
    if (data?.type !== "azure-result") return;
    const request = pending.get(data.id);
    if (!request) return;
    request.finish();
    if (typeof data.text === "string" && data.text.trim()) request.resolve(data.text);
    else request.reject(new TranslationError(data.code || "service", data.error || "Azure 未返回有效译文。"));
  });

  return function requestAzure(text, credentials, signal) {
    signal.throwIfAborted();
    if (!host) throw new TranslationError("service", "请在 Windows 小窗中使用 Azure 翻译。");
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      function finish() {
        pending.delete(id);
        signal.removeEventListener("abort", abort);
      }
      function abort() {
        finish();
        try { host.postMessage({ type: "azure-cancel", id }); } catch {}
        reject(signal.reason?.name === "TimeoutError"
          ? new TranslationError("network", "连接 Azure 翻译超时，请稍后重试。")
          : signal.reason);
      }
      pending.set(id, { resolve, reject, finish });
      signal.addEventListener("abort", abort, { once: true });
      try {
        host.postMessage({ type: "azure-translate", id, text, key: credentials.key, region: credentials.region });
      } catch {
        finish();
        reject(new TranslationError("service", "暂时无法启动 Azure 翻译。"));
      }
    });
  };
}

export function initializeTranslationService(host) {
  const select = byId("translation-provider");
  const memorySettings = byId("mymemory-settings");
  const email = byId("paper-translation-email");
  const azureSettings = byId("azure-settings");
  const keyInput = byId("azure-api-key");
  const regionInput = byId("azure-region");
  const apply = byId("apply-azure");
  const status = byId("azure-settings-status");
  const requestAzure = azureClient(host);
  let provider = host && localStorage.getItem(providerKey) === "azure" ? "azure" : "mymemory";
  let credentials;
  let locked = false;
  let onChange = () => {};

  select.value = provider;
  select.querySelector('[value="azure"]').disabled = !host;

  function ready() {
    return provider !== "azure" || Boolean(credentials || keyInput.value.trim());
  }

  function render() {
    const isAzure = provider === "azure";
    select.disabled = locked;
    memorySettings.hidden = isAzure;
    email.disabled = locked || isAzure;
    azureSettings.hidden = !isAzure;
    keyInput.disabled = locked || !isAzure;
    regionInput.disabled = locked || !isAzure;
    apply.disabled = locked || !ready();
  }

  function configureAzure() {
    const key = keyInput.value.trim() || credentials?.key;
    const region = regionInput.value.trim().toLowerCase().replace(/[\s-]+/gu, "");
    if (!key || !/^[!-~]{1,256}$/u.test(key))
      throw new TranslationError("credentials", "请在「全文翻译」中输入 Azure 门户里的 Translator API Key。");
    if (region && !/^[a-z][a-z0-9]{0,31}$/u.test(region))
      throw new TranslationError("credentials", "请填写 Azure 资源区域，如 eastus。");
    credentials = { key, region: region === "global" ? "" : region };
    keyInput.value = "";
    keyInput.placeholder = "已设置（仅本次运行）";
    status.textContent = "已应用 Azure Key";
    render();
    return credentials;
  }

  select.addEventListener("change", () => {
    provider = select.value === "azure" && host ? "azure" : "mymemory";
    localStorage.setItem(providerKey, provider);
    render();
    onChange();
  });
  keyInput.addEventListener("input", () => {
    status.textContent = "";
    render();
    onChange();
  });
  regionInput.addEventListener("input", () => { status.textContent = ""; });
  apply.addEventListener("click", () => {
    try { configureAzure(); }
    catch (error) { status.textContent = error.message; }
    onChange();
  });
  render();

  return {
    get name() { return providerNames[provider]; },
    get ready() { return ready(); },
    onChange(listener) { onChange = listener; },
    setLocked(value) { locked = value; render(); },
    connection() {
      if (provider === "azure") {
        const current = configureAzure();
        return {
          timeout: 30000,
          chunks: text => translationChunks(text, 16000),
          translate: (text, signal) => requestAzure(text, current, signal)
        };
      }
      const address = email.value.trim();
      if (!email.validity.valid)
        throw new TranslationError("input", "请在「全文翻译」中填写有效邮箱，或留空继续。");
      return {
        timeout: 20000,
        chunks: translationChunks,
        translate: (text, signal) => translateChunk(text, signal, address)
      };
    }
  };
}
