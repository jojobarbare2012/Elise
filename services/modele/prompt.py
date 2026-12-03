"""
Prompt d'Élise (D135), lu dans docs/phase1/prompt_elise.md.

Le fichier contient trois blocs ```text : le prompt système (mis en cache),
le modèle du contexte du moment (reproduit ici par le code) et l'ajout du
mode secours. Les marques « (nouveau) » servent à la relecture : elles ne
sont pas envoyées au modèle.
"""

import re
from datetime import datetime

import config


JOURS_FR = [
    "lundi",
    "mardi",
    "mercredi",
    "jeudi",
    "vendredi",
    "samedi",
    "dimanche",
]


class Prompt:
    def __init__(self, systeme, secours):
        self.systeme = systeme
        self.secours = secours


def lire_prompt(chemin=None):
    chemin = chemin or config.CHEMIN_PROMPT
    contenu = chemin.read_text(encoding="utf-8")

    blocs = [
        re.sub(r" ?\(nouveau\)", "", bloc).strip()
        for bloc in re.findall(r"```text\n(.*?)```", contenu, flags=re.S)
    ]

    if not blocs:
        raise ValueError(f"Aucun bloc ```text dans {chemin}")

    secours = next(
        (bloc for bloc in blocs if bloc.startswith("=== MODE SECOURS")),
        None
    )

    if secours is None:
        raise ValueError(f"Bloc du mode secours introuvable dans {chemin}")

    return Prompt(systeme=blocs[0], secours=secours)


def contexte_du_moment(maintenant=None, muet=False, nuit=False):
    """
    Contexte placé après la partie en cache : il change à chaque minute.
    Mode muet et nuit : étape 1.5, prévus ici pour garder la même forme.
    """
    maintenant = maintenant or datetime.now()
    jour = JOURS_FR[maintenant.weekday()]

    texte = (
        f"Nous sommes le {jour} {maintenant.date().isoformat()}, "
        f"{maintenant.strftime('%H:%M')}."
    )

    if muet:
        texte += (
            " Mode muet actif : réponds seulement si Jonathan te parle "
            "ou en cas d'urgence."
        )

    if nuit:
        texte += " Il fait nuit : réponds brièvement et doucement."

    return texte
