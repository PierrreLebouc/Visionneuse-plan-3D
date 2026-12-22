import type { Pt } from "../core/types";
import data from "./hershey.json";

// Police filaire Hershey : les textes deviennent des segments, comme le reste du plan.
const FONT = data as unknown as Record<string, number[]>;
const CAP = 662; // hauteur d'une capitale dans la police

const glyph = (ch: string) =>
  FONT[ch] ?? FONT[{ "’": "'", "‘": "'", "Ø": "Ø", "∅": "Ø", "\u00a0": " ", "\u202f": " ", "œ": "o", "Œ": "O" }[ch] ?? ch.normalize("NFD")[0]] ?? FONT["?"];

export function textWidth(text: string, height: number, widthFactor = 1): number {
  let w = 0;
  for (const ch of text) w += glyph(ch)[0];
  return (w * height * widthFactor) / CAP;
}

/** Trace une ligne de texte horizontale dont la ligne de base commence en `at`. */
export function strokeText(text: string, at: Pt, height: number, widthFactor: number, emit: (x1: number, y1: number, x2: number, y2: number) => void) {
  const sy = height / CAP, sx = sy * widthFactor;
  let x = at.x;
  for (const ch of text) {
    const g = glyph(ch);
    for (let i = 1; i < g.length; i += 4)
      emit(x + g[i] * sx, at.y + g[i + 1] * sy, x + g[i + 2] * sx, at.y + g[i + 3] * sy);
    x += g[0] * sx;
  }
}

const symbols = (s: string) => s
  .replace(/%%c/gi, "Ø").replace(/%%d/gi, "°").replace(/%%p/gi, "±").replace(/%%[uok]/gi, "").replace(/%%%/g, "%")
  .replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

export const cleanText = (s: string) => symbols(s ?? "");

/** Retire la mise en forme d'un MTEXT et renvoie ses lignes. */
export function cleanMText(s: string): string[] {
  return symbols(s ?? "")
    .replace(/\\\\/g, "\u0001").replace(/\\\{/g, "\u0002").replace(/\\\}/g, "\u0003")
    .replace(/\\S([^;]*?)[\^#/]([^;]*);/g, (_, a, b) => (b.trim() ? `${a}/${b}` : a))
    .replace(/\\P|\^J/g, "\n").replace(/\\[ACFHTQWacfhtqwp][^;\n]*;/g, "").replace(/\\~/g, " ").replace(/\^I/g, "  ").replace(/\\[LOKN]/gi, "")
    .replace(/[{}\r]/g, "")
    .replace(/\u0001/g, "\\").replace(/\u0002/g, "{").replace(/\u0003/g, "}")
    .split("\n");
}

export function wrap(lines: string[], height: number, maxWidth: number): string[] {
  if (!(maxWidth > 0)) return lines;
  const out: string[] = [];
  for (const line of lines) {
    let cur = "";
    for (const word of line.split(" ")) {
      const next = cur ? `${cur} ${word}` : word;
      // La police Hershey est plus large que les polices courantes : on tolère 15 %.
      if (cur && textWidth(next, height) > maxWidth * 1.15) { out.push(cur); cur = word; } else cur = next;
    }
    out.push(cur);
  }
  return out;
}
