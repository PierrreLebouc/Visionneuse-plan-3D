import { LibreDwg } from "@mlightcad/libredwg-web";
import wasmUrl from "../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url";
import type { PlanError, Source } from "./planError";
import { readPlan } from "./read";

const dir = new URL(wasmUrl, import.meta.url).href.replace(/\/[^/]*$/, "");
let lib: Promise<LibreDwg | null> | null = null;
let answer: (s: Source | null) => void = () => {};

/** Les fichiers des XREF sont demandés un par un à la page, seulement quand un plan en a besoin. */
const find = (path: string) => new Promise<Source | null>((resolve) => { answer = resolve; self.postMessage({ need: path }); });

self.onmessage = async ({ data }: MessageEvent<{ plan?: Source; found?: Source | null }>) => {
  if (!data.plan) return answer(data.found ?? null);
  try {
    const geometry = await readPlan(await (lib ??= LibreDwg.create(dir).catch(() => null)), data.plan, find);
    self.postMessage({ geometry }, { transfer: [geometry.lines.buffer, geometry.texts.buffer, geometry.lineColors.buffer, geometry.textColors.buffer, geometry.lineGroups.buffer, geometry.textGroups.buffer] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e), xrefs: (e as PlanError)?.xrefs, fatal: e instanceof WebAssembly.RuntimeError });
  }
};
