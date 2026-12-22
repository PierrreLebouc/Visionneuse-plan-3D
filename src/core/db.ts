import { openDB } from "idb";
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
export async function deleteProject(p: Project) {
  await deletePlans(p.levels.map((l) => l.id));
  await (await db).delete("projects", p.projectId);
}
