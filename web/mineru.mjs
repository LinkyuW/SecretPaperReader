const byId = id => document.getElementById(id);
const modelPreference = "paperWindowMineruModel";
const isModel = model => model === "pipeline" || model === "vlm";
const modelLabel = model => model === "vlm" ? "VLM" : "Pipeline";
const preferredModel = () => localStorage.getItem(modelPreference) === "vlm" ? "vlm" : "pipeline";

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

function isCrossPageLine(line) {
  const spans = line?.spans;
  return Array.isArray(spans) && spans.length > 0 && spans.every(span => span?.cross_page === true);
}

function containsLine(box, line) {
  const bounds = line?.bbox;
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) ||
      !Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)) return false;
  const [left, top, right, bottom] = bounds;
  return left >= box[0] - 2 && top >= box[1] - 2 && right <= box[2] + 2 && bottom <= box[3] + 2;
}

export function restoreMineruPageBreaks(pages) {
  if (!pages) return pages;
  const result = new Map(pages);
  for (const number of pages.keys()) {
    const page = result.get(number), nextPage = result.get(number + 1);
    if (!nextPage) continue;
    const currentBlocks = [...page.para_blocks], nextBlocks = [...nextPage.para_blocks];
    let moved = false;
    for (const [index, block] of currentBlocks.entries()) {
      if (block?.type !== "text" || !Array.isArray(block.lines)) continue;
      const first = block.lines.findIndex(isCrossPageLine);
      if (first <= 0) continue;
      const carried = block.lines.slice(first);
      if (!carried.every(isCrossPageLine)) continue;
      // MinerU leaves the original block empty after copying its lines to the previous page.
      const destinations = nextBlocks.flatMap((candidate, index) =>
        candidate?.type === "text" && candidate.lines_deleted === true && !candidate.lines?.length &&
          carried.every(line => containsLine(candidate.bbox, line)) ? [index] : []);
      if (destinations.length !== 1) continue;
      const target = destinations[0];
      const restored = carried.map(line => ({ ...line, spans: line.spans.map(span => ({ ...span, cross_page: false })) }));
      currentBlocks[index] = { ...block, lines: block.lines.slice(0, first) };
      nextBlocks[target] = { ...nextBlocks[target], lines: restored, lines_deleted: false };
      moved = true;
    }
    if (moved) {
      result.set(number, { ...page, para_blocks: currentBlocks });
      result.set(number + 1, { ...nextPage, para_blocks: nextBlocks });
    }
  }
  return result;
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
    async save(key, record) {
      const db = await database();
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(store, "readwrite");
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        const layouts = transaction.objectStore(store);
        if (record) layouts.put(record, key);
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
  const model = byId("mineru-model");
  const stop = byId("mineru-stop");
  const local = byId("mineru-local");
  const status = byId("mineru-status");
  const cache = layoutCache();
  let configured = false;
  let stored = false;
  let tokenRequest;
  let request;
  let layouts = new Map();
  let activeModel = null;
  let applying;

  function update() {
    const file = currentFile();
    const switching = Boolean(applying && applying === file);
    const busy = Boolean(request || tokenRequest) || switching;
    const entered = Boolean(input.value.trim());
    const canParse = configured || entered;
    const cached = layouts.has(model.value);
    start.disabled = !file?.fileId || busy || activeModel === model.value || !cached && !canParse;
    start.textContent = cached ? "使用 " + modelLabel(model.value) + " 版式" : "解析当前 PDF";
    model.disabled = busy;
    input.disabled = busy;
    input.placeholder = configured ? "已保存，留空直接使用" : "";
    save.disabled = busy || !entered;
    clear.disabled = busy || !stored;
    stop.hidden = !request;
    local.hidden = !activeModel;
    local.disabled = busy;
  }

  function manageToken(action, { token, file, requestedModel } = {}) {
    const id = crypto.randomUUID();
    function fail() {
      if (tokenRequest?.id !== id) return;
      clearTimeout(tokenRequest.timer);
      tokenRequest = null;
      status.textContent = "暂时无法操作已保存的 MinerU Token。";
      update();
    }
    tokenRequest = { id, action, file, requestedModel, timer: setTimeout(fail, 8000) };
    update();
    try { host.postMessage({ type: "mineru-token", id, action, token }); }
    catch { fail(); }
  }

  function saveToken(file, requestedModel) {
    const token = input.value.trim().replace(/^Bearer\s+/iu, "");
    if (!/^[!-~]{1,4096}$/u.test(token)) {
      status.textContent = "请输入 MinerU 账户中的 API Token。";
      return;
    }
    manageToken("save", { token, file, requestedModel });
  }

  function stopWaiting() {
    if (!request) return;
    const { id } = request;
    request = null;
    try { host.postMessage({ type: "mineru-cancel", id }); } catch {}
    status.textContent = "已停止等待 MinerU。";
    update();
  }

  async function use(file, nextModel) {
    const pages = nextModel ? layouts.get(nextModel) : null;
    const record = nextModel ? { active: nextModel, layouts: new Map(layouts) } : null;
    applying = file;
    update();
    try {
      if (!await applyLayout(file, restoreMineruPageBreaks(pages)) || file !== currentFile()) return;
      activeModel = nextModel;
      let cached = true;
      try { await cache.save(file.layoutKey, record); }
      catch (error) { console.warn(error); cached = false; }
      if (file !== currentFile()) return;
      status.textContent = nextModel ? "已应用 MinerU 精准解析结果（" + modelLabel(nextModel) + "）" : "已切回本机解析";
      if (!cached) status.textContent += "，无法更新本地解析缓存。";
      if (nextModel || !cached) notify(status.textContent);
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

  function startParse(file, requestedModel) {
    const id = crypto.randomUUID();
    request = { id, file, requestedModel };
    status.textContent = "正在申请 MinerU 上传地址（" + modelLabel(requestedModel) + "）…";
    update();
    try {
      host.postMessage({ type: "mineru-parse", id, fileId: file.fileId, digest: file.digest, model: requestedModel });
    } catch {
      request = null;
      status.textContent = "暂时无法启动 MinerU 解析。";
      update();
    }
  }

  function parseCurrent(file, requestedModel) {
    if (!file?.fileId) return;
    if (file.size > 200_000_000 || file.pages > 200) {
      status.textContent = "MinerU 单个 PDF 最多支持 200 MB、200 页。";
      return;
    }
    if (input.value.trim()) saveToken(file, requestedModel);
    else startParse(file, requestedModel);
  }

  byId("mineru-form").addEventListener("submit", async event => {
    event.preventDefault();
    const file = currentFile();
    if (!file?.fileId || start.disabled) return;
    const requestedModel = model.value;
    if (layouts.has(requestedModel)) {
      await use(file, requestedModel);
      return;
    }
    if (isModel(requestedModel)) parseCurrent(file, requestedModel);
  });

  host.addEventListener("message", async ({ data }) => {
    if (data?.type === "mineru-token-result") {
      if (data.id !== tokenRequest?.id) return;
      const { action, file, requestedModel, timer } = tokenRequest;
      clearTimeout(timer);
      tokenRequest = null;
      stored = data.stored === true;
      if (data.error) status.textContent = data.error;
      else {
        configured = data.configured === true;
        if (action !== "status") {
          input.value = "";
          status.textContent = action === "save" ? "已保存。" : "已清除。";
        }
        if (action === "save" && file && file === currentFile()) startParse(file, requestedModel);
      }
      update();
      return;
    }
    if (!request || data?.id !== request.id) return;
    if (data.type === "mineru-progress") status.textContent = data.status;
    if (data.type !== "mineru-result") return;
    const { file, requestedModel } = request;
    request = null;
    if (file !== currentFile()) return;
    if (data.tokenUnavailable) {
      configured = false;
      stored = data.stored === true;
    }
    try {
      if (typeof data.error === "string" && data.error) throw new Error(data.error);
      layouts.set(requestedModel, parsePages(data.layout, file.pages));
      await use(file, requestedModel);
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
  model.value = preferredModel();
  model.addEventListener("change", () => {
    if (isModel(model.value)) localStorage.setItem(modelPreference, model.value);
    update();
  });
  settings.hidden = false;
  manageToken("status");
  return {
    async restore(file) {
      if (!file?.fileId) return null;
      applying = file;
      update();
      try {
        const saved = await cache.read(file.layoutKey);
        if (file !== currentFile()) return null;
        // Older releases stored a single Pipeline layout without a model label.
        const cached = saved instanceof Map ? { active: "pipeline", layouts: new Map([["pipeline", saved]]) } : saved;
        if (!isModel(cached?.active) || !(cached.layouts instanceof Map)) return null;
        const pages = cached.layouts.get(cached.active);
        if (!(pages instanceof Map) || !pages.size) return null;
        layouts = cached.layouts;
        activeModel = cached.active;
        model.value = activeModel;
        status.textContent = "已恢复本地 MinerU 解析结果（" + modelLabel(activeModel) + "）";
        return restoreMineruPageBreaks(pages);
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
      layouts = new Map();
      activeModel = null;
      model.value = preferredModel();
      status.textContent = "";
      update();
    }
  };
}
