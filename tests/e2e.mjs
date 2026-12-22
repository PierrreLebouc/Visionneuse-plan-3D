// Déroule les critères d'acceptation du cahier des charges dans un vrai navigateur.
// Usage : npm run build && npm run e2e   (Playwright doit être installé ; CAPTURES=dossier pour garder les images)
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { preview } from "vite";

const { chromium } = createRequire(import.meta.url)("playwright");
const server = await preview({ preview: { port: 4179 } });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2, acceptDownloads: true });
const page = await ctx.newPage();
const problems = []; page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
const shot = (n) => process.env.CAPTURES && page.screenshot({ path: `${process.env.CAPTURES}/${n}.png` });
const ok = (m) => console.log("✓", m);
const choose = async (click, files) => { const [c] = await Promise.all([page.waitForEvent("filechooser"), click()]); await c.setFiles(files); };
const project = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open("visionneuse-plan-3d"); r.onsuccess = () => { const q = r.result.transaction("projects").objectStore("projects").getAll(); q.onsuccess = () => res(q.result.sort((a, b) => b.updatedAt - a.updatedAt)[0]); }; }));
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
  await choose(() => page.getByRole("button", { name: "Importer", exact: true }).click(), [{ name: "Sous-sol.dxf", mimeType: "application/octet-stream", buffer: readFileSync("exemples/Sous-sol.dxf") }, { name: "casse.dwg", mimeType: "application/octet-stream", buffer: Buffer.from("pas un plan") }]);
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
  await page.locator(".project").click(); await shot("7-projets"); await page.locator("dialog").getByRole("button", { name: "Nouveau projet" }).click(); await page.getByText("Empile tes plans.").waitFor();
  await page.locator(".project").click(); await choose(() => page.getByRole("button", { name: "Ouvrir un fichier" }).click(), [{ name: "a.plan3d", mimeType: "application/zip", buffer: readFileSync(file) }]);
  await page.locator(".tag3d").nth(3).waitFor(); assert.equal(await page.locator(".dot.err").count(), 1); ok("export puis réouverture du fichier projet");

  await page.locator(".level .main", { hasText: "R+2" }).click();
  await choose(() => page.getByRole("button", { name: "Remplacer" }).click(), "exemples/RDC.dxf"); await page.getByText("Le repère semble avoir changé").waitFor(); await shot("8-revision");
  await page.getByRole("button", { name: "Annuler" }).click(); assert.equal((await lvl("R+2")).sourceFile, "R+2.dxf"); ok("révision incompatible signalée");

  await choose(() => page.getByRole("button", { name: "Importer", exact: true }).click(), "tests/fixtures/example_2018.dwg");
  await page.getByRole("button", { name: /en attente \(1\)/ }).waitFor(); ok("DWG 2018 natif lu dans le navigateur");

  await page.getByRole("button", { name: "Couleurs" }).click(); assert.equal((await project()).dwgColors, true); await page.waitForTimeout(300); await shot("12-couleurs");
  await page.locator(".tools").getByRole("button", { name: "Calques" }).click();
  const layer = (n) => page.locator(`[data-layer="${n}"]`), pixels = () => page.screenshot({ clip: { x: 340, y: 90, width: 680, height: 600 } }) /* hors panneaux et messages */;
  assert.equal(await layer("TRAME").getAttribute("aria-pressed"), "false"); const a0 = await pixels();
  await layer("TRAME").click(); await layer("TEXTES").click(); await page.waitForTimeout(300); const a1 = await pixels(); assert.ok(!a0.equals(a1));
  assert.deepEqual((await lvl("RDC")).layerOverrides, { TRAME: true, TEXTES: false }); await shot("13-calques");
  await page.getByLabel("Étages concernés").selectOption({ label: "RDC" }); await layer("TEXTES").click(); await page.getByLabel("Étages concernés").selectOption({ label: "Tous les étages" });
  assert.equal(await layer("TEXTES").getAttribute("aria-pressed"), "mixed"); assert.equal((await lvl("R+2")).layerOverrides.TEXTES, false);
  await page.getByLabel("Respecter les calques").uncheck(); await page.getByText("Tous les calques sont affichés").waitFor(); await page.getByLabel("Respecter les calques").check();
  await page.getByRole("button", { name: "Comme le DWG" }).click(); assert.deepEqual((await lvl("RDC")).layerOverrides, {}); await page.waitForTimeout(300); assert.ok(a0.equals(await pixels()));
  await page.getByRole("button", { name: "Fermer les calques" }).click(); ok("calques : état du DWG, choix global ou par étage, option désactivable, retour à l'origine");
  await page.waitForTimeout(1500); await page.getByRole("button", { name: "Face" }).click(); await page.waitForTimeout(300); await shot("9-face");
  await page.getByRole("button", { name: "3D", exact: true }).click(); await page.getByLabel("Écartement visuel").fill("2.5"); await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.getByLabel("Changer de thème").click(); await page.waitForTimeout(300); await shot("10-clair");
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await shot("11-mobile");
  assert.deepEqual(problems, []); ok("aucune erreur dans la console");
} catch (e) { await shot("echec"); console.error("✗", e.message, problems); process.exitCode = 1; }
finally { await browser.close(); await server.close(); }
