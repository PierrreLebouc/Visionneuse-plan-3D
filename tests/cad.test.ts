import { LibreDwg } from "@mlightcad/libredwg-web";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { flatten } from "../src/cad/flatten";
import { visibleGroups } from "../src/core/layers";
import { INK } from "../src/core/types";
import type { Drawing, Entity } from "../src/cad/model";
import type { FindXref } from "../src/cad/planError";
import { readPlan } from "../src/cad/read";
import { cleanMText, cleanText } from "../src/cad/strokeFont";

let lib: LibreDwg;
beforeAll(async () => { lib = await LibreDwg.create("node_modules/@mlightcad/libredwg-web/wasm"); });
const read = (f: string, find?: FindXref) => readPlan(lib, { key: "plan", bytes: new Uint8Array(readFileSync(f)) }, find);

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
  it("lit un DWG 2018 natif", async () => {
    const g = (await read("tests/fixtures/example_2018.dwg"));
    expect(g.unitToMeters).toBe(0.001);
    expect(g.lines.length).toBeGreaterThan(1000);
    expect(g.texts.length).toBeGreaterThan(500);
    expect(g.warnings.join()).toContain("hachures");
  });
  it("place exactement un DWG simple", async () => {
    const g = (await read("tests/fixtures/sample_2018.dwg"));
    expect(g.lines.length).toBeGreaterThan(0); expect(g.texts.length).toBeGreaterThan(0);
  });
  it.each(["ezdxf-R12", "ezdxf-R2018"])("restitue la géométrie connue de %s", async (f) => {
    const s = segs((await read(`tests/fixtures/${f}.dxf`))).map(String);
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
  it("reprend les couleurs : objet, calque, bloc et couleurs vraies", async () => {
    const g = (await read("tests/fixtures/couleurs.dxf"));
    const color = Object.fromEntries(segs(g).map((s, i) => [`${s[0]},${s[1]}`, g.lineColors[i]]));
    expect(color).toEqual({
      "0,10": 0xff0000, "0,11": 0x00ff00, "0,12": 0x0a78c8, "0,13": INK, "0,14": 0xff8000, "0,15": 0xff7f00,
      "100,100": 0x0000ff, "100,101": 0x0a78c8, "100,102": 0xff0000, // bloc inséré en bleu
      "200,100": 0x0a78c8, "200,101": 0x0a78c8, "200,102": 0xff0000, // bloc inséré « DuCalque »
    });
    expect(new Set(g.textColors)).toEqual(new Set([0xff0000]));
    expect(new Set((await read("tests/fixtures/example_2018.dwg")).lineColors)).toContain(0x00ffff); // calque de couleur 4
  });
  it("lit les plans d'exemple (DXF minimaux)", async () => {
    const g = (await read("exemples/RDC.dxf"));
    expect(g.unitToMeters).toBe(0.001);
    expect(segs(g).map(String)).toContain("262000,86000,265000,86000");
  });
  it("explique les fichiers invalides, puis continue de fonctionner", async () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    await expect(readPlan(lib, { key: "p", bytes: bytes("bonjour") })).rejects.toThrow("ni un DWG ni un DXF");
    await expect(readPlan(lib, { key: "p", bytes: new Uint8Array() })).rejects.toThrow("vide");
    await expect(readPlan(lib, { key: "p", bytes: bytes("AC1032" + "x".repeat(500)) })).rejects.toThrow("DWG endommagé");
    await expect(readPlan(lib, { key: "p", bytes: new Uint8Array(readFileSync("tests/fixtures/example_2018.dwg")).subarray(0, 50000) })).rejects.toThrow("DWG endommagé");
    await expect(readPlan(lib, { key: "p", bytes: bytes("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n") })).rejects.toThrow();
    expect((await read("tests/fixtures/sample_2018.dwg")).lines.length).toBeGreaterThan(0);
  });
});

describe("aplatissement", () => {
  it("garde la précision loin de l'origine", async () => {
    const g = flatten(drawing([L(1.8e9, 6.9e9, 1.8e9 + 1, 6.9e9 + 3)]));
    expect(segs(g)).toEqual([[1.8e9, 6.9e9, 1.8e9 + 1, 6.9e9 + 3]]);
  });
  it("suit le bulge d'un demi-cercle", async () => {
    const g = flatten(drawing([{ type: "LWPOLYLINE", flag: 0, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }] }]));
    expect(g.bounds.minY).toBeCloseTo(-5); expect(g.bounds.maxY).toBeCloseTo(0);
  });
  it("donne au calque 0 d'un bloc le calque de l'insertion", async () => {
    const d = drawing([L(0, 0, 1, 0), { type: "INSERT", name: "B", layer: "X", insertionPoint: { x: 0, y: 0 } }],
      new Map([["B", { name: "b", basePoint: { x: 0, y: 0 }, xref: false, entities: [L(5, 5, 6, 6), L(7, 7, 8, 8, "Y")] }]]));
    d.layers.set("X", { off: true, frozen: false });
    expect(segs(flatten(d))).toEqual([[0, 0, 1, 0], [7, 7, 8, 8]]);
    d.layers.set("X", { off: false, frozen: true });
    expect(segs(flatten(d))).toEqual([[0, 0, 1, 0]]);
  });
  it("affiche ou masque les calques à la demande", async () => {
    const d = drawing([L(0, 0, 1, 0, "MURS"), L(0, 5, 1, 5, "COTES"), { type: "INSERT", name: "B", layer: "MOBILIER", insertionPoint: { x: 0, y: 0 } }],
      new Map([["B", { name: "b", basePoint: { x: 0, y: 0 }, xref: false, entities: [L(7, 7, 8, 8, "DETAIL")] }]]));
    d.layers.set("COTES", { off: true, frozen: false, color: 0xff0000 });
    const g = flatten(d), murs = [0, 0, 1, 0], cotes = [0, 5, 1, 5], detail = [7, 7, 8, 8];
    expect(g.layers.find((l) => l.name === "COTES")).toEqual({ name: "COTES", color: 0xff0000, state: "off" });
    expect(segs(g)).toEqual([murs, detail]);
    expect(segs(g, { COTES: true, MURS: false })).toEqual([cotes, detail]);
    expect(segs(g, { MOBILIER: false })).toEqual([murs]); // masque aussi le contenu des blocs
    expect(segs(g, { MURS: false }, false)).toEqual([murs, cotes, detail]); // option désactivée
    expect(segs(g, { constructor: false })).toEqual([murs, detail]);
  });
  it("ignore les calques éteints pour la taille de la feuille", async () => {
    const d = drawing([L(0, 0, 10, 10), L(0, 0, 500, 500, "X")]); d.layers.set("X", { off: true, frozen: false });
    expect(flatten(d).bounds).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
  });
  it("survit à un bloc récursif et signale XREF et blocs absents", async () => {
    const self: Entity = { type: "INSERT", name: "R", insertionPoint: { x: 1, y: 0 } };
    const g = flatten(drawing([L(0, 0, 1, 1), self, { ...self, name: "Façade" }, { ...self, name: "Absent" }], new Map([
      ["R", { name: "b", basePoint: { x: 0, y: 0 }, xref: false, entities: [self] }], ["Façade", { name: "b", basePoint: { x: 0, y: 0 }, xref: true, entities: [] }]])));
    expect(g.warnings.join()).toMatch(/XREF.*Façade.*Absent/);
  });
  it("nettoie les codes de texte", async () => {
    expect(cleanMText("{\\fArial|b1;Séjour}\\P25 m\\H0.7x;\\S2^;")).toEqual(["Séjour", "25 m2"]);
    expect(cleanText("%%c20 45%%d")).toBe("Ø20 45°");
  });
});

describe("références externes", () => {
  const dir = "tests/fixtures/xref/";
  const files = (...names: string[]): FindXref => async (path) => {
    const n = names.find((x) => path.toLowerCase().endsWith(x.toLowerCase()));
    return n ? { key: n, bytes: new Uint8Array(readFileSync(dir + n)) } : null;
  };
  it("signale les XREF d'un vrai chemin réseau et reste lisible sans elles", async () => {
    const g = await read(dir + "hote.dxf");
    expect(g.xrefs).toEqual([{ path: "..\\refs\\Fond.dxf", key: null }]);
    expect(segs(g)).toHaveLength(1);
  });
  it("place une XREF : point de base, rotation, échelle, et la XREF qu'elle contient", async () => {
    const g = await read(dir + "hote.dxf", files("Fond.dxf", "Trame.dxf"));
    const s = segs(g).map(String);
    // Fond : base (1,0), ligne (1,0)→(6,0) sur MURS ; inséré en (10,20), rotation 90°, échelle 2
    expect(s).toContain("10,20,10,30");
    // Trame, insérée dans Fond en (1,0) : ligne (0,0)→(0,3)
    expect(s).toContain("10,20,4,20");
    expect(g.xrefs.map((x) => x.key)).toEqual(["Fond.dxf", "Trame.dxf"]);
    expect(g.warnings).toEqual([]);
  });
  it("nomme les calques comme AutoCAD et fait hériter le calque 0", async () => {
    const g = await read(dir + "hote.dxf", files("Fond.dxf", "Trame.dxf"));
    const names = g.layers.map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(["REFS", "Fond|MURS", "Trame|AXES"]));
    const color = (seg: string) => g.lineColors[allSegs(g).findIndex((x) => String(x) === seg)];
    expect(color("10,20,10,30")).toBe(0xff0000); // couleur du calque MURS de la XREF
    expect(allSegs(g).map(String)).toContain("8,20,8,30"); // calque 0 de Fond…
    expect(g.layers[g.groups[g.lineGroups[allSegs(g).findIndex((x) => String(x) === "8,20,8,30")]].layer].name).toBe("REFS"); // …porté par l'insertion
    expect(segs(g, { "Fond|MURS": false }).map(String)).not.toContain("10,20,10,30");
    expect(segs(g, { REFS: false })).toHaveLength(1); // geler le calque de l'insertion masque toute la XREF
  });
  it("n'affiche pas une superposition imbriquée et survit aux références circulaires", async () => {
    const g = await read(dir + "hote.dxf", files("Fond.dxf", "Trame.dxf", "Note.dxf"));
    expect(g.xrefs.some((x) => x.path.includes("Note"))).toBe(false);
    const direct = await read(dir + "Fond.dxf", files("Trame.dxf", "Note.dxf"));
    expect(direct.xrefs.some((x) => x.key === "Note.dxf")).toBe(true);
    const loop = await read(dir + "boucle.dxf", async () => ({ key: "autre", bytes: new Uint8Array(readFileSync(dir + "boucle.dxf")) }));
    expect(loop.lines.length / 4).toBe(2);
  });
  it("explique un plan fait seulement de XREF, puis l'affiche", async () => {
    await expect(read(dir + "vide.dxf")).rejects.toMatchObject({ message: expect.stringContaining("XREF"), xrefs: [{ path: "Trame.dxf", key: null }] });
    expect(segs(await read(dir + "vide.dxf", files("Trame.dxf")))).toHaveLength(1);
  });
  it("garde le plan si une XREF est illisible", async () => {
    const g = await read(dir + "hote.dxf", async () => ({ key: "x", bytes: new TextEncoder().encode("abc") }));
    expect(g.xrefs[0]).toMatchObject({ key: "x", error: expect.stringContaining("ni un DWG") });
    expect(segs(g)).toHaveLength(1);
  });
});
