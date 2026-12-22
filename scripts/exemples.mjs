// Génère des plans d'exemple fictifs dans exemples/. Chaque étage a volontairement une origine différente :
// seul le recalage par point de référence (angle bas-gauche du noyau d'escalier) les remet d'aplomb.
import fs from "node:fs";

function plan(ox, oy, title, draw) {
  const out = [];
  const line = (x1, y1, x2, y2) => out.push(0, "LINE", 8, "MURS", 10, x1 + ox, 20, y1 + oy, 11, x2 + ox, 21, y2 + oy);
  const rect = (x, y, w, h) => { line(x, y, x + w, y); line(x + w, y, x + w, y + h); line(x + w, y + h, x, y + h); line(x, y + h, x, y); };
  const room = (x, y, w, h, t = 200) => { rect(x, y, w, h); rect(x + t, y + t, w - 2 * t, h - 2 * t); };
  const text = (x, y, s, h = 350) => out.push(0, "TEXT", 8, "TEXTES", 10, x + ox, 20, y + oy, 40, h, 1, s);
  const door = (x, y, r, a = 0) => { out.push(0, "ARC", 8, "PORTES", 10, x + ox, 20, y + oy, 40, r, 50, a, 51, a + 90); const t = (a * Math.PI) / 180; line(x, y, x + r * Math.cos(t), y + r * Math.sin(t)); };
  const col = (x, y) => out.push(0, "CIRCLE", 8, "POTEAUX", 10, x + ox, 20, y + oy, 40, 200);
  // Noyau d'escalier : identique à tous les étages, coin bas-gauche en (12000, 6000)
  room(12000, 6000, 3000, 6000);
  for (let i = 0; i < 14; i++) line(12200, 7000 + i * 300, 14800, 7000 + i * 300);
  line(13500, 7000, 13500, 10900);
  for (let x = 0; x <= 30000; x += 5000) out.push(0, "LINE", 8, "TRAME", 10, x + ox, 20, oy, 11, x + ox, 21, 18000 + oy);
  draw({ line, rect, room, text, door, col });
  text(0, -1500, title, 600);
  return [0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1009", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "LAYER", 70, 5,
    // Couleur négative = calque éteint dans le fichier
    ...[["MURS", 7], ["PORTES", 3], ["POTEAUX", 1], ["TEXTES", 2], ["TRAME", -5]].flatMap(([n, c]) => [0, "LAYER", 2, n, 70, 0, 62, c, 6, "CONTINUOUS"]), 0, "ENDTAB",
    0, "ENDSEC", 0, "SECTION", 2, "ENTITIES", ...out, 0, "ENDSEC", 0, "EOF", ""].join("\n");
}

const grid = (d) => { for (let x = 4000; x < 28000; x += 6000) for (const y of [4000, 14000]) d.col(x, y); };
const plans = {
  "Sous-sol.dxf": plan(0, 0, "SOUS-SOL", (d) => {
    d.room(0, 0, 30000, 18000, 300); grid(d);
    for (let x = 1500; x < 27000; x += 2500) { d.line(x, 300, x, 5000); d.line(x, 13000, x, 17700); }
    d.text(18000, 9000, "PARKING", 700);
  }),
  "RDC.dxf": plan(250000, 80000, "REZ-DE-CHAUSSEE", (d) => {
    d.room(0, 0, 30000, 18000, 300); grid(d);
    d.room(0, 0, 9000, 7000); d.text(2500, 3500, "ACCUEIL"); d.door(9000, 2000, 900, 90);
    d.room(18000, 6000, 12000, 12000); d.text(21500, 12000, "SALLE POLYVALENTE"); d.door(18000, 8000, 1400, 90);
    d.text(3000, 12500, "HALL", 600);
  }),
  "R+1.dxf": plan(-40000, 1200000, "NIVEAU 1", (d) => {
    d.room(0, 0, 30000, 18000, 300); grid(d);
    for (let i = 0; i < 5; i++) { d.room(i * 6000, 13000, 6000, 5000); d.text(i * 6000 + 1500, 15400, `BUREAU ${i + 1}`); d.door(i * 6000 + 700, 13000, 900, 270); }
    d.room(18000, 0, 12000, 8000); d.text(21500, 4000, "REUNION");
  }),
  "R+2.dxf": plan(5000, -30000, "NIVEAU 2", (d) => {
    d.room(6000, 0, 18000, 18000, 300);
    d.room(6000, 12500, 18000, 5500); d.text(12000, 15000, "REGIE AV"); d.door(9000, 12500, 900, 270);
    d.text(16500, 5000, "TERRASSE", 500); for (let x = 7000; x < 23000; x += 1000) d.line(x, 300, x, 3000);
  }),
};
fs.mkdirSync("exemples", { recursive: true });
for (const [n, s] of Object.entries(plans)) fs.writeFileSync(`exemples/${n}`, s);
