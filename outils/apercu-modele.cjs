// Aperçu d'un modèle GLB sous quatre angles, assemblé en une planche PNG.
// Usage (depuis la racine du projet, avec `python3 -m http.server 4190` lancé à la racine) :
//   node outils/apercu-modele.cjs /captures/modele/heros.glb captures/modele/apercu.png [fil]
const { chromium } = require('playwright');

(async () => {
  const modele = process.argv[2];
  const sortie = process.argv[3] || 'captures/apercu-modele.png';
  const fil = process.argv[4] === 'fil' ? '&fil' : '';
  const navigateur = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await navigateur.newPage({ viewport: { width: 1600, height: 600 } });
  page.on('pageerror', (e) => console.log('[exception]', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('[erreur]', m.text()));
  const angles = [0, Math.PI / 4, Math.PI / 2, Math.PI];
  // Une page par angle, chacune dans un quart de la largeur.
  const html = angles
    .map((a) => `<iframe src="http://localhost:4190/outils/apercu-modele.html?modele=${encodeURIComponent(modele)}&angle=${a}${fil}" style="width:400px;height:600px;border:0"></iframe>`)
    .join('');
  await page.setContent(`<body style="margin:0;display:flex;background:#000">${html}</body>`);
  for (const f of page.frames().slice(1)) await f.waitForFunction(() => window.__pret === true, null, { timeout: 120000 });
  const infos = await page.frames()[1].evaluate(() => window.__infos);
  console.log('Taille (x, y, z) :', infos.taille.map((v) => v.toFixed(3)).join(' × '));
  await page.screenshot({ path: sortie });
  console.log('Planche :', sortie);
  await navigateur.close();
})();
