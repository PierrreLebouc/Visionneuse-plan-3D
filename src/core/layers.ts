import type { Level, PlanGeometry, Project } from "./types";

type Overrides = Level["layerOverrides"];
type Layered = Pick<PlanGeometry, "layers" | "groups">;

const override = (o: Overrides, name: string): boolean | undefined => (o && Object.hasOwn(o, name) ? o[name] : undefined);

/** Un calque est visible selon le choix de l'utilisateur, sinon selon son état dans le DWG. */
export const layerVisible = (layer: PlanGeometry["layers"][number], o: Overrides): boolean => override(o, layer.name) ?? layer.state === "on";

/**
 * Visibilité de chaque groupe de traits. Comme dans AutoCAD, un calque gelé masque aussi le contenu
 * des blocs insérés dessus ; un calque éteint ne masque que ses propres objets.
 * Masquer un calque dans l'application équivaut à le geler. `null` : tout est visible.
 */
export function visibleGroups(g: Layered, o: Overrides, respect: boolean): boolean[] | null {
  if (!respect) return null;
  const hidden = g.layers.map((l) => !layerVisible(l, o));
  const frozen = g.layers.map((l, i) => hidden[i] && (l.state === "frozen" || override(o, l.name) === false));
  const out = g.groups.map((x) => !hidden[x.layer] && !x.parents.some((p) => frozen[p]));
  return out.every(Boolean) ? null : out;
}

export const respectLayers = (p: Project) => p.useLayers !== false;
