import * as THREE from "three";
import { INK } from "../core/types";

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

export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const isDark = () => document.documentElement.dataset.theme === "dark";
