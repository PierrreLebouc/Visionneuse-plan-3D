import type { Bounds, Level, LevelStatus, PlanGeometry, Project } from "./types";

export const newId = () => crypto.randomUUID();
export const stripExt = (f: string) => f.replace(/\.[^.]+$/, "");

export const DEFAULT_NAME = "Nouveau projet";
export function createProject(name = DEFAULT_NAME): Project {
  return { projectId: newId(), name, levels: [], updatedAt: Date.now() };
}

export function createLevel(sourceFile: string): Level {
  return {
    id: newId(), name: stripExt(sourceFile), sourceFile,
    referencePoint: null, altitudeMeters: null, unitToMeters: null, rotationRadians: 0,
    visible: true, opacity: 0.8, renderMode: "plate", layerOverrides: {}, missingXrefs: [], error: null,
  };
}

/** Le statut est toujours déduit des données : il ne peut pas se désynchroniser. */
export function statusOf(l: Level): LevelStatus {
  if (l.error) return "error";
  return l.referencePoint && l.altitudeMeters !== null && l.unitToMeters ? "configured" : "pending";
}

export const pendingLevels = (levels: Level[]) => levels.filter((l) => statusOf(l) === "pending");
export const configuredLevels = (levels: Level[]) => levels.filter((l) => statusOf(l) === "configured");

/** Du plus haut au plus bas, comme en coupe ; puis les plans en attente, puis les erreurs. */
export function sortLevels(levels: Level[]): Level[] {
  const rank = { configured: 0, pending: 1, error: 2 };
  return [...levels].sort((a, b) =>
    rank[statusOf(a)] - rank[statusOf(b)] ||
    (statusOf(a) === "configured" ? b.altitudeMeters! - a.altitudeMeters! : 0));
}

/** Accepte « 3,5 », « +3.50 », « -2,8 m ». Renvoie null si ce n'est pas un nombre. */
export function parseNumber(s: string): number | null {
  const t = s.trim().replace(/\s*m$/i, "").replace(/[\s\u00a0\u202f]/g, "").replace("−", "-").replace(",", ".");
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

export const formatAltitude = (m: number) =>
  (m > 0 ? "+" : "") + m.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 3 }) + " m";

/** Compare une révision à la précédente. Ne prouve jamais que le repère est identique : signale seulement un risque. */
export function compareRevision(level: Level, before: Bounds | null, next: PlanGeometry): { compatible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const ref = level.referencePoint, b = next.bounds;
  if (ref && (ref.x < b.minX || ref.x > b.maxX || ref.y < b.minY || ref.y > b.maxY))
    reasons.push("Le point de référence tombe hors du nouveau dessin.");
  if (next.unitToMeters && level.unitToMeters && Math.abs(next.unitToMeters / level.unitToMeters - 1) > 1e-6)
    reasons.push("L'unité déclarée n'est plus la même.");
  if (before) {
    const w = Math.max(before.maxX - before.minX, 1e-9), h = Math.max(before.maxY - before.minY, 1e-9);
    const shift = Math.max(
      Math.abs(b.minX - before.minX) / w, Math.abs(b.maxX - before.maxX) / w,
      Math.abs(b.minY - before.minY) / h, Math.abs(b.maxY - before.maxY) / h);
    if (shift > 0.05) reasons.push("L'emprise du dessin a changé ou s'est déplacée.");
  }
  return { compatible: reasons.length === 0, reasons };
}
