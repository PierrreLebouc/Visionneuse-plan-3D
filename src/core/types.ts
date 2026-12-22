export interface Pt { x: number; y: number }
export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

/** Dessin aplati en segments. Le DWG source n'est jamais modifié. */
export interface PlanGeometry {
  version: number;
  /** Origine locale, en coordonnées du dessin : les segments y sont relatifs pour rester précis en float32. */
  origin: Pt;
  /** [x1, y1, x2, y2, …] relatifs à `origin`, en unités du dessin. */
  lines: Float32Array;
  texts: Float32Array;
  /** Une couleur 0xRRGGBB par segment ; INK = « couleur 7 », noire ou blanche selon le fond. */
  lineColors: Uint32Array;
  textColors: Uint32Array;
  /** Emprise utile, en coordonnées du dessin (objets isolés très lointains exclus). */
  bounds: Bounds;
  /** Facteur lu dans le fichier ; null si le fichier ne déclare pas d'unité exploitable. */
  unitToMeters: number | null;
  warnings: string[];
}

export const INK = 0xffffffff;

export type LevelStatus = "pending" | "configured" | "error";
export type RenderMode = "plate" | "wire";

export interface Level {
  id: string;
  name: string;
  sourceFile: string;
  referencePoint: Pt | null;
  altitudeMeters: number | null;
  unitToMeters: number | null;
  rotationRadians: number;
  visible: boolean;
  opacity: number;
  renderMode: RenderMode;
  /** Message lisible si le fichier n'a pas pu être lu. */
  error: string | null;
}

export interface Project { projectId: string; name: string; levels: Level[]; updatedAt: number; /** Affiche les couleurs du dessin au lieu du monochrome. */ dwgColors?: boolean }
