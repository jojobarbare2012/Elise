// Tous les réglages de sensations au même endroit, pour pouvoir les ajuster vite.
// Unités : mètres, secondes, m/s, m/s².

export const PHYSIQUE = {
  pasFixe: 1 / 120, // pas de simulation (120 Hz)
  gravite: 32, // plus forte que la réalité : chutes nerveuses, arcs rapides
  rayonJoueur: 0.55,
  vitesseMax: 72, // plafond absolu (≈ 260 km/h, en piqué)

  // Au sol
  vitesseMarche: 7.5,
  vitesseSprint: 17, // parkour (gâchette droite maintenue au sol)
  accelSol: 70,
  impulsionSaut: 12.5,
  freinSol: 10,

  // En l'air
  accelAir: 11,
  trainAirHorizontal: 0.0011, // traînée quadratique horizontale (faible : on garde l'élan)
  trainAirVertical: 0.0082, // traînée verticale : chute libre plafonnée vers 225 km/h

  // Balancement
  balancement: {
    porteeMax: 62, // portée maximale d'un fil
    longueurIdeale: 30,
    hauteurMinAncrage: 6, // l'ancrage doit être au moins à cette hauteur au-dessus du joueur
    gardeSol: 3.2, // le bas de l'arc ne descend jamais sous cette hauteur
    accelPoussee: 8, // poussée tangentielle vers l'avant pendant la descente
    accelBas: 14, // accélération supplémentaire au bas de l'arc : le coup de fouet
    vitesseCroisiere: 38, // au-delà, les poussées s'éteignent (régulateur)
    vitessePleinePoussee: 20, // en dessous, poussées à 100 %
    accelDirection: 22, // guidage de cap pendant le balancement
    raccourcissement: 6, // le fil se raccourcit un peu au début : ça « pompe » de l'énergie
    raccourcissementMax: 0.88, // longueur minimale = 88 % de la longueur initiale
    conservation: 0.92, // part de la vitesse conservée quand le fil se tend d'un coup
    tractionInitiale: 9, // coup de tirage à l'accroche si on va trop lentement
    vitesseMinAccroche: 18,
    delaiReaccroche: 0.16, // gâchette maintenue : délai avant le fil suivant
    recentrage: 0.8, // part du décalage latéral du fil ramenée dans l'axe de la course
    angleLacherAuto: 0.85, // angle du fil (depuis la verticale) où l'on lâche tout seul
    trainBalancement: 0.0006,
    freinSurvitesse: 0.55, // freinage (m/s² par m/s au-delà de la croisière)
  },

  // Lâcher du fil
  lacher: {
    haut: 7, // élan vers le haut en lâchant la gâchette
    avant: 4,
    sautHaut: 9, // lâcher avec saut (A / ✕)
    sautAvant: 8,
    bonusParfait: 1.22, // multiplicateur de vitesse sur un lâcher parfait
    fenetreParfaite: [0.2, 0.62] as const, // fraction verticale de la vitesse
    inclinaisonMax: 0.5, // radians : au lâcher, l'élan reste orienté vers l'avant
    inclinaisonMaxSaut: 0.62,
  },

  // Propulsion avant (web-zip)
  propulsion: {
    vitesse: 34,
    gainSurVitesse: 7,
    recharge: 0.38,
    portee: 45,
  },

  // Point de perche (gâchette gauche)
  perche: {
    porteeMax: 95,
    angleMax: 0.42, // radians autour de l'axe de la caméra
    vitesse: 58,
    lancementHaut: 24,
    lancementAvant: 20,
    tamponSaut: 0.25, // un appui sur A juste avant l'arrivée déclenche le lancement
  },

  // Murs
  mur: {
    vitesseCourse: 19,
    vitesseRampe: 6,
    graviteCourse: 0.22, // fraction de la gravité en course verticale
    sautNormal: 15,
    sautHaut: 11,
    sautAvant: 7,
    eleveSommet: 14, // élan vertical en passant le haut d'un mur
    eleveAvant: 7,
  },

  // Plongeon
  plongeon: { multiplicateurGravite: 1.7, accelAvant: 5, traineeVerticale: 0.45 },

  // Planeur (ailes de toile)
  planeur: {
    tangageRepos: -0.16,
    tangagePique: -0.75,
    tangageCabre: 0.12,
    vitesseVirage: 1.5,
    vitesseMin: 11,
    trainee: 0.0011,
    vitesseEntree: 22,
  },
};

export const CAMERA = {
  distance: 5.2,
  distanceVitesse: 2.6, // recul supplémentaire à pleine vitesse
  hauteur: 1.7,
  fovBase: 66,
  fovVitesse: 26, // élargissement à pleine vitesse
  vitesseRef: 55, // vitesse « pleine » pour les effets
  sensibiliteManette: 3.2,
  sensibiliteSouris: 0.0023,
  delaiRecentrage: 0.7,
  forceRecentrage: 2.4,
  ressort: 14,
};

export const RENDU = {
  imagesParSecondePersonnage: 12, // animation « en deux » façon film d'animation
};
