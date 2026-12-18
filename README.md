# Port-Lumière

Jeu de super-héros en monde ouvert, dans le navigateur, au rendu de bande dessinée
animée. Premier jalon : **le balancement** (déplacements). Combats et effets sonores
viendront ensuite.

Projet séparé d'Élise : il vit seul sur la branche `claude/jeu-toile`.

## Jouer en local

Il faut Node.js 20 ou plus récent.

```bash
git clone -b claude/jeu-toile --single-branch https://github.com/jojobarbare2012/Elise.git port-lumiere
```

```bash
cd port-lumiere
```

```bash
npm install
```

```bash
npm run dev
```

Ouvrir ensuite l'adresse affichée (http://localhost:5173) dans Chrome ou Edge,
brancher la manette et appuyer sur un bouton pour qu'elle soit détectée.

Paramètres d'adresse utiles : `?qualite=basse` (machine modeste), `?debug`
(état du héros), `?demo` (le héros se balance tout seul), `?tenue=neon-gris`,
`neon-moutarde`, `neon-violet`, `neon`, `coursier` ou `phare` (costume de départ), `?vitrine` (les trois tenues côte à côte,
voir `src/interface/vitrine.ts` pour les options de pose et d'angle).

## Commandes

| Manette (Xbox / PlayStation) | Clavier et souris | Action |
| --- | --- | --- |
| RT / R2 maintenu | Clic gauche ou Maj | Se balancer (en l'air) · sprint (au sol) · courir sur les murs |
| A / ✕ | Espace | Sauter · lâcher le fil avec élan (au bon moment : « PARFAIT ») |
| X / □ | E | Propulsion avant |
| LT / L2 | Clic droit ou R | Filer vers le point de perche visé, A / ✕ à l'arrivée pour bondir |
| B / ○ maintenu | C | Plongeon |
| Y / △ | F | Ailes de planeur |
| Stick droit | Souris | Caméra (R3 / V pour recentrer) |
| Vue / Share | H | Afficher ou masquer les commandes |
| Croix haut | T | Revenir au point de départ |
| Croix gauche / droite | 1 à 6 | Changer de tenue (Néon à capuche en trois couleurs, puis Néon, Coursier, Phare) |

Astuce : garder RT enfoncé et taper A quand on remonte en fin d'arc. Le fil suivant
part tout seul dès qu'on redescend.

## Outils

- `npm run sim` : simulation du balancement hors navigateur (vitesses, hauteurs, ratés).
- `npm test` : tests des mécaniques (murs, perche, planeur, plongeon, propulsion, chaîne de balancements).
- `node outils/capture.cjs "http://localhost:4173/?demo" captures 3 6` : captures automatiques
  (après `npm run build` et `npx vite preview --port 4173`).
- `node outils/test-manette.cjs` : test de bout en bout avec une manette simulée.
- `ECHELLE=2 node outils/capture.cjs ...` : captures en haute définition.

Tous les réglages de sensations sont dans `src/config.ts`.
