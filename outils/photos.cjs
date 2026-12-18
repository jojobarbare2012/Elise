// Photos du jeu depuis des points de vue fixes (mode ?photo), pour comparer le rendu
// avant et après une retouche.
// Usage : node outils/photos.cjs <dossier> [noms...]   (après npm run build et vite preview --port 4173)
//   ECHELLE=2 pour des images en haute définition.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const TOUS = ['toit', 'heros', 'rue', 'boutiques', 'carrefour', 'aerien', 'tours'];

(async () => {
  const dossier = process.argv[2] || 'captures/photos';
  const noms = process.argv.slice(3).length ? process.argv.slice(3) : TOUS;
  const base = process.env.ADRESSE || 'http://localhost:4173/';
  fs.mkdirSync(dossier, { recursive: true });
  const navigateur = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await navigateur.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: Number(process.env.ECHELLE || 1) });
  const erreurs = [];
  page.on('console', (m) => m.type() === 'error' && erreurs.push(m.text()));
  page.on('pageerror', (e) => erreurs.push(e.message));
  for (const nom of noms) {
    await page.goto(`${base}?photo=${nom}${process.env.EXTRA || ''}`);
    await page.waitForFunction(() => window.__jeu && window.__jeu.avatar && !window.__jeu.avatar.enChargement, null, { timeout: 120000 });
    // Quelques images pour que la caméra et les poses se posent.
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForFunction((t) => performance.now() > t + 2500, t0, { timeout: 120000 });
    const fichier = path.join(dossier, `${nom}.png`);
    await page.screenshot({ path: fichier });
    console.log(fichier);
  }
  if (erreurs.length) console.log('Erreurs :\n' + erreurs.slice(0, 10).join('\n'));
  await navigateur.close();
})();
