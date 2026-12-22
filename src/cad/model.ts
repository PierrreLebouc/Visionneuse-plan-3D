/** Dessin CAO normalisé : forme commune aux deux lecteurs (LibreDWG et dxf-parser). Angles en radians. */
export type Entity = { type: string; layer?: string; isVisible?: boolean } & Record<string, any>;
export interface Block { basePoint: { x: number; y: number }; entities: Entity[]; xref: boolean; handle?: string }
export interface Drawing {
  insunits: number | null;
  entities: Entity[];
  blocks: Map<string, Block>;
  layers: Map<string, { off: boolean; frozen: boolean }>;
}
/** Bit « fermée » d'une LWPOLYLINE, tel que renvoyé par LibreDWG. */
export const LW_CLOSED = 512;
