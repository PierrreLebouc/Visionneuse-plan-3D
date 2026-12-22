import { LibreDwg } from "@mlightcad/libredwg-web";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { flatten } from "../src/cad/flatten";
import { visibleGroups } from "../src/core/layers";
import { INK } from "../src/core/types";
import type { Drawing, Entity } from "../src/cad/model";
import { readPlan } from "../src/cad/read";
import { cleanMText, cleanText } from "../src/cad/strokeFont";

let lib: LibreDwg;
beforeAll(async () => { lib = await LibreDwg.create("node_modules/@mlightcad/libredwg-web/wasm"); });
const read = (f: string) => readPlan(lib, new Uint8Array(readFileSync(f)));

/** Segments en coordonnées du dessin, arrondis, limités à ceux que montrent les calques. */
const segs = (g: ReturnType<typeof flatten>, overrides = {}, respect = true) => {
  const shown = visibleGroups(g, overrides, respect);
  return allSegs(g).filter((_, i) => !shown || shown[g.lineGroups[i]]);
};
const allSegs = (g: ReturnType<typeof flatten>) => Array.from({ length: g.lines.length / 4 }, (_, i) =>
  [...g.lines.subarray(i * 4, i * 4 + 4)].map((v, k) => Math.round((v + (k % 2 ? g.origin.y : g.origin.x)) * 100) / 100 + 0));
const drawing = (entities: Entity[], blocks: Drawing["blocks"] = new Map()): Drawing => ({ insunits: 4, entities, blocks, layers: new Map() });
const L = (x1: number, y1: number, x2: number, y2: number, layer = "0"): Entity => ({ type: "LINE", layer, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

describe("fichiers réels", () => {
  it("lit un DWG 2018 natif", () => {
    const g = read("tests/fixtures/example_2018.dwg");
    expect(g.unitToMeters).toBe(0.001);
    expect(g.lines.length).toBeGreaterThan(1000);
    expect(g.texts.length).toBeGreaterThan(500);
    expect(g.warnings.join()).toContain("hachures");
  });
  it("place exactement un DWG simple", () => {
    const g = read("tests/fixtures/sample_2018.dwg");
    expect(g.lines.length).toBeGreaterThan(0); expect(g.texts.length).toBeGreaterThan(0);
  });
  it.each(["ezdxf-R12", "ezdxf-R2018"])("restitue la géométrie connue de %s", (f) => {
    const s = segs(read(`tests/fixtures/${f}.dxf`)).map(String);
    // Polyligne fermée : le segment de retour est présent
    expect(s).toContain("10,10,0,0");
    // Bloc PORTE : base (1,1), échelle (-1, 2), rotation 90°, inséré en (100, 50) → la ligne descend de 2
    expect(s).toContain("100,50,100,48");
    // Arc 0–90° d'extrusion -Z : miroir en X, il va de (-5, 0) à (0, 5)
    expect(s.some((v) => v.startsWith("-5,0,"))).toBe(true);
    expect(s.some((v) => v.endsWith(",0,5"))).toBe(true);
    // Calque éteint : non tracé
    expect(s).not.toContain("0,0,1,1");
  });
  it("reprend les couleurs : objet, calque, bloc et couleurs vraies", () => {
    const g = read("tests/fixtures/couleurs.dxf");
    const color = Object.fromEntries(segs(g).map((s, i) => [`${s[0]},${s[1]}`, g.lineColors[i]]));
    expect(color).toEqual({
      "0,10": 0xff0000, "0,11": 0x00ff00, "0,12": 0x0a78c8, "0,13": INK, "0,14": 0xff8000, "0,15": 0xff7f00,
      "100,100": 0x0000ff, "100,101": 0x0a78c8, "100,102": 0xff0000, // bloc inséré en bleu
      "200,100": 0x0a78c8, "200,101": 0x0a78c8, "200,102": 0xff0000, // bloc inséré « DuCalque »
    });
    expect(new Set(g.textColors)).toEqual(new Set([0xff0000]));
    expect(new Set(read("tests/fixtures/example_2018.dwg").lineColors)).toContain(0x00ffff); // calque de couleur 4
  });
  it("lit les plans d'exemple (DXF minimaux)", () => {
    const g = read("exemples/RDC.dxf");
    expect(g.unitToMeters).toBe(0.001);
    expect(segs(g).map(String)).toContain("262000,86000,265000,86000");
  });
  it("explique les fichiers invalides, puis continue de fonctionner", () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(() => readPlan(lib, bytes("bonjour"))).toThrow("ni un DWG ni un DXF");
    expect(() => readPlan(lib, new Uint8Array())).toThrow("vide");
    expect(() => readPlan(lib, bytes("AC1032" + "x".repeat(500)))).toThrow("DWG endommagé");
    expect(() => readPlan(lib, new Uint8Array(readFileSync("tests/fixtures/example_2018.dwg")).subarray(0, 50000))).toThrow("DWG endommagé");
    expect(() => readPlan(lib, bytes("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n"))).toThrow();
    expect(read("tests/fixtures/sample_2018.dwg").lines.length).toBeGreaterThan(0);
  });
});

describe("aplatissement", () => {
  it("garde la précision loin de l'origine", () => {
    const g = flatten(drawing([L(1.8e9, 6.9e9, 1.8e9 + 1, 6.9e9 + 3)]));
    expect(segs(g)).toEqual([[1.8e9, 6.9e9, 1.8e9 + 1, 6.9e9 + 3]]);
  });
  it("suit le bulge d'un demi-cercle", () => {
    const g = flatten(drawing([{ type: "LWPOLYLINE", flag: 0, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }] }]));
    expect(g.bounds.minY).toBeCloseTo(-5); expect(g.bounds.maxY).toBeCloseTo(0);
  });
  it("donne au calque 0 d'un bloc le calque de l'insertion", () => {
    const d = drawing([L(0, 0, 1, 0), { type: "INSERT", name: "B", layer: "X", insertionPoint: { x: 0, y: 0 } }],
      new Map([["B", { basePoint: { x: 0, y: 0 }, xref: false, entities: [L(5, 5, 6, 6), L(7, 7, 8, 8, "Y")] }]]));
    d.layers.set("X", { off: true, frozen: false });
    expect(segs(flatten(d))).toEqual([[0, 0, 1, 0], [7, 7, 8, 8]]);
    d.layers.set("X", { off: false, frozen: true });
    expect(segs(flatten(d))).toEqual([[0, 0, 1, 0]]);
  });
  it("affiche ou masque les calques à la demande", () => {
    const d = drawing([L(0, 0, 1, 0, "MURS"), L(0, 5, 1, 5, "COTES"), { type: "INSERT", name: "B", layer: "MOBILIER", insertionPoint: { x: 0, y: 0 } }],
      new Map([["B", { basePoint: { x: 0, y: 0 }, xref: false, entities: [L(7, 7, 8, 8, "DETAIL")] }]]));
    d.layers.set("COTES", { off: true, frozen: false, color: 0xff0000 });
    const g = flatten(d), murs = [0, 0, 1, 0], cotes = [0, 5, 1, 5], detail = [7, 7, 8, 8];
    expect(g.layers.find((l) => l.name === "COTES")).toEqual({ name: "COTES", color: 0xff0000, state: "off" });
    expect(segs(g)).toEqual([murs, detail]);
    expect(segs(g, { COTES: true, MURS: false })).toEqual([cotes, detail]);
    expect(segs(g, { MOBILIER: false })).toEqual([murs]); // masque aussi le contenu des blocs
    expect(segs(g, { MURS: false }, false)).toEqual([murs, cotes, detail]); // option désactivée
    expect(segs(g, { constructor: false })).toEqual([murs, detail]);
  });
  it("ignore les calques éteints pour la taille de la feuille", () => {
    const d = drawing([L(0, 0, 10, 10), L(0, 0, 500, 500, "X")]); d.layers.set("X", { off: true, frozen: false });
    expect(flatten(d).bounds).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
  });
  it("survit à un bloc récursif et signale XREF et blocs absents", () => {
    const self: Entity = { type: "INSERT", name: "R", insertionPoint: { x: 1, y: 0 } };
    const g = flatten(drawing([L(0, 0, 1, 1), self, { ...self, name: "Façade" }, { ...self, name: "Absent" }], new Map([
      ["R", { basePoint: { x: 0, y: 0 }, xref: false, entities: [self] }], ["Façade", { basePoint: { x: 0, y: 0 }, xref: true, entities: [] }]])));
    expect(g.warnings.join()).toMatch(/XREF.*Façade.*Absent/);
  });
  it("nettoie les codes de texte", () => {
    expect(cleanMText("{\\fArial|b1;Séjour}\\P25 m\\H0.7x;\\S2^;")).toEqual(["Séjour", "25 m2"]);
    expect(cleanText("%%c20 45%%d")).toBe("Ø20 45°");
  });
});
