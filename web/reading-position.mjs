const storageKey = version => "paperWindowReadingPosition/" + version;
const scrollEnd = viewport => Math.max(0, viewport.scrollHeight - viewport.clientHeight);

function anchorKey(node) {
  const prefix = node.textContent.normalize("NFKC").replace(/\s+/gu, "").slice(0, 64);
  if (!prefix) return null;
  let hash = 0;
  for (const character of prefix) hash = (Math.imul(hash, 31) + character.codePointAt(0)) | 0;
  return hash;
}

export function readPosition(version, pages) {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(version)));
    if (!Number.isInteger(value?.page) || value.page < 1 || value.page > pages ||
        !(value.mode === "reading" || value.mode === "original") ||
        ![value.top, value.end, value.width].every(number => Number.isFinite(number) && number >= 0)) return null;
    return value;
  } catch { return null; }
}

export function capturePosition(viewport, paper, page, mode) {
  const { scrollTop: top, clientWidth: width } = viewport;
  const position = { page, mode, top, end: scrollEnd(viewport), width };
  if (mode !== "reading" || !(top > 0) || paper.classList.contains("original")) return position;
  const edge = viewport.getBoundingClientRect().top;
  for (const child of paper.children) {
    const rect = child.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > edge) {
      const key = anchorKey(child);
      if (key !== null) position.anchor = { key, fraction: (edge - rect.top) / rect.height };
      break;
    }
  }
  return position;
}

export function writePosition(version, position) {
  try { localStorage.setItem(storageKey(version), JSON.stringify(position)); } catch {}
}

export function positionAtEnd(position) {
  return Boolean(position && position.end > 1 && position.end - position.top <= 1);
}

export function restorePosition(viewport, paper, position) {
  const end = scrollEnd(viewport);
  if (positionAtEnd(position)) {
    viewport.scrollTop = end;
    return;
  }
  if (position.width === viewport.clientWidth && Math.abs(position.end - end) <= 1) {
    viewport.scrollTop = position.top;
    return;
  }
  if (Number.isInteger(position.anchor?.key) && Number.isFinite(position.anchor.fraction)) {
    const edge = viewport.getBoundingClientRect().top;
    for (const child of paper.children) {
      const rect = child.getBoundingClientRect();
      if (rect.height > 0 && anchorKey(child) === position.anchor.key) {
        viewport.scrollTop += rect.top - edge + rect.height * position.anchor.fraction;
        return;
      }
    }
  }
  viewport.scrollTop = position.end ? end * Math.min(1, position.top / position.end) : 0;
}
