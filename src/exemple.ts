import { store } from "./core/store";

const files = import.meta.glob<string>("../exemples/*.dxf", { query: "?raw", import: "default" });

/** Angle bas-gauche de la cage d'escalier, dans le repère propre à chaque plan. R+2 reste à placer par l'utilisateur. */
const PLACED: Record<string, { x: number; y: number; z: number }> = {
  "Sous-sol": { x: 12000, y: 6000, z: -2.8 }, RDC: { x: 262000, y: 86000, z: 0 }, "R+1": { x: -28000, y: 1206000, z: 3.5 },
};

export async function openExample() {
  const plans = await Promise.all(Object.entries(files).map(async ([p, load]) => new File([await load()], p.split("/").pop()!)));
  if (store.project.levels.length) store.newProject();
  const project = store.project;
  project.name = "Bâtiment exemple";
  await store.importFiles(plans);
  if (store.project !== project) return;
  for (const l of project.levels) {
    const p = PLACED[l.name];
    if (p) Object.assign(l, { referencePoint: { x: p.x, y: p.y }, altitudeMeters: p.z });
  }
  void store.commit();
}
