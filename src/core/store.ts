import { parsePlan } from "../cad/client";
import { GEOMETRY_VERSION } from "../cad/flatten";
import * as db from "./db";
import { DEFAULT_NAME, createLevel, createProject } from "./levels";
import { writeFile, type FileHandle } from "./disk";
import { packProject, unpackProject } from "./projectFile";
import type { Level, PlanGeometry, Project } from "./types";

const LAST = "projet";
/** localStorage peut être interdit (navigation privée, page intégrée) : ce n'est qu'un confort. */
export const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* tant pis */ } };
const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

/** Le projet a-t-il changé depuis son dernier enregistrement dans un fichier ? */
export const isDirty = (p: Project) => p.levels.length > 0 && p.updatedAt > (p.fileSavedAt ?? 0);

/** État de l'application. Toute modification est enregistrée puis signalée à l'interface. */
class Store {
  project: Project = createProject();
  geometry = new Map<string, PlanGeometry>();
  /** Plans en cours de lecture. */
  loading = new Set<string>();
  private listeners = new Set<() => void>();
  onSaveError: (e: unknown) => void = () => {};
  /** Plans que le navigateur a refusé de stocker. */
  private memory = new Map<string, Uint8Array>();
  private saves: Promise<void> = Promise.resolve();

  subscribe(fn: () => void) { this.listeners.add(fn); }
  emit() { this.listeners.forEach((f) => f()); }
  level(id: string) { return this.project.levels.find((l) => l.id === id); }

  /** Enregistre et notifie. Les écritures sont mises en file pour garder l'ordre. */
  commit() {
    this.project.updatedAt = Math.max(Date.now(), this.project.updatedAt + 1);
    remember(LAST, this.project.projectId);
    return this.persist(this.project);
  }

  /** Enregistre sans marquer le projet comme modifié. */
  private persist(p: Project) {
    const snap = structuredClone(p);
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
    this.leave(p); this.project = p; this.geometry.clear(); this.loading = new Set(p.levels.filter((l) => !l.error).map((l) => l.id));
    remember(LAST, p.projectId);
    this.emit();
    await Promise.all(p.levels.filter((l) => !l.error).map(async (l) => {
      let error: string | null = null;
      try {
        let g = await db.getGeometry(l.id).catch(() => undefined);
        if (g?.version !== GEOMETRY_VERSION) {
          const bytes = await this.bytesOf(l.id);
          if (!bytes) throw new Error("Le plan d'origine est introuvable.");
          g = await parsePlan(bytes);
          await db.putGeometry(l.id, g).catch(() => {});
        }
        if (this.project === p) this.geometry.set(l.id, g);
      } catch (e) { error = (e as Error).message; }
      if (this.project !== p) return;
      this.loading.delete(l.id);
      if (error) { l.error = error; void this.commit(); } else this.emit();
    }));
  }

  /** Un projet neuf resté vide n'a pas à encombrer la liste. */
  private leave(next: Project) {
    const p = this.project;
    if (p !== next && p.projectId !== next.projectId && !p.levels.length && p.name === DEFAULT_NAME)
      this.saves = this.saves.then(() => db.deleteProject(p)).catch(() => {});
  }

  newProject() { const p = createProject(); this.leave(p); this.project = p; this.geometry.clear(); this.loading.clear(); void this.commit(); }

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
      if (bytes) await this.keep(l.id, bytes, g);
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
    await this.keep(id, bytes, g);
    this.geometry.set(id, g);
    this.update(id, {
      sourceFile: file, error: null,
      unitToMeters: keep ? l.unitToMeters ?? g.unitToMeters : g.unitToMeters ?? l.unitToMeters,
      ...(keep ? {} : { referencePoint: null }),
    });
  }

  async removeLevel(id: string) {
    this.project.levels = this.project.levels.filter((l) => l.id !== id);
    this.geometry.delete(id); this.loading.delete(id); this.memory.delete(id);
    await this.commit();
    await db.deletePlans([id]).catch(() => {});
  }

  /** Range un plan ; s'il ne tient pas dans le navigateur, le garde en mémoire pour pouvoir encore l'exporter. */
  private async keep(id: string, bytes: Uint8Array, g: PlanGeometry | null) {
    try { await db.putPlan(id, bytes, g); this.memory.delete(id); }
    catch (e) { this.memory.set(id, bytes); this.onSaveError(e); }
  }
  private bytesOf = async (id: string) => this.memory.get(id) ?? (await db.getFile(id).catch(() => undefined));

  private async pack(p: Project): Promise<Uint8Array> {
    const files = new Map<string, Uint8Array>();
    for (const l of p.levels) {
      const b = await this.bytesOf(l.id);
      if (b) files.set(l.id, b);
      else if (!l.error) throw new Error(`Le plan d'origine de « ${l.name} » est introuvable.`);
    }
    return packProject(p, files);
  }

  /** Écrit le projet dans un fichier et renvoie son nom ; null si annulé. */
  async saveToFile(as: boolean): Promise<string | null> {
    const p = this.project;
    if (p.levels.some((l) => this.loading.has(l.id))) throw new Error("Attends la fin de la lecture des plans.");
    let stamp = p.updatedAt;
    const known = as ? null : (await db.getHandle(p.projectId).catch(() => undefined)) ?? null;
    const saved = await writeFile(p.name, known, () => { stamp = p.updatedAt; return this.pack(structuredClone(p)); });
    if (!saved) return null;
    await db.putHandle(p.projectId, saved.handle).catch(() => {});
    p.fileName = saved.name; p.fileSavedAt = stamp;
    await this.persist(p);
    return saved.name;
  }

  /** Ouvre un fichier projet. `decide` n'est appelé que si une version différente du même projet existe déjà ici. */
  async importProject(bytes: Uint8Array, fileName: string, handle: FileHandle | null, decide: (here: Project, fileDate: number) => Promise<"replace" | "copy" | null>): Promise<boolean> {
    const { project, files, originalId } = unpackProject(bytes);
    await this.saves;
    const here = originalId ? (await db.listProjects().catch(() => [] as Project[])).find((p) => p.projectId === originalId) : undefined;
    const associate = async (p: Project) => { p.fileName = fileName; p.fileSavedAt = p.updatedAt; await db.putHandle(p.projectId, handle).catch(() => {}); };

    if (here && here.updatedAt === project.updatedAt) { // identique : inutile de le dupliquer
      const p = here.projectId === this.project.projectId ? this.project : here;
      await associate(p);
      if (p !== this.project) await this.open(p);
      this.persist(p);
      return true;
    }
    const choice = here ? await decide(here, project.updatedAt) : null;
    if (here && !choice) return false;
    if (choice === "copy") project.name += " (copie)"; else if (originalId) project.projectId = originalId;
    for (const [id, b] of files) await this.keep(id, b, null);
    if (choice === "copy") await db.putHandle(project.projectId, null).catch(() => {}); // une copie n'écrase pas le fichier d'origine
    else await associate(project);
    await this.saves;
    await db.saveProject(project).catch((e) => this.onSaveError(e));
    if (choice === "replace") await db.deletePlans(here!.levels.map((l) => l.id)).catch(() => {});
    await this.open(project);
    return true;
  }
}

export const store = new Store();
