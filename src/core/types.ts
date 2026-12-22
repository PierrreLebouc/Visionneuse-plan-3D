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
  /** Groupe de chaque segment (indice dans `groups`). */
  lineGroups: Uint32Array;
  textGroups: Uint32Array;
  /** Calque d'un trait, et calques des blocs qui le contiennent. Indices dans `layers`. */
  groups: { layer: number; parents: number[] }[];
  /** Calques utilisés, avec leur état d'origine. */
  layers: { name: string; color: number; state: "on" | "off" | "frozen" }[];
  /** Emprise utile, en coordonnées du dessin (objets isolés très lointains exclus). */
  bounds: Bounds;
  /** Facteur lu dans le fichier ; null si le fichier ne déclare pas d'unité exploitable. */
  unitToMeters: number | null;
  warnings: string[];
  /** Références externes insérées dans le plan, directement ou non. */
  xrefs: XrefUse[];
}

/** `key` : fichier utilisé (réserve XREF ou étage) ; null si personne ne l'a fourni. */
export interface XrefUse { path: string; key: string | null; error?: string }

/** Fichier fourni pour les XREF, commun à tous les étages du projet. `path` sert à le reconnaître. */
export interface XrefFile { id: string; path: string }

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
  /** Calques forcés visibles ou masqués ; les autres suivent le DWG. */
  layerOverrides?: Record<string, boolean>;
  /** Chemins des XREF que le plan demande et que personne n'a fournies. */
  missingXrefs?: string[];
  /** Message lisible si le fichier n'a pas pu être lu. */
  error: string | null;
}

/** Masque les calques dont le nom contient `text`, tant que `on` est vrai. */
export interface LayerFilter { text: string; on: boolean }

export interface Project { projectId: string; name: string; levels: Level[]; updatedAt: number; xrefs?: XrefFile[]; /** Affiche les couleurs du dessin (par défaut) au lieu du monochrome. */ dwgColors?: boolean;
  /** Dernier fichier .plan3d écrit ou ouvert, et valeur de `updatedAt` à ce moment-là. Propres à ce navigateur. */
  fileName?: string;
  fileSavedAt?: number;
  /** Tient compte de la visibilité des calques (par défaut) ; sinon tout est affiché. */
  useLayers?: boolean;
  /** Donne à chaque objet la couleur de son calque, même s'il a une couleur propre. */
  layerColors?: boolean;
  /** Filtres de calques par nom ; absents : ceux par défaut. */
  layerFilters?: LayerFilter[] }
