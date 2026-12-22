import "@fontsource-variable/geist";
import "./style.css";
import { isProjectFile } from "./core/disk";
import { hiddenWords, respectLayers, useColors } from "./core/layers";
import { configuredLevels, pendingLevels } from "./core/levels";
import { isDirty, remember, store } from "./core/store";
import { openExample } from "./exemple";
import { h, icon, pickFiles, toast } from "./ui/dom";
import { configurePending } from "./ui/editor";
import { openProject, openProjectFile, projectMenu, saveProject } from "./ui/files";
import { layersPanel, onLayersToggle, openLayers, renderLayers } from "./ui/layers";
import { PLAN_TYPES, openRow, renderPanel } from "./ui/panel";
import { afterImport } from "./ui/xrefs";
import { isDark } from "./view/theme";
import { View3D } from "./view/view3d";

const DEMO = import.meta.env.MODE === "demo"; // page de démonstration : exemple ouvert d'office
const root = document.documentElement;
const stage = h("div", { id: "stage" }), list = h("div", { class: "levels" }), count = h("small", {});
const empty = h("div", { class: "welcome" }), tools = h("div", { class: "pill tools" });
const saveBtn = h("button", { class: "btn soft", onclick: () => void saveProject() }, "Enregistrer");
const dirty = h("i", { class: "dot unsaved", title: "Modifié depuis le dernier enregistrement dans un fichier" });
const addLevels = h("button", { class: "btn add", onclick: () => void importPlans() }, "+ Ajouter des étages");
const projectName = h("span", {}), configure = h("button", { class: "btn dark", onclick: configurePending });
const themeBtn = h("button", { class: "ico", title: "Thème clair / sombre", "aria-label": "Changer de thème", onclick: () => {
  root.dataset.theme = isDark() ? "light" : "dark"; remember("theme", root.dataset.theme!); render();
} });

document.getElementById("app")!.append(
  stage, empty,
  h("header", {},
    h("div", { class: "pill" },
      h("button", { class: "ico", title: "Liste des étages", "aria-label": "Afficher ou masquer la liste des étages", onclick: () => { root.classList.toggle("nopanel"); layout(); } }, icon("panel")),
      h("button", { class: "project", title: "Fichier et projets", onclick: () => void projectMenu() }, projectName, dirty, icon("chevron"))),
    h("div", { class: "pill" },
      h("button", { class: "btn soft", onclick: () => void importPlans() }, "Importer"),
      saveBtn, themeBtn)),
  h("aside", { class: "panel" }, h("h2", {}, "Étages", count), list, addLevels, configure),
  layersPanel, tools,
  h("div", { id: "toast", class: "toast", role: "status" }));

const view = new View3D(stage, (id) => { root.classList.remove("nopanel"); layout(); openRow(id); });
let current = "";
const layout = () => {
  const wide = innerWidth > 760;
  view.setInsets(wide && !root.classList.contains("nopanel") && !root.classList.contains("blank") ? 332 : 0, wide && !layersPanel.hidden ? 332 : 0);
};
onLayersToggle(() => { layout(); render(); });
addEventListener("resize", layout);

function render() {
  const { project, geometry } = store, levels = project.levels;
  if (current !== project.projectId) { current = project.projectId; view.reset(); }
  const waiting = pendingLevels(levels).filter((l) => geometry.has(l.id)).length, done = configuredLevels(levels).length;
  document.title = `${project.name} · Plans 3D`;
  projectName.textContent = project.name;
  dirty.hidden = !project.fileName || !isDirty(project);
  saveBtn.disabled = !levels.length;
  count.textContent = levels.length ? `${done} / ${levels.length} configurés` : "";
  configure.hidden = !waiting; addLevels.hidden = !levels.length;
  configure.textContent = done ? `Configurer les étages en attente (${waiting})` : "Créer l'espace 3D";
  themeBtn.replaceChildren(icon(isDark() ? "sun" : "moon"));
  root.classList.toggle("blank", !levels.length);
  layout();
  renderPanel(list); renderLayers(); renderEmpty(levels.length, done, waiting); renderTools(done);
  view.dwgColors = useColors(project); view.words = hiddenWords(project); view.layerColors = !!project.layerColors; view.useLayers = respectLayers(project);
  view.sync(levels, geometry);
}

function renderEmpty(total: number, done: number, waiting: number) {
  empty.hidden = done > 0;
  if (done) return;
  empty.replaceChildren(...(total === 0 ? [
    h("h1", {}, "Empile tes plans."),
    h("p", { class: "muted" }, "Dépose tes plans d'étage DWG ou DXF. Ils restent sur cet ordinateur."),
    h("button", { class: "btn dark big", onclick: () => void importPlans() }, "Importer des plans"),
    h("button", { class: "btn soft example", onclick: () => void openProject() }, "Ouvrir un projet"),
    h("button", { class: "btn soft example", onclick: () => void openExample() }, "Voir un exemple"),
  ] : waiting ? [
    h("h1", {}, waiting > 1 ? `${waiting} plans prêts.` : "Un plan prêt."),
    h("p", { class: "muted" }, "Place chaque étage : un point commun, une altitude."),
    h("button", { class: "btn dark big", onclick: configurePending }, "Créer l'espace 3D"),
  ] : []));
}

function renderTools(done: number) {
  tools.hidden = !done; if (!done) return;
  const plate = store.project.levels.some((l) => l.renderMode === "plate");
  const mode = (m: "plate" | "wire") => () => { store.project.levels.forEach((l) => (l.renderMode = m)); void store.commit(); };
  const b = (label: string, onclick: () => void, on = false) => h("button", { class: on ? "on" : "", "aria-pressed": String(on), onclick }, label);
  const stretch = h("input", { type: "range", min: "1", max: "6", step: "0.25", "aria-label": "Écartement visuel des étages" });
  const factor = h("output", {}, `×${view.stretch}`);
  stretch.value = String(view.stretch);
  stretch.addEventListener("input", () => { view.stretch = Number(stretch.value); factor.textContent = `×${view.stretch}`; view.sync(store.project.levels, store.geometry); });
  tools.replaceChildren(
    b("Plateaux", mode("plate"), plate), b("Filaire", mode("wire"), !plate), h("hr"),
    b("Textes", () => { view.showTexts = !view.showTexts; render(); }, view.showTexts),
    b("Couleurs", () => { store.project.dwgColors = !useColors(store.project); void store.commit(); }, useColors(store.project)),
    b("Calques", () => openLayers(), !layersPanel.hidden), h("hr"),
    b("3D", () => view.fit("iso")), b("Dessus", () => view.fit("top")), b("Face", () => view.fit("front")), h("hr"),
    h("label", { class: "range", title: "Écarte les étages à l'écran. ×1 = altitudes réelles." }, "Écart", stretch, factor));
}

async function importPlans(files?: File[]) {
  files ??= await pickFiles(`${PLAN_TYPES},.plan3d`, true);
  if (!files.length) return;
  const project = files.find((f) => isProjectFile(f.name));
  if (project) return openProjectFile(project);
  const { ok, failed, shared } = await store.importFiles(files);
  toast(failed ? `${ok} importé${ok > 1 ? "s" : ""}, ${failed} en erreur` : `${ok} plan${ok > 1 ? "s" : ""} importé${ok > 1 ? "s" : ""}`, failed > 0);
  await afterImport(shared);
}

addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!files.length || document.querySelector("dialog[open]")) return;
  void importPlans(files);
});
addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  const run = { s: () => store.project.levels.length && saveProject(), o: openProject }[e.key.toLowerCase()];
  if (!run) return;
  e.preventDefault(); // jamais l'enregistrement de la page web elle-même
  if (!document.querySelector("dialog[open]")) void run();
});
document.addEventListener("scene", () => view.sync(store.project.levels, store.geometry));
let warned = false;
store.onSaveError = () => { if (warned) return; warned = true; toast("Sauvegarde impossible : l'espace du navigateur est plein ou bloqué. Utilise « Enregistrer » pour garder ton travail.", true); };
store.subscribe(render);
render();
store.start()
  .catch(() => toast("Le stockage du navigateur est indisponible : le projet ne sera pas conservé.", true))
  .then(() => { if (DEMO && !store.project.levels.length) return openExample(); });
