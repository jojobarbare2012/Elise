/* Texte d'Élise → HTML sûr. Le modèle peut recopier du HTML ou un lien piégé
 * lus ailleurs : rien de tout ça ne doit s'exécuter dans la fenêtre. */

import { Marked } from "./marked.esm.js";

const CARACTERES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };

function echapper(texte) {
    return String(texte).replace(/[&<>"']/g, (caractere) => CARACTERES[caractere]);
}

function lienAutorise(adresse) {
    try {
        return ["http:", "https:", "mailto:"].includes(new URL(adresse).protocol);
    } catch {
        return false;
    }
}

const moteur = new Marked({
    renderer: {
        // HTML écrit dans la réponse : montré tel quel, jamais interprété.
        html({ text }) {
            return echapper(text);
        },

        link({ href, tokens }) {
            const contenu = this.parser.parseInline(tokens);

            return lienAutorise(href)
                ? `<a href="${echapper(href)}" target="_blank" rel="noopener noreferrer">${contenu}</a>`
                : contenu;
        },

        // Pas d'image distante (son adresse pourrait emporter des données).
        image({ text }) {
            return echapper(text);
        },
    },
});

export function rendreMarkdown(texte) {
    return moteur.parse(texte);
}
