// Tournage de l'animation image par image (?film : pas fixe de 1/30 s, images avancées
// à la demande), avec un pilote injecté. Sert à juger les mouvements du héros.
// Usage : node outils/film.cjs <dossier> [scène] [images] [pas]
//   scènes : balancement, course, sprint, chute, mur, repos, planeur, plongeon. Après npm run build et
//   vite preview --port 4173. Chaque image est enregistrée sous <dossier>/<scène>-NN.png.
//   PROCHE=2.5 rapproche la caméra (en mètres) pour juger les poses de près ;
//   PROFIL=4 filme de profil, à 4 m sur le côté de la trajectoire.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// adresse, attente avant de filmer (images à 30 i/s), pilote (exécuté dans la page).
const SCENES = {
  balancement: ['?film&demo', 75, null],
  course: ['?film&photo=rue', 20, 'course'],
  sprint: ['?film&photo=rue', 30, 'sprint'],
  chute: ['?film&photo=aerien', 40, 'chute'],
  mur: ['?film&photo=rue', 10, 'mur'],
  repos: ['?film&photo=heros', 10, null],
  planeur: ['?film&photo=aerien', 20, 'planeur'],
  plongeon: ['?film&photo=aerien', 20, 'plongeon'],
};

(async () => {
  const dossier = process.argv[2] || 'captures/film';
  const scene = process.argv[3] || 'balancement';
  const nb = Number(process.argv[4] || 16);
  const pas = Number(process.argv[5] || 2);
  const base = process.env.ADRESSE || 'http://localhost:4173/';
  const [adresse, attente, pilote] = SCENES[scene];
  fs.mkdirSync(dossier, { recursive: true });
  const navigateur = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await navigateur.newPage({ viewport: { width: Number(process.env.LARGEUR || 640), height: Number(process.env.HAUTEUR || 480) } });
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(base + adresse);
  await page.waitForFunction(() => window.__jeu && window.__jeu.avatar && !window.__jeu.avatar.enChargement, null, { timeout: 120000 });
  await page.evaluate(([pilote, proche, profil]) => {
    const { joueur, cam } = window.__jeu;
    cam.distanceForcee = proche ? Number(proche) : null;
    if (pilote === 'course' || pilote === 'sprint') {
      window.__pilote = (c) => {
        c.direction.set(0, 0, -1);
        c.stickY = 1;
        // Sprint : gâchette tenue au sol seulement (en l'air, elle lancerait un fil).
        c.balancer = pilote === 'sprint' && joueur.etat === 'sol';
      };
    } else if (pilote === 'mur') {
      window.__pilote = (c) => {
        c.direction.set(-1, 0, -0.15).normalize();
        c.stickY = 1;
        c.balancer = true;
      };
    } else if (pilote === 'planeur') {
      joueur.vitesse.set(0, -2, -16);
      let ouvert = false;
      window.__pilote = (c) => {
        c.planeur = !ouvert;
        ouvert = true;
        c.stickX = Math.sin(performance.now() / 900) * 0.8; // virages
      };
    } else if (pilote === 'plongeon') {
      joueur.vitesse.set(0, -5, -14);
      window.__pilote = (c) => {
        c.plongeon = true;
        c.direction.set(0, 0, -1);
        c.stickY = 1;
      };
    } else if (pilote === 'chute') {
      joueur.vitesse.set(0, -5, -14);
    }
    if (profil) {
      // Caméra sur le côté de la trajectoire (direction lissée), qui regarde le héros.
      const cote = { x: 1, z: 0 };
      window.__cameraFilm = (camera, p) => {
        const v = joueur.vitesse;
        const n = Math.hypot(v.x, v.z);
        if (n > 1) {
          const k = 0.15;
          cote.x += (-v.z / n - cote.x) * k;
          cote.z += (v.x / n - cote.z) * k;
        }
        const l = Math.hypot(cote.x, cote.z) || 1;
        camera.position.set(p.x + (cote.x / l) * profil, p.y + 0.4, p.z + (cote.z / l) * profil);
        camera.lookAt(p.x, p.y + 0.2, p.z);
        camera.fov = 50;
        camera.updateProjectionMatrix();
      };
    }
  }, [pilote, process.env.PROCHE || '', Number(process.env.PROFIL || 0)]);
  const avancer = async (n) => {
    await page.evaluate((n) => window.__filmer(n), n);
    await page.waitForFunction(() => window.__filmReste() === 0, null, { timeout: 60000 });
  };
  await avancer(attente);
  for (let i = 0; i < nb; i++) {
    await avancer(pas);
    const etat = await page.evaluate(() => {
      const j = window.__jeu.joueur;
      const v = j.vitesse;
      const n = Math.max(1, v.length());
      return `${j.etat} v=${v.length().toFixed(1)} pente=${(v.y / n).toFixed(2)}`;
    });
    const fichier = path.join(dossier, `${scene}-${String(i).padStart(2, '0')}.png`);
    await page.screenshot({ path: fichier });
    console.log(fichier, etat);
  }
  if (erreurs.length) console.log('Erreurs :\n' + erreurs.join('\n'));
  await navigateur.close();
})();
