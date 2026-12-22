import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { newId, statusOf } from "./levels";
import type { LayerFilter, Level, Project, XrefFile } from "./types";

const FORMAT = 2; // 2 : fichiers XREF
export const PROJECT_EXT = ".plan3d";

/** Un projet exporté = un zip : projet.json + les plans et XREF d'origine, inchangés. */
export function packProject(project: Project, files: Map<string, Uint8Array>): Uint8Array {
  const levels = project.levels.map((l) => ({ ...l, status: statusOf(l), file: files.has(l.id) ? `plans/${l.id}` : null }));
  const xrefs = (project.xrefs ?? []).filter((x) => files.has(x.id)).map((x) => ({ ...x, file: `xrefs/${x.id}` }));
  const zip: Record<string, Uint8Array> = { "projet.json": strToU8(JSON.stringify({ format: xrefs.length ? FORMAT : 1, ...project, levels, xrefs, fileName: undefined, fileSavedAt: undefined }, null, 2)) };
  for (const l of project.levels) { const b = files.get(l.id); if (b) zip[`plans/${l.id}`] = b; }
  for (const x of xrefs) zip[x.file] = files.get(x.id)!;
  return zipSync(zip, { level: 6 });
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const readFilters = (v: unknown): LayerFilter[] | undefined =>
  Array.isArray(v) ? v.filter((f) => typeof f?.text === "string" && f.text.trim()).map((f) => ({ text: f.text, on: f.on !== false })) : undefined;

/** Lit un projet exporté. Les identifiants sont régénérés : `originalId` permet à l'appelant de reconnaître un projet déjà présent. */
export function unpackProject(bytes: Uint8Array): { project: Project; files: Map<string, Uint8Array>; originalId: string | null } {
  let zip: Record<string, Uint8Array>, raw: any;
  try { zip = unzipSync(bytes); raw = JSON.parse(strFromU8(zip["projet.json"])); }
  catch { throw new Error("Ce fichier n'est pas un projet valide."); }
  if (!Array.isArray(raw?.levels)) throw new Error("Ce fichier n'est pas un projet valide.");
  if (raw.format > FORMAT) throw new Error("Ce projet vient d'une version plus récente de l'application.");

  const files = new Map<string, Uint8Array>();
  const levels = raw.levels.map((l: any): Level => {
    const id = newId(), data = typeof l.file === "string" ? zip[l.file] : undefined;
    if (data) files.set(id, data);
    const x = num(l.referencePoint?.x), y = num(l.referencePoint?.y), unit = num(l.unitToMeters);
    return {
      id, name: String(l.name ?? "Sans nom"), sourceFile: String(l.sourceFile ?? ""),
      referencePoint: x !== null && y !== null ? { x, y } : null,
      altitudeMeters: num(l.altitudeMeters), unitToMeters: unit && unit > 0 ? unit : null,
      rotationRadians: num(l.rotationRadians) ?? 0, visible: l.visible !== false,
      opacity: Math.min(1, Math.max(0.05, num(l.opacity) ?? 0.8)), renderMode: l.renderMode === "wire" ? "wire" : "plate",
      layerOverrides: Object.fromEntries(Object.entries(l.layerOverrides ?? {}).filter((e): e is [string, boolean] => typeof e[1] === "boolean")),
      missingXrefs: Array.isArray(l.missingXrefs) ? l.missingXrefs.filter((x: unknown) => typeof x === "string") : [],
      error: data ? (typeof l.error === "string" ? l.error : null) : "Le plan d'origine manque dans le projet.",
    };
  });
  const xrefs = (Array.isArray(raw.xrefs) ? raw.xrefs : []).flatMap((x: any): XrefFile[] => {
    const id = newId(), data = typeof x?.file === "string" ? zip[x.file] : undefined;
    if (!data || typeof x.path !== "string") return [];
    files.set(id, data);
    return [{ id, path: x.path }];
  });
  return { project: { projectId: newId(), xrefs, name: String(raw.name ?? "Projet importé"), levels, updatedAt: num(raw.updatedAt) ?? Date.now(), dwgColors: raw.dwgColors !== false, layerFilters: readFilters(raw.layerFilters), useLayers: raw.useLayers !== false, layerColors: raw.layerColors === true }, files,
    originalId: typeof raw.projectId === "string" && /^[\w-]{1,64}$/.test(raw.projectId) ? raw.projectId : null };
}
