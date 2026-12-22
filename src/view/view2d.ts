import * as THREE from "three";
import type { PlanGeometry, Pt } from "../core/types";
import { colorAttribute, css, segmentColors, visibleIndex } from "./theme";

const SNAP_PX = 12;

/** Plan à plat : molette/pincement pour zoomer, glisser pour déplacer, cliquer pour choisir le point. */
export class View2D {
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private material = new THREE.LineBasicMaterial();
  private marker = mark("marker"); private snap = mark("snap");
  private pointers = new Map<number, Pt>();
  /** Centre de la vue (relatif à l'origine locale) et pixels par unité de dessin. */
  private center: Pt = { x: 0, y: 0 }; private scale = 1;
  private moved = 0; private queued = false; private fitted = false;
  private observer: ResizeObserver;

  constructor(private host: HTMLElement, private g: PlanGeometry, private point: Pt | null, private onPoint: (p: Pt) => void, private style: { dwgColors: boolean; layerColors: boolean; shown: boolean[] | null }) {
    const { dwgColors, layerColors, shown } = style;
    const ink = new THREE.Color(css("--text"));
    this.material.vertexColors = dwgColors; if (!dwgColors) this.material.color.copy(ink);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.replaceChildren(this.renderer.domElement, this.snap, this.marker);
    for (const [a, kind] of [[g.lines, "line"], [g.texts, "text"]] as const) {
      const p = new Float32Array((a.length / 2) * 3);
      for (let i = 0, j = 0; i < a.length; i += 2, j += 3) { p[j] = a[i]; p[j + 1] = a[i + 1]; }
      const mesh = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3)), this.material);
      if (dwgColors) mesh.geometry.setAttribute("color", colorAttribute(segmentColors(g, kind, layerColors), ink));
      mesh.geometry.setIndex(visibleIndex(kind === "line" ? g.lineGroups : g.textGroups, shown));
      mesh.frustumCulled = false; this.scene.add(mesh);
    }
    const c = this.renderer.domElement;
    c.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(this.pos(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
    c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); if (!this.pointers.size) this.moved = 0; else this.moved = 99; this.pointers.set(e.pointerId, this.pos(e)); });
    c.addEventListener("pointermove", (e) => this.move(e));
    c.addEventListener("pointerup", (e) => { const click = this.pointers.delete(e.pointerId) && this.moved < 5 && e.button === 0; if (click) this.pick(this.pos(e), e.altKey); });
    c.addEventListener("pointercancel", (e) => this.pointers.delete(e.pointerId));
    c.addEventListener("pointerleave", () => { this.snap.hidden = true; });
    this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(host);
    this.resize();
  }

  destroy() {
    this.observer.disconnect();
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.material.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss();
  }

  fit() {
    const b = this.g.bounds, o = this.g.origin, w = this.host.clientWidth, h = this.host.clientHeight;
    this.center = { x: (b.minX + b.maxX) / 2 - o.x, y: (b.minY + b.maxY) / 2 - o.y };
    this.scale = Math.min(w / Math.max(b.maxX - b.minX, 1e-9), h / Math.max(b.maxY - b.minY, 1e-9)) * 0.86;
    this.render();
  }

  private pos(e: MouseEvent): Pt { const r = this.host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  private toLocal(p: Pt): Pt { return { x: this.center.x + (p.x - this.host.clientWidth / 2) / this.scale, y: this.center.y - (p.y - this.host.clientHeight / 2) / this.scale }; }
  private toScreen(p: Pt): Pt { return { x: (p.x - this.center.x) * this.scale + this.host.clientWidth / 2, y: (this.center.y - p.y) * this.scale + this.host.clientHeight / 2 }; }

  private zoom(at: Pt, k: number) {
    const before = this.toLocal(at); this.scale *= k; const after = this.toLocal(at);
    this.center.x += before.x - after.x; this.center.y += before.y - after.y; this.render();
  }

  private move(e: PointerEvent) {
    const p = this.pos(e), prev = this.pointers.get(e.pointerId);
    if (!prev) { this.showSnap(e.altKey ? null : this.nearest(p)); return; }
    this.snap.hidden = true;
    const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
    if (other) this.zoom(other, Math.hypot(p.x - other.x, p.y - other.y) / Math.max(1, Math.hypot(prev.x - other.x, prev.y - other.y)));
    else {
      this.moved += Math.hypot(p.x - prev.x, p.y - prev.y);
      if (this.moved < 5) return;
      this.center.x -= (p.x - prev.x) / this.scale; this.center.y += (p.y - prev.y) / this.scale; this.render();
    }
    this.pointers.set(e.pointerId, p);
  }

  private pick(p: Pt, free: boolean) {
    const l = (!free && this.nearest(p)) || this.toLocal(p);
    this.point = { x: l.x + this.g.origin.x, y: l.y + this.g.origin.y };
    this.onPoint(this.point); this.render();
  }

  /** Extrémité de trait la plus proche du curseur : garantit le même angle, exactement, d'un étage à l'autre. */
  private nearest(p: Pt): Pt | null {
    const c = this.toLocal(p), a = this.g.lines, { shown } = this.style, groups = this.g.lineGroups; let best = (SNAP_PX / this.scale) ** 2, at = -1;
    for (let i = 0; i < a.length; i += 2) { const dx = a[i] - c.x, dy = a[i + 1] - c.y, d = dx * dx + dy * dy; if (d < best && (!shown || shown[groups[i >> 2]])) { best = d; at = i; } }
    return at < 0 ? null : { x: a[at], y: a[at + 1] };
  }

  private place(el: HTMLElement, p: Pt | null) {
    el.hidden = !p; if (!p) return;
    const s = this.toScreen(p); el.style.transform = `translate(${s.x}px, ${s.y}px)`;
  }
  private showSnap(p: Pt | null) { this.place(this.snap, p); }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h);
    if (!this.fitted) { this.fitted = true; this.fit(); } else this.render();
  }

  private render() {
    if (this.queued) return; this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      const w = this.host.clientWidth / 2 / this.scale, h = this.host.clientHeight / 2 / this.scale;
      Object.assign(this.camera, { left: this.center.x - w, right: this.center.x + w, top: this.center.y + h, bottom: this.center.y - h });
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      this.place(this.marker, this.point && { x: this.point.x - this.g.origin.x, y: this.point.y - this.g.origin.y });
    });
  }
}

function mark(cls: string) { const d = document.createElement("div"); d.className = cls; d.hidden = true; return d; }
