import { bestXref, closestXref } from "../src/core/xrefs";
import { describe, expect, it } from "vitest";
import { guessUnit, toScene, unitFromInsunits, usefulBounds } from "../src/core/geometry";
import { hiddenWords, layerVisible, visibleGroups } from "../src/core/layers";
import { compareRevision, createLevel, createProject, parseNumber, pendingLevels, sortLevels, statusOf } from "../src/core/levels";
import { packProject, unpackProject } from "../src/core/projectFile";
import type { Level, PlanGeometry } from "../src/core/types";

const level = (p: Partial<Level> = {}): Level => ({ ...createLevel("RDC.dwg"), ...p });
const placed = (p: Partial<Level> = {}) => level({ referencePoint: { x: 1250, y: 3400 }, altitudeMeters: 0, unitToMeters: 0.001, ...p });

describe("placement", () => {
  it("met tous les points de référence sur la même verticale", () => {
    const refs = [{ x: 1250, y: 3400 }, { x: -80, y: 1e9 }, { x: 12.5, y: 4 }];
    [0, 3.5, 7].forEach((alt, i) => expect(toScene(refs[i], placed({ referencePoint: refs[i], altitudeMeters: alt }))).toEqual([0, 0, alt]));
  });
  it("convertit l'unité et garde les proportions", () => {
    expect(toScene({ x: 2250, y: 1400 }, placed({ altitudeMeters: -2.8 }))).toEqual([1, -2, -2.8]);
    expect(toScene({ x: 2250, y: 3400 }, placed({ unitToMeters: 0.01 }))[0]).toBeCloseTo(10);
  });
  it("tourne autour du point de référence", () => {
    const [x, y] = toScene({ x: 2250, y: 3400 }, placed({ rotationRadians: Math.PI / 2 }));
    expect(x).toBeCloseTo(0); expect(y).toBeCloseTo(1);
  });
});

describe("unités", () => {
  it("lit $INSUNITS", () => { expect([4, 5, 6, 1, 0, undefined].map(unitFromInsunits)).toEqual([0.001, 0.01, 1, 0.0254, null, null]); });
  it("estime l'unité d'un bâtiment", () => {
    const b = (s: number) => ({ minX: 0, minY: 0, maxX: s, maxY: s / 2 });
    expect([30000, 3000, 30].map((s) => guessUnit(b(s)))).toEqual([0.001, 0.01, 1]);
  });
  it("accepte la virgule, le signe et l'unité", () => {
    expect(["3,5", "+7", "-2.8 m", "0", ",5"].map(parseNumber)).toEqual([3.5, 7, -2.8, 0, 0.5]);
    expect(["", "abc", "1,2,3", "3m50"].map(parseNumber)).toEqual([null, null, null, null]);
  });
});

it("écarte de l'emprise un objet oublié très loin", () => {
  const seg = Array.from({ length: 200 }, (_, i) => [i, 0, i, 100]).flat();
  expect(usefulBounds([...seg, 1e7, 1e7, 1e7 + 1, 1e7])).toEqual({ minX: 0, minY: 0, maxX: 199, maxY: 100 });
});

describe("statuts et file d'attente", () => {
  it("déduit le statut des données, altitude 0 comprise", () => {
    expect(statusOf(level())).toBe("pending");
    expect(statusOf(placed())).toBe("configured");
    expect(statusOf(placed({ altitudeMeters: null }))).toBe("pending");
    expect(statusOf(placed({ referencePoint: null }))).toBe("pending");
    expect(statusOf(placed({ error: "illisible" }))).toBe("error");
  });
  it("ne présente que les étages en attente", () => {
    const fresh = level({ name: "R+3" });
    expect(pendingLevels([placed(), placed({ altitudeMeters: 3.5 }), fresh, level({ error: "x" })])).toEqual([fresh]);
  });
  it("trie du plus haut au plus bas", () => {
    const l = [level({ name: "attente" }), placed({ name: "bas" }), placed({ name: "haut", altitudeMeters: 7 })];
    expect(sortLevels(l).map((x) => x.name)).toEqual(["haut", "bas", "attente"]);
  });
});

it("signale une révision dont le repère a bougé", () => {
  const b = { minX: 0, minY: 0, maxX: 10000, maxY: 10000 };
  const g = (bounds: typeof b, unitToMeters = 0.001) => ({ bounds, unitToMeters }) as PlanGeometry;
  expect(compareRevision(placed(), b, g(b)).compatible).toBe(true);
  expect(compareRevision(placed(), b, g({ minX: 5e5, minY: 0, maxX: 5.1e5, maxY: 10000 })).reasons).toHaveLength(2);
  expect(compareRevision(placed(), b, g(b, 0.01)).compatible).toBe(false);
});

describe("fichier projet", () => {
  it("conserve paramètres, statuts et plans", () => {
    const p = createProject("Bât. A"); p.dwgColors = true; p.useLayers = false; p.fileName = "a.plan3d"; p.fileSavedAt = 1; p.levels = [placed({ name: "R+1", altitudeMeters: 3.5, visible: false, opacity: 0.4, layerOverrides: { COTES: false } }), level({ name: "R+2" })];
    const { project, files, originalId } = unpackProject(packProject(p, new Map(p.levels.map((l, i) => [l.id, new Uint8Array([i, 9])]))));
    expect(project.name).toBe("Bât. A"); expect(project.dwgColors).toBe(true); expect(project.useLayers).toBe(false);
    expect(project.projectId).not.toBe(p.projectId); expect(originalId).toBe(p.projectId);
    expect(project.updatedAt).toBe(p.updatedAt); expect(project.fileName).toBeUndefined();
    project.levels.forEach((l, i) => { expect({ ...l, id: "" }).toEqual({ ...p.levels[i], id: "" }); expect([...files.get(l.id)!]).toEqual([i, 9]); });
    expect(project.levels.map(statusOf)).toEqual(["configured", "pending"]);
  });
  it("refuse un fichier étranger", () => { expect(() => unpackProject(new Uint8Array([1, 2, 3]))).toThrow("projet valide"); });
  it("met en erreur un étage dont le plan manque", () => {
    const p = createProject(); p.levels = [placed()];
    expect(statusOf(unpackProject(packProject(p, new Map())).project.levels[0])).toBe("error");
  });
});

describe("filtres de calques", () => {
  const layer = (name: string, state: "on" | "off" | "frozen" = "on") => ({ name, color: 0, state });
  it("masque l'habillage par défaut, sans casse ni accents", () => {
    const w = hiddenWords(createProject());
    const shown = ["MURS", "A-TXT-10", "légende", "LEGENDES", "xref|Cartouche_A0", "AXES"].filter((n) => layerVisible(layer(n), {}, w));
    expect(shown).toEqual(["MURS"]);
  });
  it("cède devant un choix manuel et se désactive", () => {
    const p = createProject();
    expect(layerVisible(layer("AXES"), { AXES: true }, hiddenWords(p))).toBe(true);
    p.layerFilters = [{ text: "Axe", on: false }, { text: "Mob", on: true }];
    expect(["AXES", "MOBILIER"].map((n) => layerVisible(layer(n), {}, hiddenWords(p)))).toEqual([true, false]);
  });
  it("masque aussi le contenu des blocs posés sur un calque filtré", () => {
    const g = { layers: [layer("CARTOUCHE"), layer("0")], groups: [{ layer: 1, parents: [0] }, { layer: 1, parents: [] }] };
    expect(visibleGroups(g, {}, true, ["cartouche"])).toEqual([false, true]);
  });
  it("part dans le fichier projet ; un ancien fichier prend les filtres par défaut", () => {
    const p = createProject(), back = () => unpackProject(packProject(p, new Map())).project;
    expect(hiddenWords(back())).toEqual(["txt", "legende", "cartouche", "axe"]);
    p.layerFilters = [{ text: "Mob", on: false }]; expect(back().layerFilters).toEqual(p.layerFilters);
    p.layerFilters = []; expect(hiddenWords(back())).toEqual([]);
  });
});

describe("XREF", () => {
  it("retrouve un fichier par son nom, départagé par les dossiers", () => {
    const f = ["archi/RDC.dwg", "proj/STRUCT/rdc.dwg", "RDC.dxf", "RDC_v2.dwg"], id = (x: string) => x;
    expect(bestXref("N:\\Affaires\\Struct\\RDC.dwg", f, id)).toBe("proj/STRUCT/rdc.dwg");
    expect(bestXref("..\\RDC.dwg", ["RDC.dxf"], id)).toBe("RDC.dxf");
    expect(bestXref("Trame.dwg", f, id)).toBeNull();
    expect(bestXref("Plan_Étage 1.dwg", ["plan etage_1.DWG"], id)).toBe("plan etage_1.DWG");
    expect(bestXref("R+1.dwg", ["R-1.dwg"], id)).toBeNull();
    expect(closestXref("Fond_A_revC2.dwg", ["Fond_B_revC2.dwg", "Fond_A_revD1.dwg", "Coupe.dwg"], id)).toBe("Fond_A_revD1.dwg");
    expect(closestXref("Trame.dwg", ["Coupe BB.dwg"], id)).toBeNull();
    expect(bestXref("E\u0301tage.dwg", ["\u00c9tage.dwg"], id)).toBe("\u00c9tage.dwg");
  });
  it("part et revient dans le fichier projet", () => {
    const p = createProject("P"), l = createLevel("a.dwg"); p.levels.push(l); l.missingXrefs = ["b.dwg"];
    p.xrefs = [{ id: "x1", path: "refs/trame.dwg" }];
    const out = unpackProject(packProject(p, new Map([[l.id, new Uint8Array([1])], ["x1", new Uint8Array([7, 8])]])));
    expect(out.project.xrefs).toHaveLength(1); expect(out.project.xrefs![0].path).toBe("refs/trame.dwg");
    expect([...out.files.get(out.project.xrefs![0].id)!]).toEqual([7, 8]);
    expect(out.project.levels[0].missingXrefs).toEqual(["b.dwg"]);
  });
});
