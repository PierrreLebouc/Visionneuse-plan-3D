import { PROJECT_EXT } from "./projectFile";

// Trois façons d'écrire un fichier, de la meilleure à la plus simple :
// 1. File System Access (Chrome, Edge) : réécrit le même fichier à chaque enregistrement ;
// 2. page de démonstration hébergée : téléchargement proposé par la page hôte, en .zip ;
// 3. téléchargement classique (Firefox, Safari).

type Permission = { mode: "readwrite" };
export type FileHandle = FileSystemFileHandle & {
  queryPermission?(p: Permission): Promise<PermissionState>; requestPermission?(p: Permission): Promise<PermissionState>;
};
interface Pickers {
  showSaveFilePicker?(o: object): Promise<FileHandle>;
  showOpenFilePicker?(o: object): Promise<FileHandle[]>;
  claude?: { use(name: "downloads"): Promise<{ save(r: { filename: string; data: Blob }): Promise<unknown> } | null> };
}
const w = globalThis as unknown as Pickers;
const TYPES = [{ description: "Projet Visionneuse plan 3D", accept: { "application/x-plan3d": [PROJECT_EXT] } }];

/** Les sélecteurs système sont interdits dans une page intégrée. */
const topLevel = () => { try { return window.self === window.top; } catch { return false; } };
export const canRewrite = () => topLevel() && !!w.showSaveFilePicker;
const cancelled = (e: unknown) => (e as { name?: string })?.name === "AbortError";

export const isProjectFile = (name: string) => /\.(plan3d|zip)$/i.test(name);
const fileName = (project: string) => (project.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim() || "Projet") + PROJECT_EXT;

export interface Saved { name: string; handle: FileHandle | null }

/** Écrit le projet. Renvoie null si l'utilisateur annule. `known` : fichier déjà associé au projet. */
export async function writeFile(project: string, known: FileHandle | null, pack: () => Promise<Uint8Array>): Promise<Saved | null> {
  if (canRewrite()) {
    // Le sélecteur doit s'ouvrir juste après le clic, donc avant de préparer les données.
    let handle = known && (await writable(known)) ? known : null;
    if (!handle) try { handle = await w.showSaveFilePicker!({ suggestedName: known?.name ?? fileName(project), types: TYPES }); }
    catch (e) { if (cancelled(e)) return null; throw e; }
    const data = await pack(), out = await handle.createWritable();
    try { await out.write(data as BufferSource); } catch (e) { await out.abort().catch(() => {}); throw e; }
    await out.close(); // l'ancien contenu n'est remplacé qu'ici : un échec avant ne l'abîme pas
    return { name: handle.name, handle };
  }
  const blob = async () => new Blob([(await pack()) as BlobPart], { type: "application/octet-stream" });
  if (import.meta.env.MODE === "demo" && w.claude) {
    const downloads = await Promise.race([w.claude.use("downloads"), new Promise<null>((r) => setTimeout(r, 8000, null))]);
    if (!downloads) throw new Error("L'enregistrement n'est pas disponible dans cette page.");
    const name = fileName(project) + ".zip";
    try { await downloads.save({ filename: name, data: await blob() }); }
    catch (e) {
      if ((e as { code?: string }).code === "declined") return null;
      throw new Error("La page n'a pas pu enregistrer le fichier. Réessaie dans un instant.");
    }
    return { name, handle: null };
  }
  const url = URL.createObjectURL(await blob()), a = document.createElement("a");
  a.href = url; a.download = fileName(project); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { name: a.download, handle: null };
}

/** Le fichier existe-t-il encore, et a-t-on le droit d'y écrire ? */
async function writable(h: FileHandle): Promise<boolean> {
  try {
    const p: Permission = { mode: "readwrite" };
    if (h.queryPermission && (await h.queryPermission(p)) !== "granted" && (await h.requestPermission?.(p)) !== "granted") return false;
    await h.getFile();
    return true;
  } catch { return false; }
}

/** Sélecteur d'ouverture qui permet ensuite de réécrire le fichier ; undefined s'il n'est pas disponible. */
export async function pickProject(): Promise<{ file: File; handle: FileHandle } | null | undefined> {
  if (!topLevel() || !w.showOpenFilePicker) return undefined;
  try {
    const [handle] = await w.showOpenFilePicker({ types: [{ ...TYPES[0], accept: { "application/x-plan3d": [PROJECT_EXT], "application/zip": [".zip"] } }] });
    return { file: await handle.getFile(), handle };
  } catch (e) { if (cancelled(e)) return null; throw e; }
}
