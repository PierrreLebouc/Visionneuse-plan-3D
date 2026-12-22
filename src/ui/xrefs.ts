import { store } from "../core/store";
import { baseName } from "../core/xrefs";
import { ask, h, pickFiles, pickFolder, sheet, toast } from "./dom";

const TYPES = ".dwg,.dxf";
const s = (n: number) => (n > 1 ? "s" : "");
const usage = (names: string[]) => (names.length ? `Dans ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` et ${names.length - 3} autre${s(names.length - 3)}` : ""}` : "Non utilisée");

/** Références externes du projet : celles qui manquent, celles déjà fournies. */
export function openXrefs() {
  const body = h("div", {}), d = sheet("small xrefs", h("div", { class: "in" },
    h("div", { class: "top" }, h("h3", {}, "Références externes (XREF)"), h("button", { class: "x", "aria-label": "Fermer", onclick: () => d.close() }, "×")), body));
  let busy = false;
  const add = async (pick: Promise<File[]>, as?: string) => {
    const files = await pick; if (!files.length || busy) return;
    busy = true; draw();
    try {
      const { added, unused } = await store.addXrefs(files, as);
      if (!added) toast("Aucun de ces fichiers ne correspond à une XREF manquante.", true);
      else toast(`${added} XREF rattachée${s(added)}${unused && !files[0].webkitRelativePath ? `, ${unused} fichier${s(unused)} sans rapport` : ""}`);
    } catch (e) { toast((e as Error).message, true); }
    busy = false; draw();
  };
  const act = async (run: Promise<unknown>) => { busy = true; draw(); await run.catch((e) => toast((e as Error).message, true)); busy = false; draw(); };
  const row = (path: string, note: string, tone: string, ...buttons: HTMLElement[]) => h("div", { class: "row xref", title: path },
    h("i", { class: `dot ${tone}` }), h("span", { class: "txt" }, h("b", {}, baseName(path)), h("small", {}, note)), ...buttons);
  const draw = () => {
    if (!d.isConnected) return;
    const miss = store.missingXrefs(), have = store.project.xrefs ?? [];
    if (busy) return body.replaceChildren(h("p", { class: "muted wait" }, h("span", { class: "spin" }), "Lecture des XREF…"));
    body.replaceChildren(
      miss.length ? h("p", { class: "muted" }, "Un DWG ne contient que le nom de ses XREF. Indique où elles sont : choisis leur dossier, seuls les fichiers utiles seront pris.") : h("p", { class: "muted" }, "Toutes les XREF sont rattachées."),
      ...(miss.length ? [
        h("div", { class: "btns file" }, h("button", { class: "btn dark", onclick: () => void add(pickFolder()) }, "Choisir le dossier"), h("button", { class: "btn", onclick: () => void add(pickFiles(TYPES, true)) }, "Choisir les fichiers")),
        h("label", { class: "t" }, `Manquante${s(miss.length)} (${miss.length})`)] : []),
      h("div", { class: "projects" }, ...miss.map((m) => row(m.path, usage(m.levels.map((l) => l.name)), "warn",
        h("button", { class: "btn sm", title: "Même si le fichier a changé de nom", "aria-label": `Choisir le fichier de ${baseName(m.path)}`, onclick: () => void add(pickFiles(TYPES), m.path) }, "Choisir…")))),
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
