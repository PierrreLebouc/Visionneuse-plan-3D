import type { XrefUse } from "../core/types";

export interface Source { key: string; bytes: Uint8Array }
/** Retrouve le fichier d'une référence externe à partir du chemin écrit dans le dessin. */
export type FindXref = (path: string) => Promise<Source | null>;
/** Lecture impossible ; `xrefs` dit si des références manquantes peuvent l'expliquer. */
export class PlanError extends Error { constructor(message: string, readonly xrefs: XrefUse[] = []) { super(message); } }
