import * as THREE from "three";
import { INK, type PlanGeometry } from "../core/types";

/** Couleurs par sommet. Noir et blanc purs suivent l'encre du thème, sinon ils disparaîtraient sur le fond. */
export function colorAttribute(colors: Uint32Array, ink: THREE.Color): THREE.BufferAttribute {
  const out = new Uint16Array(colors.length * 6), cache = new Map<number, number[]>();
  const linear = (c: THREE.Color) => [c.r, c.g, c.b].map((v) => Math.round(v * 65535)); // three travaille en linéaire
  for (let i = 0; i < colors.length; i++) {
    let v = cache.get(colors[i]);
    if (!v) cache.set(colors[i], (v = linear([INK, 0, 0xffffff].includes(colors[i]) ? ink : new THREE.Color(colors[i]))));
    out.set(v, i * 6); out.set(v, i * 6 + 3);
  }
  return new THREE.BufferAttribute(out, 3, true);
}

/** Sommets des segments visibles ; null si tout l'est. Évite de recopier la géométrie quand un calque change. */
export function visibleIndex(groups: Uint32Array, shown: boolean[] | null): THREE.BufferAttribute | null {
  if (!shown) return null;
  let n = 0; for (let i = 0; i < groups.length; i++) if (shown[groups[i]]) n++;
  const out = new Uint32Array(n * 2);
  for (let i = 0, j = 0; i < groups.length; i++) if (shown[groups[i]]) { out[j++] = i * 2; out[j++] = i * 2 + 1; }
  return new THREE.BufferAttribute(out, 1);
}

/** Couleurs des objets, ou de leur calque si `byLayer`. */
export function segmentColors(g: PlanGeometry, kind: "line" | "text", byLayer: boolean): Uint32Array {
  if (!byLayer) return kind === "line" ? g.lineColors : g.textColors;
  const color = g.groups.map((x) => g.layers[x.layer].color);
  return (kind === "line" ? g.lineGroups : g.textGroups).map((i) => color[i]);
}

export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const isDark = () => document.documentElement.dataset.theme === "dark";
