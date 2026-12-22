import type { LibreDwg } from "@mlightcad/libredwg-web";
import type { PlanGeometry } from "../core/types";
import { readDxf } from "./dxfFallback";
import { flatten } from "./flatten";
import { layerColor, type Drawing } from "./model";

const DWG = 0, DXF = 1;

/** Lit un DWG ou un DXF. Lève une erreur au message lisible si le fichier est inexploitable. */
export function readPlan(lib: LibreDwg | null, bytes: Uint8Array): PlanGeometry {
  if (!bytes.length) throw new Error("Le fichier est vide.");
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  if (/^AC(1\.|2\.|10)\d/.test(head)) {
    if (!lib) throw new Error("Le lecteur DWG n'a pas pu se charger. Les DXF restent utilisables.");
    const d = readLibre(lib, bytes, DWG);
    if (!d.entities.length) throw new Error("DWG endommagé, vide ou dans une version non prise en charge.");
    return flatten(d);
  }
  if (!/^\ufeff?\s*(0\s*\r?\n\s*SECTION|999\s*\r?\n)/.test(head.replace(/^ï»¿/, "")) && !head.startsWith("AutoCAD Binary DXF"))
    throw new Error("Ce fichier n'est ni un DWG ni un DXF.");

  // DXF : les deux lecteurs ont des lacunes différentes, on garde celui qui restitue le plus de tracé.
  const found: PlanGeometry[] = [];
  let fallback: Drawing | null = null;
  try { fallback = readDxf(bytes); found.push(flatten(fallback)); } catch { /* l'autre lecteur prend le relais */ }
  if (lib) try {
    const d = readLibre(lib, bytes, DXF);
    // LibreDWG perd l'état « éteint » des calques en DXF : on le reprend de l'autre lecture.
    fallback?.layers.forEach((v, k) => d.layers.set(k, { ...v, color: v.off ? v.color : d.layers.get(k)?.color ?? v.color }));
    d.insunits ||= fallback?.insunits ?? null;
    found.push(flatten(d));
  } catch { /* idem */ }
  if (!found.length) throw new Error("DXF illisible ou sans tracé dans l'espace objet.");
  const weight = (g: PlanGeometry) => g.lines.length + g.texts.length;
  return found.reduce((a, b) => (weight(b) >= weight(a) ? b : a));
}

function readLibre(lib: LibreDwg, bytes: Uint8Array, type: number): Drawing {
  const ptr = lib.dwg_read_data(bytes.slice().buffer as ArrayBuffer, type);
  if (!ptr) throw new Error("Fichier illisible.");
  try {
    const db = lib.convert(ptr), records = db.tables.BLOCK_RECORD.entries;
    const model = records.find((b) => /^[*$]model_space$/i.test(b.name));
    return {
      insunits: Number((db.header as any)?.INSUNITS) || null,
      entities: model?.entities.length ? model.entities : db.entities.filter((e) => !e.isInPaperSpace),
      layers: new Map(db.tables.LAYER.entries.map((l) => [l.name, { off: !!l.off, frozen: !!l.frozen, color: layerColor(l) }])),
      blocks: new Map(records.map((b) => [b.name, { basePoint: b.basePoint, entities: b.entities, xref: !!(b.flags & 4), handle: (b as any).handle }])),
    } as Drawing;
  } finally { lib.dwg_free(ptr); }
}
