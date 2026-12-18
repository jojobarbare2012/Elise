// Captures d'écran automatiques du jeu (Chromium sans écran, rendu logiciel).
// Usage : node outils/capture.cjs <url> <dossier> [secondes...]
// Exemple : node outils/capture.cjs "http://localhost:4173/?demo&qualite=basse" captures 2 6 10

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const url = process.argv[2] || 'http://localhost:4173/?demo';
  const dossier = process.argv[3] || 'captures';
  const instants = process.argv.slice(4).map(Number);
  if (instants.length === 0) instants.push(3);
  fs.mkdirSync(dossier, { recursive: true });

  const navigateur = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  // ECHELLE=2 : capture en haute définition (pour les images montrées aux gens).
  const echelle = Number(process.env.ECHELLE || 1);
  const page = await navigateur.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: echelle });
  const erreurs = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') erreurs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => erreurs.push(`[exception] ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => !!window.__jeu, null, { timeout: 60000 });

  const debut = Date.now();
  for (const s of instants) {
    // Attendre le temps de jeu demandé (le rendu logiciel est lent : on suit l'horloge du jeu).
    await page.waitForFunction((t) => window.__jeu && performance.now() / 1000 >= t, s, { timeout: 600000 });
    const etat = await page.evaluate(() => {
      const j = window.__jeu.joueur;
      if (!j) return null;
      return { etat: j.etat, pos: j.position.toArray().map((x) => +x.toFixed(1)), kmh: +(j.vitesse.length() * 3.6).toFixed(0) };
    });
    const fichier = path.join(dossier, `capture-${String(s).padStart(3, '0')}s.png`);
    await page.screenshot({ path: fichier });
    console.log(fichier, JSON.stringify(etat), `(${((Date.now() - debut) / 1000).toFixed(0)} s réelles)`);
  }
  if (erreurs.length) console.log('Messages console :\n' + erreurs.slice(0, 20).join('\n'));
  await navigateur.close();
})();
