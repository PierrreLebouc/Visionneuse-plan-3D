import { compareRevision, formatAltitude, sortLevels, statusOf } from "../core/levels";
import { store } from "../core/store";
import type { Level } from "../core/types";
import { baseName } from "../core/xrefs";
import { ask, h, icon, pickFiles, toast } from "./dom";
import { editLevel } from "./editor";
import { openLayers } from "./layers";
import { openXrefs } from "./xrefs";

export const PLAN_TYPES = ".dwg,.dxf";
const LABEL = { configured: "Configuré", pending: "À configurer", error: "Erreur" };
const TONE = { configured: "ok", pending: "warn", error: "err" };
let opened: string | null = null;

export function openRow(id: string) { opened = id; store.emit(); }

export function renderPanel(host: HTMLElement) {
  const levels = sortLevels(store.project.levels);
  host.replaceChildren(...(levels.length ? levels.map(row) : [h("p", { class: "empty-s" }, "Aucun étage pour l'instant.")]));
}

function row(l: Level): HTMLElement {
  const st = statusOf(l), lost = l.missingXrefs?.length ?? 0, busy = store.loading.has(l.id), ready = store.geometry.has(l.id), on = opened === l.id;
  return h("div", { class: `level${on ? " on" : ""}${l.visible ? "" : " off"}` },
    h("div", { class: "row" },
      h("button", { class: "main", "aria-expanded": String(on), onclick: () => { opened = on ? null : l.id; store.emit(); } },
        busy ? h("span", { class: "spin" }) : h("i", { class: `dot ${TONE[st]}` }),
        h("span", { class: "txt" }, h("b", {}, l.name), h("small", {}, busy ? "Lecture…" : `${st === "configured" ? baseName(l.sourceFile) : LABEL[st]}${lost ? ` · ${lost} XREF manquante${lost > 1 ? "s" : ""}` : ""}`)),
        st === "configured" ? h("span", { class: "alt" }, formatAltitude(l.altitudeMeters!)) : null),
      st === "configured"
        ? h("button", { class: "ico", title: l.visible ? "Masquer" : "Afficher", "aria-label": `${l.visible ? "Masquer" : "Afficher"} ${l.name}`, onclick: () => store.update(l.id, { visible: !l.visible }) }, icon(l.visible ? "eye" : "eyeOff"))
        : null),
    on && !busy ? h("div", { class: "more" },
      l.error ? h("div", { class: "msg err" }, l.error) : null,
      h("small", { class: "muted file" }, `${baseName(l.sourceFile)} · ${LABEL[st]}`),
      st === "configured" ? h("label", { class: "range" }, "Opacité", slider(l)) : null,
      h("div", { class: "btns" },
        ready && st !== "error" ? h("button", { class: "btn sm dark", onclick: () => editLevel(l.id) }, st === "configured" ? "Modifier" : "Configurer") : null,
        ready ? h("button", { class: "btn sm", onclick: () => openLayers(l.id) }, "Calques") : null,
        lost || store.geometry.get(l.id)?.xrefs.length ? h("button", { class: "btn sm", onclick: openXrefs }, lost ? "Ajouter les XREF" : "XREF") : null,
        h("button", { class: "btn sm", onclick: () => void replace(l) }, "Remplacer"),
        h("button", { class: "btn sm danger", onclick: () => void remove(l) }, "Supprimer"))) : null);
}

function slider(l: Level) {
  const i = h("input", { type: "range", min: "0.05", max: "1", step: "0.05", "aria-label": `Opacité de ${l.name}` });
  i.value = String(l.opacity);
  // Aperçu immédiat pendant le glissement ; enregistrement au relâchement.
  i.addEventListener("input", () => { l.opacity = Number(i.value); document.dispatchEvent(new Event("scene")); });
  i.addEventListener("change", () => store.update(l.id, { opacity: Number(i.value) }));
  return i;
}

async function remove(l: Level) {
  if (await ask("Supprimer cet étage ?", [`« ${l.name} » sera retiré du projet.${store.usersOf(l.id).length ? " Il reste rattaché comme XREF aux plans qui l'utilisent." : ""} Ton fichier d'origine n'est pas touché.`], [{ value: "yes", label: "Supprimer", cls: "danger" }]))
    await store.removeLevel(l.id);
}

async function replace(l: Level) {
  const [f] = await pickFiles(PLAN_TYPES); if (!f) return;
  try {
    toast("Lecture du plan…");
    const bytes = new Uint8Array(await f.arrayBuffer()), g = await store.read(l.id, bytes);
    let keep = true;
    if (l.referencePoint) {
      const { compatible, reasons } = compareRevision(l, store.geometry.get(l.id)?.bounds ?? null, g);
      const conserve = { value: "keep" as const, label: "Conserver les paramètres", cls: compatible ? "dark" : "" };
      const redo = { value: "redo" as const, label: "Refaire la référence", cls: compatible ? "" : "dark" };
      const choice = await ask(compatible ? "Conserver le calage ?" : "Le repère semble avoir changé",
        [...reasons, compatible ? "Le nouveau dessin occupe la même zone que l'ancien. Rien ne garantit pourtant que son repère soit identique : vérifie l'alignement après le remplacement." : "Il est conseillé de refaire le point de référence."],
        compatible ? [redo, conserve] : [conserve, redo]);
      if (!choice) return;
      keep = choice === "keep";
    }
    await store.replace(l.id, f.name, bytes, g, keep);
    toast("Plan remplacé");
    if (!keep) editLevel(l.id); else if (l.missingXrefs?.length) openXrefs();
  } catch (e) { toast(`${f.name} : ${(e as Error).message} L'étage n'a pas été modifié.`, true); }
}
