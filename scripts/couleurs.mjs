// Extrait la palette AutoCAD (ACI) de dxf-parser vers src/cad/aci.json
import fs from "node:fs";
const src = fs.readFileSync("node_modules/dxf-parser/dist/AutoCadColorIndex.js", "utf8");
const list = src.slice(src.indexOf("[") , src.lastIndexOf("]") + 1);
const aci = JSON.parse(list.replace(/\s/g, "").replace(/,\]$/, "]"));
if (aci.length !== 256) throw new Error(`Palette inattendue : ${aci.length} couleurs`);
fs.writeFileSync("src/cad/aci.json", JSON.stringify(aci));
