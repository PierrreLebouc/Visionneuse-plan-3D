import { layerVisible, respectLayers } from "../core/layers";
import { sortLevels } from "../core/levels";
import { store } from "../core/store";
import { INK } from "../core/types";
import { h, icon } from "./dom";

const ALL = "";
let scope = ALL, notify = () => {};
export const onLayersToggle = (fn: () => void) => { notify = fn; };

const toggle = (label: string, set: (v: boolean) => void) => {
  const input = h("input", { type: "checkbox", role: "switch" });
  input.addEventListener("change", () => { set(input.checked); void store.commit(); });
  return { input, row: h("label", { class: "switch" }, label, input) };
};
const respect = toggle("Respecter les calques", (v) => { store.project.useLayers = v; });
const colors = toggle("Couleurs du dessin", (v) => { store.project.dwgColors = v; });
const byLayer = toggle("Toujours la couleur du calque", (v) => { store.project.layerColors = v; });

const select = h("select", { "aria-label": "Étages concernés", onchange: () => { scope = select.value; renderLayers(); } });
const search = h("input", { type: "search", placeholder: "Filtrer les calques", "aria-label": "Filtrer les calques", oninput: () => renderLayers() });
const list = h("div", { class: "levels" }), count = h("small", {});
const bulk = (label: string, visible: boolean | null) =>
  h("button", { class: "btn sm", onclick: () => store.setLayers(targets().map((l) => l.id), rows().map((r) => r.name), visible) }, label);
const filters = h("div", { class: "filters" }, select, search, h("div", { class: "btns" }, bulk("Tout afficher", true), bulk("Tout masquer", false), bulk("Comme le DWG", null)));

export const layersPanel = h("aside", { class: "panel layers", hidden: true, "aria-label": "Calques" },
  h("h2", {}, h("span", {}, "Calques ", count), h("button", { class: "x", title: "Fermer", "aria-label": "Fermer les calques", onclick: () => { layersPanel.hidden = true; notify(); } }, "×")),
  respect.row, colors.row, byLayer.row, filters, list);

/** Sans étage : bascule le panneau. Avec un étage : l'ouvre sur ses calques. */
export function openLayers(id?: string) {
  layersPanel.hidden = id === undefined && !layersPanel.hidden;
  scope = id ?? ALL; search.value = "";
  notify();
}

const available = () => sortLevels(store.project.levels).filter((l) => store.geometry.has(l.id));
const targets = () => available().filter((l) => scope === ALL || l.id === scope);

interface Row { name: string; color: number; shown: number; total: number; hiddenInDwg: boolean }
function rows(): Row[] {
  const by = new Map<string, Row>();
  for (const l of targets()) for (const x of store.geometry.get(l.id)!.layers) {
    const r = by.get(x.name) ?? { name: x.name, color: x.color, shown: 0, total: 0, hiddenInDwg: false };
    r.total++; if (layerVisible(x, l.layerOverrides)) r.shown++;
    r.hiddenInDwg ||= x.state !== "on";
    by.set(x.name, r);
  }
  const q = search.value.trim().toLocaleLowerCase("fr");
  return [...by.values()].filter((r) => r.name.toLocaleLowerCase("fr").includes(q)).sort((a, b) => a.name.localeCompare(b.name, "fr", { numeric: true }));
}

export function renderLayers() {
  if (layersPanel.hidden) return;
  const levels = available();
  if (scope !== ALL && !levels.some((l) => l.id === scope)) scope = ALL;
  const on = respectLayers(store.project);
  respect.input.checked = on; colors.input.checked = !!store.project.dwgColors;
  byLayer.input.checked = !!store.project.layerColors; byLayer.input.disabled = !store.project.dwgColors;
  select.replaceChildren(h("option", { value: ALL }, "Tous les étages"), ...levels.map((l) => h("option", { value: l.id }, l.name)));
  select.value = scope;
  filters.hidden = !on;
  if (!on) { count.textContent = ""; list.replaceChildren(h("p", { class: "empty-s" }, "Tous les calques sont affichés, même ceux éteints ou gelés dans le DWG.")); return; }

  const all = rows(), top = list.scrollTop, focused = (document.activeElement as HTMLElement)?.dataset?.layer;
  count.textContent = String(all.length);
  list.replaceChildren(...(all.length ? all.map(row) : [h("p", { class: "empty-s" }, "Aucun calque.")]));
  list.scrollTop = top;
  if (focused !== undefined) [...list.querySelectorAll<HTMLElement>("[data-layer]")].find((b) => b.dataset.layer === focused)?.focus();
}

function row(r: Row): HTMLElement {
  const partial = r.shown > 0 && r.shown < r.total, note = [partial && `Visible sur ${r.shown} étage${r.shown > 1 ? "s" : ""} sur ${r.total}`, r.hiddenInDwg && "Masqué dans le DWG"].filter(Boolean).join(" · ");
  const swatch = h("i", { class: "swatch" }); swatch.style.background = r.color === INK ? "var(--text)" : `#${r.color.toString(16).padStart(6, "0")}`;
  const b = h("button", { class: `layer${r.shown ? "" : " off"}`, "aria-pressed": partial ? "mixed" : String(r.shown > 0), title: r.shown === r.total ? "Masquer" : "Afficher",
    onclick: () => store.setLayers(targets().map((l) => l.id), [r.name], r.shown < r.total) },
    swatch, h("span", { class: "txt" }, h("b", {}, r.name), note ? h("small", {}, note) : null), icon(r.shown ? "eye" : "eyeOff"));
  b.dataset.layer = r.name;
  return b;
}
