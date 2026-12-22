type Attrs = Record<string, unknown>;
type Child = Node | string | null | undefined | false;

/** Mini-fabrique DOM. Le texte passe toujours par des nœuds texte (jamais d'innerHTML avec des données). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k in el && k !== "list") (el as any)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...kids.filter((c): c is Node | string => !!c));
  return el;
}

const PATHS = {
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16M9.9 5.2A10 10 0 0 1 12 5c6.400 0 10 7 10 7a17 17 0 0 1-3 3.800M6.200 6.800A17 17 0 0 0 2 12s3.600 7 10 7a10 10 0 0 0 4.200-.9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400"/>',
  moon: '<path d="M21 12.800A9 9 0 1 1 11.200 3a7 7 0 0 0 9.800 9.800Z"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9.500 4v16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.500-3.500"/>',
  fit: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
};
export function icon(name: keyof typeof PATHS): SVGSVGElement {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  s.innerHTML = PATHS[name]; // constantes ci-dessus uniquement
  return s;
}

let timer = 0;
export function toast(message: string, error = false) {
  const t = document.getElementById("toast")!;
  t.textContent = message; t.className = "toast on" + (error ? " err" : "");
  clearTimeout(timer); timer = window.setTimeout(() => (t.className = "toast"), error ? 6000 : 2600);
}

export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const i = h("input", { type: "file", accept, multiple, hidden: true });
    const end = (f: File[]) => { i.remove(); resolve(f); };
    i.addEventListener("change", () => end([...(i.files ?? [])]));
    i.addEventListener("cancel", () => end([]));
    document.body.append(i); // hors de la page, certains navigateurs oublient le champ avant la réponse
    i.click();
  });
}

/** Dossier entier, sous-dossiers compris ; seuls les plans sont gardés. */
export const canPickFolder = "webkitdirectory" in HTMLInputElement.prototype && !/Android|iPhone|iPad/.test(navigator.userAgent);
/** `null` si l'utilisateur renonce ; `plans` est vide si le dossier ne contient ni DWG ni DXF. */
export function pickFolder(): Promise<{ name: string; plans: File[] } | null> {
  return new Promise((resolve) => {
    const i = h("input", { type: "file", multiple: true, webkitdirectory: true, hidden: true });
    const end = (r: { name: string; plans: File[] } | null) => { i.remove(); resolve(r); };
    i.addEventListener("change", () => {
      const all = [...(i.files ?? [])];
      end({ name: all[0]?.webkitRelativePath.split("/")[0] ?? "", plans: all.filter((f) => /\.(dwg|dxf)$/i.test(f.name)) });
    });
    i.addEventListener("cancel", () => end(null));
    document.body.append(i); // hors de la page, le navigateur peut l'oublier pendant la lecture d'un gros dossier
    i.click();
  });
}

export function sheet(cls: string, ...kids: Child[]): HTMLDialogElement {
  const d = h("dialog", { class: `sheet ${cls}` }, ...kids);
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
  return d;
}

/** Question à boutons ; renvoie la valeur choisie, ou null si fermée. */
export function ask<T extends string>(title: string, text: string[], choices: { value: T; label: string; cls?: string }[]): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const d = sheet("small", h("div", { class: "in" }, h("h3", {}, title), ...text.map((t) => h("p", { class: "muted" }, t)),
      h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => d.close() }, "Annuler"),
        ...choices.map((c) => h("button", { class: `btn ${c.cls ?? "dark"}`, onclick: () => { result = c.value; d.close(); } }, c.label)))));
    d.addEventListener("close", () => resolve(result));
  });
}
