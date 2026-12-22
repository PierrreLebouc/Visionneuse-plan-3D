import { openDB } from "idb";
import type { FileHandle } from "./disk";
import type { PlanGeometry, Project } from "./types";

// Tout reste dans le navigateur (IndexedDB) : aucun plan n'est envoyé sur un serveur.
const db = open();
db.catch(() => {}); // signalé à l'usage
async function open() { return openDB("visionneuse-plan-3d", 1, {
  upgrade(d) { d.createObjectStore("projects", { keyPath: "projectId" }); d.createObjectStore("files"); d.createObjectStore("geometry"); },
}); }

export const listProjects = async (): Promise<Project[]> =>
  ((await (await db).getAll("projects")) as Project[]).sort((a, b) => b.updatedAt - a.updatedAt);
export const saveProject = async (p: Project) => { await (await db).put("projects", p); };
export const getFile = async (id: string): Promise<Uint8Array | undefined> => (await db).get("files", id);
export const getGeometry = async (id: string): Promise<PlanGeometry | undefined> => (await db).get("geometry", id);
export const putGeometry = async (id: string, g: PlanGeometry) => { await (await db).put("geometry", g, id); };

const handleKey = (projectId: string) => `fichier:${projectId}`;
export const getHandle = async (projectId: string): Promise<FileHandle | undefined> => (await db).get("files", handleKey(projectId));
export const putHandle = async (projectId: string, h: FileHandle | null) => {
  const d = await db; if (h) await d.put("files", h, handleKey(projectId)); else await d.delete("files", handleKey(projectId));
};

export async function putPlan(id: string, bytes: Uint8Array, g: PlanGeometry | null) {
  const tx = (await db).transaction(["files", "geometry"], "readwrite");
  await Promise.all([
    tx.objectStore("files").put(bytes, id),
    g ? tx.objectStore("geometry").put(g, id) : tx.objectStore("geometry").delete(id), tx.done,
  ]);
}
export async function deletePlans(ids: string[]) {
  const tx = (await db).transaction(["files", "geometry"], "readwrite");
  await Promise.all([...ids.flatMap((id) => [tx.objectStore("files").delete(id), tx.objectStore("geometry").delete(id)]), tx.done]);
}
/** Tous les fichiers rangés pour un projet : étages et XREF. */
export const ownedIds = (p: Project) => [...p.levels, ...(p.xrefs ?? [])].map((x) => x.id);
export async function deleteProject(p: Project) {
  await deletePlans(ownedIds(p));
  await putHandle(p.projectId, null);
  await (await db).delete("projects", p.projectId);
}
