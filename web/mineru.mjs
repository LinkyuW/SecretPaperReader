const byId = id => document.getElementById(id);

function parsePages(layout, pageCount) {
  const result = JSON.parse(layout);
  if (!Array.isArray(result?.pdf_info)) throw new Error("MinerU 返回的版面格式无法读取。");
  const pages = new Map();
  for (const page of result.pdf_info) {
    const index = page?.page_idx;
    if (Number.isInteger(index) && index >= 0 && index < pageCount &&
        Array.isArray(page.page_size) && page.page_size.length === 2 &&
        page.page_size.every(size => Number.isFinite(size) && size > 0) &&
        Array.isArray(page.para_blocks) && page.para_blocks.length) {
      pages.set(index + 1, { page_size: page.page_size, para_blocks: page.para_blocks });
    }
  }
  if (!pages.size) throw new Error("MinerU 没有识别出可显示的页面。");
  return pages;
}

function layoutCache() {
  const store = "layouts";
  let opening;
  function database() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("paper-window-mineru", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opening;
  }
  return {
    async read(key) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    },
    async save(key, pages) {
      const db = await database();
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(store, "readwrite");
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        const layouts = transaction.objectStore(store);
        if (pages) layouts.put(pages, key);
        else layouts.delete(key);
      });
    }
  };
}

export function initializeMineru(host, { currentFile, applyLayout, notify }) {
  if (!host) return { reset() {}, async restore() { return null; } };
  const settings = byId("mineru-settings");
  const input = byId("mineru-token");
  const save = byId("mineru-save-token");
  const clear = byId("mineru-clear-token");
  const start = byId("mineru-start");
  const stop = byId("mineru-stop");
  const local = byId("mineru-local");
  const status = byId("mineru-status");
  const cache = layoutCache();
  let configured = false;
  let stored = false;
  let tokenRequest;
  let request;
  let pages;
  let usingMineru = false;
  let applying;

  function update() {
    const file = currentFile();
    const switching = Boolean(applying && applying === file);
    const busy = Boolean(request || tokenRequest) || switching;
    const entered = Boolean(input.value.trim());
    start.disabled = !file?.fileId || busy || usingMineru || !pages && !configured && !entered;
    start.textContent = pages ? "使用 MinerU 版式" : "解析当前 PDF";
    input.disabled = busy;
    input.placeholder = configured ? "已保存，留空直接使用" : "";
    save.disabled = busy || !entered;
    clear.disabled = busy || !stored;
    stop.hidden = !request;
    local.hidden = !usingMineru;
    local.disabled = switching;
  }

  function manageToken(action, { token, file } = {}) {
    const id = crypto.randomUUID();
    function fail() {
      if (tokenRequest?.id !== id) return;
      clearTimeout(tokenRequest.timer);
      tokenRequest = null;
      status.textContent = "暂时无法操作已保存的 MinerU Token。";
      update();
    }
    tokenRequest = { id, action, file, timer: setTimeout(fail, 8000) };
    update();
    try { host.postMessage({ type: "mineru-token", id, action, token }); }
    catch { fail(); }
  }

  function saveToken(file) {
    const token = input.value.trim().replace(/^Bearer\s+/iu, "");
    if (!/^[!-~]{1,4096}$/u.test(token)) {
      status.textContent = "请输入 MinerU 账户中的 API Token。";
      return;
    }
    manageToken("save", { token, file });
  }

  function stopWaiting() {
    if (!request) return;
    const { id } = request;
    request = null;
    try { host.postMessage({ type: "mineru-cancel", id }); } catch {}
    status.textContent = "已停止等待 MinerU。";
    update();
  }

  async function use(file, next) {
    applying = file;
    update();
    try {
      if (!await applyLayout(file, next) || file !== currentFile()) return;
      usingMineru = Boolean(next);
      let cached = true;
      try { await cache.save(file.layoutKey, next); }
      catch (error) { console.warn(error); cached = false; }
      if (file !== currentFile()) return;
      status.textContent = next ? "已应用 MinerU 精准解析结果" : "已切回本机解析";
      if (!cached) status.textContent += "，无法更新本地解析缓存。";
      if (next || !cached) notify(status.textContent);
    } catch (error) {
      if (file === currentFile()) {
        status.textContent = "暂时无法切换 PDF 解析结果。";
        notify(status.textContent);
      }
    } finally {
      if (applying === file) applying = null;
      update();
    }
  }

  function startParse(file) {
    const id = crypto.randomUUID();
    request = { id, file };
    status.textContent = "正在申请 MinerU 上传地址…";
    update();
    try {
      host.postMessage({ type: "mineru-parse", id, fileId: file.fileId, digest: file.digest });
    } catch {
      request = null;
      status.textContent = "暂时无法启动 MinerU 解析。";
      update();
    }
  }

  byId("mineru-form").addEventListener("submit", async event => {
    event.preventDefault();
    const file = currentFile();
    if (!file?.fileId || start.disabled) return;
    if (pages) {
      await use(file, pages);
      return;
    }
    if (file.size > 200_000_000 || file.pages > 200) {
      status.textContent = "MinerU 单个 PDF 最多支持 200 MB、200 页。";
      return;
    }
    if (input.value.trim()) saveToken(file);
    else startParse(file);
  });

  host.addEventListener("message", async ({ data }) => {
    if (data?.type === "mineru-token-result") {
      if (data.id !== tokenRequest?.id) return;
      const { action, file, timer } = tokenRequest;
      clearTimeout(timer);
      tokenRequest = null;
      stored = data.stored === true;
      if (data.error) status.textContent = data.error;
      else {
        configured = data.configured === true;
        if (action !== "status") {
          input.value = "";
          status.textContent = action === "save" ? "已加密保存 MinerU Token。" : "已清除 MinerU Token。";
        }
        if (action === "save" && file && file === currentFile()) startParse(file);
      }
      update();
      return;
    }
    if (!request || data?.id !== request.id) return;
    if (data.type === "mineru-progress") status.textContent = data.status;
    if (data.type !== "mineru-result") return;
    const { file } = request;
    request = null;
    if (file !== currentFile()) return;
    if (data.tokenUnavailable) {
      configured = false;
      stored = data.stored === true;
    }
    try {
      if (typeof data.error === "string" && data.error) throw new Error(data.error);
      pages = parsePages(data.layout, file.pages);
      await use(file, pages);
    } catch (error) {
      if (file !== currentFile()) return;
      status.textContent = error instanceof SyntaxError ? "MinerU 返回的版面格式无法读取。" : error.message;
      notify(status.textContent);
    } finally { update(); }
  });
  stop.addEventListener("click", stopWaiting);
  save.addEventListener("click", () => saveToken());
  clear.addEventListener("click", () => manageToken("clear"));
  local.addEventListener("click", () => use(currentFile(), null));
  input.addEventListener("input", update);
  settings.hidden = false;
  manageToken("status");
  return {
    async restore(file) {
      if (!file?.fileId) return null;
      applying = file;
      update();
      try {
        const saved = await cache.read(file.layoutKey);
        if (file !== currentFile() || !(saved instanceof Map) || !saved.size) return null;
        pages = saved;
        usingMineru = true;
        status.textContent = "已恢复本地 MinerU 解析结果";
        return pages;
      } catch (error) {
        console.warn(error);
        return null;
      } finally {
        if (applying === file) applying = null;
        update();
      }
    },
    reset() {
      stopWaiting();
      pages = null;
      usingMineru = false;
      status.textContent = "";
      update();
    }
  };
}
