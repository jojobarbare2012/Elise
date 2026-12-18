// Test de bout en bout avec une manette simulée (API Gamepad remplacée).
// Usage : node outils/test-manette.cjs [url] [dossier-captures]

const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const url = process.argv[2] || 'http://localhost:4173/?qualite=basse';
  const dossier = process.argv[3] || 'captures';
  fs.mkdirSync(dossier, { recursive: true });
  const navigateur = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await navigateur.newPage({ viewport: { width: 1280, height: 720 } });
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));

  // Manette « standard » pilotée depuis le test.
  await page.addInitScript(() => {
    const boutons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const manette = { id: 'Manette de test (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: boutons, timestamp: 0 };
    window.__manette = {
      appuyer(i, v = 1) {
        boutons[i].pressed = v > 0.5;
        boutons[i].value = v;
      },
      axes(a) {
        manette.axes = a;
      },
    };
    navigator.getGamepads = () => [manette, null, null, null];
  });

  await page.goto(url);
  await page.waitForFunction(() => !!window.__jeu, null, { timeout: 60000 });
  const etats = new Set();
  const evenements = [];
  await page.exposeFunction('__noter', (e) => evenements.push(e));
  const tic = async (ms) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      etats.add(await page.evaluate(() => window.__jeu.joueur.etat));
      await page.waitForTimeout(60);
    }
  };
  const appui = async (i, ms = 150) => {
    await page.evaluate((i) => window.__manette.appuyer(i, 1), i);
    await tic(ms);
    await page.evaluate((i) => window.__manette.appuyer(i, 0), i);
  };

  // Démarrer (A), puis gâchette droite + stick avant.
  await page.waitForTimeout(1500);
  await appui(0);
  const titreParti = await page.evaluate(() => !document.querySelector('.ecran-titre'));
  await page.evaluate(() => {
    window.__manette.axes([0, -1, 0, 0]);
    window.__manette.appuyer(7, 1);
  });
  await tic(2500);
  for (let k = 0; k < 4; k++) {
    await appui(0, 120); // sauts / lâchers
    await tic(1200);
  }
  await page.screenshot({ path: `${dossier}/manette-balancement.png` });
  await appui(2, 120); // propulsion
  await tic(800);
  await page.evaluate(() => window.__manette.appuyer(7, 0));
  // Planeur (Y) : il ne s'ouvre qu'en l'air. Selon le rythme du rendu, le héros peut être
  // sur un mur ou au sol à cet instant : on saute d'abord, et on réessaie quelques fois.
  for (let k = 0; k < 6 && !etats.has('planeur'); k++) {
    const e = await page.evaluate(() => window.__jeu.joueur.etat);
    if (e !== 'air') {
      await appui(0, 120);
      await tic(250);
    }
    await appui(3, 120);
    await tic(700);
  }
  await tic(800);
  await page.screenshot({ path: `${dossier}/manette-planeur.png` });
  await appui(3, 120);
  await appui(6, 200); // gâchette gauche : perche (si une cible est visée)
  await tic(2500);

  // Croix droite : tenue suivante.
  const tenueAvant = await page.evaluate(() => window.__jeu.avatar.numeroTenue);
  await appui(15, 150);
  const tenueApres = await page.evaluate(() => window.__jeu.avatar.numeroTenue);
  const tenueOk = typeof tenueApres === "number" && tenueApres !== tenueAvant;

  const hud = await page.evaluate(() => document.querySelector('.manette')?.textContent);
  const aide = await page.evaluate(() => document.querySelector('.aide b')?.textContent);
  console.log('Écran titre quitté :', titreParti);
  console.log('États traversés :', [...etats].join(', '));
  console.log('Indication HUD :', hud, '· aide :', aide);
  console.log('Tenue (croix droite) :', tenueAvant, '→', tenueApres);
  console.log('Erreurs :', erreurs.length ? erreurs.join('\n') : 'aucune');
  await navigateur.close();
  const ok = titreParti && etats.has('balancement') && etats.has('planeur') && tenueOk && erreurs.length === 0;
  console.log(ok ? 'TEST MANETTE OK' : 'TEST MANETTE EN ÉCHEC');
  process.exit(ok ? 0 : 1);
})();
