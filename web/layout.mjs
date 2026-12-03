import { OPS, Util } from "./pdfjs/pdf.mjs";
import { formulaInBox, missingGlyphs, recoverGlyphs, stripScripts } from "./glyph-repair.mjs";
import { invalidFormula, missingFormula, removeMathDelimiters, stripMissingMarkup, typesetFormula,
  unresolvedGlyph } from "./inline-math.mjs";

const identity = [1, 0, 0, 1, 0, 0];
const captionPattern = /^(?:(?:fig(?:ure)?\.?|scheme|plate)\s*(?:[A-Z]?\d+|[IVXLCDM]+)(?=\b|[.：:])|图\s*[A-Z]?\d+)/iu;
const tableCaptionPattern = /^(?:table\s*[A-Z]?\d+\b|表\s*\d+)/iu;
const rasterOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintJpegXObject].filter(Boolean));

function rectangle(matrix, x0, y0, x1, y1) {
  const points = [[x0, y0], [x0, y1], [x1, y0], [x1, y1]];
  for (const point of points) Util.applyTransform(point, matrix);
  return {
    left: Math.min(...points.map(p => p[0])), right: Math.max(...points.map(p => p[0])),
    top: Math.min(...points.map(p => p[1])), bottom: Math.max(...points.map(p => p[1]))
  };
}

function width(box) { return box.right - box.left; }
function height(box) { return box.bottom - box.top; }
function area(box) { return width(box) * height(box); }
function horizontalOverlap(a, b) { return Math.min(a.right, b.right) - Math.max(a.left, b.left); }
function verticalOverlap(a, b) { return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); }

function union(a, b) {
  return {
    left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
    top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom)
  };
}

function clip(box, page, padding = 0) {
  return {
    left: Math.max(0, box.left - padding), top: Math.max(0, box.top - padding),
    right: Math.min(page.width, box.right + padding), bottom: Math.min(page.height, box.bottom + padding)
  };
}

function pageGraphics(list, page) {
  const stack = [];
  const rasters = [];
  const paths = [];
  let matrix = identity;
  function addImage(transform) {
    const box = clip(rectangle(transform, 0, 0, 1, 1), page);
    if (width(box) >= 24 && height(box) >= 18 && area(box) >= 750) rasters.push(box);
  }
  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i];
    const args = list.argsArray[i];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) {
      stack.push(matrix);
      if (op === OPS.paintFormXObjectBegin && args[0]) matrix = Util.transform(matrix, args[0]);
      if (op === OPS.beginGroup && args[0]?.matrix) matrix = Util.transform(matrix, args[0].matrix);
      continue;
    }
    if (op === OPS.restore || op === OPS.paintFormXObjectEnd || op === OPS.endGroup) {
      matrix = stack.pop() ?? identity;
      continue;
    }
    if (op === OPS.transform) {
      matrix = Util.transform(matrix, args);
      continue;
    }
    const transform = Util.transform(page.transform, matrix);
    if (rasterOps.has(op)) addImage(transform);
    if (op === OPS.paintInlineImageXObjectGroup) {
      for (const image of args[1]) addImage(Util.transform(transform, image.transform));
    }
    if (op === OPS.paintImageXObjectRepeat) {
      const [, scaleX, scaleY, positions] = args;
      for (let j = 0; j < positions.length; j += 2) {
        addImage(Util.transform(transform, [scaleX, 0, 0, scaleY, positions[j], positions[j + 1]]));
      }
    }
    if (op === OPS.constructPath && args[2]?.length === 4) {
      const box = clip(rectangle(transform, ...args[2]), page);
      if ((width(box) >= 8 || height(box) >= 8) && area(box) < page.width * page.height * .78)
        paths.push(box);
    }
  }
  const unique = rasters.filter((a, i) => !rasters.slice(0, i).some(b =>
    Math.max(0, horizontalOverlap(a, b)) * Math.max(0, verticalOverlap(a, b)) > Math.max(area(a), area(b)) * .9));
  return { rasters: unique, paths };
}

function sourceText(raw, item) {
  const whitespace = /[\u0000-\u001f\u007f\s]/u;
  let text = "";
  const starts = [];
  const ends = [];
  for (let offset = 0; offset < raw.length; offset++) {
    const character = raw[offset];
    if (character === "\u00ad") continue;
    if (whitespace.test(character)) {
      if (!text) continue;
      if (text.endsWith(" ")) {
        ends[ends.length - 1] = offset + 1;
        continue;
      }
      text += " ";
    } else {
      text += character;
    }
    starts.push(offset);
    ends.push(offset + 1);
  }
  if (text.endsWith(" ")) {
    text = text.slice(0, -1);
    starts.pop();
    ends.pop();
  }
  return { text, sources: [{ item, from: 0, to: text.length, starts, ends }] };
}

function joinText(previous, current, separator) {
  const offset = previous.text.length + separator.length;
  return {
    text: previous.text + separator + current.text,
    sources: previous.sources.concat(current.sources.map(source => ({
      ...source, from: source.from + offset, to: source.to + offset
    })))
  };
}

function textLines(content, page, region) {
  const items = [];
  let itemIndex = 0;
  for (const item of content.items) {
    if (typeof item.str !== "string") continue;
    const source = sourceText(item.str, itemIndex++);
    if (!source.text) continue;
    const [a, b, c, d, x, y] = Util.transform(page.transform, item.transform);
    const size = Math.hypot(c, d) || item.height;
    if (size < 2 || Math.abs(b) > Math.abs(a) * .4) continue;
    const left = Math.floor(x * 10) / 10;
    const right = left + item.width * page.scale * page.userUnit;
    if (region) {
      const centerX = (left + right) / 2;
      const centerY = y - size * .32;
      if (centerX < region.left || centerX > region.right || centerY < region.top || centerY > region.bottom) continue;
    }
    const bold = /bold|black|heavy|semibold/iu.test(item.fontName + " " +
      (content.styles[item.fontName]?.fontFamily ?? ""));
    items.push({ ...source, size, left, right, baseline: y, bold });
  }
  items.sort((a, b) => a.baseline - b.baseline || a.left - b.left);
  const rows = [];
  for (const item of items) {
    const row = rows.at(-1);
    if (row && Math.abs(item.baseline - row.y) <= Math.max(1.6, Math.min(row.size, item.size) * .32)) {
      row.items.push(item);
    } else {
      rows.push({ y: item.baseline, size: item.size, items: [item] });
    }
  }

  const middle = page.width / 2;
  const segments = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.left - b.left);
    const groups = [[]];
    for (const item of row.items) {
      const group = groups.at(-1);
      const previous = group.at(-1);
      if (previous) {
        const gap = item.left - previous.right;
        const acrossGutter = item.left >= middle - 4 && previous.right <= middle + 4;
        if (gap > Math.max(23, row.size * 2.3) || (acrossGutter && gap > Math.max(9, row.size)))
          groups.push([]);
      }
      groups.at(-1).push(item);
    }
    for (const group of groups) {
      const size = Math.max(...group.map(item => item.size));
      const text = group.reduce((combined, item, index) => {
        const previous = group[index - 1];
        if (!previous) return item;
        const tight = item.left - previous.right < size * .12;
        const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(previous.text) &&
          /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(item.text);
        const separator = tight || eastAsian || /^[,.:;!?，。！？、）)\]]/u.test(item.text) ? "" : " ";
        return joinText(combined, item, separator);
      }, null);
      segments.push({
        kind: "line", row, text: text.text, sources: text.sources, size, bold: group[0].bold,
        left: group[0].left, right: Math.max(...group.map(item => item.right)),
        top: row.y - size * .82, bottom: row.y + size * .18
      });
    }
  }
  return segments;
}

function columnBoundary(lines, page) {
  const middle = page.width / 2;
  const left = lines.filter(x => x.left < page.width * .26 && x.right <= middle + 7 && width(x) > page.width * .16);
  const right = lines.filter(x => x.left >= middle - 7 && x.left < page.width * .7 && width(x) > page.width * .16);
  if (left.length < 4 || right.length < 4) return null;
  const range = values => ({ top: Math.min(...values.map(x => x.top)), bottom: Math.max(...values.map(x => x.bottom)) });
  if (verticalOverlap(range(left), range(right)) < Math.min(65, page.height * .09)) return null;
  const rightEdges = left.map(line => line.right).sort((a, b) => a - b);
  const leftEdges = right.map(line => line.left).sort((a, b) => a - b);
  return (rightEdges[Math.floor(rightEdges.length * .82)] + leftEdges[Math.floor(leftEdges.length * .22)]) / 2;
}

function joinRows(lines, separator) {
  if (separator !== null) return lines;
  const rows = [];
  for (const line of lines) {
    const previous = rows.at(-1);
    if (previous?.row === line.row) {
      rows[rows.length - 1] = { ...previous, ...union(previous, line), ...joinText(previous, line, " ") };
    } else {
      rows.push(line);
    }
  }
  return rows;
}

function columnOf(box, separator) {
  if (separator === null) return 0;
  if (box.left < separator - 15 && box.right > separator + 15) return 0;
  return (box.left + box.right) / 2 < separator ? -1 : 1;
}

function figureNear(box, caption, separator) {
  const column = columnOf(caption, separator);
  if (column !== 0 && columnOf(box, separator) !== column) return false;
  const overlap = horizontalOverlap(box, caption);
  return overlap > Math.min(width(box), width(caption)) * .22 ||
    Math.abs(box.left - caption.left) < 28;
}

function gapToCaption(box, caption) {
  if (box.bottom <= caption.top + 3) return Math.max(0, caption.top - box.bottom);
  if (box.top >= caption.bottom - 3) return Math.max(0, box.top - caption.bottom) + 7;
  return Infinity;
}

function vectorFigure(caption, paths, lines, separator, page) {
  const candidates = paths.filter(path => figureNear(path, caption, separator) &&
    gapToCaption(path, caption) <= 230 && width(path) < page.width * .9);
  const nearby = candidates.filter(path => gapToCaption(path, caption) <= 58);
  for (const seed of nearby.sort((a, b) => gapToCaption(a, caption) - gapToCaption(b, caption))) {
    if (width(seed) < 30 && height(seed) < 26) continue;
    let box = seed;
    const above = seed.bottom <= caption.top + 3;
    for (let round = 0; round < 5; round++) {
      for (const path of candidates) {
        if ((path.bottom <= caption.top + 3) !== above) continue;
        if (horizontalOverlap(path, box) >= -12 && verticalOverlap(path, box) >= -16) box = union(box, path);
      }
    }
    if (width(box) < 42 || height(box) < 30 || area(box) < 2000) continue;
    const expanded = clip(box, page, 11);
    const between = lines.some(line =>
      line !== caption && width(line) > width(box) * .55 &&
      horizontalOverlap(line, box) > width(line) * .4 &&
      (above ? line.top >= expanded.bottom && line.bottom <= caption.top
        : line.bottom <= expanded.top && line.top >= caption.bottom));
    if (!between) return expanded;
  }
  return null;
}

function collectFigures(lines, graphics, separator, page) {
  const captions = lines.filter(line => captionPattern.test(line.text));
  const figures = graphics.rasters.map(box => ({ ...box, kind: "figure", captions: [] }));
  const suppressed = new Set();
  for (const caption of captions) {
    if (suppressed.has(caption)) continue;
    const choices = figures.filter(box => !box.captions.length && figureNear(box, caption, separator))
      .map(box => ({ box, gap: gapToCaption(box, caption) })).filter(value => value.gap < 54)
      .sort((a, b) => a.gap - b.gap);
    let figure = choices[0]?.box;
    if (!figure) {
      const box = vectorFigure(caption, graphics.paths, lines, separator, page);
      if (!box) continue;
      figure = { ...box, kind: "figure", captions: [], vector: true };
      figures.push(figure);
    }
    const captionLines = [caption];
    const possibleContinuation = lines.filter(line => line.top > caption.top + 2 &&
      line.top < caption.bottom + caption.size * 5 &&
      columnOf(line, separator) === columnOf(caption, separator))
      .sort((a, b) => a.top - b.top);
    for (const line of possibleContinuation) {
      const previous = captionLines.at(-1);
      if (line.top - previous.bottom > caption.size * .65 ||
          Math.abs(line.size - caption.size) > .8 ||
          Math.abs(line.left - caption.left) > 18 || captionPattern.test(line.text) ||
          tableCaptionPattern.test(line.text) || line.top >= figure.top && line.top < figure.bottom) break;
      if (/[.!?。！？]$/u.test(previous.text) && width(previous) < width(caption) * .75) break;
      captionLines.push(line);
    }
    figure.captions = captionLines;
    for (const line of captionLines) suppressed.add(line);
    if (figure.vector) {
      for (const line of lines) {
        if (horizontalOverlap(line, figure) >= width(line) * .85 &&
            verticalOverlap(line, figure) >= height(line) * .8) suppressed.add(line);
      }
    }
  }
  return { figures, text: lines.filter(line => !suppressed.has(line)) };
}

function readingOrder(items, separator) {
  const vertically = (a, b) => a.top - b.top || a.left - b.left;
  if (separator === null) return items.sort(vertically);
  const spanning = items.filter(item => columnOf(item, separator) === 0).sort(vertically);
  const left = items.filter(item => columnOf(item, separator) === -1).sort(vertically);
  const right = items.filter(item => columnOf(item, separator) === 1).sort(vertically);
  const ordered = [];
  let l = 0;
  let r = 0;
  for (const item of spanning) {
    while (l < left.length && left[l].top < item.top - 2) ordered.push(left[l++]);
    while (r < right.length && right[r].top < item.top - 2) ordered.push(right[r++]);
    ordered.push(item);
  }
  return ordered.concat(left.slice(l), right.slice(r));
}

function appendLine(previous, current) {
  const hyphenated = /[-‐]$/u.test(previous.text) && /^\p{Ll}/u.test(current.text);
  const ideographs = /\p{Script=Han}$/u.test(previous.text) && /^\p{Script=Han}/u.test(current.text);
  return joinText(previous, current, hyphenated || ideographs ? "" : " ");
}

function paragraphs(items, separator, pageNumber, text) {
  const sizes = text.map(line => line.size).sort((a, b) => a - b);
  const typicalSize = sizes[Math.floor(sizes.length / 2)] ?? 11;
  const blocks = [];
  let lastLine;
  for (const item of items) {
    if (item.kind === "figure") {
      const captionSource = item.captions.reduce((a, b) => a ? appendLine(a, b) : b, null);
      blocks.push({ ...item, caption: captionSource?.text ?? "", captionSource });
      lastLine = undefined;
      continue;
    }
    const isCaption = captionPattern.test(item.text) || tableCaptionPattern.test(item.text);
    const label = /^[\d.\s]*(?:abstract|introduction|methods?|results?|discussion|conclusions?|references|acknowledg[e]?ments?|摘要|引言|结论)$/iu.test(item.text);
    const kind = isCaption ? "caption" :
      pageNumber === 1 && item.size >= typicalSize * 1.65 && item.top < 180 ? "title" :
      label || (item.size >= typicalSize * 1.18 || item.bold) && item.text.length < 90 &&
        !/[.!?。！？]$/u.test(item.text) ? "heading" :
      item.size < typicalSize * .78 ? "small" : "paragraph";
    const prior = blocks.at(-1);
    const sameColumn = lastLine && columnOf(lastLine, separator) === columnOf(item, separator);
    const gap = lastLine ? item.top - lastLine.bottom : Infinity;
    const newIndent = lastLine && item.left - lastLine.left > typicalSize * 1.3;
    const merge = sameColumn && prior.kind === kind && gap >= -item.size * .25 && gap < item.size * .6 &&
      (kind === "title" || kind === "paragraph" || kind === "small") && !newIndent &&
      Math.abs(item.size - lastLine.size) < typicalSize * .29;
    if (merge) Object.assign(prior, appendLine(prior, item));
    else blocks.push({ kind, text: item.text, sources: item.sources });
    lastLine = item;
  }
  return blocks;
}

export function layoutPage(content, operators, page, pageNumber) {
  const segments = textLines(content, page);
  const graphics = pageGraphics(operators, page);
  const hasScan = graphics.rasters.some(box => area(box) > page.width * page.height * .72);
  if (!segments.length || (hasScan && segments.length < 4))
    return { blocks: [], hasText: false };
  const separator = columnBoundary(segments, page);
  const lines = joinRows(segments, separator);
  if (hasScan) graphics.rasters = graphics.rasters.filter(box => area(box) <= page.width * page.height * .72);
  const { figures, text } = collectFigures(lines, graphics, separator, page);
  return { blocks: paragraphs(readingOrder([...text, ...figures], separator), separator, pageNumber, text), hasText: true };
}

const mineruVisuals = new Map([["image", "图片"], ["chart", "图表"], ["table", "表格"]]);
const undecodedText = /[\uFFFD\p{Co}]/u;
const undecodedRuns = /[\uFFFD\p{Co}]+/gu;
const continuationKey = text => stripMissingMarkup(stripScripts(text)).normalize("NFKC")
  .toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export const separatesPart = part => part.join !== false && !/^[,.!?;:，。！？；：)]/u.test(part.text);
const partText = parts => parts.map((part, index) => (index && separatesPart(part) ? " " : "") + part.text).join("");
const safeText = text => {
  for (const match of missingGlyphs(text).reverse()) {
    const base = match.groups.base ?? "";
    text = text.slice(0, match.index) + base + unresolvedGlyph + text.slice(match.index + match[0].length);
  }
  return text;
};

function containsProse(latex) {
  const outsideText = latex.replace(/\\(?:text(?:rm|sf|tt)?|mbox)\s*\{[^{}]*\}/gu, "").replace(/\\[a-z]+/giu, "");
  return /\b[a-z]{3,}(?:\s+[a-z]{3,}){2}\b/iu.test(outsideText);
}

function missingGlyph(part) {
  return !part.formula && undecodedText.test(part.text);
}

const leadingSubscript = /^([A-Za-z])\s*_\s*(?:\{\s*([A-Za-z0-9])\s*\}|([A-Za-z0-9]))/du;

function normalizeMathSpelling(latex) {
  return latex.replace(/\s+/gu, "").replace(/\\(?:mathbb|mathcal|mathbf|mathrm|mathit|mathsf)\{([A-Za-z])\}/gu, "$1")
    .replace(/([_^])\{([A-Za-z0-9])\}/gu, "$1$2");
}

function checkLeadingSubscript(latex, sourceIndex, native) {
  const reference = native && leadingSubscript.exec(native);
  if (!reference || reference[1] !== sourceIndex[1]) return latex;
  const before = sourceIndex[2] ?? sourceIndex[3];
  const after = reference[2] ?? reference[3];
  if (/^\d$/u.test(before) === /^\d$/u.test(after)) return latex;
  const [start, end] = sourceIndex.indices[2] ?? sourceIndex.indices[3];
  const candidate = latex.slice(0, start) + after + latex.slice(end);
  return normalizeMathSpelling(candidate) === normalizeMathSpelling(native) ? candidate : latex;
}

function restoresGlyphs(nativeText, parts) {
  const compact = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{Sm}\p{Co}\uFFFD]/gu, "");
  const original = compact(nativeText);
  const recognized = compact(stripScripts(partText(parts.filter(part => !part.formula || !part.box))));
  if (original.length < recognized.length * .8) return false;

  // Seeing the text on both sides is insufficient if PDF.js silently omitted the symbol between them.
  const pieces = recognized.split(undecodedRuns);
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return pieces.slice(1).every((next, index) => {
    const before = escape(pieces[index].slice(-8));
    const after = escape(next.slice(0, 8));
    return Boolean(before && after && new RegExp(before + "(?!" + after + ").{1,12}" + after, "u").test(original));
  });
}

export function layoutMineruPage(content, page, pageNumber, result) {
  const [width, height] = result.page_size;
  const scaleX = page.width / width;
  const scaleY = page.height / height;
  if (Math.abs(scaleX / scaleY - 1) > .07) return null;
  const usedTextItems = new Set();
  let previousParagraph;

  function pdfBox(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return null;
    const [left, top, right, bottom] = bbox;
    const box = clip({ left: left * scaleX, top: top * scaleY, right: right * scaleX, bottom: bottom * scaleY }, page);
    return box.right > box.left && box.bottom > box.top ? box : null;
  }

  function textSource(block, isParagraph = false, nextTextBlock) {
    const region = pdfBox(block.bbox);
    const rows = [];
    for (const line of Array.isArray(block.lines) ? block.lines : []) {
      const parts = [];
      for (const span of Array.isArray(line?.spans) ? line.spans : []) {
        const text = typeof span?.content === "string" ? span.content.trim() : "";
        const box = pdfBox(span?.bbox);
        if (span?.type === "inline_equation" && !containsProse(text)) {
          parts.push(formulaPart(text, box));
        } else if (text && (span.type === "inline_equation" || span.type === "text")) {
          parts.push({ text, box });
        }
      }
      if (!parts.length) continue;
      const boxes = parts.map(part => part.box);
      const area = pdfBox(line.bbox) || (boxes.every(Boolean) ? boxes.reduce(union) : null);
      rows.push({ area, parts: parts.map(part => ({ ...part, box: part.box ?? area })) });
    }
    const parts = rows.flatMap(row => row.parts);
    const text = partText(parts);
    const hasInline = parts.some(part => part.formula) || /<s(?:ub|up)>/iu.test(text);
    const needsRepair = parts.some(missingGlyph);
    const lines = region && (!hasInline || needsRepair) ? linesInRegion(region) : [];
    const native = joinRegionLines(lines);
    if (!needsRepair) {
      if (native?.text && !undecodedText.test(native.text))
        return isParagraph ? newParagraphText(lines, region) : native;
      if (native?.text && !text) return recognizedText([{ text: native.text, box: region }], true, region);
      if (!text) return null;
      return recognizedText(parts, hasInline, region);
    }

    // Use each row first to disambiguate repeated phrases, then look across line breaks.
    const byRow = rows.flatMap(row => {
      if (!row.parts.some(missingGlyph)) return row.parts;
      const source = row.area && textInRegion(row.area);
      const repaired = recoverGlyphs(row.parts, source, content, page);
      if (!repaired.some(part => part.recovered) && source?.text &&
          !undecodedText.test(source.text) && restoresGlyphs(source.text, row.parts)) return [{ text: source.text }];
      return repaired;
    });
    const repaired = recoverGlyphs(byRow, native, content, page);
    if (!repaired.some(part => part.recovered) && native?.text && !undecodedText.test(native.text) &&
        restoresGlyphs(native.text, parts)) return isParagraph ? newParagraphText(lines, region) : native;
    if (isParagraph && repaired.some(missingGlyph)) {
      // A merged paragraph can keep the left-column box while its continuation starts in the right column.
      const next = nextTextBlock?.();
      const left = paragraphRegion(block);
      const right = pdfBox(next?.bbox);
      if (nextColumn(left, right)) {
        const first = textInRegion(left);
        const continuation = textInRegion(right);
        if (first?.text && continuation?.text) {
          return recognizedText(recoverGlyphs(repaired, appendLine(first, continuation), content, page), true, region);
        }
      }
    }
    return recognizedText(repaired, true, region);
  }

  function formulaPart(text, box) {
    const input = removeMathDelimiters(text);
    const hasSource = Boolean(input && !undecodedText.test(input));
    if (hasSource && typesetFormula(input)) {
      const index = box && leadingSubscript.exec(input);
      const latex = index ? checkLeadingSubscript(input, index, formulaInBox(content, page, box)) : input;
      return { formula: true, box, latex, text: "$" + latex + "$" };
    }
    const native = formulaInBox(content, page, box);
    if (typesetFormula(native)) return { formula: true, box, latex: native, text: "$" + native + "$" };
    return { formula: true, box, text: hasSource ? invalidFormula : missingFormula };
  }

  function linesInRegion(region) {
    return joinRows(textLines(content, page, clip(region, page, 1.5)), null);
  }

  function joinRegionLines(lines) {
    return lines.reduce((prior, line) => prior ? appendLine(prior, line) : line, null);
  }

  function textInRegion(region) {
    return joinRegionLines(linesInRegion(region));
  }

  function paragraphRegion(block) {
    const region = pdfBox(block.bbox);
    const middle = page.width / 2;
    if (!region || region.right <= middle + 7) return region;
    const firstLine = pdfBox(block.lines?.[0]?.bbox);
    if (firstLine && firstLine.right <= middle + 7) return { ...region, right: Math.max(middle, firstLine.right) };
    return region;
  }

  function nextColumn(left, right) {
    const middle = page.width / 2;
    return left && right && left.right < right.left && left.right <= middle + 7 && right.left >= middle - 7;
  }

  function crossColumnPrefix(lines, region) {
    const previous = previousParagraph;
    if (!previous?.unmapped || !lines.length || !nextColumn(previous.region, region)) return 0;
    const displayed = continuationKey(previous.text);
    const original = continuationKey(textInRegion(previous.region)?.text ?? "");
    let prefix = "";
    let consumed = 0;
    for (const [index, line] of lines.entries()) {
      prefix += continuationKey(line.text);
      if (prefix.length > displayed.length - 24) break;
      if (prefix.length < 32 || !displayed.endsWith(prefix) || original.includes(prefix)) continue;
      // Confirm that the words immediately before the merged continuation came from the left column.
      const end = displayed.length - prefix.length;
      if (original.slice(-96).includes(displayed.slice(end - 24, end))) consumed = index + 1;
    }
    return consumed;
  }

  function newParagraphText(lines, region) {
    const unseen = lines.filter(line => line.sources.some(source => !usedTextItems.has(source.item)));
    return joinRegionLines(unseen.slice(crossColumnPrefix(unseen, region)));
  }

  function recognizedText(parts, inline, region) {
    const text = { text: safeText(partText(parts)), sources: [], unmapped: true, region };
    if (inline) text.inline = parts.map(part => ({ ...part, box: part.box ?? region, text: safeText(part.text) }));
    return text;
  }

  const blocks = [];
  let titleSeen = false;
  function addBlock(block, nextTextBlock) {
    if (!block) return;
    const type = block.type;
    const children = Array.isArray(block.blocks) ? block.blocks : [];
    if (type === "interline_equation" || type === "equation") {
      const box = pdfBox(block.bbox);
      if (box) blocks.push({ ...clip(box, page, 1.5), kind: "figure", visualLabel: "公式" });
      return;
    }
    if (mineruVisuals.has(type)) {
      const bodies = children.filter(child => child?.type === type + "_body");
      const boxes = bodies.map(body => pdfBox(body.bbox)).filter(Boolean);
      const body = boxes.length ? boxes.reduce(union) : pdfBox(block.bbox);
      if (!body) return;
      const captions = children.filter(child => child?.type === type + "_caption" || child?.type === type + "_footnote");
      const captionSource = boxes.length ? captions.map(caption => textSource(caption)).filter(Boolean).reduce((prior, next) => {
        if (!prior) return next;
        const combined = { ...appendLine(prior, next), unmapped: prior.unmapped || next.unmapped };
        if (prior.inline || next.inline)
          combined.inline = [...(prior.inline ?? [{ text: prior.text }]), ...(next.inline ?? [{ text: next.text }])];
        return combined;
      }, null) : null;
      blocks.push({ ...body, kind: "figure", visualLabel: mineruVisuals.get(type),
        caption: captionSource?.text ?? "", captionSource });
      return;
    }
    if (children.length) {
      addBlocks(children);
      return;
    }
    const kind = type === "title" ? (pageNumber === 1 && !titleSeen ? "title" : "heading") :
      type === "page_footnote" ? "small" : "paragraph";
    const source = textSource(block, kind === "paragraph", nextTextBlock);
    if (!source) return;
    if (type === "title") titleSeen = true;
    blocks.push({ ...source, kind });
    if (kind === "paragraph") {
      previousParagraph = { region: paragraphRegion(block), text: source.text, unmapped: source.unmapped };
      for (const item of source.sources) usedTextItems.add(item.item);
    } else previousParagraph = null;
  }

  function addBlocks(items) {
    for (const [index, block] of items.entries()) {
      addBlock(block, () => items.slice(index + 1).find(candidate => candidate?.type === "text"));
    }
  }
  addBlocks(result.para_blocks);
  return blocks.length ? { blocks, hasText: true } : null;
}
