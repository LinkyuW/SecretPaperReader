import katex from "./katex/katex.mjs";

export const unresolvedGlyph = "〔原文符号〕";
export const missingFormula = "〔公式内容缺失〕";
export const invalidFormula = "〔公式排版失败〕";
const markers = new Map([
  [unresolvedGlyph, "未能确认原文字符，查看原 PDF"],
  [missingFormula, "公式内容缺失，查看原 PDF"],
  [invalidFormula, "公式排版失败，查看原 PDF"]
]);
const missingPattern = new RegExp([...markers.keys()].join("|"), "gu");
const mathMarkup = new RegExp(String.raw`\$([^$\r\n]{1,1800})\$|` + missingPattern.source +
  String.raw`|<(sub|sup)>([^<>]{1,30})<\/\2>`, "giu");
const mathOptions = { trust: false, throwOnError: true, maxExpand: 250, maxSize: 8 };
const delimiters = [["$$", "$$"], ["\\(", "\\)"], ["\\[", "\\]"], ["$", "$"]];
export const markerTitle = text => markers.get(text);
export const stripMissingMarkup = text => text.replace(missingPattern, "");

export function removeMathDelimiters(text) {
  for (const [open, close] of delimiters) {
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close))
      return text.slice(open.length, -close.length).trim();
  }
  return text;
}

export function typesetFormula(latex, node) {
  if (!latex) return false;
  try {
    if (node) katex.render(latex, node, mathOptions);
    else katex.renderToString(latex, mathOptions);
    return true;
  } catch (error) {
    if (!(error instanceof katex.ParseError)) throw error;
    return false;
  }
}

export function inlineMarkup(text) {
  const parts = [];
  let from = 0;
  for (const match of text.matchAll(mathMarkup)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    parts.push({ markup: match[0], latex: match[1], script: match[2]?.toLowerCase(), text: match[3] });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

export function hasInlineMarkup(block) {
  const source = block.kind === "figure" ? block.captionSource : block;
  return source?.inline?.some(part => part.formula || inlineMarkup(part.text).some(piece => piece.markup));
}

export function protectMath(text) {
  const parts = inlineMarkup(text);
  const formulas = [];
  const input = parts.map(part => {
    if (!part.markup) return part.text;
    formulas.push(part.markup);
    return "[[MATH" + formulas.length + "]]";
  }).join("");
  if (!formulas.length) return null;
  return {
    input, parts,
    restore(translation) {
      const slots = /\[\s*\[\s*MATH\s*(\d+)\s*\]\s*\]/giu;
      const found = new Set();
      let clean = true;
      const value = translation.replace(slots, (_, slot) => {
        const index = Number(slot) - 1;
        if (!formulas[index] || found.has(index)) { clean = false; return ""; }
        found.add(index);
        return formulas[index];
      });
      return clean && found.size === formulas.length ? value : null;
    }
  };
}
