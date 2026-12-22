import { visibleGroups } from "../core/layers";
import { unitFromInsunits, usefulBounds } from "../core/geometry";
import { INK, type PlanGeometry, type Pt } from "../core/types";
import { LW_CLOSED, ownColor, type Drawing, type Entity } from "./model";
import { cleanMText, cleanText, strokeText, textWidth, wrap } from "./strokeFont";

/** À incrémenter quand le résultat change : les géométries en cache sont alors recalculées. */
export const GEOMETRY_VERSION = 4;
const MAX_SEGMENTS = 4_000_000;
const MAX_DEPTH = 16;

/** Affine 2D : x' = a·x + c·y + e, y' = b·x + d·y + f */
type M = [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const move = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const rotate = (r: number): M => [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];

/** Repère objet AutoCAD (« arbitrary axis algorithm ») projeté en plan : gère les objets en miroir. */
function ocs(n?: { x: number; y: number; z: number }): M {
  if (!n || (!n.x && !n.y && n.z >= 0)) return ID;
  const near = Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64;
  let ax = near ? [n.z, 0, -n.x] : [-n.y, n.x, 0];
  const l = Math.hypot(...ax) || 1; ax = ax.map((v) => v / l);
  return [ax[0], ax[1], n.y * ax[2] - n.z * ax[1], n.z * ax[0] - n.x * ax[2], 0, 0];
}

class Segments {
  data = new Float64Array(4096); colors = new Uint32Array(1024); groups = new Uint32Array(1024); length = 0;
  push(x1: number, y1: number, x2: number, y2: number, color: number, group: number) {
    if (!Number.isFinite(x1 + y1 + x2 + y2)) return;
    if (this.length + 4 > this.data.length) { const d = new Float64Array(this.data.length * 2); d.set(this.data); this.data = d; const c = new Uint32Array(d.length / 4); c.set(this.colors); this.colors = c; const g = new Uint32Array(c.length); g.set(this.groups); this.groups = g; }
    this.colors[this.length / 4] = color; this.groups[this.length / 4] = group;
    this.data[this.length++] = x1; this.data[this.length++] = y1; this.data[this.length++] = x2; this.data[this.length++] = y2;
  }
  view() { return this.data.subarray(0, this.length); }
}

const UNSUPPORTED: Record<string, string> = {
  HATCH: "hachures", "3DSOLID": "solides 3D", REGION: "régions", BODY: "solides 3D", SURFACE: "surfaces", MESH: "maillages",
  IMAGE: "images", OLE2FRAME: "objets OLE", OLEFRAME: "objets OLE", MULTILEADER: "repères multiples", TOLERANCE: "tolérances",
  ACAD_PROXY_ENTITY: "objets métier (proxy)", PROXY: "objets métier (proxy)", SHAPE: "formes", HELIX: "hélices",
};
// Sans intérêt sur un plan affiché : constructions infinies, fenêtres, définitions d'attribut…
const IGNORED = new Set(["XLINE", "RAY", "VIEWPORT", "ATTDEF", "ATTRIB", "POINT", "WIPEOUT", "SEQEND", "VERTEX", "LIGHT", "SECTION"]);

export function flatten(root: Drawing): PlanGeometry {
  // Dessin en cours : le fichier lui-même, ou une XREF pendant qu'on la trace.
  let dwg = root, prefix = "";
  const open: Drawing[] = [root];
  const lines = new Segments(), texts = new Segments();
  const unsupported = new Map<string, number>(), xrefs = new Set<string>(), missing = new Set<string>();
  let truncated = false, ink: number = INK, group = 0; // couleur et groupe de l'objet en cours de tracé
  const skip = (label: string) => unsupported.set(label, (unsupported.get(label) ?? 0) + 1);
  const byHandle = (handle: string) => { if (handle) for (const b of dwg.blocks.values()) if (b.handle === handle) return b; };
  /** Comme AutoCAD : « fichier|calque » pour les calques d'une XREF, sauf le calque 0. */
  const full = (layer = "0") => (layer === "0" ? layer : prefix + layer);

  const seg = (m: M, a: Pt, b: Pt, out = lines) => {
    if (lines.length + texts.length >= MAX_SEGMENTS * 4) { truncated = true; return; }
    out.push(m[0] * a.x + m[2] * a.y + m[4], m[1] * a.x + m[3] * a.y + m[5], m[0] * b.x + m[2] * b.y + m[4], m[1] * b.x + m[3] * b.y + m[5], ink, group);
  };

  const layers: PlanGeometry["layers"] = [], layerIndex = new Map<string, number>();
  const groups: PlanGeometry["groups"] = [], groupIndex = new Map<string, number>();
  const layerId = (name: string): number => {
    let i = layerIndex.get(name);
    if (i === undefined) {
      // Les réglages du plan hôte priment sur ceux de la XREF ; le nom complet n'existe que s'ils y sont enregistrés.
      const l = root.layers.get(name) ?? dwg.layers.get(name.slice(prefix.length));
      layerIndex.set(name, (i = layers.length));
      layers.push({ name, color: l?.color ?? INK, state: l?.frozen ? "frozen" : l?.off ? "off" : "on" });
    }
    return i;
  };
  const groupId = (layer: number, parents: number[]): number => {
    const key = `${layer}|${parents.join()}`;
    let i = groupIndex.get(key);
    if (i === undefined) { groupIndex.set(key, (i = groups.length)); groups.push({ layer, parents }); }
    return i;
  };
  const inside = (parents: number[], layer: string) => { const i = layerId(layer); return parents.includes(i) ? parents : [...parents, i]; };
  const colorOf = (e: Entity, layer: string, blockColor: number) => {
    const c = ownColor(e);
    return c === "block" ? blockColor : c === "layer" ? layers[layerId(layer)].color : c;
  };
  const path = (m: M, pts: Pt[], closed = false) => {
    for (let i = 1; i < pts.length; i++) seg(m, pts[i - 1], pts[i]);
    if (closed && pts.length > 2) seg(m, pts[pts.length - 1], pts[0]);
  };
  const line = (m: M, text: string, at: Pt, h: number, k = 1) =>
    strokeText(text, at, h, k, (x1, y1, x2, y2) => seg(m, { x: x1, y: y1 }, { x: x2, y: y2 }, texts));

  function text(m: M, t: any) {
    const s = cleanText(t.text), h = t.textHeight, k = t.xScale || 1;
    if (!s.trim() || !(h > 0)) return;
    const ha = t.halign ?? 0, va = t.valign ?? 0;
    const at: Pt = (ha || va) && ha !== 3 && ha !== 5 && t.endPoint ? t.endPoint : t.startPoint;
    const w = textWidth(s, h, k);
    const dx = ha === 1 || ha === 4 ? -w / 2 : ha === 2 ? -w : 0;
    const dy = va === 3 ? -h : va === 2 || ha === 4 ? -h / 2 : 0;
    line(mul(mul(mul(m, ocs(t.extrusionDirection)), move(at.x, at.y)), rotate(t.rotation || 0)), s, { x: dx, y: dy }, h, k);
  }

  function mtext(m: M, e: Entity) {
    const h = e.textHeight; if (!(h > 0)) return;
    const rows = wrap(cleanMText(e.text), h, e.rectWidth), step = (h * 5 / 3) * (e.lineSpacing || 1);
    const d = e.direction, angle = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : e.rotation || 0;
    const mt = mul(mul(m, move(e.insertionPoint.x, e.insertionPoint.y)), rotate(angle));
    const a = (e.attachmentPoint || 1) - 1, col = a % 3, row = Math.floor(a / 3), total = h + step * (rows.length - 1);
    const top = row === 0 ? 0 : row === 1 ? total / 2 : total;
    rows.forEach((s, i) => line(mt, s, { x: (-textWidth(s, h) * col) / 2, y: top - h - i * step }, h));
  }

  function draw(list: Entity[], m: M, depth: number, parentLayer?: string, blockColor: number = INK, parents: number[] = []) {
    const known = new Map<string, number>();
    for (const e of list) {
      if (truncated) return;
      if (e.isVisible === false) continue;
      // Un objet du calque 0 dans un bloc prend le calque de l'insertion.
      const layer = parentLayer !== undefined && (e.layer ?? "0") === "0" ? parentLayer : full(e.layer);
      // Les calques masqués sont lus aussi : leur visibilité se règle à l'affichage.
      let g = known.get(layer);
      if (g === undefined) known.set(layer, (g = groupId(layerId(layer), parents)));
      group = g;
      ink = colorOf(e, layer, blockColor);
      try { entity(e, m, depth, layer, parents); } catch { skip("objets illisibles"); }
    }
  }

  function entity(e: Entity, m: M, depth: number, layer: string, parents: number[]) {
    switch (e.type) {
      case "LINE": return seg(m, e.startPoint, e.endPoint);
      case "LWPOLYLINE": return path(mul(m, ocs(e.extrusionDirection)), bulged(e.vertices, !!(e.flag & LW_CLOSED)));
      case "POLYLINE2D": case "POLYLINE3D": {
        if (e.flag & (16 | 64)) return skip("maillages");
        const v = e.vertices.filter((p: any) => !((p.flag ?? 0) & 16));
        return path(e.type === "POLYLINE2D" ? mul(m, ocs(e.extrusionDirection)) : m, bulged(v, !!(e.flag & 1)));
      }
      case "ARC": return path(mul(m, ocs(e.extrusionDirection)), arc(e.center, e.radius, e.startAngle, e.endAngle));
      case "CIRCLE": return path(mul(m, ocs(e.extrusionDirection)), arc(e.center, e.radius, 0, 2 * Math.PI));
      case "ELLIPSE": return path(m, ellipse(e));
      case "SPLINE": return path(m, spline(e));
      case "SOLID": case "TRACE": {
        const c4 = e.corner4 ?? e.corner3; // sommets 3 et 4 croisés dans le format
        return path(mul(m, ocs(e.extrusionDirection)), [e.corner1, e.corner2, c4, e.corner3], true);
      }
      case "3DFACE": return path(m, [e.corner1, e.corner2, e.corner3, e.corner4 ?? e.corner3], true);
      case "LEADER": return path(m, e.vertices ?? []);
      case "MLINE": {
        const v = e.vertices ?? [];
        for (let k = 0; k < (e.numberOfLines ?? 0); k++)
          path(m, v.map((p: any) => {
            const t = p.lines?.[k]?.segmentParams?.[0] ?? 0;
            return { x: p.vertex.x + p.miterDirection.x * t, y: p.vertex.y + p.miterDirection.y * t };
          }), !!(e.flags & 2));
        return;
      }
      case "TEXT": return text(m, e);
      case "MTEXT": return mtext(m, e);
      case "DIMENSION": {
        const b = dwg.blocks.get(e.name);
        return b && depth < MAX_DEPTH ? draw(b.entities, m, depth + 1, layer, ink, inside(parents, layer)) : skip("cotes sans tracé");
      }
      case "ACAD_TABLE": {
        const b = byHandle(e.blockRecordHandle);
        return b && depth < MAX_DEPTH ? draw(b.entities, mul(m, move(e.startPoint.x, e.startPoint.y)), depth + 1, layer, ink, inside(parents, layer)) : skip("tableaux");
      }
      case "INSERT": return insert(e, m, depth, layer, parents);
      default: if (!IGNORED.has(e.type)) skip(UNSUPPORTED[e.type] ?? e.type.toLowerCase());
    }
  }

  function insert(e: Entity, m: M, depth: number, layer: string, parents: number[]) {
    const own = ink, nested = inside(parents, layer);
    for (const a of e.attribs ?? []) if (!(a.flags & 1) && a.text?.text) {
      const on = a.layer ? full(a.layer) : layer;
      ink = colorOf(a, on, own); group = groupId(layerId(on), nested); text(m, a.text);
    }
    const b = dwg.blocks.get(e.name);
    if (!b) { missing.add(e.name); return; }
    const external = b.xref && !b.entities.length, child = external ? b.drawing : undefined;
    if (external && b.overlay && dwg !== root) return; // superposée : visible seulement dans son propre hôte
    if (external && !child) { xrefs.add(e.name); return; }
    if (depth >= MAX_DEPTH || (child && open.includes(child))) return; // références circulaires
    const list = child?.entities ?? b.entities, from = child?.base ?? b.basePoint;
    const base = mul(mul(mul(m, ocs(e.extrusionDirection)), move(e.insertionPoint.x, e.insertionPoint.y)), rotate(e.rotation || 0));
    const scale: M = [e.xScale || 1, 0, 0, e.yScale || 1, 0, 0];
    for (let r = 0; r < Math.max(1, e.rowCount || 1); r++)
      for (let c = 0; c < Math.max(1, e.columnCount || 1); c++) {
        if (truncated) return;
        const at = mul(mul(mul(base, move(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0))), scale), move(-from.x, -from.y));
        if (!child) { draw(list, at, depth + 1, layer, own, nested); continue; }
        const host = dwg, outer = prefix;
        dwg = child; prefix = `${b.name}|`; open.push(child);
        try { draw(list, at, depth + 1, layer, own, nested); } finally { dwg = host; prefix = outer; open.pop(); }
      }
  }

  draw(root.entities, ID, 0);

  const all = lines.length ? lines.view() : texts.view();
  if (!all.length) throw new Error("Aucun tracé exploitable dans l'espace objet de ce fichier.");
  // L'emprise suit ce que le DWG montre : un calque éteint ne doit pas agrandir la feuille.
  const shown = visibleGroups({ layers, groups }, undefined, true), from = lines.length ? lines : texts;
  const seen = shown ? all.filter((_, i) => shown[from.groups[i >> 2]]) : all;
  const bounds = usefulBounds(seen.length ? seen : all);
  const origin = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  const local = (s: Segments) => { const v = s.view(), o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] - (i & 1 ? origin.y : origin.x); return o; };

  const warnings: string[] = [];
  if (truncated) warnings.push("Plan très lourd : affichage limité à 4 millions de segments.");
  if (xrefs.size) warnings.push(`Références externes (XREF) non chargées : ${[...xrefs].join(", ")}.`);
  if (missing.size) warnings.push(`Blocs introuvables : ${[...missing].slice(0, 5).join(", ")}${missing.size > 5 ? "…" : ""}.`);
  if (unsupported.size) warnings.push(`Non affichés : ${[...unsupported].map(([k, n]) => `${k} (${n})`).join(", ")}.`);
  return { version: GEOMETRY_VERSION, origin, lines: local(lines), texts: local(texts), lineColors: lines.colors.slice(0, lines.length / 4), textColors: texts.colors.slice(0, texts.length / 4),
    lineGroups: lines.groups.slice(0, lines.length / 4), textGroups: texts.groups.slice(0, texts.length / 4), groups, layers, bounds, unitToMeters: unitFromInsunits(root.insunits), warnings, xrefs: [] };
}

const TAU = 2 * Math.PI;
function arc(c: Pt, r: number, a0: number, a1: number): Pt[] {
  let sweep = (a1 - a0) % TAU; if (sweep <= 1e-12) sweep += TAU;
  return sweepArc(c, r, a0, sweep);
}
function sweepArc(c: Pt, r: number, a0: number, sweep: number): Pt[] {
  const n = Math.max(2, Math.ceil((Math.abs(sweep) / TAU) * 64));
  return Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos(a0 + (sweep * i) / n), y: c.y + r * Math.sin(a0 + (sweep * i) / n) }));
}

/** Polyligne avec « bulge » (tangente du quart de l'angle de l'arc). */
function bulged(v: (Pt & { bulge?: number })[], closed: boolean): Pt[] {
  if (!v.length) return [];
  const out: Pt[] = [v[0]];
  for (let i = 0; i < (closed ? v.length : v.length - 1); i++) {
    const a = v[i], b = v[(i + 1) % v.length], k = a.bulge ?? 0, dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(k) > 1e-9 && (dx || dy)) {
      const f = (1 - k * k) / (4 * k);
      const c = { x: (a.x + b.x) / 2 - dy * f, y: (a.y + b.y) / 2 + dx * f };
      out.push(...sweepArc(c, Math.hypot(a.x - c.x, a.y - c.y), Math.atan2(a.y - c.y, a.x - c.x), 4 * Math.atan(k)).slice(1, -1));
    }
    out.push(b);
  }
  return out;
}

function ellipse(e: Entity): Pt[] {
  const { center: c, majorAxisEndPoint: a, axisRatio: k } = e, s = (e.extrusionDirection?.z ?? 1) < 0 ? -1 : 1;
  return arc({ x: 0, y: 0 }, 1, e.startAngle, e.endAngle).map((p) => ({
    x: c.x + a.x * p.x - a.y * k * s * p.y, y: c.y + a.y * p.x + a.x * k * s * p.y,
  }));
}

function spline(e: Entity): Pt[] {
  const cp: Pt[] = e.controlPoints ?? [], knots: number[] = e.knots ?? [], p = e.degree ?? 3, n = cp.length;
  if (n > p && knots.length >= n + p + 1) {
    const w: number[] = e.weights?.length === n ? e.weights : cp.map(() => 1);
    const count = Math.min(2000, Math.max(16, (n - p) * 8)), t0 = knots[p], t1 = knots[n];
    return Array.from({ length: count + 1 }, (_, i) => {
      const t = t0 + ((t1 - t0) * i) / count;
      let k = p; while (k < n - 1 && t >= knots[k + 1]) k++;
      const d = Array.from({ length: p + 1 }, (_, j) => { const q = j + k - p; return [cp[q].x * w[q], cp[q].y * w[q], w[q]]; });
      for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) {
        const lo = knots[j + k - p], den = knots[j + 1 + k - r] - lo, a = den ? (t - lo) / den : 0;
        d[j] = d[j].map((v, q) => (1 - a) * d[j - 1][q] + a * v);
      }
      return { x: d[p][0] / d[p][2], y: d[p][1] / d[p][2] };
    });
  }
  const f: Pt[] = e.fitPoints?.length ? e.fitPoints : cp; // points de passage : Catmull-Rom
  if (f.length < 3) return f;
  const out: Pt[] = [f[0]];
  for (let i = 0; i < f.length - 1; i++) {
    const a = f[Math.max(0, i - 1)], b = f[i], c = f[i + 1], d = f[Math.min(f.length - 1, i + 2)];
    for (let j = 1; j <= 8; j++) {
      const t = j / 8, g = (k: "x" | "y") => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      out.push({ x: g("x"), y: g("y") });
    }
  }
  return out;
}
