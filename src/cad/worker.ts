import { LibreDwg } from "@mlightcad/libredwg-web";
import wasmUrl from "../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url";
import { readPlan } from "./read";

const dir = new URL(wasmUrl, import.meta.url).href.replace(/\/[^/]*$/, "");
let lib: Promise<LibreDwg | null> | null = null;

self.onmessage = async (ev: MessageEvent<Uint8Array>) => {
  try {
    const geometry = readPlan(await (lib ??= LibreDwg.create(dir).catch(() => null)), ev.data);
    self.postMessage({ geometry }, { transfer: [geometry.lines.buffer, geometry.texts.buffer, geometry.lineColors.buffer, geometry.textColors.buffer, geometry.lineGroups.buffer, geometry.textGroups.buffer] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e), fatal: e instanceof WebAssembly.RuntimeError });
  }
};
