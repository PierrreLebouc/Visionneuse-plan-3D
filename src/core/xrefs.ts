/** Chemin comparable : casse, accents, espaces et « _ » ne comptent pas. « + » et « - » restent : R+1 n'est pas R-1. */
const parts = (path: string) => path.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s_]+/g, " ").split(/[\\/]+/).filter((p) => p && p !== "." && p !== "..");
const stem = (name: string) => name.replace(/\.(dwg|dxf)$/, "");
export const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/**
 * Note de correspondance entre le chemin écrit dans le DWG et un fichier fourni ; 0 = rien à voir.
 * Les disques et dossiers d'origine n'existent pas ici : le nom suffit, les dossiers communs départagent les homonymes.
 */
export function xrefScore(reference: string, file: string): number {
  const a = parts(reference).reverse(), b = parts(file).reverse();
  if (!a.length || !b.length || stem(a[0]) !== stem(b[0])) return 0;
  let same = 1; while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return same * 2 + (a[0] === b[0] ? 1 : 0); // même extension préférée, mais un DXF peut remplacer un DWG
}

/** Meilleur candidat ; à égalité, le dernier ajouté. */
export function bestXref<T>(reference: string, files: Iterable<T>, pathOf: (f: T) => string): T | null {
  let best: T | null = null, top = 0;
  for (const f of files) { const s = xrefScore(reference, pathOf(f)); if (s && s >= top) { top = s; best = f; } }
  return best;
}

const pairs = (path: string) => {
  const s = ` ${stem(parts(path).pop() ?? "").trim()} `, out = new Map<string, number>();
  for (let i = 0; i + 1 < s.length; i++) { const p = s.slice(i, i + 2); out.set(p, (out.get(p) ?? 0) + 1); }
  return { s, out, n: s.length - 1 };
};
/** Fichier au nom le plus proche (autre indice, préfixe ajouté…), à faire confirmer ; null si rien ne ressemble. */
export function closestXref<T>(reference: string, files: Iterable<T>, pathOf: (f: T) => string): T | null {
  const a = pairs(reference);
  let best: T | null = null, top = 0;
  for (const f of files) {
    const b = pairs(pathOf(f)); let common = 0;
    for (const [p, n] of a.out) common += Math.min(n, b.out.get(p) ?? 0);
    const alike = (2 * common) / (a.n + b.n);
    // L'indice est en fin de nom : un début identique compte plus qu'une fin identique.
    let start = 0; while (start < a.s.length && a.s[start] === b.s[start]) start++;
    const score = alike + start / a.s.length;
    if (alike > 0.55 && score > top) { top = score; best = f; }
  }
  return best;
}
