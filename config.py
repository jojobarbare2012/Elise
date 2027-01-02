"""
Configuration centrale d'Élise.

Tout ce qui dépend de la machine ou d'un choix technique (chemins, ports,
modèles) est réuni ici. Les modules lisent ces valeurs au lieu de les écrire
en dur.

Jamais de secret dans ce fichier : la clé de l'API Claude vient de la
variable d'environnement ANTHROPIC_API_KEY ou du fichier .env, qui n'est pas
suivi par Git.
"""

from pathlib import Path


# ------------------------------------------------------------
# Chemins (absolus, calculés depuis ce fichier)
# ------------------------------------------------------------

RACINE_PROJET = Path(__file__).resolve().parent

DOSSIER_DATA = RACINE_PROJET / "data"
DOSSIER_LOGS = RACINE_PROJET / "logs"
DOSSIER_STATIC = RACINE_PROJET / "interfaces" / "static"

# Données personnelles : jamais suivies par Git.
CHEMIN_MEMOIRE = DOSSIER_DATA / "memoire.db"
CHEMIN_CALENDRIER = DOSSIER_DATA / "calendrier.db"
CHEMIN_TACHES = DOSSIER_DATA / "liste_tache.json"
CHEMIN_SPOTIFY_CONFIG = DOSSIER_DATA / "spotify.json"
CHEMIN_SPOTIFY_JETON = DOSSIER_DATA / "spotify_jeton.json"
CHEMIN_SPOTIFY_MIROIR = DOSSIER_DATA / "spotify_miroir.json"

# Dépenses de l'API par mois (estimation locale, sans contenu personnel).
CHEMIN_DEPENSES = DOSSIER_DATA / "depenses.json"

# Surnoms des applications (suivi par Git).
CHEMIN_SURNOMS_APPLICATIONS = DOSSIER_DATA / "applications.json"

# Prompt d'Élise, validé en phase 0 (D135). Le fichier fait foi : le code
# lit ses blocs ```text (prompt système, puis mode secours).
CHEMIN_PROMPT = RACINE_PROJET / "docs" / "phase1" / "prompt_elise.md"

# Secrets locaux (clé de l'API Claude), jamais suivis par Git.
FICHIER_ENV = RACINE_PROJET / ".env"

# Fichier créé par Tauri pour demander l'arrêt du lanceur.
FICHIER_ARRET = DOSSIER_DATA / "shutdown.flag"

# Journal du serveur web, écrit par le lanceur.
FICHIER_LOG_WEB = DOSSIER_LOGS / "web.log"


# ------------------------------------------------------------
# Serveur web
# ------------------------------------------------------------

# Machine locale uniquement : le serveur n'a pas d'authentification
# (chapitre 09, audit de la V0). Ne pas remettre 0.0.0.0.
HOTE_WEB = "127.0.0.1"

# Si tu le changes, change aussi l'adresse dans interfaces/static/loading.html.
PORT_WEB = 8000

URL_WEB = f"http://{HOTE_WEB}:{PORT_WEB}"


# ------------------------------------------------------------
# Modèles (chapitre 08, D93 à D98, D130, D136)
# ------------------------------------------------------------

# Adresse fixée explicitement : une variable ANTHROPIC_BASE_URL héritée de
# l'environnement ne doit jamais détourner la clé vers un autre serveur.
URL_API_ANTHROPIC = "https://api.anthropic.com"

# Conversation : Haiku, effort bas, réflexion adaptative (validé en phase 0).
MODELE_CONVERSATION = "claude-haiku-5-5"
EFFORT_CONVERSATION = "low"

# Tâches complexes : Sonnet avec réflexion (24/24 en phase 0).
MODELE_COMPLEXE = "claude-sonnet-5-5"
EFFORT_COMPLEXE = "medium"

# Une phrase qui contient l'un de ces mots fait répondre Sonnet (D97 : « je
# peux le forcer »). Comparaison sans accents ni majuscules. Liste provisoire.
DECLENCHEURS_COMPLEXE = (
    "reflechis bien",
    "prends le temps",
    "utilise sonnet",
)

# Ollama, local. La bibliothèque Python `ollama` utilisée par la mémoire lit
# sa propre adresse (variable OLLAMA_HOST, 127.0.0.1:11434 par défaut) :
# garder les deux identiques.
URL_OLLAMA = "http://127.0.0.1:11434"

# Secours (budget épuisé ou API injoignable) : local, rôle restreint (D136).
# Chargé seulement quand il sert (~6 Go de VRAM).
MODELE_SECOURS = "ministral-3:8b"
# Le prompt et les outils dépassent 4096 tokens : sans ça, Ollama tronque
# le début du prompt sans prévenir.
TAILLE_CONTEXTE_SECOURS = 8192

# Mémoire (phase 2) : extraction et recherche restent en local, car elles
# voient des données sensibles (chapitre 09).
MODELE_MEMOIRE = "qwen3:4b"
MODELE_EMBEDDING = "bge-m3"


# ------------------------------------------------------------
# Écoute (étape 1.3, D134)
# ------------------------------------------------------------

# Parakeet TDT 0.6B v3 (onnx-asr), sur le processeur : 13 % d'erreur sur les
# mots en phase 0, contre 24 % pour le Whisper de la V0, et aucune VRAM.
MODELE_STT = "nemo-parakeet-tdt-0.6b-v3"

# Audio gardé avant le début de parole détecté : le début du premier mot est
# souvent faible (« C'est… » perdu avec 0,16 s, essai du 2026-12-03).
PRE_ENREGISTREMENT_S = 0.5

# Parakeet devine la langue : sur une phrase courte, il bascule souvent en
# anglais (« Élise » entendu « It is. », journal du 2026-12-03). Une amorce en
# français, dite par la voix d'Élise, est placée avant les phrases courtes,
# puis ses mots sont retirés grâce à l'horodatage.
# Essai du 2026-12-04 : résultat mitigé (« Élise, mode muet » vide, une
# phrase abîmée, une améliorée) : désactivée, gardée pour les essais.
AMORCE_ACTIVE = False
AMORCE_FRANCAIS = "Bon, je t'écoute."
DUREE_MAX_AMORCE_S = 4.0

# Second avis pour le réveil : Canary 1B v2, à qui on impose le français.
# Essai du 2026-12-04 (python -m services.essai_ecoute --canary) : moins
# précis que Parakeet (23,5 % d'erreur contre 15,7 %) et 5 fois plus lent,
# mais il entend « Élise » là où Parakeet entend de l'anglais. Il ne sert
# donc qu'à une chose : conversation fermée, phrase courte, et Parakeet n'y a
# pas trouvé « Élise ». Sur le processeur, en mémoire vive (~1 à 2 Go).
MODELE_STT_FRANCAIS = "nemo-canary-1b-v2"
SECOND_AVIS_REVEIL = True
DUREE_MAX_SECOND_AVIS_S = 2.5

# Silence qui marque la fin d'une phrase (1,3 s dans la V0).
FIN_DE_PHRASE_S = 0.5
# Attente en plus si la phrase semble inachevée (« et… », « parce que… »).
MARGE_PHRASE_INACHEVEE_S = 0.7
# Mots qui, en fin de phrase, laissent penser que Jonathan n'a pas fini.
MOTS_INACHEVES = {
    "et", "mais", "donc", "ou", "alors", "puis", "parce", "parce que", "que",
    "qui", "si", "quand", "comme", "euh", "heu", "hum", "de", "du", "des",
    "le", "la", "les", "un", "une", "à", "au", "aux", "pour", "sur", "dans",
    "avec", "en", "est-ce que",
}
# Une phrase plus longue est coupée (micro resté ouvert sur du bruit).
DUREE_MAX_PHRASE_S = 30
# Texte partiel envoyé à l'interface pendant que Jonathan parle.
INTERVALLE_TEXTE_PARTIEL_S = 1.0

# Commandes courtes reconnues par ressemblance (phrase de 4 mots au plus,
# « Élise, » non compté). 0,75 : « mode nuit » et « top » passent, mais pas
# « menu » ni « bonne nuit », trop éloignés pour ne pas risquer de faux
# déclenchements (mesuré sur les erreurs de la phase 0).
COMMANDES_COURTES = (
    "mode muet", "stop", "merci, c'est bon",
    "mute", "silence", "tais-toi", "reviens", "tu peux parler",
)
MOTS_MAX_COMMANDE = 4
SEUIL_COMMANDE = 0.75

# Vocabulaire de Jonathan : (expression régulière, remplacement), sans
# distinction de majuscules. Erreurs relevées en phase 0 ; à compléter.
_NOMBRE_EN_LETTRES = (
    r"(?:\d+|(?:[a-zéè]+-)*(?:un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|"
    r"onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|"
    r"cinquante|soixante|cents?|mille))"
)
CORRECTIONS_VOCABULAIRE = [
    (r"\bv\.?\s?[sz]\.?\s?codes?\b", "VS Code"),
    (r"\bvé\s?esse\s?codes?\b", "VS Code"),
    (r"\b(" + _NOMBRE_EN_LETTRES + r")\s+hommes?\b", r"\1 ohms"),
    (r"\bsans série\b", "en série"),
    (r"\blance[\s-]?toiles?\b", "lance-toile"),
    (r"^(?:élyse|elyse|eliz|elise)\b", "Élise"),
]


# ------------------------------------------------------------
# Conversation (étape 1.4, D14, D111)
# ------------------------------------------------------------

# Écoute permanente dès le lancement (le bouton la met en pause).
ECOUTE_AU_DEMARRAGE = True

# Hors conversation, seules les phrases adressées à Élise sont traitées :
# son nom parmi les premiers mots (« Élise, … », « Dis Élise, … »). Les
# autres sont jetées aussitôt, jamais envoyées ni gardées.
MOTS_REVEIL = ("elise", "elyse", "elize", "eliz")
MOTS_MAX_AVANT_REVEIL = 3
# La transcription déforme souvent le nom (essai du 2026-12-03 : réveil raté
# trois fois de suite). Un mot assez proche de « elise » compte aussi :
# 0,8 accepte « elisa », « alise », « lise », mais pas « elle » ni « les ».
SEUIL_REVEIL = 0.8
# Mots proches de « elise » qui ne l'appellent pas.
FAUX_REVEILS = ("eglise", "lisse", "lisez")

# Après une réponse, la conversation reste ouverte : plus besoin de dire
# « Élise ». Elle se ferme après ce silence (compté depuis la fin de la
# réponse d'Élise) ou sur une commande de fermeture.
FENETRE_CONVERSATION_S = 30
COMMANDES_FERMETURE = ("merci, c'est bon",)

# Jonathan parle depuis ce temps pendant qu'Élise parle ou réfléchit : elle
# se tait. Un « mm » ou un « ok » suffit à la couper (choix du 2026-12-03,
# à ajuster à l'usage). La suppression d'écho (ci-dessous) empêche sa propre
# voix, captée par le micro, de la couper.
SEUIL_INTERRUPTION_S = 0.3

# Suppression d'écho (WebRTC, par la bibliothèque LiveKit, locale) : ce que
# joue la voix d'Élise est retiré du micro avant l'écoute. Ajoutée le
# 2026-12-06 : au casque, le micro captait sa voix ; elle se coupait et se
# répondait à elle-même. Essai : python -m services.essai_ecoute --echo
SUPPRESSION_ECHO = True
# Décalage de départ entre la sortie et le micro ; l'algorithme trouve seul
# le vrai décalage, jusqu'à environ 0,45 s.
DELAI_ECHO_MS = 100
# Au-delà (casque Bluetooth, longue chaîne audio), la voix jouée est retenue
# de ce temps avant d'être comparée au micro. Valeur conseillée par l'essai
# --echo ; à mettre dans config_local.py.
RETARD_REFERENCE_ECHO_MS = 0
# Référence gardée au plus (micro en pause pendant qu'Élise parle).
REFERENCE_ECHO_MAX_S = 0.5

# Filet de sécurité : une phrase entendue pendant qu'Élise parle, ou dans
# les secondes qui suivent, et qui reprend ce qu'elle vient de dire est
# ignorée (écho mal retiré). Proportion des mots retrouvés à partir de
# laquelle la phrase est jugée être un écho.
FENETRE_FILET_ECHO_S = 3.0
SEUIL_FILET_ECHO = 0.6


# ------------------------------------------------------------
# Rapidité (étape 1.6) : leviers essayés pour la réponse en moins d'une seconde
# ------------------------------------------------------------

# Mémoire cherchée sur le texte provisoire, pendant que Jonathan parle : si la
# phrase finale est assez proche (proportion de mots communs), le résultat
# sert tel quel. Seulement pour une phrase adressée à Élise.
MEMOIRE_ANTICIPEE = True
SEUIL_MEMOIRE_ANTICIPEE = 0.85
ATTENTE_MAX_MEMOIRE_ANTICIPEE_S = 0.5

# Premier morceau de la réponse envoyé à la voix dès une virgule (au moins
# ce nombre de caractères), sans attendre la fin de la phrase.
PREMIER_MORCEAU_A_LA_VIRGULE = True
TAILLE_MIN_PREMIER_MORCEAU = 25

# Réflexion de Haiku pour la conversation : True = adaptative (validé en
# phase 0), False = désactivée (possible à l'effort bas). À comparer avec
# python -m services.modele.essai_latence avant de changer.
REFLEXION_CONVERSATION = True

# Sous Windows, son et micro par WASAPI (latence de quelques dizaines de ms)
# au lieu de MME (environ 100 ms annoncés). Repli automatique sur MME si le
# périphérique refuse.
AUDIO_WASAPI = True


# ------------------------------------------------------------
# Interface
# ------------------------------------------------------------

# Volume de la voix envoyé au logo animé, pendant la parole seulement (un
# nombre, jamais l'audio).
VOLUMES_PAR_SECONDE = 20

# ------------------------------------------------------------
# Finitions (étape 1.5)
# ------------------------------------------------------------

# Phrase d'attente (D61, D130) : si aucun texte du modèle n'arrive au bout de
# ce délai, Élise dit une de ces phrases (jamais deux fois la même de suite).
# Choix de Jonathan le 2026-12-06, après la journée type : seulement avec
# Sonnet (« réfléchis bien »), au bout de 2 s. Avec Haiku, la réponse arrivait
# juste après la phrase d'attente, qui la retardait.
PHRASE_ATTENTE_SEULEMENT_SONNET = True
DELAI_PHRASE_ATTENTE_S = 2.0
PHRASES_ATTENTE = (
    "Je regarde.",
    "Deux secondes.",
    "Je vérifie.",
    "Laisse-moi réfléchir.",
)

# Mode muet (D14) : Élise se tait, continue d'écouter et répond à l'écran.
# « mode muet » est mal transcrit par tous les moteurs ; « Mute » (journée
# type, chapitre 01) passe. Formules choisies par Jonathan le 2026-12-06.
COMMANDES_MUET = ("mute", "silence", "tais-toi")
COMMANDES_REPRISE = ("reviens", "tu peux parler")

# Voix de nuit (D39, D133) : entre ces heures, volume réduit, débit normal
# (sans l'accélération du jour) et réponses brèves. Vrai chuchotement reporté.
# Désactivée par défaut (choix de Jonathan le 2026-12-06, à revoir plus tard) :
# ni voix plus basse ni consigne de nuit au modèle.
VOIX_NUIT_ACTIVE = False
HEURE_DEBUT_NUIT = 22
HEURE_FIN_NUIT = 7
VOLUME_NUIT = 0.5
VITESSE_VOIX_NUIT = 1.0

# Première réponse plus rapide (choix de Jonathan le 2026-12-06) :
# - cache du prompt écrit au démarrage (requête sans réponse, moins d'un
#   dixième de centime) ;
# - puis gardé chaud toutes les 4 min 30 (il expire après 5 min) tant
#   qu'Élise a servi dans les deux dernières heures : ~0,0001 $ par rappel ;
# - mémoire (bge-m3) chargée au démarrage et gardée : ~1 Go de VRAM tant
#   qu'Élise tourne.
PRECHAUFFER_CACHE = True
GARDER_CACHE_CHAUD = True
INTERVALLE_CACHE_CHAUD_S = 270
CACHE_CHAUD_APRES_ACTIVITE_S = 2 * 3600
PRECHARGER_MEMOIRE = True


# ------------------------------------------------------------
# Voix (étape 1.2, D131 à D133)
# ------------------------------------------------------------

# Pocket TTS, modèle français standard (la variante « 24l » a été écartée, D132).
LANGUE_VOIX = "french"

# Voix de la V0, clonée : seules les 15 premières secondes servent.
CHEMIN_VOIX_SOURCE = DOSSIER_DATA / "voices" / "voix_elise.wav"
DUREE_REFERENCE_VOIX_S = 15
# Fichiers recalculés si la source change (jamais suivis par Git). Leur nom
# reprend la vitesse, pour qu'un changement de vitesse les refasse.
CHEMIN_VOIX_REFERENCE = DOSSIER_DATA / "voices" / "reference_elise.wav"
CHEMIN_VOIX_ETAT = DOSSIER_DATA / "voices" / "voix_elise.safetensors"

# Débit : l'extrait de clonage est accéléré d'autant (même hauteur), et
# Pocket imite son rythme. Choisi à l'oreille le 2026-12-03 : 1,15 (la voix
# parle environ 1,1 fois plus vite ; 1,20 était trop rapide). 1.0 = débit de
# la V0.
VITESSE_VOIX = 1.15

# Taille des blocs envoyés à la carte son : délai maximal d'une coupure,
# hors latence du périphérique.
DUREE_BLOC_AUDIO_S = 0.02

# À la coupure, la voix s'éteint en fondu au lieu de s'arrêter net (jugée
# trop brutale le 2026-12-03). 0 = coupure sèche.
DUREE_FONDU_COUPURE_S = 0.12


# ------------------------------------------------------------
# Historique de conversation
# ------------------------------------------------------------

# Au-delà de HISTORIQUE_MAX_ECHANGES messages de Jonathan, les plus anciens
# sont retirés pour n'en garder que HISTORIQUE_ECHANGES_GARDES. La coupe se
# fait par paquets : le cache du prompt n'est perdu qu'une fois par paquet.
# La mémoire à long terme n'est pas concernée.
HISTORIQUE_MAX_ECHANGES = 20
HISTORIQUE_ECHANGES_GARDES = 12


# ------------------------------------------------------------
# Budget (D96, D98)
# ------------------------------------------------------------

PLAFOND_MENSUEL_EUROS = 20.0
SEUIL_ALERTE_BUDGET = 0.80

# Les prix de l'API sont en dollars. 1 dollar compté pour 1 euro : c'est
# prudent (le dollar vaut en général un peu moins), le compteur surestime
# donc légèrement la dépense.
EUROS_PAR_DOLLAR = 1.0

# Dollars par million de tokens, relevés le 2026-11-03 (prompts de moins de
# 100 000 tokens). cache_ecrit : écriture du cache de 5 minutes.
PRIX_MODELES = {
    "claude-haiku-5-5": {"entree": 0.10, "sortie": 0.50, "cache_lu": 0.01, "cache_ecrit": 0.125},
    "claude-sonnet-5-5": {"entree": 2.00, "sortie": 10.00, "cache_lu": 0.10, "cache_ecrit": 2.50},
    # Repli automatique de Sonnet 5.5 en cas de refus (même prix d'entrée et de sortie).
    "claude-sonnet-5": {"entree": 2.00, "sortie": 10.00, "cache_lu": 0.20, "cache_ecrit": 2.50},
}


# ------------------------------------------------------------
# Journaux
# ------------------------------------------------------------

# False : les journaux ne montrent jamais le contenu des échanges (messages,
# mémoire, résultats d'outils), seulement leur taille. True seulement pour
# diagnostiquer un bug, puis remettre False.
JOURNAUX_DETAILLES = False


# ------------------------------------------------------------
# Réglages personnels
# ------------------------------------------------------------

# config_local.py (jamais suivi par Git) remplace les valeurs ci-dessus, par
# exemple JOURNAUX_DETAILLES = True le temps d'un diagnostic. Modifier ce
# fichier-ci bloquerait les mises à jour (git pull). Modèle :
# config_local.exemple.py.
try:
    from config_local import *  # noqa: F401,F403
except ImportError:
    pass
