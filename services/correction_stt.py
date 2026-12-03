"""
Couche de correction après la transcription (D134).

1. Vocabulaire de Jonathan : erreurs connues corrigées par une liste
   (config.CORRECTIONS_VOCABULAIRE), par exemple « 150 hommes » -> « 150 ohms ».
2. Commandes courtes (« Élise, mode muet », « stop ») reconnues par
   ressemblance plutôt que mot pour mot : en phase 0, tous les moteurs ont
   raté « mode muet ». Seulement pour une phrase courte, pour ne jamais
   transformer une vraie question en commande.

Le modèle de langage comprend déjà le sens malgré une faute de transcription :
cette couche ne vise que ce qu'il ne peut pas deviner.
"""

import re
import unicodedata
from difflib import SequenceMatcher

import config


def _simplifier(texte):
    """Minuscules, sans accents ni ponctuation ni espaces : « Mode muet ! » -> « modemuet »."""
    texte = unicodedata.normalize("NFD", texte.lower())
    return "".join(
        caractere
        for caractere in texte
        if unicodedata.category(caractere) != "Mn" and caractere.isalnum()
    )


def corriger_vocabulaire(texte):
    for motif, remplacement in config.CORRECTIONS_VOCABULAIRE:
        texte = re.sub(motif, remplacement, texte, flags=re.IGNORECASE)

    return texte


# « Élise, » en début de phrase, tel que la transcription peut l'écrire.
DEBUT_ELISE = re.compile(r"^\s*(?:élise|elise|élyse|elyse|eliz)\b[\s,.!?:]*", re.IGNORECASE)


def reconnaitre_commande(texte):
    """
    Renvoie la commande (forme canonique) si la phrase courte y ressemble
    assez, sinon None. « Élise, » en tête est accepté et ignoré.
    """
    reste = DEBUT_ELISE.sub("", texte)
    mots = re.findall(r"[\w'-]+", reste)

    if not mots or len(mots) > config.MOTS_MAX_COMMANDE:
        return None

    simplifie = _simplifier(reste)
    meilleure, score = None, 0.0

    for commande in config.COMMANDES_COURTES:
        ressemblance = SequenceMatcher(None, simplifie, _simplifier(commande)).ratio()

        if ressemblance > score:
            meilleure, score = commande, ressemblance

    if score >= config.SEUIL_COMMANDE:
        return meilleure

    return None


def corriger(texte):
    """Texte transcrit -> texte corrigé, prêt pour Élise."""
    texte = corriger_vocabulaire(texte.strip())
    commande = reconnaitre_commande(texte)

    if commande is None:
        return texte

    if DEBUT_ELISE.match(texte):
        corrige = "Élise, " + commande + "."
    else:
        corrige = commande[0].upper() + commande[1:] + "."

    if _simplifier(corrige) != _simplifier(texte):
        print(f"[STT] Commande reconnue par ressemblance : {commande}", flush=True)

    return corrige


def semble_inachevee(texte):
    """« Je voudrais que tu… et », « parce que » : Jonathan n'a pas fini."""
    mots = re.findall(r"[\w'-]+", texte.lower())

    if not mots:
        return False

    if texte.rstrip().endswith(("...", "…", ",")):
        return True

    fin = " ".join(mots[-2:])

    return mots[-1] in config.MOTS_INACHEVES or fin in config.MOTS_INACHEVES
