import { INK } from "../core/types";
import ACI from "./aci.json";

/** Dessin CAO normalisé : forme commune aux deux lecteurs (LibreDWG et dxf-parser). Angles en radians. */
export type Entity = { type: string; layer?: string; isVisible?: boolean; colorIndex?: number; color?: number } & Record<string, any>;
export interface Block {
  name: string; basePoint: { x: number; y: number }; entities: Entity[]; handle?: string;
  /** Référence externe : chemin écrit dans le dessin, et dessin rattaché s'il a été fourni. */
  xref: boolean; overlay?: boolean; path?: string; drawing?: Drawing;
}
export interface Drawing {
  insunits: number | null;
  /** Point de base du dessin ($INSBASE), utilisé quand il sert de XREF. */
  base?: { x: number; y: number };
  entities: Entity[];
  blocks: Map<string, Block>;
  layers: Map<string, { off: boolean; frozen: boolean; color?: number }>;
}
/** Couleur propre d'un objet ou d'un calque : 0xRRGGBB, INK, « DuBloc » ou « DuCalque ». */
export function ownColor(o: { colorIndex?: number; color?: number }): number | "block" | "layer" {
  const i = o.colorIndex;
  if (i === 0 && !o.color) return "block";
  if (i === 7 && (o.color === undefined || o.color === 0xffffff)) return INK;
  if (o.color !== undefined && o.color !== null) return o.color & 0xffffff;
  return i !== undefined && i > 0 && i < 256 ? ACI[i] : "layer";
}
/** Un calque a toujours une couleur ; LibreDWG y met `color` à blanc quand seul l'indice compte. */
export function layerColor(l: { colorIndex?: number; color?: number }): number {
  const i = l.colorIndex ?? 7;
  if (i > 0 && i < 256) return i === 7 ? INK : ACI[i];
  return l.color === undefined ? INK : l.color & 0xffffff;
}

/** Bit « fermée » d'une LWPOLYLINE, tel que renvoyé par LibreDWG. */
export const LW_CLOSED = 512;
