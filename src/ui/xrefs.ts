import { pathOf, store } from "../core/store";
import { baseName, closestXref } from "../core/xrefs";
import { ask, canPickFolder, h, pickFiles, pickFolder, sheet } from "./dom";

const TYPES = ".dwg,.dxf";
const s = (n: number) => (n > 1 ? "s" : "");
const usage = (names: string[]) => (names.length ? `Dans ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` et ${names.length - 3} autre${s(names.length - 3)}` : ""}` : "Non utilisée");

/** Références externes du projet : celles qui manquent, celles déjà fournies. */
export function openXrefs() {
  const body = h("div", {}), d = sheet("small xrefs", h("div", { class: "in" },
    h("div", { class: "top" }, h("h3", {}, "Références externes (XREF)"), h("button", { class: "x", "aria-label": "Fermer", onclick: () => d.close() }, "×")), body));
  let busy = false, note: { text: string; bad: boolean } | null = null;
  /** Plans du dernier dossier choisi, pour proposer les noms proches. */
  let folder: File[] = [];
  const say = (text: string, bad = false) => { note = { text, bad }; };
  const add = async (files: File[], where: string, as?: string) => {
    if (busy) return;
    busy = true; draw();
    try {
      let { added } = await store.addXrefs(files, as);
      if (as !== undefined && folder.length) added += (await store.addXrefs(folder)).added; // la XREF en demande peut-être d'autres
      const left = store.missingXrefs().length;
      if (added) say(`${added} XREF rattachée${s(added)}.${left ? ` ${left} reste${left > 1 ? "nt" : ""} introuvable${s(left)}.` : ""}`);
      else say(`${where} : ${files.length} plan${s(files.length)} lu${s(files.length)}, aucun ne porte le nom d'une XREF manquante.`, true);
    } catch (e) { say((e as Error).message, true); }
    busy = false; draw();
  };
  const fromFiles = async (as?: string) => { const f = await pickFiles(TYPES, as === undefined); if (f.length) { if (as === undefined) folder = f; await add(f, "Fichiers choisis", as); } };
  const fromFolder = async () => {
    const r = await pickFolder(); if (!r) return;
    folder = r.plans;
    if (r.plans.length) return add(r.plans, `Dossier « ${r.name} »`);
    say(`${r.name ? `Le dossier « ${r.name} »` : "Ce dossier"} ne contient aucun fichier DWG ou DXF. Choisis celui des XREF, ou un dossier au-dessus.`, true); draw();
  };
  const act = async (run: Promise<unknown>) => { busy = true; note = null; draw(); await run.catch((e) => say((e as Error).message, true)); busy = false; draw(); };
  const row = (path: string, note: string, tone: string, ...buttons: (HTMLElement | null)[]) => h("div", { class: "row xref", title: path },
    h("i", { class: `dot ${tone}` }), h("span", { class: "txt" }, h("b", {}, baseName(path)), h("small", {}, note)), ...buttons);
  const draw = () => {
    if (!d.isConnected) return;
    const miss = store.missingXrefs(), have = store.project.xrefs ?? [];
    if (busy) return body.replaceChildren(h("p", { class: "muted wait" }, h("span", { class: "spin" }), "Lecture des XREF…"));
    body.replaceChildren(
      miss.length ? h("p", { class: "muted" }, "Un DWG ne contient que le nom de ses XREF. Choisis leur dossier, ou un dossier au-dessus : les sous-dossiers sont fouillés et seuls les fichiers utiles sont pris.") : h("p", { class: "muted" }, "Toutes les XREF sont rattachées."),
      ...(miss.length ? [
        h("div", { class: "btns file" }, canPickFolder ? h("button", { class: "btn dark", onclick: () => void fromFolder() }, "Choisir le dossier") : null, h("button", { class: "btn", onclick: () => void fromFiles() }, "Choisir les fichiers")),
      ] : []),
      ...(note ? [h("div", { class: `msg ${note.bad ? "warn" : "ok"}`, role: "status" }, note.text)] : []),
      ...(miss.length ? [h("label", { class: "t" }, `Manquante${s(miss.length)} (${miss.length})`)] : []),
      h("div", { class: "projects" }, ...miss.map((m) => {
        const near = closestXref(m.path, folder, pathOf);
        return row(m.path, near ? `Nom proche : ${near.name}` : usage(m.levels.map((l) => l.name)), "warn",
          near ? h("button", { class: "btn sm dark", "aria-label": `Utiliser ${near.name}`, onclick: () => void add([near], "", m.path) }, "Utiliser") : null,
          h("button", { class: "btn sm", title: "Même si le fichier a changé de nom", "aria-label": `Choisir le fichier de ${baseName(m.path)}`, onclick: () => void fromFiles(m.path) }, "Choisir…"));
      })),
      ...(have.length ? [h("label", { class: "t" }, `Rattachée${s(have.length)} (${have.length})`), h("div", { class: "projects" }, ...have.map((x) => {
        const users = store.usersOf(x.id), error = users.flatMap((l) => store.geometry.get(l.id)!.xrefs).find((u) => u.key === x.id && u.error)?.error;
        return row(x.path, error ?? usage(users.map((l) => l.name)), error ? "err" : "ok",
          h("button", { class: "btn sm", title: "L'ajouter aussi à la pile", onclick: () => void act(store.xrefToLevel(x.id)) }, "En faire un étage"),
          h("button", { class: "x", "aria-label": `Retirer ${baseName(x.path)}`, title: "Retirer", onclick: () => void act(store.removeXref(x.id)) }, "×"));
      }))] : []));
  };
  draw();
}

/** Après un import : trie étages et XREF, puis demande celles qui manquent. */
export async function afterImport(shared: { id: string; name: string }[]) {
  if (shared.length) {
    const n = shared.length, list = shared.slice(0, 6).map((l) => l.name).join(", ") + (n > 6 ? "…" : "");
    const choice = await ask(n > 1 ? `${n} fichiers sont des XREF` : "Un fichier est une XREF", [`${list} : déjà affiché${s(n)} dans un autre plan importé. Faut-il aussi en faire ${n > 1 ? "des étages" : "un étage"} ?`],
      [{ value: "level", label: n > 1 ? "Garder comme étages" : "Garder comme étage", cls: "" }, { value: "xref", label: "XREF seulement" }]);
    if (choice === "xref") await store.levelsToXrefs(shared.map((l) => l.id));
  }
  if (store.missingXrefs().length && !document.querySelector("dialog[open]")) openXrefs();
}
