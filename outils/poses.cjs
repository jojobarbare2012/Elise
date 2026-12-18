// Planche des poses du héros : chaque figure ou réception est figée à un instant donné,
// en mode photo, pour vérifier les animations sans jouer.
// Usage : node outils/poses.cjs <dossier>   (après npm run build et vite preview --port 4173)

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// nom : [état du joueur, champs de l'avatar à imposer, lacet de la caméra]
const SCENES = {
  repos: ['sol', {}, Math.PI - 0.6],
  genou: ['sol', { reception: 'genou', receptionT: 0.2 }, Math.PI - 0.7],
  roulade: ['sol', { reception: 'roulade', receptionT: 0.17 }, Math.PI / 2],
  salto: ['air', { figure: 'salto', figureT: 0.25 }, Math.PI / 2],
  vrille: ['air', { figure: 'vrille', figureT: 0.2, sensFigure: 1 }, Math.PI - 0.5],
  toupie: ['air', { figure: 'toupie', figureT: 0.18, sensFigure: 1 }, Math.PI - 0.5],
  ouverture: ['air', { figure: 'salto', figureT: 0.58 }, Math.PI - 0.5],
  perche: ['perche', {}, Math.PI - 0.6],
};

(async () => {
  const dossier = process.argv[2] || 'captures/poses';
  const base = process.env.ADRESSE || 'http://localhost:4173/';
  fs.mkdirSync(dossier, { recursive: true });
  const navigateur = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await navigateur.newPage({ viewport: { width: 640, height: 640 } });
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(`${base}?photo=heros`);
  await page.waitForFunction(() => window.__jeu && window.__jeu.avatar && !window.__jeu.avatar.enChargement, null, { timeout: 120000 });
  for (const [nom, [etat, champs, lacet]] of Object.entries(SCENES)) {
    await page.evaluate(
      ([etat, champs, lacet]) => {
        const { joueur, avatar, cam } = window.__jeu;
        clearInterval(window.__figer);
        joueur.vitesse.set(0, 0, 0);
        cam.lacet = lacet;
        cam.tangage = 0.12;
        cam.distanceForcee = 3.6;
        // Réimposé à chaque instant : le temps de la figure ne doit pas avancer.
        window.__figer = setInterval(() => {
          joueur.etat = etat;
          joueur.plonge = false;
          Object.assign(avatar, champs);
        }, 5);
      },
      [etat, champs, lacet],
    );
    await page.waitForTimeout(1800);
    const fichier = path.join(dossier, `${nom}.png`);
    await page.screenshot({ path: fichier });
    console.log(fichier);
  }
  if (erreurs.length) console.log('Erreurs :\n' + erreurs.join('\n'));
  await navigateur.close();
})();
