// Point d'entrée : assemble la ville, le héros, la caméra et le rendu BD,
// puis fait tourner la boucle (physique à pas fixe, rendu interpolé).

import '@fontsource/bangers/latin-400.css';
import './style.css';
import * as THREE from 'three';
import { PHYSIQUE, CAMERA } from './config';
import { genererVille } from './monde/ville';
import { MondePhysique } from './monde/collision';
import { construireVille } from './monde/maillages-ville';
import { creerUniformsVille } from './rendu/materiaux';
import { construirePanneaux } from './rendu/panneaux';
import { Ciel, COULEURS_CIEL, DIRECTION_SOLEIL } from './rendu/ciel';
import { PipelineBD } from './rendu/pipeline-bd';
import { Joueur, commandesVides, type Evenement } from './joueur/joueur';
import { chercherPerche } from './joueur/ancrages';
import { Avatar } from './joueur/avatar';
import { TENUES, tenueParId } from './joueur/tenues';
import { Vitrine } from './interface/vitrine';
import { pointDeVue } from './interface/photo';
import { ToileVisuel } from './joueur/toile-visuel';
import { CameraPoursuite } from './camera/camera-poursuite';
import { Entrees } from './noyau/entrees';
import { Hud } from './interface/hud';

const parametres = new URLSearchParams(location.search);
const QUALITE = parametres.get('qualite') === 'basse' ? 'basse' : 'haute';
const DEMO = parametres.has('demo'); // le héros se balance tout seul (tests, captures)
// Tournage image par image (outils/film.cjs) : pas de 1/30 s, images avancées à la demande.
const FILM = parametres.has('film');
const DEBUG = parametres.has('debug'); // affiche l'état du héros
const VITRINE = parametres.has('vitrine'); // les trois tenues côte à côte (voir interface/vitrine.ts)
const PHOTO = parametres.get('photo'); // point de vue fixe pour comparer le rendu (voir interface/photo.ts)

function demarrer() {
  const chargement = document.querySelector('.chargement');

  const rendu = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  rendu.setPixelRatio(QUALITE === 'basse' ? 1 : Math.min(window.devicePixelRatio, 2));
  rendu.setSize(window.innerWidth, window.innerHeight);
  rendu.outputColorSpace = THREE.SRGBColorSpace;
  rendu.shadowMap.enabled = true;
  rendu.shadowMap.type = THREE.PCFShadowMap;
  rendu.domElement.className = 'jeu';
  document.getElementById('app')!.appendChild(rendu.domElement);

  // ---------------------------------------------------------------- Monde
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(COULEURS_CIEL.brume, 320, 2500);
  const ciel = new Ciel();
  scene.add(ciel.maillage);

  const uniformsVille = creerUniformsVille();
  const ville = genererVille();
  const monde = new MondePhysique(ville);
  const maillages = construireVille(ville, uniformsVille);
  scene.add(maillages.groupe);
  scene.add(construirePanneaux(maillages.panneaux));

  const hemi = new THREE.HemisphereLight(0xa3b1ff, 0xff9d84, 1.25);
  scene.add(hemi);
  const soleil = new THREE.DirectionalLight(0xffd7ab, 2.9);
  soleil.castShadow = true;
  const tailleOmbre = QUALITE === 'basse' ? 1024 : 4096;
  soleil.shadow.mapSize.set(tailleOmbre, tailleOmbre);
  const etendueOmbre = 170;
  Object.assign(soleil.shadow.camera, { left: -etendueOmbre, right: etendueOmbre, top: etendueOmbre, bottom: -etendueOmbre, near: 1, far: 1400 });
  soleil.shadow.bias = -0.0005;
  soleil.shadow.normalBias = 0.5;
  scene.add(soleil, soleil.target);
  const versLumiere = new THREE.Matrix4().lookAt(new THREE.Vector3(), DIRECTION_SOLEIL.clone().negate(), new THREE.Vector3(0, 1, 0));
  const depuisLumiere = versLumiere.clone().invert();
  // Ombre du soleil : recentrée sur le héros, calée sur les texels (pas de scintillement).
  const centrerOmbre = (p: THREE.Vector3) => {
    const centre = p.clone().applyMatrix4(versLumiere);
    const texel = (2 * etendueOmbre) / tailleOmbre;
    centre.x = Math.round(centre.x / texel) * texel;
    centre.y = Math.round(centre.y / texel) * texel;
    centre.applyMatrix4(depuisLumiere);
    soleil.target.position.copy(centre);
    soleil.position.copy(centre).addScaledVector(DIRECTION_SOLEIL, 600);
  };

  if (VITRINE) {
    lancerVitrine();
    return;
  }

  // ---------------------------------------------------------------- Héros
  const d = ville.depart;
  const joueur = new Joueur(d.x, d.y, d.z);
  joueur.orientation.set(d.dirX, 0, d.dirZ);
  const avatar = new Avatar(tenueParId(parametres.get('tenue')));
  scene.add(avatar.racine);
  const toile = new ToileVisuel();
  scene.add(toile.groupe);

  const cam = new CameraPoursuite(window.innerWidth / window.innerHeight);
  cam.lacet = Math.atan2(-d.dirX, -d.dirZ);
  const vuePhoto = PHOTO ? pointDeVue(PHOTO, ville) : null;
  if (vuePhoto) {
    joueur.reapparaitre(vuePhoto.x, vuePhoto.y, vuePhoto.z);
    joueur.etat = vuePhoto.etat;
    cam.lacet = vuePhoto.lacet;
    cam.tangage = vuePhoto.tangage;
    cam.distanceForcee = vuePhoto.distance;
    document.body.classList.add('photo');
  }
  const pipeline = new PipelineBD(rendu, QUALITE === 'basse' ? 0 : 4);
  const entrees = new Entrees(rendu.domElement);
  const hud = new Hud(document.body);

  const redimensionner = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    rendu.setSize(w, h);
    cam.camera.aspect = w / h;
    cam.camera.updateProjectionMatrix();
    pipeline.redimensionner(w, h, cam.camera);
    const r = rendu.getPixelRatio();
    toile.redimensionner(w * r, h * r, Math.max(1, (h * r) / 900));
  };
  window.addEventListener('resize', redimensionner);
  redimensionner();

  // ---------------------------------------------------------------- Écran titre
  let enJeu = DEMO || FILM;
  const titre = document.createElement('div');
  titre.className = 'ecran-titre';
  titre.innerHTML = `<div class="carte">
      <h1>PORT-LUMIÈRE</h1>
      <div class="sous-titre">Prototype · le balancement</div>
      <div class="invite">Appuie sur A / ✕ — ou clique</div>
      <div class="note">Manette recommandée. Au clavier : Z Q S D, souris, clic gauche pour se balancer.</div>
      <div class="note tenues">Tenues à essayer : croix ← → (ou touches 1 à ${TENUES.length}), même ici.</div>
    </div>`;
  if (!DEMO && !FILM && !vuePhoto) document.body.appendChild(titre);
  if (FILM) document.body.classList.add('photo');
  const commencer = () => {
    if (enJeu) return;
    enJeu = true;
    titre.remove();
    if (entrees.mode === 'clavier') entrees.verrouillerPointeur();
    cam.recentrer(joueur);
  };
  titre.addEventListener('click', () => {
    entrees.mode = 'clavier';
    commencer();
  });
  rendu.domElement.addEventListener('click', () => {
    if (enJeu && entrees.mode === 'clavier' && !entrees.pointeurVerrouille) entrees.verrouillerPointeur();
  });
  chargement?.remove();

  // ---------------------------------------------------------------- Effets des événements
  let flash = 0;
  const traiter = (e: Evenement) => {
    switch (e.type) {
      case 'accroche':
        toile.tirerTenu(e.main, joueur.ancrageVisuel ?? e.point);
        avatar.etirer();
        entrees.vibrer(0.25, 0.05, 50);
        if (Math.random() < 0.18) hud.bulle('accroche');
        break;
      case 'lacher':
        toile.relacherTenus();
        avatar.lacher(joueur, e.parfait);
        if (e.parfait) {
          hud.bulle('parfait');
          flash = 1;
          cam.coup(9, 0.22);
          entrees.vibrer(0.6, 0.5, 110);
        } else if (e.saut) {
          cam.coup(4, 0);
        }
        break;
      case 'propulsion':
        toile.tirerBref(joueur.main, e.point);
        hud.bulle('propulsion');
        cam.coup(7, 0.08);
        entrees.vibrer(0.3, 0.2, 60);
        break;
      case 'zip':
        toile.tirerTenu(1, e.point);
        cam.coup(5, 0);
        break;
      case 'lancement':
        toile.relacherTenus();
        hud.bulle('lancement');
        flash = Math.max(flash, 0.6);
        cam.coup(12, 0.3);
        entrees.vibrer(0.5, 0.7, 140);
        break;
      case 'atterrissage':
        avatar.atterrir(joueur, e.vitesse);
        if (e.vitesse > 22) {
          hud.bulle('atterrissage');
          cam.coup(0, Math.min(0.8, e.vitesse / 60));
          entrees.vibrer(0.2, 0.8, 120);
        }
        break;
      case 'sommet':
        hud.bulle('sommet');
        break;
      case 'planeur':
        if (e.actif) hud.bulle('planeur');
        break;
      case 'eau': {
        const p = joueur.dernierePositionSure;
        joueur.reapparaitre(p.x, p.y + 1, p.z);
        break;
      }
      default:
        break;
    }
  };

  const changerTenue = (index: number) => {
    avatar.habiller(index);
    const t = avatar.tenue;
    hud.annonce(`Tenue ${avatar.numeroTenue + 1}/${TENUES.length} · ${t.nom}`, t.devise);
  };

  // ---------------------------------------------------------------- Pilote automatique (démo)
  const avenueDemo = ville.avenues.reduce((a, b) => (Math.abs(b - d.x) < Math.abs(a - d.x) ? b : a));
  let sautDemoFait = false;
  const piloteDemo = (c: ReturnType<typeof commandesVides>, t: number) => {
    const dx = (avenueDemo - joueur.position.x) * 0.08;
    c.direction.set(Math.max(-0.8, Math.min(0.8, dx)), 0, -1).normalize();
    c.stickY = 1;
    c.balancer = true;
    if (joueur.etat === 'sol' && t > 0.6) c.saut = true;
    if (joueur.etat === 'balancement') {
      const f = joueur.vitesse.y / Math.max(1, joueur.vitesse.length());
      if (!sautDemoFait && f > 0.3 && f < 0.5 && joueur.tempsEtat > 0.3) {
        c.saut = true;
        sautDemoFait = true;
      }
    } else sautDemoFait = false;
  };

  // ---------------------------------------------------------------- Boucle
  const cmd = commandesVides();
  const posPrecedente = joueur.position.clone();
  const posRendu = joueur.position.clone();
  const mainG = new THREE.Vector3();
  const mainD = new THREE.Vector3();
  const avant = new THREE.Vector3();
  let accumulateur = 0;
  let precedent = performance.now();
  let temps = 0;
  let tempsJeu = 0;
  let vitesseLissee = 0;
  let cibleperche: THREE.Vector3 | null = null;
  let compteurImages = 0;
  let ips = 60;
  let chronoIps = 0;

  const film = { reste: 0 };
  const fenetre = window as unknown as Record<string, unknown>;
  if (FILM) fenetre.__filmer = (n: number) => (film.reste += n);
  fenetre.__filmReste = () => film.reste;

  const image = (maintenant: number) => {
    requestAnimationFrame(image);
    if (FILM) {
      precedent = maintenant;
      if (film.reste <= 0) return;
      film.reste--;
    }
    const dt = FILM ? 1 / 30 : Math.min(0.1, (maintenant - precedent) / 1000);
    precedent = maintenant;
    temps += dt;
    compteurImages++;
    chronoIps += dt;
    if (chronoIps > 0.5) {
      ips = compteurImages / chronoIps;
      compteurImages = 0;
      chronoIps = 0;
    }

    entrees.mettreAJour();
    if (!enJeu && !vuePhoto) {
      if (entrees.consommer('saut') || entrees.consommer('pause')) commencer();
    }
    if (entrees.consommer('aide')) hud.basculerAide();
    if (entrees.consommer('pause')) hud.basculerAide();
    if (entrees.consommer('recentrer')) cam.recentrer(joueur);
    if (entrees.consommer('reapparaitre')) joueur.reapparaitre(d.x, d.y, d.z);
    if (entrees.consommer('tenueSuivante')) changerTenue(avatar.numeroTenue + 1);
    if (entrees.consommer('tenuePrecedente')) changerTenue(avatar.numeroTenue - 1);
    const choix = entrees.consommerChoixTenue();
    if (choix !== null && choix < TENUES.length) changerTenue(choix);
    hud.afficherAide(entrees.mode);

    // Commandes relatives à la caméra.
    cam.avant(avant);
    const droite = new THREE.Vector3(-avant.z, 0, avant.x);
    cmd.stickX = entrees.stickX;
    cmd.stickY = entrees.stickY;
    cmd.direction.copy(avant).multiplyScalar(entrees.stickY).addScaledVector(droite, entrees.stickX);
    if (cmd.direction.lengthSq() > 1) cmd.direction.normalize();
    cmd.balancer = entrees.balancer;
    cmd.plongeon = entrees.plongeon;
    cmd.vue.copy(cam.vue);
    if (entrees.consommer('saut')) cmd.saut = true;
    if (entrees.consommer('propulsion')) cmd.propulsion = true;
    if (entrees.consommer('perche')) cmd.perche = true;
    if (entrees.consommer('planeur')) cmd.planeur = true;
    if (DEMO) piloteDemo(cmd, tempsJeu);
    const pilote = fenetre.__pilote as ((c: typeof cmd, t: number) => void) | undefined;
    if (pilote) pilote(cmd, tempsJeu);
    if (tempsJeu > 25) hud.replierAide();

    // Point de perche visé (dans l'axe de la caméra).
    if (compteurImages % 2 === 0 && joueur.etat !== 'zip') {
      cibleperche = chercherPerche(monde, joueur.position, cam.camera.position, cam.vue);
    }
    cmd.cibleperche = cibleperche;

    if (enJeu) {
      accumulateur += dt;
      const pas = PHYSIQUE.pasFixe;
      let n = 0;
      while (accumulateur >= pas && n < 12) {
        posPrecedente.copy(joueur.position);
        joueur.pas(pas, cmd, monde);
        for (const e of joueur.evenements) traiter(e);
        joueur.evenements.length = 0;
        cmd.saut = cmd.propulsion = cmd.perche = cmd.planeur = false;
        accumulateur -= pas;
        tempsJeu += pas;
        n++;
      }
      if (n === 12) accumulateur = 0;
      const alpha = accumulateur / pas;
      posRendu.lerpVectors(posPrecedente, joueur.position, alpha);
    } else {
      posRendu.copy(joueur.position);
    }
    if (joueur.etat !== 'balancement' && joueur.etat !== 'zip') toile.relacherTenus();

    // Personnage, toile, caméra.
    avatar.mettreAJour(dt, posRendu, joueur, temps);
    avatar.racine.updateMatrixWorld(true);
    avatar.positionMain(-1, mainG);
    avatar.positionMain(1, mainD);
    toile.mettreAJour(dt, mainG, mainD);
    const [sx, sy] = entrees.lireSouris();
    const orbite = enJeu || vuePhoto ? 0 : 0.12;
    cam.mettreAJour(dt, posRendu, joueur, entrees.cameraX + orbite, entrees.cameraY, sx, sy, monde);
    // Tournage (outils/film.cjs) : une caméra imposée, par exemple de profil.
    const cameraFilm = fenetre.__cameraFilm as ((c: THREE.PerspectiveCamera, p: THREE.Vector3) => void) | undefined;
    if (cameraFilm) cameraFilm(cam.camera, posRendu);

    centrerOmbre(posRendu);

    ciel.suivre(cam.camera, temps);
    uniformsVille.uTemps.value = temps;

    // Effets d'écran.
    const v = joueur.vitesse.length();
    vitesseLissee += (Math.min(1, v / CAMERA.vitesseRef) - vitesseLissee) * Math.min(1, 4 * dt);
    flash = Math.max(0, flash - dt * 3.2);
    pipeline.uniforms.uVitesse.value = vitesseLissee;
    pipeline.uniforms.uFlash.value = flash;
    pipeline.uniforms.uTemps.value = temps;

    hud.mettreAJour(
      joueur.vitesseKmh,
      joueur.position.y - PHYSIQUE.rayonJoueur,
      DEBUG ? `${joueur.etat} · ${ips.toFixed(0)} i/s` : `${ips.toFixed(0)} i/s`,
      entrees.manetteConnectee ? 'Manette connectée' : 'Pas de manette — appuie sur un bouton pour la détecter',
    );
    hud.placerReticule(joueur.etat === 'zip' ? null : cibleperche, cam.camera);

    pipeline.rendre(scene, cam.camera);
  };
  requestAnimationFrame(image);

  // Accès pour les tests automatisés.
  (window as unknown as Record<string, unknown>).__jeu = { joueur, cam, ville, monde, entrees, rendu, scene, avatar };

  // ---------------------------------------------------------------- Vitrine des tenues
  function lancerVitrine() {
    chargement?.remove();
    const vitrine = new Vitrine(scene, ville.depart, window.innerWidth / window.innerHeight);
    const pipeline = new PipelineBD(rendu, QUALITE === 'basse' ? 0 : 4);
    const redim = () => {
      rendu.setSize(window.innerWidth, window.innerHeight);
      vitrine.redimensionner(window.innerWidth / window.innerHeight);
      pipeline.redimensionner(window.innerWidth, window.innerHeight, vitrine.camera);
    };
    window.addEventListener('resize', redim);
    redim();
    centrerOmbre(vitrine.centre);
    let precedent = performance.now();
    let temps = 0;
    const image = (maintenant: number) => {
      requestAnimationFrame(image);
      const dt = Math.min(0.1, (maintenant - precedent) / 1000);
      precedent = maintenant;
      temps += dt;
      vitrine.mettreAJour(dt, temps);
      ciel.suivre(vitrine.camera, temps);
      uniformsVille.uTemps.value = temps;
      pipeline.uniforms.uTemps.value = temps;
      pipeline.rendre(scene, vitrine.camera);
    };
    requestAnimationFrame(image);
    (window as unknown as Record<string, unknown>).__jeu = { vitrine, rendu, scene };
  }
}

demarrer();
