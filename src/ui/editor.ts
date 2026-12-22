import { UNITS, guessUnit } from "../core/geometry";
import { hiddenWords, respectLayers, useColors, visibleGroups } from "../core/layers";
import { parseNumber, pendingLevels, statusOf } from "../core/levels";
import { store } from "../core/store";
import type { Pt } from "../core/types";
import { View2D } from "../view/view2d";
import { h, icon, sheet, toast } from "./dom";

/** Assistant : ne présente que les étages en attente au moment où on le lance. */
export function configurePending() {
  const queue = pendingLevels(store.project.levels).filter((l) => store.geometry.has(l.id)).map((l) => l.id);
  if (queue.length) openEditor(queue, true);
}
export const editLevel = (id: string) => openEditor([id], false);

function openEditor(queue: string[], wizard: boolean) {
  let index = 0, view: View2D | null = null;
  const plan = h("div", { class: "plan2d" }), side = h("form", { class: "side", novalidate: true });
  const d = sheet("editor", plan, side);
  d.addEventListener("close", () => view?.destroy());
  show();

  function show() {
    const l = store.level(queue[index]), g = l && store.geometry.get(l.id);
    if (!l || !g) return d.close();
    const last = index === queue.length - 1;
    let point: Pt | null = l.referencePoint;
    const detected = l.unitToMeters ?? g.unitToMeters, unitValue = detected ?? guessUnit(g.bounds);

    const name = h("input", { value: l.name, maxLength: 80, "aria-label": "Nom du niveau" });
    const altitude = h("input", { value: l.altitudeMeters === null ? "" : String(l.altitudeMeters).replace(".", ","), placeholder: "ex. 3,5", inputMode: "text", autocomplete: "off", "aria-label": "Altitude en mètres" });
    const units = UNITS.some((u) => u.value === unitValue) ? UNITS : [...UNITS, { label: `× ${unitValue} m`, value: unitValue }];
    const unit = h("select", { "aria-label": "Unité du dessin" }, ...units.map((u) => h("option", { value: String(u.value), selected: u.value === unitValue }, u.label)));
    const rotation = h("input", { value: String(+((l.rotationRadians * 180) / Math.PI).toFixed(4)).replace(".", ","), "aria-label": "Rotation en degrés", autocomplete: "off" });
    const state = h("div", { class: "refstate" }), size = h("div", { class: "hint" }), err = h("div", { class: "msg err", hidden: true, role: "alert" });

    const refresh = () => {
      state.replaceChildren(h("i", { class: point ? "dot ok" : "dot warn" }), point ? "Point de référence choisi" : "Clique un point dans le plan");
      const k = Number(unit.value), m = (v: number) => (v * k).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
      size.textContent = `Taille du plan : ${m(g.bounds.maxX - g.bounds.minX)} × ${m(g.bounds.maxY - g.bounds.minY)} m`;
    };
    unit.addEventListener("change", refresh); refresh();

    const save = (): boolean => {
      const alt = parseNumber(altitude.value), rot = parseNumber(rotation.value || "0");
      const problem = !point ? "Choisis d'abord le point de référence en cliquant dans le plan."
        : alt === null ? "Saisis l'altitude en mètres, par exemple 3,5 ou -2,8."
        : rot === null ? "La rotation doit être un nombre de degrés." : null;
      err.hidden = !problem; err.textContent = problem ?? "";
      if (problem) { if (point && alt === null) altitude.focus(); return false; }
      store.update(l.id, { name: name.value.trim() || l.name, referencePoint: point, altitudeMeters: alt, unitToMeters: Number(unit.value), rotationRadians: (rot! * Math.PI) / 180 });
      return true;
    };
    const next = () => { if (last) d.close(); else { index++; show(); } };
    side.onsubmit = (e) => {
      e.preventDefault(); if (!save()) return;
      next();
      if (!d.open) toast(wizard ? "Étages configurés" : "Étage mis à jour");
    };

    const kids: (HTMLElement | null)[] = [
      h("div", { class: "top" },
        h("div", {}, wizard ? h("div", { class: "muted step" }, `Niveau ${index + 1} / ${queue.length} à traiter`) : null, h("h3", {}, wizard ? "Placer l'étage" : "Modifier l'étage")),
        h("button", { type: "button", class: "x", title: "Fermer", "aria-label": "Fermer", onclick: () => d.close() }, "×")),
      wizard ? h("div", { class: "progress" }, ...queue.map((id, i) => h("i", { class: i === index ? "on" : statusOf(store.level(id)!) === "configured" ? "done" : "" }))) : null,
      state,
      h("p", { class: "hint" }, "Prends le même point physique à chaque étage, par exemple un angle de cage d'escalier. Le curseur s'aimante aux extrémités des traits (Alt pour désactiver)."),
      h("label", { class: "t" }, "Nom", name),
      h("label", { class: "t" }, "Altitude (m)", altitude),
      h("label", { class: "t" }, "Unité du dessin", unit), size,
      detected === null ? h("div", { class: "msg warn" }, "Le fichier ne déclare pas d'unité. Celle-ci est estimée : vérifie la taille du plan.") : null,
      h("details", { open: l.rotationRadians !== 0 }, h("summary", {}, "Orientation"), h("label", { class: "t" }, "Rotation autour du point (°)", rotation)),
      g.warnings.length ? h("details", {}, h("summary", {}, "Éléments non affichés"), ...g.warnings.map((w) => h("p", { class: "hint" }, w))) : null,
      err,
      h("div", { class: "acts" },
        wizard && index > 0 ? h("button", { type: "button", class: "btn", onclick: () => { index--; show(); } }, "Précédent") : null,
        wizard && !last ? h("button", { type: "button", class: "btn", onclick: next }, "Passer") : null,
        h("button", { class: "btn dark" }, !wizard ? "Enregistrer" : last ? "Terminer" : "Valider et suivant")),
    ];
    side.replaceChildren(...kids.filter((k) => k !== null));

    view?.destroy();
    view = new View2D(plan, g, point, (p) => { point = p; err.hidden = true; refresh(); if (!altitude.value) altitude.focus({ preventScroll: true }); }, {
      dwgColors: useColors(store.project), layerColors: !!store.project.layerColors, shown: visibleGroups(g, l.layerOverrides, respectLayers(store.project), hiddenWords(store.project)) });
    plan.append(h("button", { type: "button", class: "btn sm refit", onclick: () => view?.fit() }, icon("fit"), "Recadrer"));
  }
}
