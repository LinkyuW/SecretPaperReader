import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
mkdirSync(root, { recursive: true });
const fonts = "https://cdn.jsdelivr.net/npm/@fontsource/";
const files = [
  ["pdfjs.tgz", "https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-5.4.624.tgz",
    "sm6TxKTtWv1Oh6n3C6J6a8odejb5uO4A4zo/2dgkHuC0iu8ZMAXOezEODkVaoVp8nX1Xzr+0WxFJJmUr45hQzg=="],
  ["katex.tgz", "https://registry.npmjs.org/katex/-/katex-0.19.1.tgz",
    "jG8uKntjSEcm2EpQOh0XturpPuuC9r3Sq5HLHdsFdWZT27E672SF19QEi+of0/YeOy15lDgRhKvr5614uRrEfA=="],
  ["webview2.zip", "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3912.50/microsoft.web.webview2.1.0.3912.50.nupkg"],
  ["crimson-text.woff2", fonts + "crimson-text/files/crimson-text-latin-400-normal.woff2"],
  ["crimson-text-semibold.woff2", fonts + "crimson-text/files/crimson-text-latin-600-normal.woff2"],
  ["crimson-text-license.txt", fonts + "crimson-text/LICENSE"],
  ["source-sans.woff2", fonts + "source-sans-3/files/source-sans-3-latin-400-normal.woff2"],
  ["source-sans-semibold.woff2", fonts + "source-sans-3/files/source-sans-3-latin-600-normal.woff2"],
  ["source-sans-license.txt", fonts + "source-sans-3/LICENSE"],
];

await Promise.all(files.map(async ([name, url, hash]) => {
  const path = join(root, name);
  if (existsSync(path)) return;
  const response = await fetch(url, { signal: AbortSignal.timeout(40000) });
  if (!response.ok) throw new Error(name + " HTTP " + response.status);
  const content = Buffer.from(await response.arrayBuffer());
  if (hash && createHash("sha512").update(content).digest("base64") !== hash)
    throw new Error("Unexpected checksum for " + name);
  writeFileSync(path, content);
}));
