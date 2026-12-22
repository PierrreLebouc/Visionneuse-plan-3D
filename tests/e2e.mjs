// Déroule les critères d'acceptation du cahier des charges dans un vrai navigateur.
// Usage : npm run build && npm run e2e   (Playwright doit être installé ; CAPTURES=dossier pour garder les images)
import { createRequire } from "node:module";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { preview } from "vite";

const { chromium } = createRequire(import.meta.url)("playwright");
const server = await preview({ preview: { port: 4179 } });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2, acceptDownloads: true });
await ctx.addInitScript(() => { if (!location.hash) { delete window.showSaveFilePicker; delete window.showOpenFilePicker; } }); // téléchargement classique
const page = await ctx.newPage();
const problems = []; page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
const shot = (n) => process.env.CAPTURES && page.screenshot({ path: `${process.env.CAPTURES}/${n}.png` });
const ok = (m) => console.log("✓", m);
const choose = async (click, files) => { const [c] = await Promise.all([page.waitForEvent("filechooser"), click()]); await c.setFiles(files); };
const project = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open("visionneuse-plan-3d"); r.onsuccess = () => { const q = r.result.transaction("projects").objectStore("projects").getAll(); q.onsuccess = () => res(q.result.find((p) => p.projectId === localStorage.getItem("projet"))); }; }));
const count = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open("visionneuse-plan-3d"); r.onsuccess = () => { const q = r.result.transaction("projects").objectStore("projects").count(); q.onsuccess = () => res(q.result); }; }));
const lvl = async (n) => (await project()).levels.find((l) => l.name === n);

// Clique près d'un point du dessin : la vue est cadrée sur l'emprise, l'aimantation doit faire le reste.
const EXT = { "Sous-sol": [0, 0, 0], RDC: [250000, 80000, 0], "R+1": [-40000, 1200000, 0], "R+2": [5000, -30000, 6000] };
async function clickRef(name) {
  const box = await page.locator(".plan2d").boundingBox(), b = await page.evaluate((id) => new Promise((res) => { const r = indexedDB.open("visionneuse-plan-3d"); r.onsuccess = () => { const q = r.result.transaction("geometry").objectStore("geometry").get(id); q.onsuccess = () => res(q.result.bounds); }; }), (await lvl(name)).id);
  const k = Math.min(box.width / (b.maxX - b.minX), box.height / (b.maxY - b.minY)) * 0.86, [ox, oy] = EXT[name];
  await page.mouse.click(box.x + box.width / 2 + (ox + 12000 - (b.minX + b.maxX) / 2) * k + 3, box.y + box.height / 2 - (oy + 6000 - (b.minY + b.maxY) / 2) * k + 3);
}
const alt = (v) => page.getByLabel("Altitude en mètres").fill(v);
const nameNow = () => page.getByLabel("Nom du niveau").inputValue();

try {
  await page.goto("http://localhost:4179/"); await page.getByText("Empile tes plans.").waitFor(); await shot("1-accueil");
  await choose(() => page.getByRole("button", { name: "Importer des plans" }).click(), ["exemples/RDC.dxf", "exemples/R+1.dxf", "exemples/R+2.dxf"]);
  await page.getByText("3 plans prêts.").waitFor(); assert.equal(await page.locator(".dot.warn").count(), 3);
  ok("trois plans importés sans altitude ni référence"); await shot("2-pool");

  await page.locator("aside").getByRole("button", { name: "Créer l'espace 3D" }).click();
  await page.getByRole("button", { name: "Valider et suivant" }).click();
  await page.getByText("Choisis d'abord le point").waitFor(); ok("validation refusée sans point");
  for (const a of ["0", "3,5", "7"]) {
    const n = await nameNow(); await page.waitForTimeout(150); await clickRef(n);
    await page.getByText("Point de référence choisi").waitFor(); await alt(a);
    if (a === "3,5") await shot("3-assistant");
    await page.getByRole("button", { name: /Valider et suivant|Terminer/ }).click();
  }
  await page.locator("dialog").waitFor({ state: "detached" });
  for (const [n, a] of [["RDC", 0], ["R+1", 3.5], ["R+2", 7]]) {
    const l = await lvl(n); assert.equal(l.altitudeMeters, a);
    assert.ok(Math.abs(l.referencePoint.x - EXT[n][0] - 12000) < 0.01 && Math.abs(l.referencePoint.y - EXT[n][1] - 6000) < 0.01, `${n} ${JSON.stringify(l.referencePoint)}`);
  }
  ok("références aimantées exactement au même angle, altitudes 0 / 3,5 / 7"); await page.waitForTimeout(3000); await shot("4-pile");

  await page.mouse.move(850, 400); await page.mouse.down(); await page.mouse.move(980, 340, { steps: 6 }); await page.mouse.up(); await page.mouse.wheel(0, -200); await page.waitForTimeout(300);
  ok("orbite et zoom");
  await page.getByRole("button", { name: "Masquer R+2" }).click(); assert.equal((await lvl("R+2")).visible, false);
  await page.locator(".level .main", { hasText: "R+1" }).click(); await page.getByLabel("Opacité de R+1").fill("0.3"); await page.waitForTimeout(100);
  assert.equal((await lvl("R+1")).opacity, 0.3); ok("étage masqué, opacité modifiée"); await shot("5-opacite");
  await page.getByRole("button", { name: "Afficher R+2" }).click();

  const before = await project();
  await choose(() => page.getByRole("button", { name: "Ajouter des étages" }).click(), [{ name: "Sous-sol.dxf", mimeType: "application/octet-stream", buffer: readFileSync("exemples/Sous-sol.dxf") }, { name: "casse.dwg", mimeType: "application/octet-stream", buffer: Buffer.from("pas un plan") }]);
  await page.locator(".dot.err").waitFor(); await page.getByRole("button", { name: "Configurer les étages en attente (1)" }).waitFor();
  assert.equal(await page.locator(".tag3d").count(), 3); ok("ajout tardif « à configurer », fichier invalide en erreur, pile intacte");
  await page.locator(".level .main", { hasText: "casse" }).click(); await page.getByText("ni un DWG ni un DXF").waitFor(); await shot("6-ajout");

  await page.getByRole("button", { name: /en attente/ }).click(); await page.getByText("Niveau 1 / 1 à traiter").waitFor(); assert.equal(await nameNow(), "Sous-sol");
  await page.waitForTimeout(150); await clickRef("Sous-sol"); await alt("-2,8"); await page.getByRole("button", { name: "Terminer" }).click();
  await page.locator(".tag3d").nth(3).waitFor(); ok("l'assistant ne présente que le quatrième plan");

  await page.locator(".level .main", { hasText: "R+1" }).click(); await page.getByRole("button", { name: "Modifier" }).click(); await alt("4,2"); await page.locator("dialog").getByRole("button", { name: "Enregistrer" }).click();
  await page.locator(".tag3d", { hasText: "+4,20 m" }).waitFor();
  for (const n of ["RDC", "R+2"]) assert.deepEqual(await lvl(n), before.levels.find((l) => l.name === n).visible ? before.levels.find((l) => l.name === n) : { ...before.levels.find((l) => l.name === n), visible: true });
  ok("altitude modifiée, scène à jour, autres étages inchangés");

  const saved = await project(); await page.reload(); await page.locator(".tag3d").nth(3).waitFor();
  assert.deepEqual((await project()).levels, saved.levels); ok("projet retrouvé après rechargement");

  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Enregistrer" }).click()]); const file = await dl.path();
  await page.locator(".project").click(); await shot("7-projets"); await page.locator("dialog").getByRole("button", { name: "Nouveau", exact: true }).click(); await page.getByText("Empile tes plans.").waitFor();
  await page.locator(".project").click(); await choose(() => page.locator("dialog").getByRole("button", { name: "Ouvrir…" }).click(), [{ name: "a.plan3d", mimeType: "application/zip", buffer: readFileSync(file) }]);
  await page.locator(".tag3d").nth(3).waitFor(); assert.equal(await page.locator(".dot.err").count(), 1); 
  assert.equal(await count(), 1); assert.deepEqual((await project()).levels, saved.levels); ok("export puis réouverture à l'identique, sans doublon");
  await page.getByRole("button", { name: "Masquer RDC" }).click(); await page.locator(".unsaved").waitFor();
  const reopen = async () => { await page.locator(".project").click(); await choose(() => page.locator("dialog").getByRole("button", { name: "Ouvrir…" }).click(), [{ name: "a.plan3d", mimeType: "application/zip", buffer: readFileSync(file) }]); await page.getByText("déjà dans le navigateur").waitFor(); };
  await reopen(); await shot("14-conflit"); await page.getByRole("button", { name: "Remplacer" }).last().click(); await page.getByRole("button", { name: "Masquer RDC" }).waitFor(); assert.equal(await count(), 1); assert.equal(await page.locator(".unsaved").isVisible(), false);
  await page.getByRole("button", { name: "Masquer RDC" }).click(); await reopen(); await page.getByRole("button", { name: "Ouvrir une copie" }).click(); await page.locator(".project", { hasText: "(copie)" }).waitFor(); assert.equal(await count(), 2);
  await page.locator(".tag3d").nth(3).waitFor(); ok("version différente : remplacer ou ouvrir une copie, point « modifié »");

  await page.locator(".level .main", { hasText: "R+2" }).click();
  await choose(() => page.getByRole("button", { name: "Remplacer" }).click(), "exemples/RDC.dxf"); await page.getByText("Le repère semble avoir changé").waitFor(); await shot("8-revision");
  await page.getByRole("button", { name: "Annuler" }).click(); assert.equal((await lvl("R+2")).sourceFile, "R+2.dxf"); ok("révision incompatible signalée");

  await choose(() => page.getByRole("button", { name: "Importer", exact: true }).click(), "tests/fixtures/example_2018.dwg");
  await page.getByRole("button", { name: /en attente \(1\)/ }).waitFor(); ok("DWG 2018 natif lu dans le navigateur");

  await page.getByRole("button", { name: "Couleurs" }).click(); assert.equal((await project()).dwgColors, false); await page.getByRole("button", { name: "Couleurs" }).click(); assert.equal((await project()).dwgColors, true); await page.getByRole("button", { name: "Textes" }).click(); await page.waitForTimeout(300); await shot("12-couleurs");
  await page.locator(".tools").getByRole("button", { name: "Calques" }).click();
  const layer = (n) => page.locator(`[data-layer="${n}"]`), pixels = () => page.screenshot({ clip: { x: 340, y: 90, width: 680, height: 600 } }) /* hors panneaux et messages */;
  assert.equal(await layer("TRAME").getAttribute("aria-pressed"), "false"); const a0 = await pixels();
  await layer("TRAME").click(); await layer("TEXTES").click(); await page.waitForTimeout(300); const a1 = await pixels(); assert.ok(!a0.equals(a1));
  assert.deepEqual((await lvl("RDC")).layerOverrides, { TRAME: true, TEXTES: false }); await shot("13-calques");
  await page.getByLabel("Étages concernés").selectOption({ label: "RDC" }); await layer("TEXTES").click(); await page.getByLabel("Étages concernés").selectOption({ label: "Tous les étages" });
  assert.equal(await layer("TEXTES").getAttribute("aria-pressed"), "mixed"); assert.equal((await lvl("R+2")).layerOverrides.TEXTES, false);
  await page.getByLabel("Respecter les calques").uncheck(); await page.getByText("Tous les calques sont affichés").waitFor(); await page.getByLabel("Respecter les calques").check();
  await page.getByRole("button", { name: "Par défaut" }).click(); assert.deepEqual((await lvl("RDC")).layerOverrides, {}); await page.waitForTimeout(300); assert.ok(a0.equals(await pixels()));
  await page.getByRole("button", { name: "Fermer les calques" }).click(); ok("calques : état du DWG, choix global ou par étage, option désactivable, retour à l'origine");
  await page.waitForTimeout(1500); await page.getByRole("button", { name: "Face" }).click(); await page.waitForTimeout(300); await shot("9-face");
  await page.getByRole("button", { name: "3D", exact: true }).click(); await page.getByLabel("Écartement visuel").fill("2.5"); await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.getByLabel("Changer de thème").click(); await page.waitForTimeout(300); await shot("10-clair");
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await shot("11-mobile");

  // Enregistrement en place : de vrais descripteurs de fichier, pris dans le stockage privé du navigateur
  const p2 = await ctx.newPage(); await p2.goto("http://localhost:4179/#direct");
  const picks = () => p2.evaluate(() => window.picks);
  const stub = () => p2.evaluate(() => { window.picks = 0; const f = async () => { window.picks++; return (await navigator.storage.getDirectory()).getFileHandle("essai.plan3d", { create: true }); }; window.showSaveFilePicker = f; window.showOpenFilePicker = async () => [await f()]; });
  const size = () => p2.evaluate(async () => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle("essai.plan3d")).getFile(); return `${f.size}/${f.lastModified}`; });
  await p2.locator(".tag3d").nth(3).waitFor(); await stub();
  await p2.keyboard.press("Control+s"); await p2.getByText("Enregistré : essai.plan3d").waitFor(); const s1 = await size(); assert.equal(await picks(), 1);
  await p2.reload(); await p2.locator(".tag3d").nth(3).waitFor(); await stub(); await p2.getByRole("button", { name: "Masquer R+1" }).click(); await p2.locator(".unsaved").waitFor();
  await p2.getByRole("button", { name: "Enregistrer" }).click(); await p2.locator(".unsaved").waitFor({ state: "hidden" }); assert.equal(await picks(), 0); assert.notEqual(await size(), s1);
  await p2.locator(".project").click(); await p2.locator("dialog").getByRole("button", { name: "Nouveau", exact: true }).click(); await p2.getByText("Empile tes plans.").waitFor(); await p2.keyboard.press("Control+o");
  await p2.getByRole("button", { name: "Afficher R+1" }).waitFor(); ok("Ctrl+S réécrit le même fichier, même après rechargement ; Ctrl+O le rouvre");

  // XREF : un plan arrive sans ses références, on les donne, elles suivent dans le fichier projet
  const X = "tests/fixtures/xref/", segments = async (n) => { const id = (await lvl(n)).id; return page.evaluate((id) => new Promise((res) => { const r = indexedDB.open("visionneuse-plan-3d"); r.onsuccess = () => { const q = r.result.transaction("geometry").objectStore("geometry").get(id); q.onsuccess = () => res(q.result && q.result.lines.length / 4); }; }), id); };
  const nouveau = async () => { await page.locator(".project").click(); await page.locator("dialog").getByRole("button", { name: "Nouveau", exact: true }).click(); await page.getByText("Empile tes plans.").waitFor(); };
  await nouveau(); await choose(() => page.getByRole("button", { name: "Importer des plans" }).click(), [X + "hote.dxf", X + "vide.dxf"]);
  await page.getByText("Manquantes (2)").waitFor(); await shot("15-xref"); assert.equal(await segments("hote"), 1); assert.match((await lvl("vide")).error, /XREF/);
  await choose(() => page.getByRole("button", { name: "Choisir le dossier" }).click(), "public"); await page.getByText("ne contient aucun fichier DWG ou DXF").waitFor();
  await choose(() => page.getByRole("button", { name: "Choisir le dossier" }).click(), X.slice(0, -1));
  await page.getByText("Rattachées (2)").waitFor(); await shot("16-xref-ok"); // Fond et Trame ; Note (superposée, imbriquée) et les autres fichiers du dossier sont laissés
  assert.equal(await segments("hote"), 4); assert.equal(await segments("vide"), 1); assert.equal((await lvl("vide")).error, null); ok("XREF retrouvées dans un dossier, imbriquées comprises, partagées entre étages");
  await page.locator("dialog").getByRole("button", { name: "Fermer" }).click();
  const [xd] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Enregistrer" }).click()]), xf = await xd.path();
  await page.locator(".project").click(); await page.locator("dialog").getByRole("button", { name: "Nouveau", exact: true }).click(); await page.getByText("Empile tes plans.").waitFor();
  await page.evaluate(() => new Promise((res) => { const r = indexedDB.open("visionneuse-plan-3d"); r.onsuccess = () => { const t = r.result.transaction(["projects", "files", "geometry"], "readwrite"); for (const n of ["files", "geometry", "projects"]) t.objectStore(n).clear(); t.oncomplete = res; }; })); // autre ordinateur
  await choose(() => page.getByRole("button", { name: "Ouvrir un projet" }).click(), [{ name: "x.plan3d", mimeType: "application/zip", buffer: readFileSync(xf) }]);
  await page.getByText("2 plans prêts.").waitFor(); assert.equal(await segments("hote"), 4); assert.equal(await segments("vide"), 1); ok("les XREF voyagent dans le fichier projet");
  await nouveau(); await choose(() => page.getByRole("button", { name: "Importer des plans" }).click(), [X + "hote.dxf", X + "Fond.dxf", X + "Trame.dxf"]);
  await page.getByText("2 fichiers sont des XREF").waitFor(); await shot("17-xref-tri"); await page.getByRole("button", { name: "XREF seulement" }).click(); await page.getByText("Un plan prêt.").waitFor(); assert.equal(await segments("hote"), 4);
  await page.locator(".level .main").click(); await page.getByRole("button", { name: "XREF", exact: true }).click(); await page.getByRole("button", { name: "Retirer Fond.dxf" }).click(); await page.getByText("Manquante (1)").waitFor(); assert.equal(await segments("hote"), 1);
  await choose(() => page.getByRole("button", { name: "Choisir le fichier de Fond.dxf" }).click(), [{ name: "fond_indB.dxf", mimeType: "", buffer: readFileSync(X + "Fond.dxf") }]);
  await page.getByText("Rattachées (2)").waitFor(); assert.equal(await segments("hote"), 4); 
  // Nom différent dans le dossier : le plus proche est proposé, puis ses propres XREF suivent
  await page.getByRole("button", { name: "Retirer Fond.dxf" }).click(); await page.getByText("Manquante (1)").waitFor();
  const alt2 = mkdtempSync(tmpdir() + "/xref-"); copyFileSync(X + "Fond.dxf", alt2 + "/Fond_B.dxf"); copyFileSync(X + "Note.dxf", alt2 + "/Note.dxf");
  await choose(() => page.getByRole("button", { name: "Choisir le dossier" }).click(), alt2); await page.getByText("aucun ne porte le nom").waitFor(); await shot("18-xref-proche");
  await page.getByRole("button", { name: "Utiliser Fond_B.dxf" }).click(); await page.getByText("Rattachées (2)").waitFor(); assert.equal(await segments("hote"), 4); rmSync(alt2, { recursive: true });
  await page.getByRole("button", { name: "En faire un étage" }).first().click(); await page.getByText("Rattachée (1)").waitFor(); await page.locator("dialog").getByRole("button", { name: "Fermer" }).click(); await page.getByText("2 plans prêts.").waitFor();
  ok("import groupé trié, XREF retirée, renommée, transformée en étage");
  assert.deepEqual(problems, []); ok("aucune erreur dans la console");
} catch (e) { await shot("echec"); console.error("✗", e.message, problems); process.exitCode = 1; }
finally { await browser.close(); await server.close(); }
