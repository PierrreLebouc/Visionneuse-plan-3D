import DxfParser from "dxf-parser";
import { LW_CLOSED, layerColor, type Drawing, type Entity } from "./model";

const RAD = Math.PI / 180;

/** Les DXF antérieurs à 2007 ne sont pas en UTF-8. */
export function decodeDxf(bytes: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** Second lecteur DXF, plus tolérant que LibreDWG sur les fichiers minimalistes ou anciens. */
export function readDxf(bytes: Uint8Array): Drawing {
  const dxf: any = new DxfParser().parseSync(decodeDxf(bytes));
  const layers = new Map(Object.values<any>(dxf.tables?.layer?.layers ?? {}).map((l) => [l.name, { off: l.visible === false, frozen: !!l.frozen, color: layerColor(l) }]));
  const blocks = new Map(Object.values<any>(dxf.blocks ?? {}).map((b) => [b.name, {
    name: b.name, basePoint: b.position ?? { x: 0, y: 0 }, xref: !!b.xrefPath || !!((b.type ?? 0) & 12), overlay: !!((b.type ?? 0) & 8), path: b.xrefPath || undefined, entities: (b.entities ?? []).map(convert),
  }]));
  return { insunits: dxf.header?.$INSUNITS ?? null, base: dxf.header?.$INSBASE, layers, blocks, entities: dxf.entities.filter((e: any) => !e.inPaperSpace).map(convert) };
}

function convert(e: any): Entity {
  const z = e.extrusionDirectionZ ?? e.extrusionDirection?.z;
  const o: Entity = { ...e, isVisible: e.visible !== false };
  if (z !== undefined) o.extrusionDirection = { x: e.extrusionDirectionX ?? e.extrusionDirection?.x ?? 0, y: e.extrusionDirectionY ?? e.extrusionDirection?.y ?? 0, z };
  switch (e.type) {
    case "LINE": return { ...o, startPoint: e.vertices[0], endPoint: e.vertices[1] };
    case "LWPOLYLINE": return { ...o, flag: e.shape ? LW_CLOSED : 0 };
    case "POLYLINE": return {
      ...o, type: e.is3dPolyline ? "POLYLINE3D" : "POLYLINE2D",
      flag: (e.shape ? 1 : 0) | (e.is3dPolygonMesh ? 16 : 0) | (e.isPolyfaceMesh ? 64 : 0),
      vertices: e.vertices.map((v: any) => ({ x: v.x, y: v.y, bulge: v.bulge, flag: v.splineControlPoint ? 16 : 0 })),
    };
    case "SPLINE": return { ...o, degree: e.degreeOfSplineCurve, knots: e.knotValues };
    case "SOLID": case "TRACE": case "3DFACE": {
      const p = e.points ?? e.vertices ?? [];
      return { ...o, corner1: p[0], corner2: p[1], corner3: p[2], corner4: p[3] };
    }
    case "TEXT": return { ...o, rotation: (e.rotation ?? 0) * RAD };
    case "MTEXT": return { ...o, insertionPoint: e.position, textHeight: e.height, rectWidth: e.width, direction: e.directionVector, rotation: (e.rotation ?? 0) * RAD };
    case "DIMENSION": return { ...o, name: e.block };
    case "INSERT": return { ...o, insertionPoint: e.position, rotation: (e.rotation ?? 0) * RAD };
    default: return o;
  }
}
