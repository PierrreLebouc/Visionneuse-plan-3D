import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { toScene } from "../core/geometry";
import { visibleGroups } from "../core/layers";
import { formatAltitude, statusOf } from "../core/levels";
import type { Level, PlanGeometry } from "../core/types";
import { colorAttribute, css, segmentColors, visibleIndex } from "./theme";

interface Sheet {
  geometry: PlanGeometry; group: THREE.Group; label: CSS2DObject;
  line: THREE.LineBasicMaterial; edge: THREE.LineBasicMaterial; plate: THREE.MeshBasicMaterial;
  plateMesh: THREE.Mesh; edgeMesh: THREE.LineLoop; texts: THREE.LineSegments; lines: THREE.LineSegments; tint: string; mask: string;
}

/** Pile de feuilles. Z est vertical, 1 unité = 1 mètre. */
export class View3D {
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private labels = new CSS2DRenderer();
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  private controls: OrbitControls;
  private sheets = new Map<string, Sheet>();
  private axis = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ transparent: true, dashSize: 0.4, gapSize: 0.3 }));
  private queued = false;
  private framed = false;
  private levels: Level[] = [];
  /** Écartement visuel des étages (1 = altitudes réelles). */
  stretch = 1;
  showTexts = false;
  dwgColors = false;
  layerColors = false;
  useLayers = true;
  /** Calques masqués par leur nom (voir `hiddenWords`). */
  words: string[] = [];
  /** Largeurs masquées par les panneaux : la scène est centrée dans l'espace restant. */
  private left = 0;
  private right = 0;

  constructor(private host: HTMLElement, onPick: (id: string) => void) {
    this.camera.up.set(0, 0, 1);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.labels.domElement.className = "labels";
    host.append(this.renderer.domElement, this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", () => this.render());
    this.scene.add(this.axis);
    this.labels.domElement.addEventListener("click", (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id; if (id) onPick(id);
    });
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  sync(levels: Level[], geometry: Map<string, PlanGeometry>) {
    this.levels = levels.filter((l) => statusOf(l) === "configured" && geometry.has(l.id));
    const keep = new Set(this.levels.map((l) => l.id));
    for (const [id, s] of this.sheets) if (!keep.has(id) || geometry.get(id) !== s.geometry) this.drop(id, s);
    const ink = new THREE.Color(css("--text")), paper = new THREE.Color(css("--sheet"));
    for (const l of this.levels) {
      let s = this.sheets.get(l.id);
      if (!s) this.sheets.set(l.id, (s = this.build(l.id, geometry.get(l.id)!)));
      // Calcul en double précision avant l'envoi au GPU : aucune perte avec des coordonnées lointaines.
      const [x, y, z] = toScene(s.geometry.origin, l);
      s.group.position.set(x, y, z * this.stretch);
      s.group.rotation.z = l.rotationRadians;
      s.group.scale.setScalar(l.unitToMeters!);
      s.group.visible = l.visible; s.label.visible = l.visible;
      s.texts.visible = this.showTexts;
      this.tint(s, ink); this.filter(s, l); s.edge.color = ink; s.plate.color = paper;
      s.line.opacity = l.opacity; s.edge.opacity = l.opacity * 0.3; s.plate.opacity = l.opacity * 0.7;
      s.plateMesh.visible = s.edgeMesh.visible = l.renderMode === "plate";
      const el = s.label.element as HTMLElement;
      el.dataset.id = l.id;
      el.replaceChildren(Object.assign(document.createElement("b"), { textContent: l.name }), formatAltitude(l.altitudeMeters!));
    }
    this.updateAxis();
    if (!this.levels.length) this.framed = false;
    else if (!this.framed) this.fit();
    this.render();
  }

  /** Applique les couleurs du dessin ou le monochrome ; ne reconstruit rien si rien n'a changé. */
  private tint(s: Sheet, ink: THREE.Color) {
    const key = this.dwgColors ? ink.getHexString() + this.layerColors : "mono";
    if (key !== s.tint) {
      s.tint = key;
      for (const [o, c] of [[s.lines, "line"], [s.texts, "text"]] as const)
        if (this.dwgColors) o.geometry.setAttribute("color", colorAttribute(segmentColors(s.geometry, c, this.layerColors), ink)); else o.geometry.deleteAttribute("color");
      s.line.vertexColors = this.dwgColors; s.line.needsUpdate = true;
    }
    if (this.dwgColors) s.line.color.set(0xffffff); else s.line.color.copy(ink);
  }

  private filter(s: Sheet, l: Level) {
    const shown = visibleGroups(s.geometry, l.layerOverrides, this.useLayers, this.words), key = shown ? shown.map(Number).join("") : "";
    if (key === s.mask) return;
    s.mask = key;
    s.lines.geometry.setIndex(visibleIndex(s.geometry.lineGroups, shown));
    s.texts.geometry.setIndex(visibleIndex(s.geometry.textGroups, shown));
  }

  private build(id: string, g: PlanGeometry): Sheet {
    const buffer = (a: Float32Array) => {
      // Positions 2D → 3D (z = 0)
      const p = new Float32Array((a.length / 2) * 3);
      for (let i = 0, j = 0; i < a.length; i += 2, j += 3) { p[j] = a[i]; p[j + 1] = a[i + 1]; }
      return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3));
    };
    const line = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false });
    const edge = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false });
    const plate = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const b = g.bounds, m = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.03;
    const x0 = b.minX - m - g.origin.x, x1 = b.maxX + m - g.origin.x, y0 = b.minY - m - g.origin.y, y1 = b.maxY + m - g.origin.y;
    const corners = [new THREE.Vector3(x0, y0, 0), new THREE.Vector3(x1, y0, 0), new THREE.Vector3(x1, y1, 0), new THREE.Vector3(x0, y1, 0)];
    const plateMesh = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(corners).setIndex([0, 1, 2, 0, 2, 3]), plate);
    const edgeMesh = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), edge);
    const lines = new THREE.LineSegments(buffer(g.lines), line), texts = new THREE.LineSegments(buffer(g.texts), line);
    plateMesh.renderOrder = 0; edgeMesh.renderOrder = 1; lines.renderOrder = texts.renderOrder = 2;
    const el = document.createElement("button"); el.className = "tag3d"; el.dataset.id = id;
    const label = new CSS2DObject(el); label.position.set(x1, y0, 0); label.center.set(0, 0.5);
    const group = new THREE.Group(); group.add(plateMesh, edgeMesh, lines, texts, label);
    this.scene.add(group);
    return { geometry: g, group, label, line, edge, plate, plateMesh, edgeMesh, lines, texts, tint: "mono", mask: "" };
  }

  private drop(id: string, s: Sheet) {
    s.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    s.line.dispose(); s.edge.dispose(); s.plate.dispose();
    s.group.remove(s.label); this.scene.remove(s.group); this.sheets.delete(id);
  }

  /** Verticale commune à tous les points de référence. */
  private updateAxis() {
    const z = this.levels.filter((l) => l.visible).map((l) => l.altitudeMeters! * this.stretch);
    this.axis.visible = z.length > 1;
    if (!this.axis.visible) return;
    this.axis.geometry.setFromPoints([new THREE.Vector3(0, 0, Math.min(...z)), new THREE.Vector3(0, 0, Math.max(...z))]);
    this.axis.computeLineDistances();
    (this.axis.material as THREE.LineDashedMaterial).color.set(css("--mark"));
  }

  private box(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const l of this.levels) {
      if (!l.visible) continue;
      const b = this.sheets.get(l.id)!.geometry.bounds;
      for (const x of [b.minX, b.maxX]) for (const y of [b.minY, b.maxY]) {
        const [X, Y, Z] = toScene({ x, y }, l); box.expandByPoint(new THREE.Vector3(X, Y, Z * this.stretch));
      }
    }
    return box;
  }

  fit(view: "iso" | "top" | "front" = "iso") {
    const box = this.box(); if (box.isEmpty()) return;
    this.framed = true;
    const sphere = box.getBoundingSphere(new THREE.Sphere()), r = Math.max(sphere.radius, 0.5);
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2), aspect = this.camera.aspect * (1 - (this.left + this.right) / Math.max(1, this.host.clientWidth));
    const d = r / Math.sin(Math.min(half, Math.atan(Math.tan(half) * aspect)));
    // Vue de dessus : léger décalage pour ne pas aligner la caméra sur l'axe vertical.
    const dir = { iso: [-0.55, -1, 0.62], top: [0, -0.0001, 1], front: [0, -1, 0.02] }[view];
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(...dir).normalize(), d * 1.12); // marge pour les étiquettes
    this.camera.near = d / 500; this.camera.far = d * 50; this.camera.updateProjectionMatrix();
    this.controls.minDistance = d / 200; this.controls.maxDistance = d * 10;
    this.controls.update(); this.render();
  }

  /** Oublie le cadrage (changement de projet). */
  reset() { this.framed = false; }

  setInsets(left: number, right: number) { if (left !== this.left || right !== this.right) { this.left = left; this.right = right; this.resize(); } }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host; if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, (this.right - this.left) / 2, 0, w, h);
    this.renderer.setSize(w, h); this.labels.setSize(w, h); this.render();
  }

  private render() {
    if (this.queued) return; this.queued = true;
    requestAnimationFrame(() => { this.queued = false;
      // Feuilles transparentes : de la plus éloignée à la plus proche, y compris vues par-dessous.
      for (const s of this.sheets.values()) s.group.renderOrder = -Math.abs(s.group.position.z - this.camera.position.z);
      this.renderer.render(this.scene, this.camera); this.labels.render(this.scene, this.camera);
    });
  }
}
