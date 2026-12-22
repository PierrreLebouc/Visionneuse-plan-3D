import type { LayerFilter, Level, PlanGeometry, Project } from "./types";

type Overrides = Level["layerOverrides"];
type Layered = Pick<PlanGeometry, "layers" | "groups">;

const override = (o: Overrides, name: string): boolean | undefined => (o && Object.hasOwn(o, name) ? o[name] : undefined);

/** Calques d'habillage masqués d'office. */
export const DEFAULT_FILTERS: readonly LayerFilter[] = ["TXT", "Légende", "Cartouche", "Axe"].map((text) => ({ text, on: true }));
export const layerFilters = (p: Project): readonly LayerFilter[] => p.layerFilters ?? DEFAULT_FILTERS;

/** Sans casse ni accents : « legende » trouve « LÉGENDE ». */
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
/** Textes des filtres actifs, prêts à comparer. */
export const hiddenWords = (p: Project): string[] => layerFilters(p).filter((f) => f.on).map((f) => plain(f.text)).filter(Boolean);
export const isFiltered = (name: string, words: string[]): boolean => { const n = plain(name); return words.some((w) => n.includes(w)); };

/** Le choix de l'utilisateur sur un calque l'emporte, puis les filtres par nom, puis l'état dans le DWG. */
export const layerVisible = (layer: PlanGeometry["layers"][number], o: Overrides, words: string[] = []): boolean =>
  override(o, layer.name) ?? (layer.state === "on" && !isFiltered(layer.name, words));

/**
 * Visibilité de chaque groupe de traits. Comme dans AutoCAD, un calque gelé masque aussi le contenu
 * des blocs insérés dessus ; un calque éteint ne masque que ses propres objets.
 * Masquer un calque dans l'application, à la main ou par un filtre, équivaut à le geler. `null` : tout est visible.
 */
export function visibleGroups(g: Layered, o: Overrides, respect: boolean, words: string[] = []): boolean[] | null {
  if (!respect) return null;
  const hidden = g.layers.map((l) => !layerVisible(l, o, words));
  const frozen = g.layers.map((l, i) => hidden[i] && (l.state === "frozen" || override(o, l.name) === false || isFiltered(l.name, words)));
  const out = g.groups.map((x) => !hidden[x.layer] && !x.parents.some((p) => frozen[p]));
  return out.every(Boolean) ? null : out;
}

/** Couleurs du dessin, sauf si le projet demande le monochrome. */
export const useColors = (p: Project) => p.dwgColors !== false;
export const respectLayers = (p: Project) => p.useLayers !== false;
