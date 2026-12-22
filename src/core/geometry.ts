import type { Bounds, Level, Pt } from "./types";

type Placement = Pick<Level, "referencePoint" | "altitudeMeters" | "unitToMeters" | "rotationRadians">;

/** Dessin → scène (mètres, Z vertical). Le point de référence arrive toujours en (0, 0, altitude). */
export function toScene(p: Pt, l: Placement): [number, number, number] {
  const ref = l.referencePoint!, u = l.unitToMeters!;
  const x = (p.x - ref.x) * u, y = (p.y - ref.y) * u;
  const c = Math.cos(l.rotationRadians), s = Math.sin(l.rotationRadians);
  return [x * c - y * s, x * s + y * c, l.altitudeMeters!];
}

/** Codes $INSUNITS d'AutoCAD → mètres. 0 = sans unité. */
const INSUNITS: Record<number, number> = {
  1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 8: 2.54e-8, 9: 2.54e-5, 10: 0.9144,
  11: 1e-10, 12: 1e-9, 13: 1e-6, 14: 0.1, 15: 10, 16: 100,
};
export const unitFromInsunits = (code: unknown): number | null => INSUNITS[Number(code)] ?? null;

export const UNITS = [
  { label: "Millimètres", value: 0.001 }, { label: "Centimètres", value: 0.01 }, { label: "Décimètres", value: 0.1 },
  { label: "Mètres", value: 1 }, { label: "Pouces", value: 0.0254 }, { label: "Pieds", value: 0.3048 },
];

/** Unité la plus plausible pour un bâtiment (emprise de 5 à 500 m), quand le fichier n'en déclare pas. */
export function guessUnit(b: Bounds): number {
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  if (size >= 5000) return 0.001;
  return size >= 500 ? 0.01 : 1;
}

/**
 * Emprise utile de segments [x1,y1,x2,y2,…]. Un objet oublié à des kilomètres du plan
 * rendrait la feuille gigantesque : on l'écarte s'il pèse moins de 1 % des segments.
 */
export function usefulBounds(seg: ArrayLike<number>): Bounds {
  const n = seg.length / 4, full = extent(seg);
  if (n < 50) return full;
  const step = Math.max(1, Math.floor(n / 20000));
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < n; i += step) { xs.push(seg[i * 4]); ys.push(seg[i * 4 + 1]); }
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = (a: number[], t: number) => a[Math.round((a.length - 1) * t)];
  const core = { minX: q(xs, .01), maxX: q(xs, .99), minY: q(ys, .01), maxY: q(ys, .99) };
  const m = Math.max(core.maxX - core.minX, core.maxY - core.minY);
  if (m <= 0) return full;
  if (full.minX > core.minX - m && full.maxX < core.maxX + m && full.minY > core.minY - m && full.maxY < core.maxY + m) return full;
  return extent(seg, { minX: core.minX - m, maxX: core.maxX + m, minY: core.minY - m, maxY: core.maxY + m });
}

function extent(seg: ArrayLike<number>, within?: Bounds): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const inside = (x: number, y: number) => !within || (x >= within.minX && x <= within.maxX && y >= within.minY && y <= within.maxY);
  for (let i = 0; i < seg.length; i += 4) {
    const x1 = seg[i], y1 = seg[i + 1], x2 = seg[i + 2], y2 = seg[i + 3];
    if (!inside(x1, y1) || !inside(x2, y2)) continue;
    b.minX = Math.min(b.minX, x1, x2); b.maxX = Math.max(b.maxX, x1, x2);
    b.minY = Math.min(b.minY, y1, y2); b.maxY = Math.max(b.maxY, y1, y2);
  }
  return b;
}
