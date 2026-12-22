# Visionneuse plan 3D

Empile des plans d'étage **DWG** ou **DXF** dans l'espace, à plat, chacun à son altitude. Pas de maquette BIM, pas de murs extrudés : les plans restent des feuilles 2D autour desquelles on tourne.

Tout se passe dans le navigateur : ni AutoCAD, ni convertisseur, ni serveur. Les plans ne quittent pas l'ordinateur..

## Lancer

Il faut [Node.js](https://nodejs.org) 20 ou plus récent.

```bash
npm install
```

```bash
npm run dev
```

**Voir un exemple**, sur l'accueil, ouvre un bâtiment fictif dont il reste un étage à placer. Ses plans sont dans `exemples/`. Leurs origines sont différentes : le point commun est l'angle bas-gauche de la cage d'escalier.

| Commande | Rôle |
| --- | --- |
| `npm run build` | Version à déployer dans `dist/` (hébergement statique, n'importe quelle adresse) |
| `npm run build:demo` | Page de démonstration dans `dist-demo/`, exemple ouvert d'office |
| `npm test` | Tests : géométrie, unités, statuts, file d'attente, sauvegarde, lecture DWG/DXF |
| `npm run e2e` | Critères d'acceptation dans un vrai navigateur (après `build` ; nécessite Playwright) |
| `npm run exemples` | Régénère les plans d'exemple |

## Utiliser

1. **Importer** un ou plusieurs plans, ou les déposer dans la fenêtre. Ils arrivent « À configurer ».
2. **Créer l'espace 3D** : pour chaque étage, cliquer le même point physique, puis saisir l'altitude.
3. Naviguer : glisser pour tourner, clic droit pour déplacer, molette pour zoomer.
4. À l'ouverture : filaire, sans textes, couleurs du DWG, étages à 100 % d'opacité. La barre du bas change **Plateaux / Filaire**, **Textes** et **Couleurs**.
5. **Calques** ouvre la liste des calques, pour tous les étages ou un seul : afficher, masquer, revenir à l'état par défaut.
   Les **filtres** masquent les calques dont le nom contient un mot, sans tenir compte de la casse ni des accents : TXT, Légende, Cartouche et Axe au départ. Un clic suspend un filtre, × le retire, le champ en ajoute. Ils valent pour tout le projet et partent dans le fichier `.plan3d`. Un calque réaffiché à la main l'emporte sur les filtres.
6. Ajouter des plans plus tard : **Configurer les étages en attente** ne présente que ceux-là.

### XREF

Un DWG ne contient que le nom et le chemin de ses références externes, et un navigateur ne peut pas ouvrir seul les fichiers voisins. Après un import, l'application liste donc les XREF manquantes :

- **Choisir le dossier** : les fichiers utiles y sont retrouvés par leur nom, sous-dossiers et XREF imbriquées compris. Si un nom diffère (autre indice), le plus proche est proposé ;
- **Choisir les fichiers**, ou **Choisir…** sur une ligne quand le fichier a changé de nom ;
- ou importer plans et XREF ensemble : l'application les reconnaît et demande s'il faut aussi empiler les XREF.

Une XREF est rangée une fois pour tout le projet et part dans le fichier `.plan3d`. Ses calques s'appellent `fichier|calque`, comme dans AutoCAD. Une XREF « superposée » (overlay) n'apparaît que dans le plan qui l'insère directement.

### Fichiers

Le navigateur garde le travail en continu, mais vider ses données l'efface. **Enregistrer** (Ctrl+S) crée un fichier `.plan3d` : un zip avec `projet.json` et les plans d'origine. Il se rouvre avec **Ouvrir** (Ctrl+O) ou en le déposant dans la fenêtre, sur n'importe quel ordinateur.

- Chrome et Edge réécrivent le même fichier à chaque enregistrement ; Firefox et Safari téléchargent un nouveau fichier.
- Un point orange à côté du nom signale des modifications absentes du fichier.
- Si le projet ouvert existe déjà dans le navigateur dans une autre version, l'application demande s'il faut le remplacer ou ouvrir une copie.

## Hypothèses retenues

| Question du cahier des charges | Choix de la V1 |
| --- | --- |
| Web ou bureau | Application web locale |
| DWG ou DXF | Les deux, directement |
| Plans par niveau | Un plan = un étage ; deux plans peuvent partager une altitude (ailes) |
| Orientations différentes | Rotation manuelle dans « Orientation » ; recalage par second point à venir |
| Textes, cotes, hachures | Textes et cotes affichés ; hachures non |
| Affichage initial | Filaire en couleurs, sans textes, habillage filtré |
| Stockage | Plans copiés dans le projet, jamais modifiés |
| XREF | Chargées si leurs fichiers sont fournis (voir « XREF »). Découpe XCLIP ignorée |

L'altitude saisie est la hauteur d'affichage de la feuille. Le curseur « Écart » ne change que l'affichage.

## Limites

- Non affichés, mais signalés : hachures, images, solides 3D, repères multiples, objets métier (proxy).
- **Calques** : l'état du DWG (éteint, gelé) est respecté tant que « Respecter les calques » est actif. Un calque gelé, ou masqué dans l'application, masque aussi les blocs insérés dessus. Les gels propres à une fenêtre de présentation sont ignorés.
- **Couleurs** reprend celles du dessin (objet, calque, bloc, couleurs vraies). La couleur 7, le noir et le blanc purs suivent le thème. Types et épaisseurs de ligne ne sont pas repris.
- Un trait oublié très loin du plan est exclu de la taille du plateau.
- 4 millions de segments au maximum par plan.

## Code

```
src/core   modèle, placement, statuts, sauvegarde (sans interface)
src/cad    lecture DWG/DXF dans un worker, aplatissement en segments
src/view   scène 3D et sélection du point en 2D (Three.js)
src/ui     panneau des étages, assistant, dialogues
```

`toScene` (`src/core/geometry.ts`) est l'unique formule de placement. Le statut d'un étage est toujours déduit de ses données (`statusOf`).

## Licence

GPL-3.0, imposée par LibreDWG, qui lit les DWG : toute version distribuée doit rester sous GPL avec son code source.

- [LibreDWG](https://www.gnu.org/software/libredwg/) via [libredwg-web](https://github.com/mlightcad/libredwg-web), GPL-3.0. Les DWG de `tests/fixtures/` viennent de sa suite de tests.
- [Three.js](https://threejs.org), dxf-parser, fflate : MIT. idb : ISC. Geist : OFL.
- Police de tracé : The Hershey Fonts were originally created by Dr. A. V. Hershey while working at the U. S. National Bureau of Standards. The format of the Font data in this distribution was originally created by James Hurt, Cognition, Inc., 900 Technology Park Drive, Billerica, MA 01821.
