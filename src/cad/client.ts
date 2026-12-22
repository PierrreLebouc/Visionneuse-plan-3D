import type { PlanGeometry } from "../core/types";

// Un seul worker, un fichier à la fois : l'interface reste fluide et la mémoire bornée.
let worker: Worker | null = null;
let queue: Promise<unknown> = Promise.resolve();

export function parsePlan(bytes: Uint8Array): Promise<PlanGeometry> {
  const job = queue.then(() => run(bytes));
  queue = job.catch(() => {});
  return job;
}

function run(bytes: Uint8Array): Promise<PlanGeometry> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  const drop = () => { w.terminate(); worker = null; };
  return new Promise((resolve, reject) => {
    w.onmessage = ({ data }) => {
      if (data.geometry) return resolve(data.geometry);
      if (data.fatal) drop(); // mémoire WebAssembly potentiellement corrompue : on repart à neuf
      reject(new Error(data.fatal ? "Le lecteur a échoué sur ce fichier (endommagé ou trop volumineux)." : data.error));
    };
    w.onerror = () => { drop(); reject(new Error("Le lecteur de plans n'a pas pu démarrer ou s'est arrêté.")); };
    w.postMessage(bytes);
  });
}
