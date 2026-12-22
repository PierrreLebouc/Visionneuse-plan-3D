import { listProjects } from "../core/db";
import { isProjectFile, pickProject, type FileHandle } from "../core/disk";
import { isDirty, store } from "../core/store";
import type { Project } from "../core/types";
import { ask, h, pickFiles, sheet, toast } from "./dom";

let busy = false;

export async function saveProject(as = false) {
  if (busy) return;
  busy = true;
  try {
    const name = await store.saveToFile(as);
    if (name) toast(`Enregistré : ${name}`);
  } catch (e) { toast(`Enregistrement impossible. ${(e as Error).message}`, true); }
  finally { busy = false; }
}

export async function openProject() {
  try {
    const picked = await pickProject();
    if (picked) return await openProjectFile(picked.file, picked.handle);
    if (picked === null) return;
    const [f] = await pickFiles(".plan3d,.zip"); // sélecteur classique
    if (f) await openProjectFile(f);
  } catch (e) { toast((e as Error).message, true); }
}

export async function openProjectFile(f: File, handle: FileHandle | null = null) {
  try {
    if (!isProjectFile(f.name)) throw new Error("Choisis un fichier projet .plan3d.");
    const done = await store.importProject(new Uint8Array(await f.arrayBuffer()), f.name, handle, conflict);
    if (done) toast("Projet ouvert");
  } catch (e) { toast((e as Error).message, true); }
}

/** Le même projet existe déjà dans le navigateur, avec un contenu différent. */
const conflict = (here: Project, fileDate: number) => {
  const date = (t: number) => new Date(t).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  return ask("Ce projet est déjà dans le navigateur",
    [`Fichier : modifié le ${date(fileDate)}.`, `Navigateur : modifié le ${date(here.updatedAt)}.`, "Remplacer efface la version du navigateur. Ouvrir une copie garde les deux."],
    // Le choix mis en avant ne doit jamais effacer la version la plus récente.
    fileDate > here.updatedAt
      ? [{ value: "copy", label: "Ouvrir une copie", cls: "" }, { value: "replace", label: "Remplacer" }]
      : [{ value: "replace", label: "Remplacer", cls: "" }, { value: "copy", label: "Ouvrir une copie" }]);
};

const fileState = (p: Project) =>
  !p.levels.length ? "Projet vide." :
  !p.fileName ? "Pas encore enregistré dans un fichier." :
  isDirty(p) ? `Modifié depuis le dernier enregistrement (${p.fileName}).` : `Enregistré : ${p.fileName}`;

export async function projectMenu() {
  const all = await listProjects().catch(() => [] as Project[]), p = store.project, others = all.filter((x) => x.projectId !== p.projectId);
  const name = h("input", { value: p.name, maxLength: 80, "aria-label": "Nom du projet" });
  name.addEventListener("change", () => { p.name = name.value.trim() || p.name; void store.commit(); });
  const act = (label: string, run: () => void, cls = "") => h("button", { class: `btn ${cls}`, onclick: () => { d.close(); run(); } }, label);
  const save = act("Enregistrer", () => void saveProject(), "dark"), saveAs = act("Enregistrer sous…", () => void saveProject(true));
  save.disabled = saveAs.disabled = !p.levels.length;
  const d = sheet("small", h("div", { class: "in" },
    h("div", { class: "top" }, h("h3", {}, "Projet"), h("button", { class: "x", "aria-label": "Fermer", onclick: () => d.close() }, "×")),
    h("label", { class: "t" }, "Nom du projet", name),
    h("p", { class: "hint" }, fileState(p)),
    h("div", { class: "btns file" }, save, saveAs, act("Ouvrir…", () => void openProject()), act("Nouveau", () => store.newProject())),
    others.length ? h("label", { class: "t" }, "Autres projets dans ce navigateur") : null,
    h("div", { class: "projects" }, ...others.map((x) => h("div", { class: "row" },
      h("button", { class: "main", onclick: () => { d.close(); void store.open(x); } }, h("span", { class: "txt" }, h("b", {}, x.name),
        h("small", {}, `${x.levels.length} étage${x.levels.length > 1 ? "s" : ""} · ${new Date(x.updatedAt).toLocaleDateString("fr-FR")}${!x.levels.length || (x.fileName && !isDirty(x)) ? "" : " · pas dans un fichier"}`))),
      h("button", { class: "x", title: "Supprimer du navigateur", "aria-label": `Supprimer ${x.name}`, onclick: async () => {
        const text = [`« ${x.name} » et ses plans seront retirés de ce navigateur.`, !x.levels.length ? "" : x.fileName && !isDirty(x) ? `Le fichier ${x.fileName} n'est pas touché.` : "Ses dernières modifications ne sont enregistrées dans aucun fichier : elles seront perdues."].filter(Boolean);
        if (await ask("Supprimer ce projet ?", text, [{ value: "yes", label: "Supprimer", cls: "danger" }])) { await store.removeProject(x); d.close(); void projectMenu(); }
      } }, "×")))),
    h("p", { class: "hint" }, "Le navigateur garde ton travail automatiquement. Le fichier .plan3d contient les plans et tous les réglages : il se rouvre sur n'importe quel ordinateur.")));
}
