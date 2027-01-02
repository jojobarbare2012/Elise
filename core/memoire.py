import sqlite3
from datetime import date, datetime
import json
import ollama
import numpy as np
import re
import time
from functools import lru_cache

import config
from core.journal import apercu

CHEMIN_BDD = config.CHEMIN_MEMOIRE
TYPES_SOUVENIRS = [
    "preference",
    "projet",
    "personnel",
    "contexte",
    "objectif"
]

MODELE_MEMOIRE = config.MODELE_MEMOIRE

# Les prompts mémoire font au plus ~1250 tokens (mesuré le 2026-11-20) : 2048
# suffit et économise ~290 Mo de VRAM face à 4096. En dessous de ~1500,
# Ollama tronquerait silencieusement le début du prompt.
CONTEXTE_MEMOIRE = 2048

# bge-m3 est multilingue : sur 100 souvenirs français de test, le bon
# souvenir sort dans le top 5 à 100 % contre 65 % pour nomic-embed-text.
# Changer de modèle suffit : les souvenirs sont réindexés au démarrage.
# Certains modèles demandent un préfixe (nomic : "search_document: ").
MODELE_EMBEDDING = config.MODELE_EMBEDDING
PREFIXE_DOCUMENT = ""
PREFIXE_REQUETE = ""

# Petit (~700 Mo) : on le garde chargé pendant une conversation pour
# éviter ~2 s de rechargement à chaque message.
# Ollama le décharge seul après ce délai sans appel.
DUREE_MAINTIEN_EMBEDDING = -1 if config.PRECHARGER_MEMOIRE else "5m"

PROMPT_ANALYSE_MEMOIRE = """
Tu lis un message de Jonathan et tu extrais les informations sur lui
qui resteront vraies et utiles dans les jours, semaines ou mois à venir.

=== À RETENIR ===

Dès que Jonathan affirme quelque chose de durable sur lui-même :
- ses proches (famille, couple, amis, animaux) et ce qu'ils font,
- sa santé (allergies, régime, contraintes physiques),
- où il vit, où il va vivre, son travail, ses études,
- ses dates importantes (anniversaire...),
- ses goûts et préférences, y compris sur la façon dont
  l'assistant doit lui répondre,
- ses habitudes, et les CHANGEMENTS d'habitude
  (il a arrêté, il a commencé, il fait désormais...),
- ses projets et objectifs.

Une information future annoncée (déménagement, nouveau travail...)
se retient aussi.

=== RÉPLIQUE D'ÉLISE ===

La dernière réplique d'Élise peut être fournie avant le message.
Elle sert seulement à comprendre une réponse courte de Jonathan.
Ce qu'Élise dit n'est jamais un souvenir, sauf si Jonathan le confirme
ou y répond clairement. Élise ne parle pas de Jonathan quand elle
explique un sujet général.

=== À NE PAS RETENIR ===

- une question ou une demande d'explication,
- une commande pour l'assistant (ouvrir une application, ajouter
  un rendez-vous ou une tâche, mettre un minuteur...),
- la politesse et les banalités (salut, merci, la météo),
- un événement unique sans conséquence durable,
- une activité limitée à aujourd'hui, ce soir ou cette semaine,
- une humeur passagère,
- ce que Jonathan n'a pas réellement affirmé.

=== FORMAT ===

Chaque souvenir :
- contenu : une seule information, en français, compréhensible seule,
  qui nomme Jonathan ;
- type : preference, projet, personnel, contexte ou objectif ;
- importance : faible, moyenne, forte ou critique
  (critique = santé ou sécurité : allergie, maladie, traitement ;
  forte = proches, lieu de vie, régime alimentaire, projet principal,
  préférence de réponse).

Un message peut contenir zéro, un ou plusieurs souvenirs.

=== EXEMPLES ===

Message : « Explique-moi les WebSockets simplement. »
{"souvenirs": []}

Message : « Ajoute dentiste vendredi à 10h dans mon calendrier. »
{"souvenirs": []}

Message : « Je bosse sur mon projet ce soir. »
{"souvenirs": []}

Élise a dit : « Un chat dort environ seize heures par jour. »
Message : « Ah ok, merci. »
{"souvenirs": []}

Élise a dit : « Elle s'appelle comment, ta copine ? »
Message : « Léa. »
{"souvenirs": [
  {"contenu": "La copine de Jonathan s'appelle Léa.", "type": "personnel", "importance": "forte"}
]}

Élise a dit : « Je te tutoie, ça te va ? »
Message : « Oui, toujours. »
{"souvenirs": [
  {"contenu": "Jonathan veut qu'Élise le tutoie.", "type": "preference", "importance": "forte"}
]}

Message : « J'ai oublié de sauvegarder mon fichier. »
{"souvenirs": []}

Message : « J'ai un chat qui s'appelle Pixel. »
{"souvenirs": [
  {"contenu": "Jonathan a un chat nommé Pixel.", "type": "personnel", "importance": "forte"}
]}

Message : « Je suis allergique aux crevettes. »
{"souvenirs": [
  {"contenu": "Jonathan est allergique aux crevettes.", "type": "personnel", "importance": "critique"}
]}

Message : « Je suis devenu végétarien, et ne me mets plus d'emojis
dans tes réponses. »
{"souvenirs": [
  {"contenu": "Jonathan est végétarien.", "type": "personnel", "importance": "forte"},
  {"contenu": "Jonathan ne veut pas d'emojis dans les réponses.", "type": "preference", "importance": "forte"}
]}

Message : « Mon projet principal est de développer Élise, mon IA
personnelle. Je prévois aussi de créer un exosquelette. »
{"souvenirs": [
  {"contenu": "Le projet principal de Jonathan est de développer Élise, son IA personnelle.", "type": "projet", "importance": "forte"},
  {"contenu": "Jonathan prévoit de créer un exosquelette.", "type": "projet", "importance": "moyenne"}
]}

Ne juge pas si un projet est réaliste : s'il est présenté comme réel,
retiens-le.
"""

PROMPT_RELATION_SOUVENIR = """
Tu compares un NOUVEAU souvenir avec des souvenirs EXISTANTS numérotés
[1], [2], etc.

Pour chaque souvenir existant, choisis UNE relation :
- doublon : TOUT ce que dit le nouveau souvenir est déjà dit dans
  l'ancien, même avec d'autres mots (synonymes, ordre différent).
  Si le nouveau ajoute un détail absent de l'ancien (un outil,
  un lieu, une date, une précision), ce n'est PAS un doublon.
- contradiction : les deux ne peuvent pas être vrais en même temps,
  ou le nouveau remplace clairement l'ancien.
- complement : même sujet, les deux peuvent être vrais ensemble,
  et l'un apporte une information que l'autre n'a pas.
- aucun_conflit : pas de lien direct.

Règles :
- Pour chaque identifiant, écris d'abord une raison courte
  (une phrase), puis la relation.
- Si deux souvenirs donnent des valeurs différentes à une chose
  unique (le projet principal, la ville où il habite...),
  c'est une contradiction.
- Deux souvenirs sur des personnes différentes (Jonathan et son frère,
  par exemple) ne sont jamais une contradiction ni un doublon.
- Si le nouveau souvenir change le statut d'une information
  (envisagé → réel, secondaire → principal, ancien → actuel),
  ce n'est PAS un doublon.
- Ne recopie pas les souvenirs.

Exemple :

Nouveau souvenir :
« Jonathan a un chien qui s'appelle Rex. »

Souvenirs existants :
[7] Le chien de Jonathan se nomme Rex.
[8] Jonathan n'a aucun animal de compagnie.
[9] Le chien de Jonathan est un berger allemand.
[10] Jonathan joue aux échecs.

Réponse :
{"relations": {
  "7": {"raison": "Même chien, même nom, simplement reformulé.", "relation": "doublon"},
  "8": {"raison": "Il ne peut pas avoir un chien et aucun animal.", "relation": "contradiction"},
  "9": {"raison": "Même chien, la race est une information en plus.", "relation": "complement"},
  "10": {"raison": "Les échecs n'ont aucun rapport avec le chien.", "relation": "aucun_conflit"}
}}

Autre exemple, avec une personne différente :

Nouveau souvenir :
« Le père de Jonathan habite à Brest. »

Souvenirs existants :
[11] Jonathan habite à Paris.

Réponse :
{"relations": {
  "11": {"raison": "Le père et Jonathan sont deux personnes différentes.", "relation": "aucun_conflit"}
}}
"""

PROMPT_CORRECTION_MEMOIRE = """
La réponse suivante devait respecter exactement le format de mémoire demandé.

Corrige la réponse afin qu'elle respecte toutes ces règles :

- Retourne uniquement un JSON valide.
- La racine doit contenir la clé "souvenirs".
- "souvenirs" doit être une liste.
- Chaque souvenir doit avoir exactement :
  - "contenu" : chaîne non vide
  - "type" : preference, projet, personnel, contexte ou objectif
  - "importance" : faible, moyenne, forte ou critique
- L'importance ne doit jamais être un nombre.
- N'invente aucune nouvelle information.
- Conserve le sens du contenu original.
- Retourne uniquement le JSON corrigé.
"""

RELATIONS_SOUVENIRS = {
    "doublon",
    "contradiction",
    "complement",
    "aucun_conflit"
}

# Calibrés pour bge-m3, à revoir si le modèle d'embedding change.
SEUIL_PERTINENCE = 0.40
SEUIL_CONFLIT = 0.70
SEUIL_DOUBLON = 0.93

NIVEAUX_IMPORTANCE = {
    "faible": 3,
    "moyenne": 5,
    "forte": 8,
    "critique": 10
}

# Le socle occupe le prompt à chaque message : on le garde court.
TAILLE_MAX_SOCLE = 15

def initialiser_memoire():
    connexion = sqlite3.connect(CHEMIN_BDD)
    curseur = connexion.cursor()
    curseur.execute(
        """
        CREATE TABLE IF NOT EXISTS souvenirs(
                                                id INTEGER PRIMARY KEY AUTOINCREMENT,
                                                contenu TEXT NOT NULL,
                                                type TEXT NOT NULL,
                                                importance INT NOT NULL,
                                                date_ajout TEXT NOT NULL, 
                                                date_modification TEXT NOT NULL,
                                                actif INT NOT NULL,
                                                source TEXT NOT NULL,
                                                embedding TEXT NOT NULL
        )
        """
    )
    curseur.execute(
        """
        CREATE TABLE IF NOT EXISTS modifications_memoire_en_attente (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nouveau_souvenir TEXT NOT NULL,
            anciens_ids TEXT NOT NULL,
            date_creation TEXT NOT NULL
        )
        """
    )
    # Journal brut des conversations : rien n'est filtré ni résumé, pour
    # pouvoir relancer l'extraction plus tard avec un meilleur modèle.
    curseur.execute(
        """
        CREATE TABLE IF NOT EXISTS echanges (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            role TEXT NOT NULL,
            contenu TEXT NOT NULL,
            source TEXT NOT NULL
        )
        """
    )
    # Recherche par mots exacts dans le journal, sans dépendance.
    curseur.execute(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS echanges_recherche
        USING fts5(
            contenu,
            content='echanges',
            content_rowid='id',
            tokenize="unicode61 remove_diacritics 2"
        )
        """
    )
    curseur.execute(
        """
        CREATE TRIGGER IF NOT EXISTS echanges_indexer
        AFTER INSERT ON echanges
        BEGIN
            INSERT INTO echanges_recherche(rowid, contenu)
            VALUES (new.id, new.contenu);
        END
        """
    )
    colonnes = [
        colonne[1]
        for colonne in curseur.execute("PRAGMA table_info(souvenirs)")
    ]

    if "modele_embedding" not in colonnes:
        curseur.execute(
            """
            ALTER TABLE souvenirs
            ADD COLUMN modele_embedding TEXT NOT NULL DEFAULT ''
            """
        )

    # La question de confirmation n'existe qu'en mémoire vive : après un
    # redémarrage plus rien ne peut confirmer ces lignes, on les retire.
    curseur.execute("DELETE FROM modifications_memoire_en_attente")

    if curseur.rowcount:
        print(
            f"[MEMOIRE] {curseur.rowcount} modification(s) en attente "
            "abandonnée(s) au redémarrage.",
            flush=True
        )

    connexion.commit()
    connexion.close()

    try:
        reindexer_souvenirs()

    except Exception as erreur:
        # Ollama absent : on retentera au prochain démarrage. D'ici là,
        # seuls les souvenirs déjà indexés sont trouvés.
        print("[MEMOIRE] Réindexation impossible :", repr(erreur), flush=True)

def reindexer_souvenirs():
    """Recalcule les embeddings produits par un autre modèle."""
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT id, contenu
        FROM souvenirs
        WHERE modele_embedding != ?
        """,
        (MODELE_EMBEDDING,)
    )

    souvenirs = curseur.fetchall()

    for souvenir in souvenirs:
        embedding = generer_embedding_souvenir(souvenir["contenu"])

        curseur.execute(
            """
            UPDATE souvenirs
            SET embedding = ?,
                modele_embedding = ?
            WHERE id = ?
            """,
            (
                json.dumps(embedding),
                MODELE_EMBEDDING,
                souvenir["id"]
            )
        )
        connexion.commit()

    connexion.close()

    if souvenirs:
        print(
            f"[MEMOIRE] {len(souvenirs)} souvenirs réindexés "
            f"avec {MODELE_EMBEDDING}.",
            flush=True
        )

def enregistrer_echange(role: str, contenu: str, source: str):
    """Ajoute un message au journal (date locale, à la seconde)."""
    connexion = sqlite3.connect(CHEMIN_BDD)
    curseur = connexion.cursor()

    curseur.execute(
        """
        INSERT INTO echanges(date, role, contenu, source)
        VALUES (?, ?, ?, ?)
        """,
        (
            datetime.now().isoformat(timespec="seconds"),
            role,
            contenu,
            source
        )
    )

    connexion.commit()
    connexion.close()

def rechercher_echanges(recherche="", debut=None, fin=None, limite=8):
    """
    Cherche dans le journal, par mots et/ou par période [debut, fin[.
    Le message en cours, déjà journalisé, est exclu.
    """
    mots = [
        mot
        for mot in re.findall(r"\w+", recherche.lower())
        if len(mot) >= 3
    ]

    conditions = ["e.id < (SELECT MAX(id) FROM echanges)"]
    parametres = []
    jointure = ""
    ordre = "e.id DESC"

    if mots:
        jointure = (
            "JOIN echanges_recherche r ON r.rowid = e.id "
            "AND echanges_recherche MATCH ?"
        )
        parametres.append(
            " OR ".join(f'"{mot}"*' for mot in mots)
        )
        ordre = "r.rank"

    if debut:
        conditions.append("e.date >= ?")
        parametres.append(debut)

    if fin:
        conditions.append("e.date < ?")
        parametres.append(fin)

    parametres.append(limite)

    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        f"""
        SELECT e.date, e.role, e.contenu
        FROM echanges e
        {jointure}
        WHERE {" AND ".join(conditions)}
        ORDER BY {ordre}
        LIMIT ?
        """,
        parametres
    )

    echanges = [dict(echange) for echange in curseur.fetchall()]
    connexion.close()

    return echanges

def trouver_souvenir_actif(id_souvenir: int):
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT *
        FROM souvenirs
        WHERE id = ?
          AND actif = 1
        """,
        (id_souvenir,)
    )

    souvenir = curseur.fetchone()
    connexion.close()

    return souvenir

def trouver_candidats_conflit(nouveau_souvenir):
    vecteur_nouveau = vecteur_unitaire(
        generer_embedding_souvenir(nouveau_souvenir["contenu"])
    )

    candidats = []

    # Tous types confondus : « habite à Nantes » (contexte) et « a déménagé
    # à Lyon » (personnel) se contredisent même classés différemment.
    for souvenir in lister_souvenirs_actifs():

        score = similarite_cosinus(
            lire_vecteur(souvenir["embedding"]),
            vecteur_nouveau
        )

        if score >= SEUIL_CONFLIT:
            candidats.append({
                "souvenir": souvenir,
                "score": score
            })

    candidats.sort(
        key=lambda candidat: candidat["score"],
        reverse=True
    )

    return candidats[:10]

def ajouter_souvenir(contenu:str, type_souvenir:str, importance:int, source:str):
    if souvenir_existe_deja(contenu):
        return False
    if type_souvenir not in TYPES_SOUVENIRS:
        raise ValueError(
            f"Type de souvenir invalide : {type_souvenir}"
        )

    if not 1 <= importance <= 10:
        raise ValueError(
            "L'importance doit être comprise entre 1 et 10."
        )
    embedding = generer_embedding_souvenir(contenu)
    embedding_json = json.dumps(embedding)
    date_du_jour = date.today().isoformat()
    connexion = sqlite3.connect(CHEMIN_BDD)
    curseur = connexion.cursor()
    curseur.execute(
        """
        INSERT INTO souvenirs(contenu,
                              type,
                              importance,
                              date_ajout,
                              date_modification,
                              actif,
                              source,
                              embedding,
                              modele_embedding)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            contenu,
            type_souvenir,
            importance,
            date_du_jour,
            date_du_jour,
            1,
            source,
            embedding_json,
            MODELE_EMBEDDING
        )
    )
    connexion.commit()
    connexion.close()
    return True

def lister_souvenirs_actifs():
    # Des vecteurs d'un autre modèle ne sont pas comparables : tant
    # qu'un souvenir n'est pas réindexé, il est ignoré par les recherches.
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory= sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT *
        FROM souvenirs
        WHERE actif = 1
          AND modele_embedding = ?
        """,
        (MODELE_EMBEDDING,)
    )

    souvenirs = curseur.fetchall()

    connexion.close()

    return souvenirs

def lister_socle():
    """
    Souvenirs injectés à chaque message, même sans rapport avec lui :
    une préférence de réponse ou une allergie compte toujours.
    """
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT *
        FROM souvenirs
        WHERE actif = 1
          AND (
              importance >= ?
              OR (type = 'preference' AND importance >= ?)
          )
        ORDER BY importance DESC, date_modification DESC
        LIMIT ?
        """,
        (
            NIVEAUX_IMPORTANCE["critique"],
            NIVEAUX_IMPORTANCE["forte"],
            TAILLE_MAX_SOCLE
        )
    )

    socle = curseur.fetchall()
    connexion.close()

    return socle

def parser_reponse_memoire(contenu: str):
    try:
        return json.loads(contenu)

    except json.JSONDecodeError:
        return None

def construire_schema_analyse_memoire():
    """Schéma JSON imposé à Ollama pour l'extraction des souvenirs."""
    return {
        "type": "object",
        "properties": {
            "souvenirs": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "contenu": {"type": "string", "maxLength": 300},
                        "type": {
                            "type": "string",
                            "enum": list(TYPES_SOUVENIRS)
                        },
                        "importance": {
                            "type": "string",
                            "enum": list(NIVEAUX_IMPORTANCE)
                        }
                    },
                    "required": ["contenu", "type", "importance"]
                }
            }
        },
        "required": ["souvenirs"]
    }


def formater_message_analyse(message, contexte=None):
    """
    Ajoute la dernière réplique d'Élise : sans elle, une réponse
    comme « Léa. » ne veut rien dire.
    """
    if not contexte:
        return f"Message : « {message} »"

    return (
        f"Élise a dit : « {contexte} »\n"
        f"Message : « {message} »"
    )


def analyser_message_pour_memoire(message, contexte=None):
    schema = construire_schema_analyse_memoire()

    reponse = ollama.chat(
        model=MODELE_MEMOIRE,
        messages=[
            {
                "role": "system",
                "content": PROMPT_ANALYSE_MEMOIRE
            },
            {
                "role": "user",
                "content": formater_message_analyse(message, contexte)
            }
        ],
        format=schema,
        options={
            "temperature": 0,
            "num_ctx": CONTEXTE_MEMOIRE
        },
        think=False,
        keep_alive = 0,
    )
    contenu = reponse.message.content
    print(
        "[MEMOIRE] Analyse brute :",
        apercu(contenu),
        flush=True
    )

    analyse = parser_reponse_memoire(contenu)

    print(
        "[MEMOIRE] Analyse parsée :",
        apercu(analyse),
        flush=True
    )
    if analyse is not None and valider_analyse_memoire(analyse):
        for souvenir in analyse["souvenirs"]:
            souvenir["importance"] = convertir_importance(
                souvenir["importance"]
            )

        return analyse

    reponse_correction = ollama.chat(
        model=MODELE_MEMOIRE,
        messages=[
            {
                "role": "system",
                "content": PROMPT_CORRECTION_MEMOIRE
            },
            {
                "role": "user",
                "content": contenu
            }
        ],
        format=schema,
        options={
            "temperature": 0,
            "num_ctx": CONTEXTE_MEMOIRE
        },
        think=False,
        keep_alive=0,
    )

    analyse_corrigee = parser_reponse_memoire(
        reponse_correction.message.content
    )

    if (
            analyse_corrigee is not None
            and valider_analyse_memoire(analyse_corrigee)
    ):
        for souvenir in analyse_corrigee["souvenirs"]:
            souvenir["importance"] = convertir_importance(
                souvenir["importance"]
            )

        return analyse_corrigee

    print(
        "[MEMOIRE] Analyse invalide après seconde tentative :",
        apercu(reponse_correction.message.content)
    )

    return {
        "souvenirs": []
    }

def convertir_importance(importance: str) -> int:
    if importance not in NIVEAUX_IMPORTANCE:
        raise ValueError(
            f"Niveau d'importance invalide : {importance}"
        )

    return NIVEAUX_IMPORTANCE[importance]

def valider_analyse_memoire(analyse):
    if not isinstance(analyse, dict):
        return False

    if "souvenirs" not in analyse:
        return False

    souvenirs = analyse["souvenirs"]

    if not isinstance(souvenirs, list):
        return False

    for souvenir in souvenirs:
        if not isinstance(souvenir, dict):
            return False

        if "contenu" not in souvenir:
            return False

        if "type" not in souvenir:
            return False

        if "importance" not in souvenir:
            return False

        if not isinstance(souvenir["contenu"], str):
            return False

        if not souvenir["contenu"].strip():
            return False

        if not isinstance(souvenir["type"], str):
            return False

        if souvenir["type"] not in TYPES_SOUVENIRS:
            return False

        if not isinstance(souvenir["importance"], str):
            return False

        if souvenir["importance"] not in NIVEAUX_IMPORTANCE:
            return False

    return True


def normaliser_contenu(contenu: str) -> str:
    return " ".join(
        contenu
        .strip()
        .lower()
        .split()
    )


def souvenir_existe_deja(contenu: str) -> bool:
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT contenu
        FROM souvenirs
        WHERE actif = 1
        """
    )

    souvenirs = curseur.fetchall()
    connexion.close()

    contenu_normalise = normaliser_contenu(contenu)

    for souvenir in souvenirs:
        if normaliser_contenu(souvenir["contenu"]) == contenu_normalise:
            return True

    return False


def generer_embedding(texte: str):
    reponse = ollama.embeddings(
        model=MODELE_EMBEDDING,
        prompt=texte,
        keep_alive=DUREE_MAINTIEN_EMBEDDING,
    )

    return reponse["embedding"]

def generer_embedding_souvenir(texte: str):
    return generer_embedding(
        f"{PREFIXE_DOCUMENT}{texte}"
    )


def generer_embeddings_requetes(textes):
    """
    Plusieurs requêtes en un seul appel à Ollama (étape 1.6 : deux appels
    l'un après l'autre coûtaient environ 0,2 s avant chaque réponse).
    /api/embed renvoie des vecteurs normalisés : sans effet sur la
    similarité cosinus utilisée ici.
    """
    reponse = ollama.embed(
        model=MODELE_EMBEDDING,
        input=[f"{PREFIXE_REQUETE}{texte}" for texte in textes],
        keep_alive=DUREE_MAINTIEN_EMBEDDING,
    )

    return list(reponse["embeddings"])

@lru_cache(maxsize=2048)
def lire_vecteur(embedding):
    """
    Vecteur unitaire d'un souvenir, depuis son texte JSON. Gardé en mémoire :
    relire tous les souvenirs à chaque question prenait de plus en plus de
    temps avec leur nombre.
    """
    return vecteur_unitaire(json.loads(embedding))


def vecteur_unitaire(valeurs):
    vecteur = np.asarray(valeurs, dtype=np.float64)
    norme = np.linalg.norm(vecteur)
    vecteur = vecteur / norme if norme else vecteur
    # Partagé par le cache : personne ne doit le modifier.
    vecteur.flags.writeable = False

    return vecteur


def similarite_cosinus(a, b):
    """a et b : vecteurs unitaires (lire_vecteur, vecteur_unitaire)."""
    return float(np.dot(a, b))


def trouver_souvenirs_similaires(nouveau_contenu, message_precedent=None):
    """
    Cherche avec le message seul et, si possible, avec le message
    précédent : « Et lui il fait quoi ? » ne veut rien dire tout seul,
    et garder les deux recherches ne pénalise pas un changement de sujet.
    """
    requetes = [nouveau_contenu]

    if message_precedent:
        requetes.append(f"{message_precedent} {nouveau_contenu}")

    embeddings_requetes = [
        vecteur_unitaire(embedding)
        for embedding in generer_embeddings_requetes(requetes)
    ]
    souvenirs = lister_souvenirs_actifs()

    candidats = []

    for souvenir in souvenirs:
        embedding_souvenir = lire_vecteur(souvenir["embedding"])

        score = max(
            similarite_cosinus(embedding_souvenir, embedding_requete)
            for embedding_requete in embeddings_requetes
        )

        candidats.append({
            "souvenir": souvenir,
            "score": score
        })

    candidats.sort(
        key=lambda candidat: candidat["score"],
        reverse=True
    )

    return [
        candidat
        for candidat in candidats[:5]
        if candidat["score"] >= SEUIL_PERTINENCE
    ]

def formater_donnees_relation(nouveau_souvenir, candidats):
    """
    Présente les souvenirs en texte numéroté plutôt qu'en JSON :
    avec une entrée JSON, qwen3:4b avait tendance à la recopier
    au lieu de répondre.
    """
    lignes = [
        "Nouveau souvenir :",
        f"« {nouveau_souvenir['contenu']} »",
        "",
        "Souvenirs existants :",
    ]

    for candidat in candidats:
        lignes.append(
            f"[{candidat['souvenir']['id']}] {candidat['souvenir']['contenu']}"
        )

    return "\n".join(lignes)


def construire_schema_relations(candidats):
    """
    Schéma JSON imposé à Ollama : une clé obligatoire par candidat
    (impossible d'en oublier ou d'en répéter un), chacune avec une
    raison courte écrite AVANT la relation, qui doit être autorisée.
    """
    ids = [str(candidat["souvenir"]["id"]) for candidat in candidats]

    schema_relation = {
        "type": "object",
        "properties": {
            "raison": {
                "type": "string",
                "maxLength": 200
            },
            "relation": {
                "type": "string",
                "enum": sorted(RELATIONS_SOUVENIRS)
            }
        },
        "required": ["raison", "relation"]
    }

    return {
        "type": "object",
        "properties": {
            "relations": {
                "type": "object",
                "properties": {
                    identifiant: schema_relation
                    for identifiant in ids
                },
                "required": ids
            }
        },
        "required": ["relations"]
    }


def convertir_reponse_relations(contenu, candidats):
    """
    Convertit la réponse {"relations": {"1": {"raison", "relation"}}}
    au format attendu par traiter_nouveau_souvenir :
    {"relations": [{"id": 1, "relation": "..."}]}.
    Retourne None si la réponse est inutilisable.
    """
    donnees = parser_reponse_memoire(contenu)

    if not isinstance(donnees, dict):
        return None

    relations = donnees.get("relations")

    if not isinstance(relations, dict):
        return None

    resultat = []

    for candidat in candidats:
        identifiant = candidat["souvenir"]["id"]
        element = relations.get(str(identifiant))

        if not isinstance(element, dict):
            return None

        print(
            f"[RELATION] [{identifiant}] {element.get('relation')} "
            f"— {apercu(element.get('raison'))}",
            flush=True
        )

        resultat.append({
            "id": identifiant,
            "relation": element.get("relation")
        })

    analyse = {"relations": resultat}

    if not valider_relations_souvenirs(analyse):
        return None

    return analyse


def analyser_relation_souvenir(nouveau_souvenir, candidats):
    donnees = formater_donnees_relation(nouveau_souvenir, candidats)
    schema = construire_schema_relations(candidats)
    print("[RELATION] appel Qwen 1...", flush=True)
    debut = time.perf_counter()

    # Première tentative
    reponse = ollama.chat(
        model=MODELE_MEMOIRE,
        messages=[
            {
                "role": "system",
                "content": PROMPT_RELATION_SOUVENIR
            },
            {
                "role": "user",
                "content": donnees
            }
        ],
        format=schema,
        options={
            "temperature": 0,
            "num_ctx": CONTEXTE_MEMOIRE
        },
        think=False,
        keep_alive=0,

    )
    print(
        f"[RELATION] Qwen 1 terminé en "
        f"{time.perf_counter() - debut:.2f}s",
        flush=True
    )
    print(
        "[RELATION] réponse brute :",
        apercu(reponse.message.content),
        flush=True
    )
    analyse = convertir_reponse_relations(
        reponse.message.content,
        candidats
    )
    print(
        "[RELATION] analyse convertie :",
        apercu(analyse),
        flush=True
    )

    if analyse is not None:
        return analyse
    print("[RELATION] première réponse invalide, retry...", flush=True)

    # Seconde tentative : mêmes réglages que la première
    # (sans think=False, Qwen3 réfléchissait jusqu'à ~30 s ici).
    reponse_correction = ollama.chat(
        model=MODELE_MEMOIRE,
        messages=[
            {
                "role": "system",
                "content": PROMPT_RELATION_SOUVENIR
            },
            {
                "role": "user",
                "content": (
                    donnees
                    + "\n\nTa réponse précédente était invalide. "
                    "Pour chaque identifiant entre crochets, donne une "
                    "raison courte puis une relation."
                )
            }
        ],
        format=schema,
        options={
            "temperature": 0,
            "num_ctx": CONTEXTE_MEMOIRE
        },
        think=False,
        keep_alive=0,
    )

    return convertir_reponse_relations(
        reponse_correction.message.content,
        candidats
    )


def valider_relations_souvenirs(analyse):
    if not isinstance(analyse, dict):
        return False

    if "relations" not in analyse:
        return False

    relations = analyse["relations"]

    if not isinstance(relations, list):
        return False

    for relation in relations:
        if not isinstance(relation, dict):
            return False

        if "id" not in relation:
            return False

        if "relation" not in relation:
            return False

        if not isinstance(relation["id"], int):
            return False

        if not isinstance(relation["relation"], str):
            return False

        if relation["relation"] not in RELATIONS_SOUVENIRS:
            return False

    return True

def traiter_nouveau_souvenir(nouveau_souvenir):
    contenu = nouveau_souvenir["contenu"]
    type_souvenir = nouveau_souvenir["type"]
    importance = nouveau_souvenir["importance"]

    print(
        "[MEMOIRE] Nouveau souvenir :",
        apercu(nouveau_souvenir)
    )

    candidats = trouver_candidats_conflit(
        nouveau_souvenir
    )

    print(
        "[MEMOIRE] Candidats conflit :",
        [
            (
                apercu(candidat["souvenir"]["contenu"]),
                round(candidat["score"], 3)
            )
            for candidat in candidats
        ]
    )

    if not candidats:
        return ajouter_souvenir(
            contenu,
            type_souvenir,
            importance,
            "utilisateur"
        )

    analyse = analyser_relation_souvenir(
        nouveau_souvenir,
        candidats
    )

    if analyse is None:
        print("[MEMOIRE] Impossible d'analyser les relations.")
        return None

    relations = analyse["relations"]

    # 1. Si un doublon existe, inutile d'aller plus loin. Le texte doit
    # être très proche : qwen3:4b appelle parfois doublon une information
    # nouvelle sur le même sujet, qui serait alors perdue.
    scores = {
        candidat["souvenir"]["id"]: candidat["score"]
        for candidat in candidats
    }

    for relation in relations:
        if (
                relation["relation"] == "doublon"
                and scores[relation["id"]] >= SEUIL_DOUBLON
        ):
            return False

    # 2. Récupération de toutes les contradictions.
    contradictions = []

    for relation in relations:
        if relation["relation"] != "contradiction":
            continue

        ancien_souvenir = next(
            (
                candidat["souvenir"]
                for candidat in candidats
                if candidat["souvenir"]["id"] == relation["id"]
            ),
            None
        )

        if ancien_souvenir is not None:
            contradictions.append(ancien_souvenir)

    # 3. Pas de contradiction :
    # complément / aucun_conflit => on peut ajouter.
    if not contradictions:
        return ajouter_souvenir(
            contenu,
            type_souvenir,
            importance,
            "utilisateur"
        )

    # 4. Une contradiction importante suffit
    # à demander confirmation avant toute modification.

    confirmation_requise = (
        any(
            souvenir["importance"] >= 8
            for souvenir in contradictions
        )
    )

    if confirmation_requise:
        id_modification = enregistrer_modification_en_attente(
            nouveau_souvenir,
            contradictions
        )

        return {
            "statut": "confirmation_requise",
            "id_modification": id_modification,
            "anciens_souvenirs": [
                dict(souvenir)
                for souvenir in contradictions
            ],
            "nouveau_souvenir": nouveau_souvenir
        }

    # 5. Sinon, on désactive tous les souvenirs remplacés.
    for souvenir in contradictions:
        desactiver_souvenir(
            souvenir["id"]
        )

    return ajouter_souvenir(
        contenu,
        type_souvenir,
        importance,
        "utilisateur"
    )


def desactiver_souvenir(id_souvenir: int):
    connexion = sqlite3.connect(CHEMIN_BDD)
    curseur = connexion.cursor()

    curseur.execute(
        """
        UPDATE souvenirs
        SET actif = 0,
            date_modification = ?
        WHERE id = ?
        """,
        (
            date.today().isoformat(),
            id_souvenir
        )
    )

    connexion.commit()
    connexion.close()

def enregistrer_modification_en_attente(
    nouveau_souvenir: dict,
    anciens_souvenirs
):
    date_creation = date.today().isoformat()

    anciens_ids = [
        souvenir["id"]
        for souvenir in anciens_souvenirs
    ]

    connexion = sqlite3.connect(CHEMIN_BDD)
    curseur = connexion.cursor()

    curseur.execute(
        """
        INSERT INTO modifications_memoire_en_attente(
            nouveau_souvenir,
            anciens_ids,
            date_creation
        )
        VALUES (?, ?, ?)
        """,
        (
            json.dumps(
                nouveau_souvenir,
                ensure_ascii=False
            ),
            json.dumps(anciens_ids),
            date_creation
        )
    )

    id_modification = curseur.lastrowid

    connexion.commit()
    connexion.close()

    return id_modification

def appliquer_modification_en_attente(
    id_modification: int
):
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT *
        FROM modifications_memoire_en_attente
        WHERE id = ?
        """,
        (id_modification,)
    )

    modification = curseur.fetchone()

    if modification is None:
        connexion.close()
        return False

    nouveau_souvenir = json.loads(
        modification["nouveau_souvenir"]
    )

    anciens_ids = json.loads(
        modification["anciens_ids"]
    )

    connexion.close()

    for id_souvenir in anciens_ids:
        desactiver_souvenir(id_souvenir)

    ajouter_souvenir(
        nouveau_souvenir["contenu"],
        nouveau_souvenir["type"],
        nouveau_souvenir["importance"],
        "utilisateur"
    )

    annuler_modification_en_attente(
        id_modification
    )

    return True


def annuler_modification_en_attente(
    id_modification: int
):
    connexion = sqlite3.connect(CHEMIN_BDD)
    curseur = connexion.cursor()

    curseur.execute(
        """
        DELETE FROM modifications_memoire_en_attente
        WHERE id = ?
        """,
        (id_modification,)
    )

    connexion.commit()
    connexion.close()

    return curseur.rowcount > 0

def recuperer_derniere_modification_en_attente():
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT *
        FROM modifications_memoire_en_attente
        ORDER BY id DESC
        LIMIT 1
        """
    )

    modification = curseur.fetchone()

    connexion.close()

    if modification is None:
        return None

    return dict(modification)

def lister_tous_souvenirs():
    connexion = sqlite3.connect(CHEMIN_BDD)
    connexion.row_factory = sqlite3.Row
    curseur = connexion.cursor()

    curseur.execute(
        """
        SELECT id, contenu, importance, actif, date_modification
        FROM souvenirs
        ORDER BY id
        """
    )

    souvenirs = curseur.fetchall()
    connexion.close()

    return souvenirs

if __name__ == "__main__":
    souvenirs = lister_tous_souvenirs()

    print("=== SOUVENIRS ===")
    for souvenir in souvenirs:
        print(dict(souvenir))

    print("\n=== MODIFICATION EN ATTENTE ===")
    print(
        recuperer_derniere_modification_en_attente()
    )