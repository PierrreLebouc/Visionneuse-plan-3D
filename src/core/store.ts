import { parsePlan } from "../cad/client";
import { GEOMETRY_VERSION } from "../cad/flatten";
import type { PlanError } from "../cad/planError";
import * as db from "./db";
import { DEFAULT_NAME, createLevel, createProject, newId } from "./levels";
import { writeFile, type FileHandle } from "./disk";
import { packProject, unpackProject } from "./projectFile";
import type { Level, PlanGeometry, Project, XrefUse } from "./types";
import { baseName, bestXref, xrefScore } from "./xrefs";

const LAST = "projet";
/** localStorage peut être interdit (navigation privée, page intégrée) : ce n'est qu'un confort. */
export const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* tant pis */ } };
const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

/** Le projet a-t-il changé depuis son dernier enregistrement dans un fichier ? */
export const isDirty = (p: Project) => p.levels.length > 0 && p.updatedAt > (p.fileSavedAt ?? 0);

const missing = (x: XrefUse[] = []) => x.filter((u) => !u.key).map((u) => u.path);
/** Chemin relatif si le fichier vient d'un dossier choisi en entier, sinon son nom. */
export const pathOf = (f: File) => f.webkitRelativePath || f.name;
const candidates = (p: Project) => [...p.levels.map((l) => ({ id: l.id, path: l.sourceFile })), ...(p.xrefs ?? [])];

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
          g = await this.read(l.id, bytes, p);
          l.missingXrefs = missing(g.xrefs);
          await db.putGeometry(l.id, g).catch(() => {});
        }
        if (this.project === p) this.geometry.set(l.id, g);
      } catch (e) { error = (e as Error).message; l.missingXrefs = missing((e as PlanError).xrefs); }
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

  /** Lit un plan ; ses XREF sont cherchées dans la réserve du projet, puis parmi les autres étages. */
  read(id: string, bytes: Uint8Array, p = this.project): Promise<PlanGeometry> {
    return parsePlan({ key: id, bytes }, async (path) => {
      const hit = bestXref(path, candidates(p), (f) => f.path), found = hit && (await this.bytesOf(hit.id));
      return found ? { key: hit.id, bytes: found } : null;
    });
  }

  /** Relit des étages déjà rangés, par exemple quand une XREF arrive. Leur calage ne change pas. */
  private async reload(p: Project, ids: Set<string>) {
    for (const l of p.levels.filter((x) => ids.has(x.id))) {
      const bytes = await this.bytesOf(l.id);
      if (!bytes || this.project !== p) continue;
      this.loading.add(l.id); this.emit();
      try {
        const g = await this.read(l.id, bytes, p);
        if (!p.levels.includes(l)) continue;
        await db.putGeometry(l.id, g).catch(() => {});
        if (this.project === p) this.geometry.set(l.id, g);
        l.error = null; l.missingXrefs = missing(g.xrefs); l.unitToMeters ??= g.unitToMeters;
      } catch (e) { l.error = (e as Error).message; l.missingXrefs = missing((e as PlanError).xrefs); this.geometry.delete(l.id); }
      finally { if (this.project === p) this.loading.delete(l.id); }
    }
    if (this.project === p) await this.commit(); else await db.saveProject(structuredClone(p)).catch(() => {});
  }

  /** Étages qui utilisent ce fichier comme XREF. */
  usersOf(id: string) { return this.project.levels.filter((l) => l.id !== id && this.geometry.get(l.id)?.xrefs.some((x) => x.key === id)); }
  /** Chemins de XREF manquants, avec les étages qui les demandent. */
  missingXrefs() {
    const out = new Map<string, { path: string; levels: Level[] }>();
    for (const l of this.project.levels) for (const path of l.missingXrefs ?? []) {
      const k = path.toLowerCase(), m = out.get(k) ?? { path, levels: [] };
      if (!m.levels.includes(l)) m.levels.push(l);
      out.set(k, m);
    }
    return [...out.values()];
  }

  /**
   * Ajoute aux XREF du projet les fichiers que les plans demandent, y compris les XREF des XREF.
   * `files` peut être un dossier entier : seuls les fichiers utiles sont gardés. `as` impose la référence d'un fichier renommé.
   */
  async addXrefs(files: File[], as?: string): Promise<{ added: number; unused: number }> {
    const p = this.project, left = new Set(files);
    let added = 0;
    while (this.project === p) {
      const picked = new Map<File, string>(), touched = new Set<string>();
      for (const { path, levels } of this.missingXrefs()) {
        const f = as !== undefined ? (path === as ? files[0] ?? null : null) : bestXref(path, left, pathOf);
        if (!f || !left.has(f)) continue;
        picked.set(f, as !== undefined ? path : pathOf(f)); levels.forEach((l) => touched.add(l.id));
      }
      if (!picked.size) break;
      for (const [f, path] of picked) {
        const bytes = new Uint8Array(await f.arrayBuffer()), id = newId();
        await this.keep(id, bytes, null);
        (p.xrefs ??= []).push({ id, path }); left.delete(f); added++;
      }
      await this.reload(p, touched);
    }
    return { added, unused: left.size };
  }

  async removeXref(id: string) {
    const p = this.project, users = new Set(this.usersOf(id).map((l) => l.id));
    p.xrefs = p.xrefs?.filter((x) => x.id !== id);
    await this.reload(p, users);
    await db.deletePlans([id]).catch(() => {}); this.memory.delete(id);
  }

  /** Range un étage parmi les XREF : il reste utilisé par les autres plans, sans être empilé lui-même. */
  async levelsToXrefs(ids: string[]) {
    const p = this.project;
    for (const l of p.levels.filter((x) => ids.includes(x.id))) { (p.xrefs ??= []).push({ id: l.id, path: l.sourceFile }); this.geometry.delete(l.id); this.loading.delete(l.id); }
    p.levels = p.levels.filter((l) => !ids.includes(l.id));
    await this.commit();
  }

  /** L'inverse : une XREF devient un étage à placer. Les plans qui l'utilisent la retrouvent parmi les étages. */
  async xrefToLevel(id: string) {
    const p = this.project, x = p.xrefs?.find((f) => f.id === id); if (!x) return;
    p.xrefs = p.xrefs!.filter((f) => f !== x);
    p.levels.push({ ...createLevel(baseName(x.path)), id, sourceFile: x.path });
    await this.reload(p, new Set([id]));
  }

  /** Importe des étages. `shared` : nouveaux fichiers qui servent aussi de XREF à un autre plan. */
  async importFiles(files: File[]) {
    const p = this.project, before = p.levels.filter((l) => l.missingXrefs?.length);
    const renderMode = p.levels[0]?.renderMode ?? "wire"; // un ajout suit l'affichage déjà choisi
    const added = files.map((f) => ({ f, l: Object.assign(createLevel(f.name), { sourceFile: pathOf(f), renderMode }) })), uses = new Map<string, XrefUse[]>();
    for (const { l } of added) { p.levels.push(l); this.loading.add(l.id); }
    this.emit();
    void navigator.storage?.persist?.();
    // Tout est rangé avant la première lecture : les plans importés ensemble se retrouvent entre eux.
    const stored = new Map<string, Uint8Array>();
    for (const { f, l } of added) {
      try { const bytes = new Uint8Array(await f.arrayBuffer()); await this.keep(l.id, bytes, null); stored.set(l.id, bytes); }
      catch (e) { l.error = (e as Error).message; }
    }
    for (const { l } of added) {
      const bytes = stored.get(l.id);
      let g: PlanGeometry | null = null;
      stored.delete(l.id);
      if (bytes && p.levels.includes(l)) try {
        g = await this.read(l.id, bytes, p);
        l.unitToMeters = g.unitToMeters; l.missingXrefs = missing(g.xrefs); uses.set(l.id, g.xrefs);
      } catch (e) { l.error = (e as Error).message; const x = (e as PlanError).xrefs ?? []; l.missingXrefs = missing(x); uses.set(l.id, x); }
      // Le plan ou le projet a pu être supprimé pendant la lecture.
      if (!p.levels.includes(l)) { if (!p.xrefs?.some((x) => x.id === l.id)) await db.deletePlans([l.id]).catch(() => {}); continue; }
      if (g) await db.putGeometry(l.id, g).catch(() => {});
      if (this.project !== p) { await db.saveProject(structuredClone(p)).catch(() => {}); continue; }
      if (g) this.geometry.set(l.id, g);
      this.loading.delete(l.id);
      await this.commit();
    }
    // Un étage déjà là attendait peut-être un de ces fichiers.
    const waiting = before.filter((l) => l.missingXrefs?.some((m) => added.some((a) => xrefScore(m, a.l.sourceFile) > 0)));
    if (waiting.length && this.project === p) await this.reload(p, new Set(waiting.map((l) => l.id)));
    for (const l of waiting) uses.set(l.id, this.geometry.get(l.id)?.xrefs ?? []);

    const needs = (a: string, b: string) => !!uses.get(a)?.some((x) => x.key === b);
    const shared = added.map((a) => a.l).filter((l) => {
      const users = [...uses.keys()].filter((id) => id !== l.id && needs(id, l.id));
      return users.length > 0 && !users.some((u) => needs(l.id, u)); // deux étages qui se citent restent des étages
    });
    const failed = added.filter(({ l }) => l.error).length;
    return { ok: added.length - failed, failed, shared: this.project === p ? shared : [] };
  }

  /** Remplace le fichier d'un étage ; `keep` conserve la référence, sinon elle est à refaire. */
  async replace(id: string, file: string, bytes: Uint8Array, g: PlanGeometry, keep: boolean) {
    const l = this.level(id); if (!l) return;
    await this.keep(id, bytes, g);
    this.geometry.set(id, g);
    this.update(id, {
      sourceFile: file, error: null, missingXrefs: missing(g.xrefs),
      unitToMeters: keep ? l.unitToMeters ?? g.unitToMeters : g.unitToMeters ?? l.unitToMeters,
      ...(keep ? {} : { referencePoint: null }),
    });
    const users = this.usersOf(id); // les plans qui s'en servent comme XREF doivent suivre
    if (users.length) await this.reload(this.project, new Set(users.map((u) => u.id)));
  }

  async removeLevel(id: string) {
    if (this.usersOf(id).length) return this.levelsToXrefs([id]); // encore utile comme XREF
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
    for (const x of p.xrefs ?? []) {
      const b = await this.bytesOf(x.id);
      if (!b) throw new Error(`La XREF « ${baseName(x.path)} » est introuvable.`);
      files.set(x.id, b);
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
    if (choice === "replace") await db.deletePlans(db.ownedIds(here!)).catch(() => {});
    await this.open(project);
    return true;
  }
}

export const store = new Store();
