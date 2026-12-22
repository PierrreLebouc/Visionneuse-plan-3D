// Convertit la police filaire Hershey (SVG) en JSON compact : { caractère: [avance, x1,y1,x2,y2, …] }
// Usage : node scripts/police.mjs HersheySans1.svg
import fs from "node:fs";
const svg = fs.readFileSync(process.argv[2], "utf8");
const out = {};
const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
for (const m of svg.matchAll(/<glyph\s([^>]*?)\/>/g)) {
  const at = (n) => m[1].match(new RegExp(`(?:^|\\s)${n}="([^"]*)"`))?.[1];
  const u = at("unicode"); if (!u) continue;
  const seg = []; let x = 0, y = 0;
  for (const c of (at("d") ?? "").matchAll(/([ML])\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/g)) {
    const nx = Math.round(+c[2]), ny = Math.round(+c[3]);
    if (c[1] === "L") seg.push(x, y, nx, ny);
    x = nx; y = ny;
  }
  out[decode(u)] = [Math.round(+at("horiz-adv-x")), ...seg];
}
fs.writeFileSync("src/cad/hershey.json", JSON.stringify(out));
console.log(Object.keys(out).join(""));
