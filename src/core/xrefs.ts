/** Chemin comparable : AutoCAD écrit des « \ », la casse et les accents décomposés ne comptent pas. */
const parts = (path: string) => path.normalize("NFC").toLowerCase().split(/[\\/]+/).filter((p) => p && p !== "." && p !== "..");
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
