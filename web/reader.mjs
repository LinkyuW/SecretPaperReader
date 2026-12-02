import { getDocument, GlobalWorkerOptions, PermissionFlag } from "./pdfjs/pdf.mjs";
import { layoutPage, layoutMineruPage, separatesPart } from "./layout.mjs";
import { hasInlineMarkup, inlineMarkup, markerTitle, typesetFormula } from "./inline-math.mjs";
import { translateSelection } from "./translation.mjs";
import { initializeTranslationService } from "./translation-service.mjs";
import { initializeAppearance } from "./appearance.mjs";
import { initializeMineru } from "./mineru.mjs";
import { englishBlock, initializePaperTranslation } from "./paper-translation.mjs";
import { appendReadingText, createPdfHighlight, isHighlight, prepareTextLayer, readingHighlights,
  selectedPageBoxes } from "./highlights.mjs";
import { capturePosition, positionAtEnd, readPosition, restorePosition, writePosition } from "./reading-position.mjs";

const asset = path => new URL(path, import.meta.url).href;
GlobalWorkerOptions.workerSrc = asset("./pdfjs/pdf.worker.mjs");

const byId = id => document.getElementById(id);
const ui = {
  open: byId("open"), file: byId("file"), pin: byId("pin"),
  reading: byId("reading-view"), original: byId("page-view"),
  viewport: byId("viewport"), paper: byId("paper"),
  previous: byId("previous"), next: byId("next"), jump: byId("jump"),
  pageJump: byId("page-jump"), pageJumpForm: byId("page-jump-form"), closePageJump: byId("close-page-jump"),
  openPaperTranslation: byId("open-paper-translation"),
  number: byId("page-number"), total: byId("page-total"),
  drop: byId("drop-target"), menu: byId("context"), translate: byId("translate"), copy: byId("copy-text"),
  highlight: byId("highlight"), status: byId("reader-status"),
  menuPages: byId("context-pages"), menuView: byId("context-view"), menuToolbar: byId("context-toolbar"),
  translation: byId("translation"), translationLabel: byId("translation-label"),
  translated: byId("translation-text"), translationSource: byId("translation-source"),
  copyTranslation: byId("copy-translation"), closeTranslation: byId("close-translation"),
  figureDialog: byId("figure-dialog"), largeFigure: byId("large-figure"), closeFigure: byId("close-figure")
};

const host = globalThis.chrome?.webview;
let loadingTask;
let pdf;
let opening = 0;
let rendering = 0;
let pageNumber = 1;
let mode = "reading";
let pageCache = new Map();
let mineruPages;
let originalSizer;
let snapshot = "";
let translationRequest;
let pinned = false;
let displayedPage;
let openedFile;
let readingVersion;
let positionFrame = 0;
let selectedRange;
let savingHighlight = false;
let highlightCompletion;
let statusTimer;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showNotice(text) {
  ui.paper.classList.remove("original");
  ui.paper.replaceChildren(element("p", text, "notice"));
}

function showStatus(text, delay = 4000) {
  clearTimeout(statusTimer);
  ui.status.textContent = text;
  ui.status.hidden = !text;
  if (text && delay) statusTimer = setTimeout(() => { ui.status.hidden = true; }, delay);
}

function syncNavigation() {
  const total = pdf?.numPages ?? 0;
  ui.previous.disabled = pageNumber <= 1 || !total;
  ui.next.disabled = pageNumber >= total;
  ui.number.value = total ? String(pageNumber) : "";
  ui.number.max = String(total || 1);
  ui.total.textContent = total ? "共 " + total + " 页" : "";
  ui.reading.setAttribute("aria-pressed", String(mode === "reading"));
  ui.original.setAttribute("aria-pressed", String(mode === "original"));
}

function startPdf(input) {
  return getDocument({
    ...input, isEvalSupported: false, enableXfa: false,
    cMapUrl: asset("./pdfjs/cmaps/"), cMapPacked: true, standardFontDataUrl: asset("./pdfjs/standard_fonts/"),
    iccUrl: asset("./pdfjs/iccs/"), wasmUrl: asset("./pdfjs/wasm/")
  });
}

async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

function rememberPosition() {
  if (!readingVersion || displayedPage?.page.pageNumber !== pageNumber || ui.viewport.getAttribute("aria-busy") !== "false") return;
  const position = capturePosition(ui.viewport, ui.paper, pageNumber, mode);
  if (openedFile) position.layoutKey = openedFile.layoutKey;
  writePosition(readingVersion, position);
}

async function openPdf(file, handle = null, fileId = null) {
  if (savingHighlight) return;
  rememberPosition();
  const active = ++opening;
  rendering++;
  displayedPage = null;
  openedFile = null;
  readingVersion = null;
  mineruPages = null;
  mineru.reset();
  void paperTranslation.setDocument(null);
  showStatus("");
  closeTranslation();
  closeMenu();
  if (ui.figureDialog.open) ui.figureDialog.close();
  if (ui.pageJump.open) ui.pageJump.close();
  originalSizer?.disconnect();
  const previous = loadingTask;
  loadingTask = null;
  pdf = null;
  pageCache = new Map();
  pageNumber = 1;
  mode = "reading";
  ui.viewport.setAttribute("aria-busy", "true");
  syncNavigation();
  showNotice("正在打开 PDF…");
  previous?.destroy().catch(() => {});

  try {
    const bytes = new Uint8Array(file ? await file.arrayBuffer() :
      await (await fetch(asset("./sample.pdf"))).arrayBuffer());
    const version = await digest(bytes);
    const source = handle ? { handle, fileId, digest: version, size: bytes.length, password: "" } : null;
    if (active !== opening) return;
    const task = startPdf({ data: bytes });
    loadingTask = task;
    task.onPassword = (update, reason) => {
      const password = window.prompt(reason === 2 ? "密码有误，请重试" : "请输入此 PDF 的打开密码");
      if (password === null) update(new Error("已取消输入 PDF 密码。"));
      else {
        if (source) source.password = password;
        update(password);
      }
    };
    const document = await task.promise;
    if (active !== opening) return;
    pdf = document;
    if (source) source.pages = document.numPages;
    await paperTranslation.setDocument(document, version);
    if (active !== opening) return;
    readingVersion = file ? version : null;
    const resume = readingVersion && readPosition(readingVersion, document.numPages);
    if (source) source.layoutKey = /^[a-f0-9]{64}$/u.test(resume?.layoutKey) ? resume.layoutKey : version;
    openedFile = source;
    const savedLayout = await mineru.restore(source);
    if (active !== opening) return;
    mineruPages = savedLayout;
    if (resume) {
      pageNumber = resume.page;
      mode = resume.mode;
    }
    await showPage({ resume });
  } catch (error) {
    if (active !== opening) return;
    console.warn(error);
    showNotice(error.name === "PasswordException" || error.message === "已取消输入 PDF 密码。"
      ? "此 PDF 需要打开密码。可重新打开后输入密码。"
      : "无法打开这份 PDF。请确认文件完整，再重新打开。");
    ui.viewport.setAttribute("aria-busy", "false");
  }
}

function cacheEntry(number) {
  if (pageCache.has(number)) {
    const entry = pageCache.get(number);
    pageCache.delete(number);
    pageCache.set(number, entry);
    return entry;
  }
  const entry = { page: pdf.getPage(number) };
  pageCache.set(number, entry);
  if (pageCache.size > 4) pageCache.delete(pageCache.keys().next().value);
  return entry;
}

function pageLayout(entry, page, geometry, text, pages = mineruPages) {
  if (!entry.layout) {
    const result = pages?.get(page.pageNumber);
    entry.layout = (result && layoutMineruPage(text, geometry, page.pageNumber, result)) ||
      page.getOperatorList().then(operators => layoutPage(text, operators, geometry, page.pageNumber));
  }
  return entry.layout;
}

async function translationLayout(document, number) {
  const entry = (document === pdf && pageCache.get(number)) || { page: document.getPage(number) };
  const page = await entry.page;
  entry.text ??= page.getTextContent();
  return pageLayout(entry, page, page.getViewport({ scale: 1 }), await entry.text, document === pdf ? mineruPages : null);
}

async function pageCanvas(entry, page, geometry) {
  if (!entry.canvas) {
    entry.canvas = (async () => {
      const scale = Math.min(2, 2000 / Math.max(geometry.width, geometry.height));
      const viewport = page.getViewport({ scale });
      const canvas = element("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, background: "#ffffff" }).promise;
      return canvas;
    })().catch(error => {
      entry.canvas = null;
      throw error;
    });
  }
  return entry.canvas;
}

function cropCanvas(source, geometry, box) {
  const scale = Math.min(2, 2000 / Math.max(geometry.width, geometry.height));
  const x = Math.floor(box.left * scale);
  const y = Math.floor(box.top * scale);
  const width = Math.ceil(box.right * scale) - x;
  const height = Math.ceil(box.bottom * scale) - y;
  const canvas = element("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(source, x, y, width, height, 0, 0, width, height);
  return canvas;
}

function showFigure(canvas, geometry, block) {
  ui.largeFigure.replaceChildren(cropCanvas(canvas, geometry, block));
  ui.figureDialog.showModal();
}

function appendFormula(node, latex, onMissing, title = "公式排版失败，查看原 PDF") {
  const formula = element("span", "", "inline-formula");
  if (typesetFormula(latex, formula)) {
    node.append(formula);
    return;
  }
  appendMissing(node, onMissing, title);
}

function appendMissing(node, onMissing, title = "未能确认原文字符，查看原 PDF") {
  const button = element("button", "…", "original-symbol");
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.addEventListener("click", onMissing);
  node.append(button);
}

function appendMarkup(node, value, onMissing) {
  for (const part of inlineMarkup(value)) {
    if (part.latex !== undefined) appendFormula(node, part.latex, onMissing);
    else if (part.script) {
      const script = element(part.script);
      appendMarkup(script, part.text, onMissing);
      node.append(script);
    } else if (part.markup) appendMissing(node, onMissing, markerTitle(part.markup));
    else node.append(part.text);
  }
}

function readingContent(blocks, canvas, geometry, highlights, bindings, showSource) {
  function appendText(node, block) {
    if (block.unmapped) node.dataset.unmappedText = "";
    if (!block.inline) {
      appendReadingText(node, block, highlights);
      return;
    }
    for (const [index, part] of block.inline.entries()) {
      if (index && separatesPart(part)) node.append(" ");
      const onMissing = () => showSource(part.box);
      if (part.formula) appendFormula(node, part.latex, onMissing, markerTitle(part.text));
      else appendMarkup(node, part.text, onMissing);
    }
  }

  function bind(block, node) {
    const text = englishBlock(block);
    if (text) {
      node.lang = "en";
      const source = block.kind === "figure" ? block.captionSource : block;
      bindings.push({ text, node, formatMath: hasInlineMarkup(block),
        showSource: () => showSource(source?.inline?.find(part => part.box)?.box) });
    }
  }
  const fragment = document.createDocumentFragment();
  for (const block of blocks) {
    if (block.kind === "figure") {
      const figure = element("figure");
      const button = element("button", "", "figure-button");
      button.type = "button";
      const zoom = "放大" + (block.visualLabel || "图片");
      button.setAttribute("aria-label", block.caption ? zoom + "，" + block.caption : zoom);
      button.append(cropCanvas(canvas, geometry, block));
      button.addEventListener("click", () => showFigure(canvas, geometry, block));
      figure.append(button);
      if (block.captionSource) {
        const caption = element("figcaption");
        const captionText = element("span");
        appendText(captionText, block.captionSource);
        caption.append(captionText);
        figure.append(caption);
        bind(block, captionText);
      }
      fragment.append(figure);
    } else {
      const tag = block.kind === "title" ? "h1" : block.kind === "heading" ? "h2" : "p";
      const text = element(tag, "", block.kind === "small" || block.kind === "caption" ? "small-print" : "");
      appendText(text, block);
      fragment.append(text);
      bind(block, text);
    }
  }
  return fragment;
}

function paintTranslatedBlock(binding, language) {
  const showTranslation = binding.value && language !== "source";
  binding.node.hidden = Boolean(showTranslation && language === "zh");
  if (showTranslation && !binding.translation) {
    const translation = element(binding.node.localName, "",
      (binding.node.className + " paper-translation").trim());
    translation.lang = "zh-CN";
    binding.node.after(translation);
    binding.translation = translation;
  }
  if (binding.translation) {
    binding.translation.hidden = !showTranslation;
    if (showTranslation && binding.renderedValue !== binding.value) {
      if (binding.formatMath) {
        binding.translation.replaceChildren();
        appendMarkup(binding.translation, binding.value, binding.showSource);
      } else binding.translation.textContent = binding.value;
      binding.renderedValue = binding.value;
    }
  }
}

function applyReadingTranslation(state, binding, value) {
  const keepEnd = state.keepEnd && ui.viewport.scrollHeight - ui.viewport.clientHeight - ui.viewport.scrollTop <= 1;
  binding.value = value;
  paintTranslatedBlock(binding, paperTranslation.mode);
  if (keepEnd) ui.viewport.scrollTop = ui.viewport.scrollHeight;
}

function refreshReadingLanguage() {
  const state = displayedPage;
  if (!state || state.frame) return;
  const language = paperTranslation.mode;
  ui.paper.dataset.translationMode = language;
  for (const binding of state.bindings) {
    paintTranslatedBlock(binding, language);
    if (!paperTranslation.wantsCache || binding.value || binding.checkingCache) continue;
    binding.checkingCache = true;
    void paperTranslation.cached(binding.text).then(value => {
      if (!value || displayedPage !== state || binding.value) return;
      applyReadingTranslation(state, binding, value);
    }).finally(() => { binding.checkingCache = false; });
  }
}

const translationService = initializeTranslationService(host);
const paperTranslation = initializePaperTranslation({
  service: translationService,
  loadLayout: translationLayout,
  onModeChange(language) {
    if (language !== "source" && mode !== "reading") {
      mode = "reading";
      showPage();
    } else refreshReadingLanguage();
  },
  onTranslation(number, text, translated) {
    const state = displayedPage;
    if (!state || state.frame || state.page.pageNumber !== number) return;
    for (const binding of state.bindings) {
      if (binding.text !== text) continue;
      applyReadingTranslation(state, binding, translated);
    }
  },
  onCacheCleared() {
    for (const binding of displayedPage?.bindings ?? []) {
      binding.value = null;
      binding.translation?.remove();
      binding.translation = null;
      binding.renderedValue = null;
    }
    refreshReadingLanguage();
  },
  onNotice: text => showStatus(text, 6500)
});

async function showOriginal(entry, page, geometry, text, scan, active) {
  const image = await pageCanvas(entry, page, geometry);
  if (active !== rendering) return;
  const frame = element("div", "", "original-page");
  const selectable = element("div", "", "textLayer");
  image.setAttribute("aria-label", "PDF 原页图像");
  frame.append(image, selectable);
  ui.paper.classList.add("original");
  ui.paper.replaceChildren(frame);
  if (scan) ui.paper.prepend(element("p", "这页缺少可提取的正文，已显示 PDF 原页。", "notice"));

  const { layer, resize } = prepareTextLayer(frame, selectable, page, geometry, text);
  originalSizer = new ResizeObserver(resize);
  originalSizer.observe(frame);
  await layer.render();
  return frame;
}

async function showPage({ keepPosition = false, atEnd = false, resume = null } = {}) {
  if (!pdf) return;
  const active = ++rendering;
  const previousPage = keepPosition ? displayedPage : null;
  if (!keepPosition) displayedPage = null;
  selectedRange = null;
  const number = pageNumber;
  const selectionMode = mode;
  originalSizer?.disconnect();
  closeMenu();
  closeTranslation();
  ui.viewport.setAttribute("aria-busy", "true");
  syncNavigation();
  if (!previousPage) showNotice("正在读取第 " + number + " 页…");

  try {
    const entry = cacheEntry(number);
    const page = await entry.page;
    if (active !== rendering) return;
    const geometry = page.getViewport({ scale: 1 });
    entry.text ??= page.getTextContent();
    const text = await entry.text;
    if (active !== rendering) return;
    const state = { page, geometry, text, bindings: [], keepEnd: atEnd || positionAtEnd(resume) || previousPage?.keepEnd };
    let layout;
    if (selectionMode === "reading") layout = await pageLayout(entry, page, geometry, text);
    if (active !== rendering) return;
    let content;
    if (layout?.hasText) {
      const hasFigures = layout.blocks.some(block => block.kind === "figure");
      entry.highlights ??= readingHighlights(state).catch(error => {
        console.warn(error);
        return null;
      });
      const [canvas, highlights] = await Promise.all([
        hasFigures ? pageCanvas(entry, page, geometry) : null, entry.highlights
      ]);
      if (active !== rendering) return;
      content = readingContent(layout.blocks, canvas, geometry, highlights, state.bindings, async box => {
        if (active !== rendering) return;
        if (!box) {
          ui.original.click();
          return;
        }
        try {
          const original = await pageCanvas(entry, page, geometry);
          if (active === rendering) showFigure(original, geometry, box);
        } catch { showStatus("暂时无法显示原 PDF 片段，可切到「原页」查看。"); }
      });
      if ((atEnd || resume) && paperTranslation.wantsCache) {
        await Promise.all(state.bindings.map(async binding => {
          binding.value = await paperTranslation.cached(binding.text);
        }));
        if (active !== rendering) return;
      }
    }

    const scrollTop = previousPage ? ui.viewport.scrollTop : 0;
    if (content) {
      if (previousPage) {
        const translations = new Map();
        for (const { text, value } of previousPage.bindings) {
          if (value) translations.set(text, value);
        }
        for (const binding of state.bindings) binding.value ??= translations.get(binding.text);
      }
      ui.paper.classList.remove("original");
      ui.paper.replaceChildren(content);
    } else {
      state.frame = await showOriginal(entry, page, geometry, text, layout?.hasText === false, active);
    }
    if (active === rendering) {
      displayedPage = state;
      refreshReadingLanguage();
      if (resume) {
        restorePosition(ui.viewport, ui.paper, resume);
        await document.fonts.ready;
        if (active === rendering) restorePosition(ui.viewport, ui.paper, resume);
      } else ui.viewport.scrollTop = atEnd ? ui.viewport.scrollHeight : scrollTop;
    }
  } catch (error) {
    if (active !== rendering) return;
    displayedPage = null;
    console.warn(error);
    showNotice(selectionMode === "reading" ? "这一页重排失败，可点「原页」查看。" : "这一页暂时无法显示，可尝试重新打开 PDF。");
  } finally {
    if (active === rendering) {
      ui.viewport.setAttribute("aria-busy", "false");
      rememberPosition();
    }
  }
}

function goTo(number, atEnd = false) {
  if (!pdf) return;
  const value = Number.isInteger(number) ? Math.min(Math.max(number, 1), pdf.numPages) : pageNumber;
  if (value !== pageNumber) {
    rememberPosition();
    pageNumber = value;
    showPage({ atEnd });
  } else {
    syncNavigation();
  }
}

function changePage(offset) {
  closeMenu();
  goTo(pageNumber + offset, offset < 0);
  ui.viewport.focus({ preventScroll: true });
}

function openPageJump() {
  if (!pdf || ui.pageJump.open) return;
  closeMenu();
  syncNavigation();
  ui.pageJump.showModal();
  ui.number.select();
}

function inputFile(file) {
  if (!file) return;
  if (file.type !== "application/pdf" && !/\.pdf$/iu.test(file.name)) {
    showStatus("请打开 PDF 格式的文件。");
    return;
  }
  if (savingHighlight) return;
  if (host?.postMessageWithAdditionalObjects) {
    try {
      host.postMessageWithAdditionalObjects({ type: "dropped-pdf" }, [file]);
      return;
    } catch (error) { console.warn(error); }
  }
  openPdf(file);
}

function choosePdf() {
  if (savingHighlight) return;
  if (host) host.postMessage({ type: "open-pdf" });
  else ui.file.click();
}

function closeMenu() {
  ui.menu.hidden = true;
}

function closeTranslation() {
  translationRequest?.abort();
  translationRequest = null;
  ui.translation.hidden = true;
}

function selectedPaperText() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed ||
      !ui.paper.contains(selection.anchorNode) || !ui.paper.contains(selection.focusNode)) return "";
  return selection.toString().trim();
}

function openMenu(x, y, selected) {
  snapshot = selected;
  if (!snapshot && !pdf && !host) return closeMenu();
  selectedRange = snapshot && getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
  const includesTranslation = selectedRange && displayedPage?.bindings.some(binding =>
    binding.translation && !binding.translation.hidden && selectedRange.intersectsNode(binding.translation));
  const includesUnmapped = selectedRange && [...ui.paper.querySelectorAll("[data-unmapped-text]")].some(node =>
    !node.hidden && selectedRange.intersectsNode(node));
  ui.highlight.hidden = !snapshot || !displayedPage || includesTranslation || includesUnmapped;
  ui.highlight.disabled = savingHighlight;
  ui.translate.hidden = !snapshot || includesTranslation;
  ui.copy.hidden = !snapshot;
  ui.menuPages.hidden = Boolean(snapshot) || !pdf;
  ui.menuView.hidden = !host;
  ui.menu.toggleAttribute("data-selected", Boolean(snapshot));
  ui.menu.hidden = false;
  ui.menu.style.left = Math.max(6, Math.min(x, innerWidth - ui.menu.offsetWidth - 6)) + "px";
  ui.menu.style.top = Math.max(6, Math.min(y, innerHeight - ui.menu.offsetHeight - 6)) + "px";
}

class SaveHighlightError extends Error {}

async function writePdf(file, bytes) {
  const writer = await file.handle.createWritable({ mode: "exclusive" });
  try {
    const current = await file.handle.getFile();
    if (current.size !== file.size || await digest(await current.arrayBuffer()) !== file.digest)
      throw new SaveHighlightError("原 PDF 已在其他地方修改，请重新打开后再高光。");
    await writer.write(bytes);
    const beforeCommit = await file.handle.getFile();
    if (beforeCommit.size !== current.size || beforeCommit.lastModified !== current.lastModified ||
        await digest(await beforeCommit.arrayBuffer()) !== file.digest)
      throw new SaveHighlightError("原 PDF 在保存时发生了变化，请重新打开后再试。");
    await writer.close();
  } catch (error) {
    try { await writer.abort(); } catch {}
    throw error;
  }
}

async function saveHighlight() {
  const state = displayedPage;
  const range = selectedRange;
  closeMenu();
  if (savingHighlight || !state || !range) return;
  if (!openedFile) {
    showStatus("请打开本地 PDF，再把高光保存到原文件。");
    return;
  }
  const source = openedFile;
  const document = pdf;
  const key = "pdfjs_internal_editor_" + crypto.randomUUID();
  savingHighlight = true;
  highlightCompletion = Promise.withResolvers();
  showStatus("正在把高光保存到 PDF…", 0);
  let nextTask;
  try {
    const boxes = await selectedPageBoxes(range, state);
    if (!boxes.length) throw new SaveHighlightError("这段文字无法定位到原页，请切换到「原页」再选一次。");
    const permissions = await document.getPermissions();
    if (permissions && !permissions.includes(PermissionFlag.MODIFY_ANNOTATIONS))
      throw new SaveHighlightError("这个 PDF 的权限设置限制了添加批注。");
    const existing = (await state.page.getAnnotations({ intent: "display" })).filter(isHighlight).length;
    const annotation = createPdfHighlight(boxes, state.geometry, state.page.pageNumber - 1);
    document.annotationStorage.setValue(key, annotation);
    const bytes = await document.saveDocument();
    if (bytes.length <= source.size) throw new SaveHighlightError("这个 PDF 无法写入高光批注。");
    const updatedDigest = await digest(bytes);
    nextTask = startPdf({ data: bytes.slice(), password: source.password });
    const updated = await nextTask.promise;
    const savedPage = await updated.getPage(state.page.pageNumber);
    const annotations = await savedPage.getAnnotations({ intent: "display" });
    if (annotations.filter(isHighlight).length <= existing)
      throw new SaveHighlightError("生成的 PDF 缺少这条高光，保存已取消。");
    await writePdf(source, bytes);
    readingVersion = updatedDigest;
    rememberPosition();

    const previous = loadingTask;
    loadingTask = nextTask;
    nextTask = null;
    pdf = updated;
    pageCache = new Map();
    await paperTranslation.replaceDocument(updated, updatedDigest);
    source.size = bytes.length;
    source.digest = updatedDigest;
    await showPage({ keepPosition: true });
    previous?.destroy().catch(() => {});
    showStatus("已保存到原 PDF");
  } catch (error) {
    console.warn(error);
    showStatus(error instanceof SaveHighlightError ? error.message :
      "无法写入原 PDF。请检查文件是否只读或被其他程序占用。", 6500);
  } finally {
    document.annotationStorage.remove(key);
    nextTask?.destroy().catch(() => {});
    savingHighlight = false;
    highlightCompletion.resolve();
    highlightCompletion = null;
  }
}

async function startTranslation() {
  const selected = snapshot;
  closeMenu();
  closeTranslation();
  ui.translation.hidden = false;
  ui.translationLabel.textContent = "简体中文";
  ui.copyTranslation.hidden = true;
  ui.translated.textContent = "正在翻译…";
  ui.translationSource.textContent = translationService.name + " · 仅发送所选文字";
  const controller = new AbortController();
  translationRequest = controller;
  try {
    const result = await translateSelection(selected, controller.signal, translationService.connection());
    if (translationRequest !== controller) return;
    ui.translated.textContent = result;
    ui.copyTranslation.hidden = false;
    ui.copyTranslation.textContent = "复制译文";
  } catch (error) {
    if (translationRequest !== controller) return;
    ui.translationLabel.textContent = "翻译未完成";
    ui.translated.textContent = error.message;
  }
}

function setPinned(value) {
  pinned = value;
  ui.pin.setAttribute("aria-pressed", String(value));
  ui.pin.title = value ? "取消窗口置顶" : "窗口置顶";
  localStorage.setItem("paperWindowPinned", String(value));
  host?.postMessage({ type: "pin", pinned });
}

ui.open.addEventListener("click", choosePdf);
ui.file.addEventListener("change", () => {
  const file = ui.file.files[0];
  ui.file.value = "";
  inputFile(file);
});
ui.previous.addEventListener("click", () => changePage(-1));
ui.next.addEventListener("click", () => changePage(1));
ui.jump.addEventListener("click", openPageJump);
ui.openPaperTranslation.addEventListener("click", () => {
  closeMenu();
  paperTranslation.open();
});
ui.closePageJump.addEventListener("click", () => ui.pageJump.close());
ui.pageJump.addEventListener("close", () => ui.viewport.focus({ preventScroll: true }));
ui.pageJumpForm.addEventListener("submit", event => {
  event.preventDefault();
  goTo(ui.number.valueAsNumber);
  ui.pageJump.close();
});
ui.reading.addEventListener("click", () => { if (mode !== "reading") { mode = "reading"; showPage(); } });
ui.original.addEventListener("click", () => { if (mode !== "original") { mode = "original"; showPage(); } });
ui.pin.addEventListener("click", () => setPinned(!pinned));
if (host) {
  ui.pin.hidden = false;
  setPinned(localStorage.getItem("paperWindowPinned") !== "false");
  host.addEventListener("message", async event => {
    if (event.data?.type === "page-key" && ui.menu.hidden && !document.querySelector("dialog[open]") &&
        (event.data.offset === -1 || event.data.offset === 1)) changePage(event.data.offset);
    if (event.data?.type === "pdf-open-error") showStatus(event.data.error);
    if (event.data?.type !== "pdf-file" || savingHighlight) return;
    try {
      const handle = event.additionalObjects?.[0];
      if (handle?.kind !== "file") throw new Error("Missing PDF file handle.");
      await openPdf(await handle.getFile(), handle, event.data.fileId);
    } catch (error) {
      console.warn(error);
      showStatus("无法打开选中的 PDF，请检查文件是否可读。");
    }
  });
}
const openAppearance = initializeAppearance(host);
const mineru = initializeMineru(host, {
  currentFile: () => openedFile,
  async applyLayout(file, pages) {
    while (highlightCompletion) await highlightCompletion.promise;
    if (!file || openedFile !== file) return false;
    const resume = displayedPage && capturePosition(ui.viewport, ui.paper, pageNumber, mode);
    mineruPages = pages;
    pageCache = new Map();
    paperTranslation.layoutChanged();
    mode = "reading";
    await showPage({ keepPosition: true, resume });
    return openedFile === file;
  },
  notify: showStatus
});

document.addEventListener("dragover", event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  ui.drop.hidden = false;
});
document.addEventListener("dragleave", event => {
  if (!event.relatedTarget) ui.drop.hidden = true;
});
document.addEventListener("drop", event => {
  event.preventDefault();
  ui.drop.hidden = true;
  inputFile(event.dataTransfer.files[0]);
});
document.addEventListener("contextmenu", event => {
  event.preventDefault();
  if (ui.viewport.contains(event.target))
    openMenu(event.clientX, event.clientY, ui.paper.contains(event.target) ? selectedPaperText() : "");
  else closeMenu();
});
document.addEventListener("pointerdown", event => {
  if (!ui.menu.contains(event.target)) closeMenu();
});
ui.viewport.addEventListener("scroll", () => {
  closeMenu();
  if (!readingVersion || positionFrame) return;
  positionFrame = requestAnimationFrame(() => {
    positionFrame = 0;
    rememberPosition();
  });
});
window.addEventListener("pagehide", rememberPosition);
ui.menuView.addEventListener("click", closeMenu);
ui.translate.addEventListener("click", startTranslation);
ui.highlight.addEventListener("click", saveHighlight);
ui.copy.addEventListener("click", () => {
  closeMenu();
  navigator.clipboard.writeText(snapshot).catch(() => {});
});
ui.copyTranslation.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(ui.translated.textContent);
    ui.copyTranslation.textContent = "已复制";
  } catch {
    ui.copyTranslation.textContent = "复制失败";
  }
});
ui.closeTranslation.addEventListener("click", closeTranslation);
ui.closeFigure.addEventListener("click", () => ui.figureDialog.close());
ui.figureDialog.addEventListener("close", () => ui.largeFigure.replaceChildren());

document.addEventListener("keydown", event => {
  if (event.key === "," && event.ctrlKey && openAppearance && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    closeMenu();
    openAppearance();
  }
  if (event.key.toLowerCase() === "o" && event.ctrlKey) {
    event.preventDefault();
    choosePdf();
  }
  if (event.key === "Escape") {
    if (!ui.menu.hidden) closeMenu();
    else if (!ui.translation.hidden) closeTranslation();
  }
  if ((event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) && !document.querySelector("dialog[open]")) {
    const selected = selectedPaperText();
    if (selected || (pdf || host) && ui.viewport.contains(event.target)) {
      event.preventDefault();
      const box = selected ? getSelection().getRangeAt(0).getBoundingClientRect() : ui.viewport.getBoundingClientRect();
      openMenu(box.left + 8, selected ? box.bottom : box.top + 8, selected);
      (selected ? (ui.translate.hidden ? ui.copy : ui.translate) : pdf ? ui.jump : ui.menuToolbar)
        .focus({ preventScroll: true });
    }
  }
  const editing = event.target instanceof Element &&
    event.target.closest("input, select, textarea, [contenteditable]:not([contenteditable=false])");
  if (!event.defaultPrevented && ui.menu.hidden && !editing && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      !document.querySelector("dialog[open]") && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    changePage(event.key === "ArrowLeft" ? -1 : 1);
  }
});

openPdf();
