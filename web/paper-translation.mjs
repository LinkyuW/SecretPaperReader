import { joinTranslations, normalizeTranslation } from "./translation.mjs";
import { createPaperCache } from "./paper-cache.mjs";
import { hasInlineMarkup, protectMath } from "./inline-math.mjs";

const modes = new Set(["source", "zh", "parallel"]);
const byId = id => document.getElementById(id);

export function englishBlock(block) {
  const text = normalizeTranslation((block.kind === "figure" ? block.caption : block.text) || "");
  return /[a-z]{2,}/iu.test(text) ? text : "";
}

function newProgress() {
  return { page: 0, translated: 0, unmatched: 0, textless: 0, unreadable: 0, volatile: false };
}

export function initializePaperTranslation({ service, loadLayout, onModeChange, onTranslation, onNotice, onCacheCleared }) {
  const cache = createPaperCache();
  const dialog = byId("paper-translation");
  const start = byId("start-paper-translation");
  const pause = byId("pause-paper-translation");
  const status = byId("paper-translation-status");
  const progress = byId("paper-translation-progress");
  const clearCurrent = byId("clear-current-paper");
  const clearAll = byId("clear-all-papers");
  const confirmation = byId("clear-cache-confirmation");
  const confirmationText = byId("clear-cache-question");
  const confirm = byId("confirm-clear-cache");
  const cancel = byId("cancel-clear-cache");
  const buttons = [...dialog.querySelectorAll("[data-reading-language]")];
  const legacyPreference = localStorage.getItem("paperWindowTranslationView");
  let mode = "source";
  let source;
  let active;
  const jobs = new Set();
  let clearScope;
  let clearing = false;

  function updateDialog() {
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.readingLanguage === mode));
      button.disabled = clearing;
    }
    const phase = source?.phase ?? "idle";
    const stats = source?.stats;
    const running = Boolean(active);
    start.hidden = running;
    start.disabled = clearing || !source?.paper || !service.ready || phase === "complete" || phase === "empty";
    start.textContent = phase === "idle" ? "开始全文翻译" : phase === "partial" ? "重试未译段落" : "继续翻译";
    if (phase === "complete") start.textContent = "已译完";
    if (phase === "empty") start.hidden = true;
    pause.hidden = !running;
    pause.disabled = Boolean(active?.controller.signal.aborted);
    service.setLocked(running || clearing);
    clearCurrent.disabled = clearing || !source?.paper;
    clearAll.disabled = clearing;
    confirm.disabled = clearing;
    cancel.disabled = clearing;
    progress.hidden = !stats || phase === "idle" || phase === "empty";
    progress.max = source?.document.numPages || 1;
    progress.value = stats?.page || 0;
    if (phase === "idle") {
      status.textContent = "";
      return;
    }
    const parts = [source.message];
    if (running) parts.push("第 " + Math.min(stats.page + 1, progress.max) + " / " + progress.max + " 页");
    if (stats.translated) parts.push("已译 " + stats.translated + " 段");
    if (stats.unmatched) parts.push(stats.unmatched + " 段待重试");
    if (stats.textless) parts.push(stats.textless + " 页无文字层");
    if (stats.unreadable) parts.push(stats.unreadable + " 页读取失败");
    if (stats.volatile) parts.push("本地存储不可用，部分进度仅保留在当前窗口");
    status.textContent = parts.filter(Boolean).join(" · ");
  }

  function setMode(value) {
    if (!modes.has(value) || clearing) return;
    const changed = mode !== value;
    mode = value;
    if (source?.paper && source.paper.mode !== value) {
      source.paper.mode = value;
      void cache.saveMode(source.paper);
    }
    updateDialog();
    if (changed) onModeChange(value);
  }

  async function cached(text) {
    const owner = source;
    if (!owner?.paper || clearing) return null;
    const revision = owner.cacheRevision;
    const value = await cache.read(owner.paper, text);
    if (!value || source !== owner || owner.cacheRevision !== revision || clearing) return null;
    if (owner.phase === "idle") {
      owner.phase = "paused";
      owner.message = "已恢复本地译文";
      updateDialog();
    }
    if (owner.paper.mode === null) setMode(legacyPreference === "zh" ? "zh" : "parallel");
    return value;
  }

  async function translateText(text, job, reusable = true) {
    const paper = job.source.paper;
    const existing = reusable && await cache.read(paper, text);
    if (existing) return existing;
    const signal = job.controller.signal;
    const chunks = job.connection.chunks(text);
    const parts = [];
    for (const part of chunks) {
      signal.throwIfAborted();
      let result = !reusable || part === text ? null : await cache.read(paper, part);
      if (!result) {
        signal.throwIfAborted();
        result = await job.connection.translate(part, AbortSignal.any([signal, AbortSignal.timeout(job.connection.timeout)]));
        signal.throwIfAborted();
        if (reusable && !await cache.save(paper, part, result)) job.source.stats.volatile = true;
      }
      parts.push(result);
    }
    if (chunks.length === 1 && chunks[0] === text) return parts[0];
    const result = joinTranslations(parts);
    signal.throwIfAborted();
    if (reusable && !await cache.save(paper, text, result)) job.source.stats.volatile = true;
    return result;
  }

  async function resolveBlock(block, text, job) {
    const math = hasInlineMarkup(block) && protectMath(text);
    if (!math) return translateText(text, job);
    const existing = await cache.read(job.source.paper, text);
    if (existing) return existing;

    let translated;
    try { translated = math.restore(await translateText(math.input, job, false)); }
    catch (error) { if (error.code !== "no-match") throw error; }
    if (!translated) {
      const pieces = [];
      for (const part of math.parts) {
        if (part.markup) pieces.push(part.markup);
        else if (/[a-z]{2,}/iu.test(part.text)) pieces.push(await translateText(part.text.trim(), job));
        else pieces.push(part.text);
      }
      translated = joinTranslations(pieces);
    }
    job.controller.signal.throwIfAborted();
    if (!await cache.save(job.source.paper, text, translated)) job.source.stats.volatile = true;
    return translated;
  }

  async function translatePaper(job) {
    const owner = job.source;
    const stats = owner.stats;
    const signal = job.controller.signal;
    const total = owner.document.numPages;
    try {
      for (let number = 1; number <= total; number++) {
        signal.throwIfAborted();
        let layout;
        const document = owner.document;
        try {
          layout = await loadLayout(document, number);
        } catch (error) {
          signal.throwIfAborted();
          if (document !== owner.document) {
            number--;
            continue;
          }
          console.warn(error);
          stats.unreadable++;
          stats.page = number;
          updateDialog();
          continue;
        }
        signal.throwIfAborted();
        if (!layout.hasText) stats.textless++;
        for (const block of layout.blocks) {
          signal.throwIfAborted();
          const text = englishBlock(block);
          if (!text) continue;
          let translated;
          try {
            translated = await resolveBlock(block, text, job);
          } catch (error) {
            if (error.code !== "no-match") throw error;
            stats.unmatched++;
            updateDialog();
            continue;
          }
          signal.throwIfAborted();
          stats.translated++;
          onTranslation(number, text, translated);
          updateDialog();
        }
        stats.page = number;
        updateDialog();
      }
      if (stats.unmatched || stats.unreadable) {
        owner.phase = "partial";
        owner.message = "已完成可译部分";
      } else if (!stats.translated) {
        owner.phase = "empty";
        owner.message = "未找到可翻译的英文文字";
      } else {
        owner.phase = "complete";
        owner.message = stats.textless ? "可提取文字已译完，扫描页保留原页" : "全文翻译完成";
      }
    } catch (error) {
      owner.phase = "paused";
      owner.message = signal.aborted ? "已暂停" : error.code ? error.message : "翻译中断，请重试。";
    } finally {
      jobs.delete(job);
      if (active === job) active = null;
      if (source === owner) {
        updateDialog();
        if (!clearing)
          onNotice(owner.message + (owner.phase === "paused" && stats.translated ? " 已保留完成的译文。" : ""));
      }
    }
  }

  byId("close-paper-translation").addEventListener("click", () => dialog.close());
  function hideConfirmation() {
    clearScope = null;
    confirmation.hidden = true;
  }
  dialog.addEventListener("close", hideConfirmation);
  function askToClear(scope) {
    clearScope = scope;
    confirmationText.textContent = scope === "paper" ? "清除本篇论文的本地译文？" : "清除所有论文的本地译文？";
    confirmation.hidden = false;
    cancel.focus();
  }
  clearCurrent.addEventListener("click", () => askToClear("paper"));
  clearAll.addEventListener("click", () => askToClear("all"));
  cancel.addEventListener("click", hideConfirmation);
  confirm.addEventListener("click", async () => {
    if (!clearScope || clearing) return;
    const scope = clearScope;
    const owner = source;
    const affectedJobs = [...jobs].filter(job => scope === "all" || job.source.paper.id === owner.paper.id);
    clearing = true;
    if (owner) owner.cacheRevision++;
    for (const job of affectedJobs) job.controller.abort();
    updateDialog();
    try {
      await Promise.all(affectedJobs.map(job => job.done));
      if (scope === "paper") await cache.clearPaper(owner.paper);
      else await cache.clearAll();
      if (source && (scope === "all" || source === owner)) {
        if (scope === "all") source.paper = { id: source.version, mode: "source", ignoreLegacy: false };
        source.phase = "idle";
        source.message = "";
        source.stats = newProgress();
        mode = "source";
        onCacheCleared();
      }
      onNotice(scope === "paper" ? "已清除本篇论文的译文" : "已清除全部译文缓存");
    } catch (error) {
      console.warn(error);
      onNotice("无法清除本地译文缓存，请稍后重试。");
    } finally {
      clearing = false;
      hideConfirmation();
      updateDialog();
    }
  });
  service.onChange(updateDialog);
  for (const button of buttons) button.addEventListener("click", () => setMode(button.dataset.readingLanguage));
  byId("paper-translation-form").addEventListener("submit", event => {
    event.preventDefault();
    if (!source?.paper || active || start.disabled) return;
    let connection;
    try { connection = service.connection(); }
    catch (error) { status.textContent = error.message; return; }
    if (mode === "source") setMode("parallel");
    source.phase = "running";
    source.message = "正在使用 " + service.name + " 翻译";
    source.stats = newProgress();
    const job = { source, connection, controller: new AbortController() };
    active = job;
    jobs.add(job);
    updateDialog();
    dialog.close();
    onNotice("正在全文翻译，可继续阅读");
    job.done = translatePaper(job);
  });
  pause.addEventListener("click", () => {
    active?.controller.abort();
    updateDialog();
  });

  return {
    get mode() { return mode; },
    get wantsCache() { return Boolean(source?.paper && (mode !== "source" || source.paper.mode === null)); },
    cached,
    async setDocument(document, version) {
      active?.controller.abort();
      active = null;
      const owner = document ? { document, version, cacheRevision: 0, phase: "idle", stats: newProgress(), message: "" } : null;
      source = owner;
      mode = "source";
      if (dialog.open) dialog.close();
      updateDialog();
      if (!owner) return;
      const paper = await cache.open(version);
      if (source !== owner || owner.paper) return;
      owner.paper = paper;
      mode = modes.has(paper.mode) ? paper.mode : "source";
      updateDialog();
    },
    async replaceDocument(document, version) {
      if (source?.paper) {
        source.document = document;
        source.version = version;
        await cache.linkVersion(source.paper, version);
      }
    },
    layoutChanged() {
      if (!source?.paper) return;
      active?.controller.abort();
      active = null;
      source = { ...source, phase: "idle", message: "", stats: newProgress() };
      updateDialog();
    },
    open() {
      if (!source || dialog.open) return;
      updateDialog();
      dialog.showModal();
    }
  };
}
