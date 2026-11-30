import { OPS, Util } from "./pdfjs/pdf.mjs";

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

function textLines(content, page) {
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
