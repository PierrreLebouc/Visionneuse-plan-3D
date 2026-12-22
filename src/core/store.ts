import { parsePlan } from "../cad/client";
import { GEOMETRY_VERSION } from "../cad/flatten";
import * as db from "./db";
import { createLevel, createProject } from "./levels";
import { packProject, unpackProject } from "./projectFile";
import type { Level, PlanGeometry, Project } from "./types";

const LAST = "projet";
/** localStorage peut être interdit (navigation privée, page intégrée) : ce n'est qu'un confort. */
export const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* tant pis */ } };
const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

/** État de l'application. Toute modification est enregistrée puis signalée à l'interface. */
class Store {
  project: Project = createProject();
  geometry = new Map<string, PlanGeometry>();
  /** Plans en cours de lecture. */
  loading = new Set<string>();
  private listeners = new Set<() => void>();
  onSaveError: (e: unknown) => void = () => {};
  private saves: Promise<void> = Promise.resolve();

  subscribe(fn: () => void) { this.listeners.add(fn); }
  emit() { this.listeners.forEach((f) => f()); }
  level(id: string) { return this.project.levels.find((l) => l.id === id); }

  /** Enregistre et notifie. Les écritures sont mises en file pour garder l'ordre. */
  commit() {
    this.project.updatedAt = Date.now();
    remember(LAST, this.project.projectId);
    const snap = structuredClone(this.project);
    this.saves = this.saves.then(() => db.saveProject(snap)).catch((e) => this.onSaveError(e));
    this.emit();
    return this.saves;
  }

  update(id: string, patch: Partial<Omit<Level, "id">>) {
    const l = this.level(id); if (!l) return;
    Object.assign(l, patch);
    this.commit();
  }

  /** Affiche ou masque des calques sur plusieurs étages ; `null` revient à l'état du DWG. */
  setLayers(ids: string[], names: string[], visible: boolean | null) {
    for (const id of ids) {
      const l = this.level(id); if (!l) continue;
      const present = new Set(this.geometry.get(id)?.layers.map((x) => x.name));
      const o = new Map(Object.entries(l.layerOverrides ?? {}));
      for (const n of names) if (visible === null) o.delete(n); else if (present.has(n)) o.set(n, visible);
      l.layerOverrides = Object.fromEntries(o);
    }
    void this.commit();
  }

  async start() {
    const all = await db.listProjects();
    const p = all.find((x) => x.projectId === recall(LAST)) ?? all[0];
    if (p) await this.open(p);
  }

  async open(p: Project) {
    this.project = p; this.geometry.clear(); this.loading = new Set(p.levels.filter((l) => !l.error).map((l) => l.id));
    remember(LAST, p.projectId);
    this.emit();
    await Promise.all(p.levels.filter((l) => !l.error).map(async (l) => {
      let error: string | null = null;
      try {
        let g = await db.getGeometry(l.id);
        if (g?.version !== GEOMETRY_VERSION) {
          const bytes = await db.getFile(l.id);
          if (!bytes) throw new Error("Le plan d'origine est introuvable.");
          g = await parsePlan(bytes);
          await db.putGeometry(l.id, g);
        }
        if (this.project === p) this.geometry.set(l.id, g);
      } catch (e) { error = (e as Error).message; }
      if (this.project !== p) return;
      this.loading.delete(l.id);
      if (error) { l.error = error; void this.commit(); } else this.emit();
    }));
  }

  newProject() { this.project = createProject(); this.geometry.clear(); this.loading.clear(); void this.commit(); }

  async removeProject(p: Project) {
    await this.saves;
    await db.deleteProject(p);
    if (p.projectId !== this.project.projectId) return;
    const rest = await db.listProjects();
    if (rest[0]) await this.open(rest[0]); else this.newProject();
  }

  async importFiles(files: File[]) {
    const p = this.project;
    const added = files.map((f) => ({ f, l: createLevel(f.name) }));
    for (const { l } of added) { p.levels.push(l); this.loading.add(l.id); }
    this.emit();
    void navigator.storage?.persist?.();
    let failed = 0;
    for (const { f, l } of added) {
      let g: PlanGeometry | null = null, bytes: Uint8Array | null = null;
      try {
        bytes = new Uint8Array(await f.arrayBuffer());
        g = await parsePlan(bytes);
        l.unitToMeters = g.unitToMeters;
      } catch (e) { l.error = (e as Error).message; failed++; }
      // Le plan ou le projet a pu être supprimé pendant la lecture.
      if (!p.levels.includes(l)) continue;
      try { if (bytes) await db.putPlan(l.id, bytes, g); } catch (e) { this.onSaveError(e); }
      if (this.project !== p) { await db.saveProject(structuredClone(p)); continue; }
      if (g) this.geometry.set(l.id, g);
      this.loading.delete(l.id);
      await this.commit();
    }
    return { ok: added.length - failed, failed };
  }

  /** Remplace le fichier d'un étage ; `keep` conserve la référence, sinon elle est à refaire. */
  async replace(id: string, file: string, bytes: Uint8Array, g: PlanGeometry, keep: boolean) {
    const l = this.level(id); if (!l) return;
    try { await db.putPlan(id, bytes, g); } catch (e) { this.onSaveError(e); }
    this.geometry.set(id, g);
    this.update(id, {
      sourceFile: file, error: null,
      unitToMeters: keep ? l.unitToMeters ?? g.unitToMeters : g.unitToMeters ?? l.unitToMeters,
      ...(keep ? {} : { referencePoint: null }),
    });
  }

  async removeLevel(id: string) {
    this.project.levels = this.project.levels.filter((l) => l.id !== id);
    this.geometry.delete(id); this.loading.delete(id);
    await this.commit();
    await db.deletePlans([id]).catch(() => {});
  }

  async exportProject(): Promise<Uint8Array> {
    const files = new Map<string, Uint8Array>();
    for (const l of this.project.levels) { const b = await db.getFile(l.id); if (b) files.set(l.id, b); }
    return packProject(this.project, files);
  }

  async importProject(bytes: Uint8Array) {
    const { project, files } = unpackProject(bytes);
    for (const [id, b] of files) await db.putPlan(id, b, null);
    await db.saveProject(project);
    await this.open(project);
  }
}

export const store = new Store();
