import type { LibreDwg } from "@mlightcad/libredwg-web";
import type { PlanGeometry, XrefUse } from "../core/types";
import { readDxf } from "./dxfFallback";
import { flatten } from "./flatten";
import { layerColor, type Block, type Drawing } from "./model";
import { PlanError, type FindXref, type Source } from "./planError";

const DWG = 0, DXF = 1, BLOCK_HEADER = 49;

/** Lit un DWG ou un DXF et ses références externes. Lève une erreur au message lisible si le fichier est inexploitable. */
export async function readPlan(lib: LibreDwg | null, src: Source, find: FindXref = async () => null): Promise<PlanGeometry> {
  const drawing = readDrawing(lib, src.bytes), xrefs = await link(lib, drawing, src.key, find);
  try { return { ...flatten(drawing), xrefs }; }
  catch (e) {
    const missing = xrefs.filter((x) => !x.key).length;
    throw new PlanError(missing ? "Ce plan ne contient que des références externes (XREF) : ajoute les fichiers manquants pour l'afficher." : (e as Error).message, xrefs);
  }
}

/** Rattache les XREF réellement insérées, de proche en proche. Chaque fichier n'est lu qu'une fois. */
async function link(lib: LibreDwg | null, root: Drawing, rootKey: string, find: FindXref): Promise<XrefUse[]> {
  const read = new Map<string, Drawing | string>([[rootKey, root]]), uses = new Map<string, XrefUse>();
  const todo: Drawing[] = [root];
  for (let d; (d = todo.pop()); ) {
    for (const b of inserted(d, d === root)) {
      const path = b.path || b.name, src = await find(path);
      // Un plan ne se cite pas lui-même : c'est un homonyme venu d'un autre dossier (STRUCT/RDC.dwg dans ARCHI/RDC.dwg).
      if (!src || (d === root && src.key === rootKey)) { uses.set(path, { path, key: null }); continue; }
      let child = read.get(src.key);
      if (child === undefined) {
        try { child = readDrawing(lib, src.bytes); todo.push(child); } catch (e) { child = (e as Error).message; }
        read.set(src.key, child);
      }
      if (typeof child === "string") uses.set(path, { path, key: src.key, error: child });
      else { b.drawing = child; uses.set(path, { path, key: src.key }); }
    }
  }
  return [...uses.values()];
}

/** XREF atteintes depuis l'espace objet. Une XREF « superposée » ne se voit que dans le dessin qui l'insère directement. */
function inserted(d: Drawing, root: boolean): Block[] {
  const seen = new Set<Block>(), out: Block[] = [], todo = [d.entities];
  for (let list; (list = todo.pop()); )
    for (const e of list) {
      const b = e.type === "INSERT" ? d.blocks.get(e.name) : undefined;
      if (!b || seen.has(b)) continue;
      seen.add(b);
      if (b.xref && !b.entities.length) { if (root || !b.overlay) out.push(b); } else todo.push(b.entities);
    }
  return out;
}

export function readDrawing(lib: LibreDwg | null, bytes: Uint8Array): Drawing {
  if (!bytes.length) throw new Error("Le fichier est vide.");
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  if (/^AC(1\.|2\.|10)\d/.test(head)) {
    if (!lib) throw new Error("Le lecteur DWG n'a pas pu se charger. Les DXF restent utilisables.");
    const d = readLibre(lib, bytes, DWG);
    if (!d.entities.length) throw new Error("DWG endommagé, vide ou dans une version non prise en charge.");
    return d;
  }
  if (!/^\ufeff?\s*(0\s*\r?\n\s*SECTION|999\s*\r?\n)/.test(head.replace(/^ï»¿/, "")) && !head.startsWith("AutoCAD Binary DXF"))
    throw new Error("Ce fichier n'est ni un DWG ni un DXF.");

  // DXF : les deux lecteurs ont des lacunes différentes, on garde celui qui restitue le plus de tracé.
  const found: Drawing[] = [];
  let fallback: Drawing | null = null;
  try { found.push((fallback = readDxf(bytes))); } catch { /* l'autre lecteur prend le relais */ }
  if (lib) try {
    const d = readLibre(lib, bytes, DXF);
    // LibreDWG perd l'état « éteint » des calques en DXF : on le reprend de l'autre lecture.
    fallback?.layers.forEach((v, k) => d.layers.set(k, { ...v, color: v.off ? v.color : d.layers.get(k)?.color ?? v.color }));
    d.insunits ||= fallback?.insunits ?? null;
    found.push(d);
  } catch { /* idem */ }
  const scored = found.filter((d) => d.entities.length).map((d) => ({ d, w: weight(d) }));
  if (!scored.length) throw new Error("DXF illisible ou sans tracé dans l'espace objet.");
  return scored.reduce((a, b) => (b.w >= a.w ? b : a)).d;
}
const weight = (d: Drawing) => { try { const g = flatten(d); return g.lines.length + g.texts.length; } catch { return 0; } };

function readLibre(lib: LibreDwg, bytes: Uint8Array, type: number): Drawing {
  const ptr = lib.dwg_read_data(bytes.slice().buffer as ArrayBuffer, type);
  if (!ptr) throw new Error("Fichier illisible.");
  try {
    const db = lib.convert(ptr), records = db.tables.BLOCK_RECORD.entries;
    const model = records.find((b) => /^[*$]model_space$/i.test(b.name));
    const blocks = new Map<string, Block>(records.map((b) => [b.name, {
      name: b.name, basePoint: b.basePoint, entities: b.entities as unknown as Block["entities"], xref: !!(b.flags & 12), overlay: !!(b.flags & 8), handle: (b as any).handle,
    }]));
    if ([...blocks.values()].some((b) => b.xref)) xrefPaths(lib, ptr, blocks);
    return {
      insunits: Number((db.header as any)?.INSUNITS) || null, base: (db.header as any)?.INSBASE,
      entities: model?.entities.length ? model.entities : db.entities.filter((e) => !e.isInPaperSpace),
      layers: new Map(db.tables.LAYER.entries.map((l) => [l.name, { off: !!l.off, frozen: !!l.frozen, color: layerColor(l) }])),
      blocks,
    } as Drawing;
  } finally { lib.dwg_free(ptr); }
}

/** Le chemin des XREF n'est pas repris par la conversion : on le lit dans les en-têtes de blocs. */
function xrefPaths(libre: LibreDwg, ptr: number, blocks: Map<string, Block>) {
  const lib = libre as any; // fonctions natives absentes des types publiés
  const n = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < n; i++) {
    const o = lib.dwg_get_object(ptr, i);
    if (!o || lib.dwg_object_get_fixedtype(o) !== BLOCK_HEADER) continue;
    const t = lib.dwg_object_to_object_tio(o), field = (k: string) => lib.dwg_dynapi_entity_data(t, k) as unknown;
    const b = blocks.get(String(field("name")));
    if (!b?.xref) continue;
    b.path = String(field("xref_pname") || b.name);
    b.overlay ||= !!field("xrefoverlaid");
  }
}
