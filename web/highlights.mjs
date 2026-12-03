import { AnnotationEditorType, TextLayer } from "./pdfjs/pdf.mjs";

const readingNodes = new WeakMap();
const highlightColor = [255, 216, 54];

function mergeSpans(spans, join = () => false) {
  const sorted = spans.sort((a, b) => a[0] - b[0]);
  const result = [];
  for (const [from, to] of sorted) {
    const last = result.at(-1);
    if (last && (last[1] >= from || join(last[1], from))) last[1] = Math.max(last[1], to);
    else result.push([from, to]);
  }
  return result;
}

export function appendReadingText(parent, block, highlights) {
  const spans = [];
  for (const source of block.sources) {
    const matches = highlights?.get(source.item);
    if (!matches) continue;
    let from = -1;
    for (let i = 0; i <= source.starts.length; i++) {
      const marked = i < source.starts.length &&
        matches.some(([first, last]) => source.starts[i] < last && source.ends[i] > first);
      if (marked && from < 0) from = i;
      if (!marked && from >= 0) {
        spans.push([source.from + from, source.from + i]);
        from = -1;
      }
    }
  }
  const append = (element, from, to) => {
    if (from === to) return;
    const node = document.createTextNode(block.text.slice(from, to));
    readingNodes.set(node, { block, from });
    element.append(node);
  };
  let previous = 0;
  for (const [from, to] of mergeSpans(spans, (left, right) => !block.text.slice(left, right).trim())) {
    append(parent, previous, from);
    const mark = document.createElement("mark");
    mark.className = "pdf-highlight";
    append(mark, from, to);
    parent.append(mark);
    previous = to;
  }
  append(parent, previous, block.text.length);
}

function* selectedParts(range) {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (to > from) yield { node, from, to };
  }
}

function sourceSelection(range) {
  const selections = new Map();
  for (const { node, from, to } of selectedParts(range)) {
    const mapping = readingNodes.get(node);
    if (!mapping) continue;
    for (const source of mapping.block.sources) {
      const start = Math.max(mapping.from + from, source.from) - source.from;
      const end = Math.min(mapping.from + to, source.to) - source.from;
      if (start >= end) continue;
      if (!selections.has(source.item)) selections.set(source.item, []);
      selections.get(source.item).push([source.starts[start], source.ends[end - 1]]);
    }
  }
  return selections;
}

function appendNormalized(target, character, position) {
  for (let part of character.normalize("NFKC")) {
    if (/\s/u.test(part)) {
      if (!target.text || target.text.endsWith(" ")) continue;
      part = " ";
    }
    target.text += part;
    for (let i = 0; i < part.length; i++) target.offsets.push(position);
  }
}

function exactTextSelection(value, text) {
  const query = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
  const spans = new Map();
  if (!query) return spans;
  const original = { text: "", offsets: [] };
  let itemIndex = 0;
  for (const item of text.items) {
    if (typeof item.str !== "string") continue;
    let from = 0;
    for (const character of item.str) {
      const to = from + character.length;
      appendNormalized(original, character, { itemIndex, from, to });
      from = to;
    }
    if (item.hasEOL) appendNormalized(original, " ", null);
    itemIndex++;
  }
  const start = original.text.indexOf(query);
  if (start < 0 || original.text.indexOf(query, start + 1) >= 0) return spans;
  for (const position of original.offsets.slice(start, start + query.length)) {
    if (!position) continue;
    if (!spans.has(position.itemIndex)) spans.set(position.itemIndex, []);
    spans.get(position.itemIndex).push([position.from, position.to]);
  }
  return spans;
}

function textRects(node, from, to) {
  const range = new Range();
  range.setStart(node, from);
  range.setEnd(node, to);
  return [...range.getClientRects()];
}

export function prepareTextLayer(frame, selectable, page, geometry, text) {
  const resize = () => selectable.style.setProperty("--total-scale-factor",
    (frame.clientWidth / geometry.width) * geometry.userUnit);
  selectable.dataset.rotation = String(geometry.rotation);
  resize();
  const layer = new TextLayer({
    container: selectable, textContentSource: text,
    viewport: page.getViewport({ scale: frame.clientWidth / geometry.width, rotation: 0 })
  });
  return { layer, resize };
}

async function withMeasuredText(state, use) {
  const frame = document.createElement("div");
  frame.className = "original-page measure-source-page";
  frame.style.width = state.geometry.width + "px";
  frame.style.height = state.geometry.height + "px";
  const text = document.createElement("div");
  text.className = "textLayer";
  frame.append(text);
  document.body.append(frame);
  try {
    const { layer } = prepareTextLayer(frame, text, state.page, state.geometry, state.text);
    await layer.render();
    return use(layer.textDivs, frame);
  } finally {
    frame.remove();
  }
}

function frameBoxes(rectangles, frame, geometry) {
  const origin = frame.getBoundingClientRect();
  const scale = frame.clientWidth / geometry.width;
  const clamp = (value, max) => Math.max(0, Math.min(value, max));
  return rectangles.map(rect => ({
    left: clamp((rect.left - origin.left) / scale, geometry.width),
    top: clamp((rect.top - origin.top) / scale, geometry.height),
    right: clamp((rect.right - origin.left) / scale, geometry.width),
    bottom: clamp((rect.bottom - origin.top) / scale, geometry.height)
  })).filter(box => box.right - box.left > .2 && box.bottom - box.top > .2);
}

function mergeBoxes(boxes) {
  boxes.sort((a, b) => a.top - b.top || a.left - b.left);
  const merged = [];
  for (const box of boxes) {
    const sameLine = merged.find(other =>
      Math.abs(box.top - other.top) <= 1.2 && Math.abs(box.bottom - other.bottom) <= 1.2 &&
      box.left <= other.right + .65 && box.right >= other.left - .65);
    if (!sameLine) merged.push(box);
    else {
      sameLine.left = Math.min(box.left, sameLine.left);
      sameLine.right = Math.max(box.right, sameLine.right);
      sameLine.top = Math.min(box.top, sameLine.top);
      sameLine.bottom = Math.max(box.bottom, sameLine.bottom);
    }
  }
  return merged;
}

export async function selectedPageBoxes(range, state, exactText) {
  if (state.frame) {
    const rectangles = [];
    for (const { node, from, to } of selectedParts(range))
      if (state.frame.contains(node)) rectangles.push(...textRects(node, from, to));
    return mergeBoxes(frameBoxes(rectangles, state.frame, state.geometry));
  }
  const spans = exactText === undefined ? sourceSelection(range) : exactTextSelection(exactText, state.text);
  if (!spans.size) return [];
  return withMeasuredText(state, (divs, frame) => {
    const rectangles = [];
    for (const [item, intervals] of spans) {
      const node = divs[item]?.firstChild;
      if (!node) continue;
      for (const [from, to] of mergeSpans(intervals)) rectangles.push(...textRects(node, from, to));
    }
    return mergeBoxes(frameBoxes(rectangles, frame, state.geometry));
  });
}

function bounds(points) {
  return {
    left: Math.min(...points.map(point => point[0])),
    right: Math.max(...points.map(point => point[0])),
    top: Math.min(...points.map(point => point[1])),
    bottom: Math.max(...points.map(point => point[1]))
  };
}

function corners(box) {
  return [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]];
}

export function createPdfHighlight(boxes, geometry, pageIndex, contents) {
  const quadPoints = new Float32Array(boxes.length * 8);
  const outlines = [];
  const pdfBoxes = boxes.map(box => bounds(corners(box).map(point => geometry.convertToPdfPoint(...point))));
  for (const [index, box] of pdfBoxes.entries()) {
    const { left, right, top: low, bottom: high } = box;
    quadPoints.set([left, high, right, high, left, low, right, low], index * 8);
    outlines.push([left, high, right, high, right, low, left, low]);
  }
  const annotation = {
    annotationType: AnnotationEditorType.HIGHLIGHT, pageIndex, color: highlightColor,
    date: new Date(), opacity: .48, rotation: 0, quadPoints, outlines,
    rect: [Math.min(...pdfBoxes.map(box => box.left)), Math.min(...pdfBoxes.map(box => box.top)),
      Math.max(...pdfBoxes.map(box => box.right)), Math.max(...pdfBoxes.map(box => box.bottom))]
  };
  if (contents) {
    const { pageX, pageWidth } = geometry.rawDims;
    const right = pageX + pageWidth + 1;
    const top = annotation.rect[3];
    annotation.popup = { contents, rect: [right, top - 100, right + 180, top] };
  }
  return annotation;
}

function annotationBoxes(annotation, geometry) {
  const boxes = [];
  const points = annotation.quadPoints;
  if (points?.length >= 8) {
    for (let offset = 0; offset + 7 < points.length; offset += 8) {
      const coordinates = [];
      for (let i = offset; i < offset + 8; i += 2)
        coordinates.push(geometry.convertToViewportPoint(points[i], points[i + 1]));
      boxes.push(bounds(coordinates));
    }
  } else if (annotation.rect?.length === 4) {
    const [left, top, right, bottom] = annotation.rect;
    boxes.push(bounds(corners({ left, top, right, bottom }).map(point => geometry.convertToViewportPoint(...point))));
  }
  return boxes.filter(box => [box.left, box.top, box.right, box.bottom].every(Number.isFinite));
}

export function isHighlight(annotation) {
  return annotation.subtype === "Highlight" && !annotation.hidden;
}

export function readPageNotes(annotations, geometry) {
  return annotations.filter(annotation => !annotation.hidden &&
    (annotation.subtype === "Highlight" || annotation.subtype === "Text") && annotation.contentsObj?.str?.trim())
    .map(annotation => ({
      id: annotation.id,
      contents: annotation.contentsObj.str,
      boxes: isHighlight(annotation) ? annotationBoxes(annotation, geometry) : []
    }));
}

export async function readingHighlights(state, annotations) {
  const notes = new Map(state.notes.map(note => [note.id, note]));
  const boxes = annotations.filter(isHighlight).flatMap(annotation => {
    const note = notes.get(annotation.id);
    return (note?.boxes ?? annotationBoxes(annotation, state.geometry)).map(box => ({ ...box, note }));
  });
  if (!boxes.length) return null;
  return withMeasuredText(state, (divs, frame) => {
    const highlights = new Map();
    const noteSpans = new Map();
    for (let item = 0; item < divs.length; item++) {
      const node = divs[item].firstChild;
      if (!node?.length) continue;
      const [whole] = frameBoxes([divs[item].getBoundingClientRect()], frame, state.geometry);
      if (!whole) continue;
      const candidates = boxes.filter(box => whole.left < box.right + 1 && whole.right > box.left - 1 &&
        whole.top < box.bottom + 1 && whole.bottom > box.top - 1);
      if (!candidates.length) continue;
      const matches = [];
      let offset = 0;
      for (const character of node.textContent) {
        const end = offset + character.length;
        const rectangles = frameBoxes(textRects(node, offset, end), frame, state.geometry);
        let marked = false;
        for (const box of candidates) {
          const inside = rectangles.some(rect => {
            const x = (rect.left + rect.right) / 2;
            const y = (rect.top + rect.bottom) / 2;
            return x >= box.left - .3 && x <= box.right + .3 && y >= box.top && y <= box.bottom;
          });
          if (!inside) continue;
          marked = true;
          if (!box.note) continue;
          if (!noteSpans.has(box.note)) noteSpans.set(box.note, new Map());
          const items = noteSpans.get(box.note);
          if (!items.has(item)) items.set(item, []);
          items.get(item).push([offset, end]);
        }
        if (marked) matches.push([offset, end]);
        offset = end;
      }
      if (matches.length) highlights.set(item, mergeSpans(matches));
    }
    for (const items of noteSpans.values())
      for (const [item, intervals] of items) items.set(item, mergeSpans(intervals));
    return { highlights, noteSpans };
  });
}

function characterRange(node, from, to = from + 1) {
  const range = new Range();
  range.setStart(node, from);
  range.setEnd(node, to);
  return range;
}

function mappedNoteAnchor(rendered, spans) {
  for (let index = rendered.length - 1; index >= 0; index--) {
    const { node, block } = rendered[index];
    let last = -1;
    for (const source of block.sources) {
      const intervals = spans.get(source.item);
      if (!intervals) continue;
      const end = source.starts.findLastIndex((start, offset) =>
        /\S/u.test(block.text[source.from + offset]) &&
        intervals.some(([from, to]) => start < to && source.ends[offset] > from));
      if (end >= 0) last = Math.max(last, source.from + end);
    }
    if (last < 0) continue;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const { from = Infinity } = readingNodes.get(text) ?? {};
      if (last >= from && last < from + text.length)
        return { node, range: characterRange(text, last - from) };
    }
  }
  return null;
}

function unmappedNoteAnchor(rendered, quote, box) {
  let anchor;
  for (const { node, block } of rendered) {
    if (!block.unmapped) continue;
    const region = block.region;
    if (region && (region.right < box.left || region.left > box.right ||
        region.bottom < box.top || region.top > box.bottom)) continue;
    const contents = { text: "", offsets: [] };
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (text.parentElement.closest(".inline-formula, .original-symbol")) {
        appendNormalized(contents, "\u0000", null);
        continue;
      }
      let from = 0;
      for (const character of text.data) {
        const to = from + character.length;
        appendNormalized(contents, character, { text, from, to });
        from = to;
      }
    }
    const start = contents.text.indexOf(quote);
    if (start < 0) continue;
    if (anchor || contents.text.indexOf(quote, start + 1) >= 0) return null;
    const last = contents.offsets[start + quote.length - 1];
    anchor = { node, range: characterRange(last.text, last.from, last.to) };
  }
  return anchor;
}

export function readingNoteAnchors(rendered, noteSpans, text) {
  if (!noteSpans?.size) return [];
  const items = text.items.filter(item => typeof item.str === "string");
  const anchors = [];
  for (const [note, spans] of noteSpans) {
    let anchor = mappedNoteAnchor(rendered, spans);
    if (!anchor) {
      const quote = [...spans].flatMap(([item, intervals]) =>
        intervals.map(([from, to]) => items[item].str.slice(from, to)))
        .join(" ").normalize("NFKC").replace(/\s+/gu, " ").trim();
      if (quote) anchor = unmappedNoteAnchor(rendered, quote, note.boxes.at(-1));
    }
    if (anchor) anchors.push({ ...anchor, note });
  }
  return anchors;
}
