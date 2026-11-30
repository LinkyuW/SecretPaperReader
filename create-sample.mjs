import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const objects = [null];
function object(contents) {
  objects.push(Buffer.isBuffer(contents) ? contents : Buffer.from(contents, "ascii"));
  return objects.length - 1;
}

function stream(attributes, buffer) {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer, "ascii");
  return Buffer.concat([
    Buffer.from("<< " + attributes + " /Length " + data.length + " >>\nstream\n"),
    data, Buffer.from("\nendstream")
  ]);
}

function escape(text) {
  return text.replace(/[\\()]/gu, "\\$&");
}

function line(x, y, size, text, font = "R") {
  return "0.10 0.16 0.13 rg BT /" + font + " " + size + " Tf 1 0 0 1 " + x + " " + y +
    " Tm (" + escape(text) + ") Tj ET\n";
}

function paragraph(x, y, lines, size = 12, gap = 16) {
  return lines.map((text, i) => line(x, y - gap * i, size, text)).join("");
}

const catalog = object("<< /Type /Catalog /Pages 2 0 R >>");
const pages = object("");
const roman = object("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>");
const bold = object("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>");
const sans = object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");

const vector = [
  "0.96 0.98 0.96 rg 78 282 456 192 re f",
  "0.80 0.85 0.81 RG 0.65 w 125 326 m 503 326 l S 125 362 m 503 362 l S 125 398 m 503 398 l S 125 434 m 503 434 l S",
  "0.28 0.34 0.30 RG 1.05 w 125 310 m 125 446 l S 125 310 m 503 310 l S",
  "0.15 0.46 0.35 RG 3 w 137 332 m 245 385 l 363 425 l 487 413 l S",
  "0.15 0.46 0.35 rg 133 328 8 8 re f 241 381 8 8 re f 359 421 8 8 re f 483 409 8 8 re f",
  line(86, 429, 10, "80", "S").trim(),
  line(86, 357, 10, "60", "S").trim(),
  line(122, 294, 10, "Wide", "S").trim(),
  line(225, 294, 10, "Medium", "S").trim(),
  line(344, 294, 10, "Compact", "S").trim(),
  line(466, 294, 10, "Small", "S").trim()
].join("\n") + "\n";

const rasterWidth = 330;
const rasterHeight = 126;
const pixels = Buffer.alloc(rasterWidth * rasterHeight * 3);
for (let y = 0; y < rasterHeight; y++) {
  for (let x = 0; x < rasterWidth; x++) {
    const plot = x > 34 && x < 309 && y > 11 && y < 106;
    const trend = 85 - 54 * x / rasterWidth + 13 * Math.sin(x / 22);
    const point = plot && Math.abs(y - trend) < 2;
    const axis = x === 34 && y >= 11 && y <= 106 || y === 106 && x >= 34 && x <= 309;
    const guide = plot && y % 21 === 0;
    const color = point ? [33, 110, 89] : axis ? [86, 102, 93] : guide ? [209, 222, 213] : [248, 251, 248];
    const offset = (y * rasterWidth + x) * 3;
    pixels.set(color, offset);
  }
}
const image = object(stream("/Type /XObject /Subtype /Image /Width " + rasterWidth + " /Height " + rasterHeight +
  " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode", deflateSync(pixels)));

const first = [
  line(76, 729, 27, "Compact Reading for Research Papers", "B"),
  line(77, 704, 11, "A. Rivera and M. Chen  |  Demonstration document", "S"),
  line(77, 657, 15, "Abstract", "B"),
  paragraph(77, 632, [
    "A narrow reading window changes the line length and the way figures fit on screen.",
    "This example examines whether text can be reflowed to improve legibility while preserving",
    "the connection between a figure and its caption. The second page includes two columns."
  ]),
  line(77, 562, 15, "1. Introduction", "B"),
  paragraph(77, 536, [
    "Many research papers are typeset for a printed page. Reading a full page at a small",
    "width makes the text hard to distinguish. The main finding is that shorter lines",
    "improved reading speed without reducing comprehension."
  ]),
  vector,
  line(78, 262, 10, "Figure 1. Example of a vector chart redrawn from its position on the PDF page."),
  line(77, 220, 15, "2. Results", "B"),
  paragraph(77, 194, [
    "In this synthetic benchmark, model B converged at iteration 37 with a residual norm of 0.014.",
    "The original PDF page remains available when layout conveys meaning, such as in tables and equations."
  ])
].join("");

const second = [
  line(75, 731, 21, "Reading Order Across Two Columns", "B"),
  line(75, 682, 14, "3. Methods", "B"),
  paragraph(75, 656, [
    "The left column contains the methods.",
    "We extract text coordinates from the page",
    "and group nearby strings into lines.",
    "Lines are then joined into paragraphs",
    "before they are shown in the window.",
    "This passage should appear before the",
    "discussion in the second column."
  ], 11),
  "q 211 0 0 80 75 443 cm /Image1 Do Q\n",
  line(75, 427, 9, "Figure 2. An embedded raster image."),
  paragraph(75, 403, [
    "Figure captions keep their relationship",
    "to the source image in reading mode."
  ], 11),
  line(323, 682, 14, "4. Discussion", "B"),
  paragraph(323, 656, [
    "The right column begins after the methods.",
    "The original layout is still available.",
    "A small reading window can be resized",
    "to fit alongside another application.",
    "A selected sentence can be translated",
    "through the context menu in either mode.",
    "This ends the two-column example."
  ], 11),
  line(323, 519, 14, "5. Conclusion", "B"),
  paragraph(323, 493, [
    "A reflowed page makes continuous text",
    "easier to read in a compact window."
  ], 11)
].join("");

const resources = "/Resources << /Font << /R " + roman + " 0 R /B " + bold + " 0 R /S " + sans +
  " 0 R >> /XObject << /Image1 " + image + " 0 R >> >>";
const contents = process.argv.includes("--scan") ? ["q 612 0 0 792 0 0 cm /Image1 Do Q\n"] : [first, second];
const kids = contents.map(content => {
  const entry = object(stream("", content));
  return object("<< /Type /Page /Parent " + pages + " 0 R /MediaBox [0 0 612 792] " + resources +
    " /Contents " + entry + " 0 R >>");
});
objects[pages] = Buffer.from("<< /Type /Pages /Kids [" + kids.map(n => n + " 0 R").join(" ") +
  "] /Count " + kids.length + " >>");

const buffers = [Buffer.from("%PDF-1.5\n%\xe2\xe3\xcf\xd3\n", "latin1")];
let offset = buffers[0].length;
const offsets = [0];
for (let id = 1; id < objects.length; id++) {
  const buffer = Buffer.concat([Buffer.from(id + " 0 obj\n"), objects[id], Buffer.from("\nendobj\n")]);
  offsets.push(offset);
  offset += buffer.length;
  buffers.push(buffer);
}
buffers.push(Buffer.from("xref\n0 " + offsets.length + "\n0000000000 65535 f \n" +
  offsets.slice(1).map(value => String(value).padStart(10, "0") + " 00000 n \n").join("") +
  "trailer\n<< /Size " + objects.length + " /Root " + catalog + " 0 R >>\nstartxref\n" + offset + "\n%%EOF\n"));
writeFileSync(process.argv.includes("--scan") ? "scan-fixture.pdf" : fileURLToPath(new URL("./web/sample.pdf", import.meta.url)),
  Buffer.concat(buffers));
