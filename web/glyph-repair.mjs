import { Util } from "./pdfjs/pdf.mjs";

const unknown = String.raw`[\uFFFD\p{Co}]+`;
const missingScript = String.raw`\s*<s(?:ub|up)>\s*` + unknown + String.raw`\s*</s(?:ub|up)>`;
const missingRuns = new RegExp(String.raw`(?<![\p{L}\p{N}])(?<base>[\p{L}\p{N}])` + missingScript +
  "|" + unknown + "(?:" + missingScript + ")?", "giu");
export const missingGlyphs = text => [...text.matchAll(missingRuns)];
export const stripScripts = text => text.replace(/<\/?s(?:ub|up)>/giu, "");

const matchable = character => character.normalize("NFKC").toLowerCase()
  .replace(/[^\p{L}\p{N}\p{Sm}.,:;!?()[\]{}]/gu, "");
const mathLetter = /[\u{1D400}-\u{1D7FF}]/u;
const nativeOperators = new Map([
  ["−", "-"], ["±", "\\pm "], ["×", "\\times "], ["·", "\\cdot "], ["÷", "\\div "],
  ["∈", "\\in "], ["∉", "\\notin "], ["≤", "\\le "], ["≥", "\\ge "], ["≠", "\\ne "],
  ["∞", "\\infty "], ["→", "\\to "], ["{", "\\{"], ["}", "\\}"], ["|", "\\vert "]
]);
const relation = /^[=<>≤≥≠∈∉]$/u;

function scriptAt(piece, base) {
  const isScript = piece.size < base.size * .92 && Math.abs(piece.y - base.y) > base.size * .085;
  return isScript ? (piece.y > base.y ? "_" : "^") : "";
}

function mathRuns(pieces, base) {
  const runs = [];
  for (const piece of pieces) {
    const script = scriptAt(piece, base);
    const prior = runs.at(-1);
    if (prior?.script === script) prior.text += piece.text;
    else runs.push({ script, text: piece.text });
  }
  return runs;
}

const mathFromRuns = runs => runs.map(run => run.script ? run.script + "{" + run.text + "}" : run.text).join("");

export function formulaInBox(content, page, box) {
  if (!box) return null;
  const tolerance = 1.25;
  const pieces = [];
  for (const item of content.items) {
    const raw = item.str?.trim();
    if (!raw) continue;
    const [a, b, c, d, x, y] = Util.transform(page.transform, item.transform);
    const size = Math.hypot(c, d);
    const right = x + item.width * page.scale * page.userUnit;
    const center = y - size * .32;
    if (center < box.top - tolerance || center > box.bottom + tolerance ||
        x >= box.right || right <= box.left) continue;
    // Text runs which straddle the formula box do not identify individual characters safely.
    if (!size || Math.abs(b) > Math.abs(a) * .2 || x < box.left - tolerance || right > box.right + tolerance)
      return null;
    const text = raw.normalize("NFC").replace(/\s/gu, "")
      .replace(/[\u{1D434}-\u{1D467}ℎ]/gu, character => character.normalize("NFKC"));
    pieces.push({ text, x, right, y, size });
  }
  if (!pieces.length) return null;
  pieces.sort((a, b) => a.x - b.x);
  const base = pieces.reduce((largest, piece) => piece.size > largest.size ? piece : largest);
  const edgeTolerance = Math.max(2, base.size * .4);
  if (box.bottom - box.top > base.size * 2.2 || scriptAt(pieces[0], base) ||
      pieces[0].x - box.left > edgeTolerance || box.right - pieces.at(-1).right > edgeTolerance) return null;
  const text = pieces.map(piece => piece.text).join("");
  const runs = mathRuns(pieces, base);
  if ([...text].length > 36 || runs.some(run => /[A-Za-z]{3}/u.test(run.text))) return null;
  if ([...text].some(symbol => !nativeOperators.has(symbol) && !/^[\p{L}\p{N}()[\].,:=+\-/*<>!]$/u.test(symbol)))
    return null;
  for (const [index, piece] of pieces.entries()) {
    const prior = pieces[index - 1];
    const script = scriptAt(piece, base);
    const gapLimit = prior && (relation.test(prior.text) || relation.test(piece.text)) ? .56 : .5;
    // Stacked and overlapping runs require formula structure, which the text layer does not contain.
    if (Math.abs(piece.y - base.y) > base.size * (script ? .47 : .13) ||
        prior && (prior.right - piece.x > tolerance || piece.x - prior.right > base.size * gapLimit)) return null;
  }
  const encoded = runs.map(run => ({ ...run,
    text: [...run.text].map(symbol => nativeOperators.get(symbol) ?? symbol).join("")
  }));
  return mathFromRuns(encoded);
}

function nativeCharacters(text) {
  let compact = "";
  const offsets = [];
  let index = 0;
  for (const character of text) {
    const value = matchable(character);
    compact += value;
    for (let count = 0; count < value.length; count++) offsets.push({ start: index, end: index + character.length });
    index += character.length;
  }
  return { compact, offsets };
}

function uniqueGap(text, left, right) {
  let match;
  for (let index = text.indexOf(left); index !== -1; index = text.indexOf(left, index + 1)) {
    const start = index + left.length;
    const end = text.indexOf(right, start);
    if (end <= start || end - start > 8 || !/^[\p{L}\p{N}\p{Sm}]+$/u.test(text.slice(start, end))) continue;
    if (match) return null;
    match = [start, end];
  }
  return match;
}

function alignWholeLine(part, glyphs, original) {
  if (glyphs.length < 2 || glyphs.length > 8) return null;
  const pieces = [];
  let from = 0;
  for (const glyph of glyphs) {
    pieces.push(matchable(stripScripts(part.slice(from, glyph.index))));
    from = glyph.index + glyph[0].length;
  }
  pieces.push(matchable(stripScripts(part.slice(from))));
  if (pieces.join("").length < 12 || pieces.slice(1, -1).some(piece => !piece)) return null;
  const escaped = pieces.map(piece => piece.replace(/[.*+?^$(){}|[\]\\]/gu, "\\$&"));
  const pattern = gap => new RegExp("^" + escaped.join("(" + gap + ")") + "$", "du");
  const greedy = pattern("[\\p{L}\\p{N}\\p{Sm}]{1,4}").exec(original)?.indices;
  const shortest = pattern("[\\p{L}\\p{N}\\p{Sm}]{1,4}?").exec(original)?.indices;
  if (!greedy || !shortest || greedy.some(([start, end], index) =>
    start !== shortest[index][0] || end !== shortest[index][1])) return null;
  return greedy.slice(1);
}

export function recoverGlyphs(parts, native, content, page) {
  if (!native?.text) return parts;
  const { compact, offsets } = nativeCharacters(native.text);
  const items = content.items.filter(item => typeof item.str === "string");

  function readGap(match, box) {
    const [first, last] = match;
    const start = offsets[first].start, end = offsets[last - 1].end;
    const pieces = native.sources.filter(source => source.from < end && source.to > start).map(source => {
      const raw = native.text.slice(Math.max(start, source.from), Math.min(end, source.to));
      const [, , c, d, , y] = Util.transform(page.transform, items[source.item].transform);
      return { raw, text: raw.normalize("NFKC").replace(/\s/gu, ""), y, size: Math.hypot(c, d) };
    });
    const base = pieces[0];
    if (!base) return null;
    const text = pieces.map(piece => piece.text).join("");
    if (!/^[\p{L}\p{N}\p{Sm}]{1,4}$/u.test(text)) return null;
    const runs = mathRuns(pieces, base);
    if (runs.length === 1 && !pieces.some(piece => mathLetter.test(piece.raw)))
      return [...text].length < 3 ? { text, box } : null;
    if (!/^[\p{L}\p{N}]+$/u.test(text)) return null;
    const latex = mathFromRuns(runs);
    return { text: "$" + latex + "$", latex, formula: true, recovered: true, box };
  }

  function recover(before, after, box) {
    const a = matchable(stripScripts(before)), b = matchable(stripScripts(after));
    if (!a || !b || a.length + b.length < 7) return null;
    const anchorLengths = [[32, 32], [16, 16], [8, 8], [4, 12], [12, 4], [3, 8], [8, 3]];
    for (const [left, right] of anchorLengths) {
      const match = uniqueGap(compact, a.slice(-left), b.slice(0, right));
      if (!match) continue;
      const item = readGap(match, box);
      if (item) return item;
    }
    return null;
  }

  const repaired = [];
  for (const [index, part] of parts.entries()) {
    const glyphs = part.formula ? [] : missingGlyphs(part.text);
    if (!glyphs.length) {
      repaired.push(part);
      continue;
    }
    let from = 0;
    let previous = index - 1;
    while (previous >= 0 && !parts[previous].formula && !missingGlyphs(parts[previous].text).length) previous--;
    let next = index + 1;
    while (next < parts.length && !parts[next].formula && !missingGlyphs(parts[next].text).length) next++;
    const leading = parts.slice(previous + 1, index).map(piece => piece.text).join(" ");
    const trailing = parts.slice(index + 1, next).map(piece => piece.text).join(" ");
    const wholeLine = parts.length === 1 ? alignWholeLine(part.text, glyphs, compact) : null;
    for (const [number, glyph] of glyphs.entries()) {
      const end = glyph.index + glyph[0].length;
      const before = (number === 0 ? leading : "") + part.text.slice(from, glyph.index);
      const after = part.text.slice(end, glyphs[number + 1]?.index) + (number === glyphs.length - 1 ? trailing : "");
      const addition = wholeLine && readGap(wholeLine[number], part.box) || recover(before, after, part.box);
      const knownBase = glyph.groups.base;
      const replacement = addition && (!knownBase || addition.latex?.startsWith(knownBase)) ? addition : null;
      if (glyph.index > from) repaired.push({ ...part, text: part.text.slice(from, glyph.index), join: from === 0 ? part.join : false });
      repaired.push({ ...(replacement ?? { ...part, text: glyph[0] }), join: glyph.index === 0 ? part.join : false });
      from = end;
    }
    if (from < part.text.length) repaired.push({ ...part, text: part.text.slice(from), join: false });
  }
  return repaired;
}
