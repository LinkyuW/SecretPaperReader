const endpoint = "https://api.mymemory.translated.net/get";
const bytes = new TextEncoder();

export function translationChunks(text, maximumBytes = 480) {
  const parts = [];
  let start = 0;
  while (start < text.length) {
    let end = start;
    let lastSpace = start;
    let sentenceEnd = start;
    let size = 0;
    for (const character of text.slice(start)) {
      const length = bytes.encode(character).length;
      if (size + length > maximumBytes) break;
      if (character === " ") {
        lastSpace = end;
        if (/[.!?;。！？]/u.test(text[end - 1] ?? "")) sentenceEnd = end;
      }
      end += character.length;
      size += length;
    }
    if (end < text.length) {
      if (sentenceEnd > start + 90) end = sentenceEnd;
      else if (lastSpace > start) end = lastSpace;
    }
    const part = text.slice(start, end).trim();
    if (part) parts.push(part);
    start = end;
  }
  return parts;
}

export function normalizeTranslation(text) {
  return text.replace(/\s+/gu, " ").trim().normalize("NFC");
}

function decodeTranslation(text) {
  return text.replace(/&(amp|quot|apos|gt|lt|#\d+|#x[\da-f]+);/giu, (source, entity) => {
    const named = { amp: "&", quot: '"', apos: "'", gt: ">", lt: "<" };
    const key = entity.toLowerCase();
    if (Object.hasOwn(named, key)) return named[key];
    if (!key.startsWith("#")) return source;
    const point = key.startsWith("#x") ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : source;
  });
}

export class TranslationError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function lookup(text, signal, email) {
  const query = new URLSearchParams({ q: text, langpair: "en|zh-CN" });
  if (email) query.set("de", email);
  let response;
  try {
    response = await fetch(endpoint + "?" + query, {
      credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error", signal
    });
  } catch {
    throw new TranslationError("network", "连接翻译服务失败，请检查网络后重试。");
  }
  const data = await response.json().catch(() => null);
  const details = [data?.responseDetails, data?.responseData?.translatedText].filter(Boolean).join(" ");
  if (response.status === 429 || Number(data?.responseStatus) === 429 || data?.quotaFinished === true ||
      /(?:used|exceeded|reached).{0,35}(?:free translations|quota|daily limit)|quota.{0,20}(?:exceeded|over)/iu.test(details))
    throw new TranslationError("quota", "MyMemory 免费额度已用完，请稍后继续。");
  if (!response.ok || Number(data?.responseStatus) !== 200)
    throw new TranslationError("service", "翻译服务暂时无法返回结果，请稍后重试。");

  const exact = Array.isArray(data.matches) && data.matches.find(match => typeof match.segment === "string" &&
    normalizeTranslation(match.segment) === text && typeof match.translation === "string" && match.translation.trim());
  return exact ? decodeTranslation(exact.translation.trim()) : "";
}

function dividingPoint(text) {
  const middle = text.length / 2;
  const spaces = [...text.matchAll(/ +/gu)].map(match => match.index).filter(i => i >= 8 && i <= text.length - 8);
  const clause = /^[^ ]*(?:ing|ed)$/iu;
  function cost(i) {
    const previous = text.slice(0, i).split(" ").at(-1);
    const following = text.slice(i + 1);
    const preferred = /[.!?;,]$/u.test(previous) || /^(?:in|at|with|through|for|to|by|because|when)\b/iu.test(following) &&
      clause.test(previous);
    return Math.abs(i - middle) - (preferred ? text.length * .22 : 0);
  }
  return spaces.sort((a, b) => cost(a) - cost(b))[0] ?? -1;
}

export function joinTranslations(parts) {
  return parts.reduce((output, part) => {
    const space = /[A-Za-z0-9]$/u.test(output) && /^[A-Za-z0-9]/u.test(part);
    return output + (space ? " " : "") + part;
  }, "");
}

export async function translateChunk(part, signal, email = "") {
  const result = await lookup(part, signal, email);
  if (result) return result;
  const divider = dividingPoint(part);
  if (divider >= 0) {
    const first = await lookup(part.slice(0, divider), signal, email);
    if (first) {
      const second = await lookup(part.slice(divider + 1), signal, email);
      if (second) return joinTranslations([first, second]);
    }
  }
  throw new TranslationError("no-match", "翻译服务只返回了近似句子。请缩短或调整选区后重试。");
}

export async function translateSelection(selection, signal, connection) {
  const text = normalizeTranslation(selection);
  if (!text || text.length > 1800)
    throw new Error("请选择一小段英文，每次最多 1,800 个字符。");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(connection.timeout)]);
  const translated = [];
  for (const part of connection.chunks(text)) translated.push(await connection.translate(part, deadline));
  return joinTranslations(translated);
}
