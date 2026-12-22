import type { PlanGeometry } from "../core/types";
import { PlanError, type FindXref, type Source } from "./planError";

// Un seul worker, un fichier à la fois : l'interface reste fluide et la mémoire bornée.
let worker: Worker | null = null;
let queue: Promise<unknown> = Promise.resolve();

export function parsePlan(plan: Source, find: FindXref): Promise<PlanGeometry> {
  const job = queue.then(() => run(plan, find));
  queue = job.catch(() => {});
  return job;
}

function run(plan: Source, find: FindXref): Promise<PlanGeometry> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  const drop = () => { w.terminate(); worker = null; };
  return new Promise((resolve, reject) => {
    w.onmessage = async ({ data }) => {
      if (data.need !== undefined) return w.postMessage({ found: await find(data.need).catch(() => null) });
      if (data.geometry) return resolve(data.geometry);
      if (data.fatal) drop(); // mémoire WebAssembly potentiellement corrompue : on repart à neuf
      reject(new PlanError(data.fatal ? "Le lecteur a échoué sur ce fichier (endommagé ou trop volumineux)." : data.error, data.xrefs));
    };
    w.onerror = () => { drop(); reject(new PlanError("Le lecteur de plans n'a pas pu démarrer ou s'est arrêté.")); };
    w.postMessage({ plan });
  });
}
