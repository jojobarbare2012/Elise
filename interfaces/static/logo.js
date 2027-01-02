/* Logo d'Élise et sa case : aplat de couleur, trame de points et logo animé.
 *
 * Chaque état a sa couleur (D126) : indigo au repos, bleu quand elle écoute,
 * magenta quand elle réfléchit, jaune quand elle parle, gris en muet.
 *
 *   const scene = new Scene(document.getElementById("scene"));
 *   scene.changerEtat("ecoute");
 *   scene.noterVolume(0.6);   // voix en cours, entre 0 et 1, en continu
 *
 * Réglages choisis par Jonathan sur maquette (2026-12-30) : lumière qui
 * circule sur des traits fixes, bleu glacier, branches redressées, épaisseur 8,
 * vitesse 0,9, dosage moyen, animation fluide, logo sans fond.
 */

const ENCRE = "#14111c";
const PAPIER = "#f8f4ea";
const ROSE = "#ff2a6d";
const JAUNE = "#ffd83d";

const EPAISSEUR = 8;
const VITESSE = 0.9;
const TOUR = 2 * Math.PI;

// Tracé du fichier logo_Elise.svg (fourni par Jonathan), branches redressées.
// Un chevron = deux moitiés qui partent de la pointe : la lumière les parcourt.
const HEXAGONE = "M309.5 217.49L407.18 217.49L504.83 386.63L407.18 555.77"
    + "L211.87 555.77L114.22 386.63L211.87 217.49Z";

const CHEVRONS = [
    { rang: 1, moities: ["M56.6 390.4L181.8 174.4V0", "M56.6 390.4L181.8 605V772.8"] },
    { rang: 2, moities: ["M2.4 391.8L102.5 219V69.9", "M2.4 391.8L102.5 563.5V681.9"] },
    { rang: 1, moities: ["M562.5 385.6L437.3 171V0", "M562.5 385.6L437.3 601.6V772.8"] },
    { rang: 2, moities: ["M616.3 384.2L516.2 212.5V69.9", "M616.3 384.2L516.2 557V681.9"] },
];

const onde = (t, periode, retard = 0) => Math.sin(TOUR * (t / periode - retard));

const PAS_VOLUME_S = 0.01;
const MEMOIRE_VOLUME = 48;          // près d'une demi-seconde
const SILENCE_SANS_NOUVELLE_S = 0.25;

/**
 * Volume de la voix en cours, et ce qu'il était un peu plus tôt : c'est ce
 * retard qui fait voyager la trame entre le logo et les bords.
 */
class Volume {
    constructor() {
        this.passe = new Float32Array(MEMOIRE_VOLUME);    // [0] = maintenant
        this.effacer();
    }

    effacer() {
        this.cible = 0;
        this.valeur = 0;
        this.attente = 0;
        this.reste = 0;
        this.passe.fill(0);
    }

    noter(niveau) {
        this.cible = Math.min(1, Math.max(0, niveau));
        this.attente = 0;
    }

    avancer(ecoule) {
        this.attente += ecoule;
        this.reste += ecoule;

        // Plus de nouvelles du serveur : silence.
        if (this.attente > SILENCE_SANS_NOUVELLE_S) {
            this.cible = 0;
        }

        // Monte vite, redescend plus doucement, comme un vumètre.
        for (; this.reste >= PAS_VOLUME_S; this.reste -= PAS_VOLUME_S) {
            this.valeur += (this.cible - this.valeur) * (this.cible > this.valeur ? 0.35 : 0.13);
            this.passe.copyWithin(1, 0);
            this.passe[0] = this.valeur;
        }
    }

    ilYA(secondes) {
        return this.passe[Math.min(MEMOIRE_VOLUME - 1, Math.round(secondes / PAS_VOLUME_S))];
    }
}

/* Un état :
 * - fond, sombre, vif : aplat, points sombres des bords, points clairs ;
 * - images : images par seconde utiles (le reste serait du calcul perdu) ;
 * - logo(t, volume) : lumière de l'hexagone et des chevrons (0 à 1), tourne (lumière
 *   sur l'hexagone), courant (-1 vers le centre, 1 vers l'extérieur), niveau
 *   (volume), gris ;
 * - point(t, r, angle, volume) : taille d'un point clair, r = distance au logo
 *   (0 à 1).
 */
const ETATS = {
    repos: {
        fond: "#2f2590", sombre: "#1c1560", vif: "#6a5ce6", images: 30,
        logo: (t) => ({
            hexagone: 0.92 + 0.08 * onde(t, 5.5),
            interieur: 0.78 + 0.12 * onde(t, 5.5, 0.08),
            exterieur: 0.6 + 0.14 * onde(t, 5.5, 0.16),
            tourne: 0, courant: 0, niveau: 0, gris: 0,
        }),
        point: (t, r) => 0.22 + 0.12 * onde(t, 5.5, r * 0.4),
    },
    ecoute: {
        fond: "#0b6bcb", sombre: "#07448c", vif: "#4fd0ff", images: 60, eclairs: PAPIER,
        logo: (t, volume) => ({
            hexagone: 0.6 + 0.4 * volume.ilYA(0.14),
            interieur: 0.6 + 0.4 * volume.ilYA(0.07),
            exterieur: 0.6 + 0.4 * volume.ilYA(0),
            tourne: 0, courant: -1, niveau: volume.ilYA(0), gris: 0,
        }),
        // La voix de Jonathan arrive des bords.
        point: (t, r, angle, volume) => 0.85 * volume.ilYA((1 - r) * 0.3),
    },
    pense: {
        fond: "#cf1463", sombre: "#8a0a40", vif: "#ff7dab", images: 60,
        logo: (t) => ({
            hexagone: 0.8 + 0.2 * onde(t, 1.1),
            interieur: 0.6 + 0.25 * onde(t, 1.1, 0.15),
            exterieur: 0.45 + 0.2 * onde(t, 1.1, 0.3),
            tourne: 1, courant: 0, niveau: 0.15, gris: 0,
        }),
        point: (t, r, angle) => 0.3 + 0.32 * Math.sin(angle * 2 + r * 5 - t * 5),
    },
    parle: {
        fond: "#f7b900", sombre: "#e2711d", vif: "#fff291", images: 60, eclairs: ENCRE,
        logo: (t, volume) => ({
            hexagone: 0.75 + 0.25 * volume.ilYA(0),
            interieur: 0.6 + 0.4 * volume.ilYA(0.07),
            exterieur: 0.5 + 0.5 * volume.ilYA(0.14),
            tourne: 0, courant: 1, niveau: volume.ilYA(0), gris: 0,
        }),
        // La voix d'Élise part du logo.
        point: (t, r, angle, volume) => 0.85 * volume.ilYA(r * 0.3),
    },
    muet: {
        fond: "#55535c", sombre: "#34323a", vif: "#6f6d78", images: 5,
        logo: () => ({
            hexagone: 0.6, interieur: 0.45, exterieur: 0.32,
            tourne: 0, courant: 0, niveau: 0, gris: 1,
        }),
        point: () => 0,
    },
};

function creerSvg(nom, parent, attributs = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", nom);

    for (const [cle, valeur] of Object.entries(attributs)) {
        element.setAttribute(cle, valeur);
    }

    parent.appendChild(element);
    return element;
}

/**
 * Bleu glacier (ou gris en muet) assombri vers l'encre, jamais transparent :
 * le trait cache toujours les copies décalées placées dessous.
 */
function teinte(lumiere, gris) {
    const encre = [20, 17, 28];
    const glace = [143, 208, 234];
    const cendre = [169, 167, 176];

    const canaux = encre.map((base, i) => {
        const couleur = glace[i] + (cendre[i] - glace[i]) * gris;
        return Math.round(base + (couleur - base) * lumiere);
    });

    return `rgb(${canaux.join(", ")})`;
}

class Logo {
    constructor(parent) {
        const svg = creerSvg("svg", parent, { viewBox: "-50 -50 719 873", "aria-hidden": "true" });
        const complet = HEXAGONE + CHEVRONS.flatMap((chevron) => chevron.moities).join("");

        // Liseré d'encre par trait, assez fin pour que les traits restent
        // séparés (un contour commun donnait huit pattes au logo).
        this.lisere = creerSvg("path", svg, { d: complet, stroke: ENCRE });

        // Deux copies décalées, comme une impression mal calée.
        this.copies = [ROSE, JAUNE].map((couleur) =>
            creerSvg("path", svg, { d: complet, stroke: couleur })
        );

        const traits = creerSvg("g", svg);
        this.traits = traits;
        const eclat = (d, longueur) => creerSvg("path", traits, {
            d,
            stroke: "#fff",
            pathLength: 1,
            "stroke-dasharray": longueur,
            "stroke-linecap": "butt",
            opacity: 0,
        });

        this.hexagone = creerSvg("path", traits, { d: HEXAGONE });
        this.eclatHexagone = eclat(HEXAGONE, "0.2 0.8");

        this.chevrons = CHEVRONS.map(({ rang, moities }) => ({
            rang,
            trait: creerSvg("path", traits, { d: moities.join("") }),
            eclats: moities.map((d) => eclat(d, "0.3 3")),
        }));
    }

    /** En petit (téléphone), les traits s'épaississent pour rester visibles. */
    adapter(largeur, hauteur) {
        const echelle = Math.min(largeur / 719, hauteur / 873);
        const epaisseur = Math.min(22, Math.max(EPAISSEUR, 2.4 / echelle));

        this.lisere.setAttribute("stroke-width", epaisseur + 16);
        this.traits.setAttribute("stroke-width", epaisseur);
        this.copies.forEach((copie) => copie.setAttribute("stroke-width", epaisseur));
    }

    dessiner(v, t, versExterieur) {
        const plancher = 0.5 + 0.28 * (1 - v.gris);
        const couleur = (lumiere) => teinte(Math.min(1, Math.max(plancher, lumiere)), v.gris);
        const actif = Math.abs(v.courant);

        this.hexagone.setAttribute("stroke", couleur(v.hexagone * (1 - 0.4 * v.tourne)));
        this.eclatHexagone.setAttribute("opacity", v.tourne);
        this.eclatHexagone.setAttribute("stroke-dashoffset", -((t * 0.85) % 1));

        for (const { rang, trait, eclats } of this.chevrons) {
            const lumiere = rang === 1 ? v.interieur : v.exterieur;
            trait.setAttribute("stroke", couleur(lumiere * (1 - 0.3 * actif)));

            // Vers l'extérieur : chevrons intérieurs d'abord, de la pointe
            // vers les bouts ; vers le centre : l'inverse.
            const retard = (versExterieur ? rang - 1 : 2 - rang) * 0.22;
            const avance = (((t * 1.25 - retard) % 1) + 1) % 1;
            const position = versExterieur ? -0.3 + 1.3 * avance : 1 - 1.3 * avance;

            for (const element of eclats) {
                element.setAttribute("opacity", actif * Math.sin(Math.PI * avance) ** 0.6);
                element.setAttribute("stroke-dashoffset", -position);
            }
        }

        const decalage = 3.5 * (1 + 1.6 * v.niveau) * (1 - v.gris);

        this.copies.forEach((copie, i) => {
            const x = i === 0 ? -decalage : decalage;
            const y = i === 0 ? -decalage * 0.3 : decalage * 0.4;
            copie.setAttribute("transform", `translate(${x} ${y})`);
            copie.setAttribute("opacity", decalage > 0.8 ? 1 : 0);
        });
    }
}

const PAS_TRAME = 15;
const FORCE_TRAME = 0.9;
const NOMBRE_ECLAIRS = 12;
const DUREE_VOLET_S = 0.3;

// Suite fixe de nombres « au hasard » : le même dessin pour la même image.
function hasard(n) {
    const x = Math.sin(n * 127.1) * 43758.5;
    return x - Math.floor(x);
}

export class Scene {
    constructor(conteneur, etat = "repos") {
        this.conteneur = conteneur;
        this.etat = etat;
        this.precedent = null;
        this.volet = 1;
        this.t = 0;
        this.volume = new Volume();
        this.derniere = null;
        this.poids = Object.fromEntries(Object.keys(ETATS).map((cle) => [cle, cle === etat ? 1 : 0]));

        this.toile = document.createElement("canvas");
        this.pinceau = this.toile.getContext("2d");
        this.cadreLogo = document.createElement("div");
        this.cadreLogo.classList.add("scene-logo");
        conteneur.prepend(this.toile, this.cadreLogo);

        this.logo = new Logo(this.cadreLogo);
        this.sansAnimation = window.matchMedia("(prefers-reduced-motion: reduce)");

        new ResizeObserver(() => this.mesurer()).observe(conteneur);
        this.mesurer();

        requestAnimationFrame((instant) => this.boucler(instant));
    }

    changerEtat(etat) {
        if (!(etat in ETATS) || etat === this.etat) {
            return;
        }

        this.precedent = this.etat;
        this.etat = etat;
        this.volet = 0;
        // La voix d'avant n'est pas celle qui commence.
        this.volume.effacer();

        if (this.sansAnimation.matches) {
            this.avancer(1);
        }
    }

    /** Volume de la voix en cours (0 à 1) : Jonathan ou Élise, selon l'état. */
    noterVolume(niveau) {
        this.volume.noter(niveau);
    }

    boucler(instant) {
        requestAnimationFrame((suivant) => this.boucler(suivant));

        // Fenêtre réduite, ou « moins d'animations » demandé à Windows : rien
        // à calculer.
        if (document.hidden || this.sansAnimation.matches) {
            this.derniere = null;
            return;
        }

        const ecoule = this.derniere === null ? 0 : (instant - this.derniere) / 1000;

        // Moins d'images quand l'état bouge peu, ou quand Jonathan est dans
        // une autre application.
        let images = this.volet < 1 ? 60 : ETATS[this.etat].images;

        if (!document.hasFocus()) {
            images = Math.min(images, 30);
        }

        // Marge : à 60 Hz, une image arrive toutes les 16,6 ms à peu près.
        if (this.derniere !== null && ecoule < 1 / images - 0.004) {
            return;
        }

        this.derniere = instant;
        this.avancer(Math.min(ecoule, 0.25));
    }

    /** Taille de la case et place des points : seulement quand elle change. */
    mesurer() {
        const { width: largeur, height: hauteur } = this.conteneur.getBoundingClientRect();

        if (largeur === 0 || hauteur === 0) {
            return;
        }

        const densite = Math.min(2, window.devicePixelRatio || 1);
        this.toile.width = largeur * densite;
        this.toile.height = hauteur * densite;
        this.pinceau.setTransform(densite, 0, 0, densite, 0, 0);

        const cx = this.cadreLogo.offsetLeft + this.cadreLogo.offsetWidth / 2;
        const cy = this.cadreLogo.offsetTop + this.cadreLogo.offsetHeight / 2;
        const rayon = Math.hypot(Math.max(cx, largeur - cx), Math.max(cy, hauteur - cy));

        Object.assign(this, { largeur, hauteur, cx, cy, rayon });
        this.logo.adapter(this.cadreLogo.offsetWidth, this.cadreLogo.offsetHeight);

        // Trame inclinée de 20 degrés, comme en imprimerie. Les points sombres
        // grossissent vers les bords et ne bougent jamais.
        this.points = [];
        this.pointsSombres = new Path2D();

        const nombre = Math.ceil((rayon * 1.1) / PAS_TRAME);
        const cos = Math.cos(0.35);
        const sin = Math.sin(0.35);

        for (let i = -nombre; i <= nombre; i++) {
            for (let j = -nombre; j <= nombre; j++) {
                const dx = (i * cos - j * sin) * PAS_TRAME;
                const dy = (i * sin + j * cos) * PAS_TRAME;
                const x = cx + dx;
                const y = cy + dy;

                if (x < -PAS_TRAME || y < -PAS_TRAME || x > largeur + PAS_TRAME || y > hauteur + PAS_TRAME) {
                    continue;
                }

                const r = Math.hypot(dx, dy) / rayon;
                const taille = PAS_TRAME * 0.72 * FORCE_TRAME * Math.min(1, Math.max(0, r * 1.25 - 0.28));

                if (taille > 0.6) {
                    this.pointsSombres.moveTo(x + taille, y);
                    this.pointsSombres.arc(x, y, taille, 0, TOUR);
                }

                this.points.push({
                    x: x + PAS_TRAME * 0.5,
                    y: y + PAS_TRAME * 0.18,
                    r,
                    angle: Math.atan2(dy, dx),
                });
            }
        }

        this.avancer(0);
    }

    avancer(ecoule) {
        if (!this.points) {
            return;
        }

        this.t += ecoule * VITESSE;
        this.volume.avancer(ecoule);
        this.volet = Math.min(1, this.volet + ecoule / DUREE_VOLET_S);

        this.dessinerCase();

        // Le logo glisse d'un état à l'autre : on peut changer à tout moment.
        const glisse = 1 - Math.exp(-ecoule / 0.12);
        const melange = {
            hexagone: 0, interieur: 0, exterieur: 0,
            tourne: 0, courant: 0, niveau: 0, gris: 0,
        };
        let somme = 0;

        for (const cle in ETATS) {
            this.poids[cle] += ((cle === this.etat ? 1 : 0) - this.poids[cle]) * glisse;
            somme += this.poids[cle];
        }

        for (const cle in ETATS) {
            if (this.poids[cle] < 0.001) {
                continue;
            }

            const valeurs = ETATS[cle].logo(this.t, this.volume);

            for (const nom in melange) {
                melange[nom] += (valeurs[nom] * this.poids[cle]) / somme;
            }
        }

        this.logo.dessiner(melange, this.t, this.poids.parle >= this.poids.ecoute);
    }

    /** Changement d'état : la nouvelle couleur balaie la case en biais. */
    dessinerCase() {
        const { pinceau, largeur, hauteur } = this;

        if (this.volet >= 1 || this.precedent === null) {
            this.dessinerFond(this.etat);
            return;
        }

        const biais = hauteur * 0.4;
        const x = -biais + (largeur + biais) * this.volet;

        this.dessinerFond(this.precedent);

        pinceau.save();
        pinceau.beginPath();
        pinceau.moveTo(-10, -10);
        pinceau.lineTo(x + biais, -10);
        pinceau.lineTo(x, hauteur + 10);
        pinceau.lineTo(-10, hauteur + 10);
        pinceau.clip();
        this.dessinerFond(this.etat);
        pinceau.restore();

        pinceau.strokeStyle = PAPIER;
        pinceau.lineWidth = 9;
        pinceau.beginPath();
        pinceau.moveTo(x + biais, -10);
        pinceau.lineTo(x, hauteur + 10);
        pinceau.stroke();
    }

    dessinerFond(cle) {
        const etat = ETATS[cle];
        const { pinceau, t } = this;

        pinceau.fillStyle = etat.fond;
        pinceau.fillRect(0, 0, this.largeur, this.hauteur);

        pinceau.fillStyle = etat.sombre;
        pinceau.fill(this.pointsSombres);

        const clairs = new Path2D();

        for (const { x, y, r, angle } of this.points) {
            const taille = PAS_TRAME * 0.46 * FORCE_TRAME * etat.point(t, r, angle, this.volume);

            if (taille > 0.6) {
                clairs.moveTo(x + taille, y);
                clairs.arc(x, y, taille, 0, TOUR);
            }
        }

        pinceau.fillStyle = etat.vif;
        pinceau.fill(clairs);

        if (etat.eclairs) {
            this.dessinerEclairs(etat);
        }
    }

    /** Traits d'action sur les bords, redessinés six fois par seconde. */
    dessinerEclairs(etat) {
        const { pinceau, largeur, hauteur, cx, cy } = this;
        const graine = Math.floor(this.t * 6);
        const niveau = this.volume.ilYA(0);
        const loin = this.rayon * 1.3;

        pinceau.fillStyle = etat.eclairs;

        for (let k = 0; k < NOMBRE_ECLAIRS; k++) {
            const angle = (TOUR * (k + hasard(k + graine * 31))) / NOMBRE_ECLAIRS;
            const epaisseur = 0.012 + 0.025 * hasard(k * 7 + graine);
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);

            // Distance du logo au bord de la case dans cette direction.
            const bord = Math.min(
                (cos > 0 ? largeur - cx : cx) / Math.max(0.01, Math.abs(cos)),
                (sin > 0 ? hauteur - cy : cy) / Math.max(0.01, Math.abs(sin))
            );
            const pointe = bord * (0.97 - (0.12 + 0.28 * niveau) * hasard(k * 3 + graine));

            pinceau.beginPath();
            pinceau.moveTo(cx + cos * pointe, cy + sin * pointe);
            pinceau.lineTo(cx + Math.cos(angle - epaisseur) * loin, cy + Math.sin(angle - epaisseur) * loin);
            pinceau.lineTo(cx + Math.cos(angle + epaisseur) * loin, cy + Math.sin(angle + epaisseur) * loin);
            pinceau.fill();
        }
    }
}
