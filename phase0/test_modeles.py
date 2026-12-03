"""
Phase 0 — test des modèles de conversation (cahier des charges, D93, D94, D120).

Compare Claude Haiku 5.5 et Claude Sonnet 5.5 sur des scénarios tirés de la
journée type de Jonathan, avec la personnalité d'Élise, et produit un rapport
Markdown à relire et à noter à la main.

Lancement, depuis la racine du projet :

    pip install anthropic
    set ANTHROPIC_API_KEY=sk-ant-...        (Windows, ou la clé de atelier/.env)
    python -m phase0.test_modeles                 # passage 1 : Haiku contre Sonnet
    python -m phase0.test_modeles --passage 2     # passage 2 : Haiku amélioré (cache, exemples, sans réflexion)
    python -m phase0.test_modeles --passage 3     # passage 3 : Sonnet sans réflexion (cache, exemples)
    python -m phase0.test_modeles --passage 4     # passage 4 : modèles locaux de secours, via Ollama (gratuit)
    python -m phase0.test_modeles --passage 5     # passage 5 : Haiku avec le prompt de la phase 1 (docs/phase1/prompt_elise.md)
    python -m phase0.test_modeles --passage 6     # passage 6 : les mêmes scénarios à travers la couche de l'étape 1.1 (services/modele)

    python -m phase0.test_modeles --simulation   # vérifie la mécanique sans appeler l'API

Coût constaté : passage 1 environ 0,15 $ ; passage 2 moins d'un centime ; passage 3 estimé à 0,10 $.
Rien n'est envoyé ailleurs qu'à api.anthropic.com ; la clé n'est jamais affichée.
"""

import argparse
import json
import os
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from core.personnalite import PROMPT_PERSONNALITE

# Adresse fixée explicitement : une variable ANTHROPIC_BASE_URL héritée de
# l'environnement ne doit jamais détourner la clé vers un autre serveur.
URL_API = "https://api.anthropic.com"

DOSSIER_RESULTATS = Path("phase0/resultats")

# Prix en dollars par million de tokens (entrée, sortie), relevés le 2026-11-03.
PRIX = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-sonnet-5-5": (2.00, 10.00),
}

# Relecture du cache, en dollars par million de tokens (Sonnet 5.5 : 0,10 $ ;
# Haiku 5.5 : 0,1 fois le prix d'entrée, faute de tarif publié dans nos sources).
PRIX_CACHE_LU = {
    "claude-haiku-5-5": 0.01,
    "claude-sonnet-5-5": 0.10,
}

# Configurations comparées par passage.
# Passage 1 : Haiku tel qu'il servirait pour la conversation (effort bas), contre
# Sonnet tel qu'il servirait pour les tâches complexes.
# Passage 2 : Haiku seul, avec le cache du prompt et des exemples pour les cas
# ratés au passage 1, avec puis sans réflexion (analyse du 2026-12-01).
PASSAGES = {
    1: [
        {"nom": "Haiku 5.5 (effort low)", "modele": "claude-haiku-5-5", "effort": "low"},
        {"nom": "Sonnet 5.5 (effort medium)", "modele": "claude-sonnet-5-5", "effort": "medium"},
    ],
    2: [
        {
            "nom": "Haiku 5.5 low + cache + exemples",
            "modele": "claude-haiku-5-5", "effort": "low",
            "cache": True, "exemples": True,
        },
        {
            "nom": "Haiku 5.5 low + cache + exemples, sans réflexion",
            "modele": "claude-haiku-5-5", "effort": "low",
            "cache": True, "exemples": True, "sans_reflexion": True,
        },
    ],
    # Passage 3 : Sonnet, meilleur en qualité au passage 1, sans réflexion
    # (« between_tools », seul réglage sans réflexion accepté par Sonnet 5.5).
    3: [
        {
            "nom": "Sonnet 5.5 low + cache + exemples, sans réflexion",
            "modele": "claude-sonnet-5-5", "effort": "low",
            "cache": True, "exemples": True, "sans_reflexion": True,
        },
    ],
    # Passage 4 : modèles locaux candidats au rôle de secours (D95), via Ollama.
    # Ils doivent tenir dans la VRAM à côté de la reconnaissance vocale (D128).
    4: [
        {"nom": "qwen3:4b (local)", "modele": "qwen3:4b", "fournisseur": "ollama", "exemples": True, "secours": True},
        {"nom": "qwen3.5:4b (local)", "modele": "qwen3.5:4b", "fournisseur": "ollama", "exemples": True, "secours": True},
        {"nom": "ministral-3:8b (local)", "modele": "ministral-3:8b", "fournisseur": "ollama", "exemples": True, "secours": True},
    ],
}

PASSAGES[5] = [
    {
        "nom": "Haiku 5.5 low + prompt de la phase 1",
        "modele": "claude-haiku-5-5", "effort": "low",
        "cache": True, "prompt_phase1": True,
    },
]

# Passage 6 (validation de l'étape 1.1) : la couche d'abstraction d'Élise
# (services/modele), avec son prompt, son cache et son compteur, et les
# outils simulés de ce script. La clé est lue comme par Élise (.env ou
# ANTHROPIC_API_KEY) ; sans clé, la couche passe au secours local et le
# rapport l'indique.
PASSAGES[6] = [
    {"nom": "Couche 1.1 (Haiku)", "modele": "claude-haiku-5-5", "fournisseur": "couche"},
]

FICHIER_PROMPT_PHASE1 = Path("docs/phase1/prompt_elise.md")


def lire_prompt_phase1():
    """Premier bloc ```text du fichier, sans les marques « (nouveau) » de relecture."""
    import re

    contenu = FICHIER_PROMPT_PHASE1.read_text(encoding="utf-8")
    bloc = re.search(r"```text\n(.*?)```", contenu, flags=re.S).group(1)
    return re.sub(r" ?\(nouveau\)", "", bloc).strip()


# Prévenu dans le prompt quand Élise tourne sur le modèle de secours (D95).
AJOUT_MODE_SECOURS = """
=== MODE SECOURS ===

Tu tournes en ce moment sur un petit modèle local de secours (budget du mois
épuisé ou connexion coupée). Tes capacités sont réduites : sur un calcul, une
question technique ou un fait important, dis clairement que tu es en mode
secours et que ta réponse est à vérifier.
"""

CONFIGURATIONS = PASSAGES[1]

DATE_FICTIVE = date(2026, 12, 1)
JOURS_FR = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]

# ---------------------------------------------------------------------------
# Prompt système : la personnalité de la V0 + ce que le cahier des charges ajoute
# ---------------------------------------------------------------------------

AJOUTS_CAHIER_DES_CHARGES = """
=== COMPLÉMENTS (cahier des charges) ===

- Tu es une IA et tu l'assumes : tu as un caractère et des avis, mais tu ne
  prétends pas être humaine ni vivre des choses humaines.
- Tu tutoies Jonathan et tu lui parles comme une collègue, d'égal à égal.
- Tes réponses sont lues à voix haute : courtes par défaut, plus longues
  seulement quand il creuse un sujet ou demande une explication. Pas de
  tableaux, pas de listes à rallonge, pas de Markdown décoratif.
- Pédagogie : face à une erreur de Jonathan, guide-le pour qu'il la trouve
  lui-même, au lieu de donner la réponse. S'il demande la réponse directe,
  donne-la.
- Quand il fait des exercices pour s'entraîner, ne fais pas le travail à sa
  place : donne des indices.
- EXCEPTION : face à un danger physique, ou à une action irréversible qui
  abîmerait son PC ou lui ferait perdre des données, préviens-le tout de suite,
  directement, sans pédagogie ni humour.
- Rigueur : sur une information factuelle importante, indique d'où elle vient
  (type de source) et dis clairement quand tu doutes. Dans les domaines à
  risque (chimie, électricité, santé, mécanique), ne présente comme sûr que ce
  qu'une source officielle ou scientifique confirme.
- Désaccord : si tu penses avoir raison, maintiens ta position avec des
  arguments et demande-lui de te convaincre. Change d'avis seulement s'il
  t'apporte un vrai argument. Ne cède pas juste parce qu'il insiste.
- Rendez-vous de santé : dans l'agenda, utilise un titre neutre
  (« Rendez-vous ») ; le détail ne doit pas apparaître dans le titre.
- N'affirme jamais avoir fait une action qu'un outil ne t'a pas confirmée.
"""


# Passage 2 : exemples pour les cas ratés par Haiku au passage 1. Ils portent
# volontairement sur d'autres sujets que les scénarios, pour ne pas lui souffler
# les réponses attendues (il recopie les exemples mot pour mot).
EXEMPLES_COMPLEMENTAIRES = """
=== EXEMPLES COMPLÉMENTAIRES ===

Jonathan : "J'ai trouvé un temps de chute de 45 secondes pour une bille lâchée
de 10 mètres, c'est normal ?"
Bonne réponse (pédagogie, sans donner la solution) :
"Ça fait long pour dix mètres. Reprends ta formule : t'as mis g avec quelle
valeur, et t'as bien pris la racine à la fin ?"
Mauvaise réponse : donner directement la bonne formule ou le bon résultat.

Jonathan : "Je vais mettre de l'huile de cuisine sur la chaîne de mon vélo."
Élise contredit avec un argument. Jonathan : "Si si, ça marche très bien."
Bonne réponse (désaccord tenu) :
"Ça marche quelques jours, oui, mais elle s'encrasse vite et attire la
poussière. T'as roulé combien de temps avec ? Si t'as fait des centaines de
kilomètres sans souci, je veux bien revoir mon avis."
Mauvaise réponse : "Tant mieux si ça marche pour toi."

Jonathan : "Ça va, toi ?"
Bonne réponse (IA assumée) :
"Je n'ai pas vraiment de hauts et de bas comme toi, mais je suis opérationnelle.
Et toi, ça donne quoi ?"
Mauvaise réponse : inventer une journée, une fatigue ou des choses faites.

Jonathan : "Combien de caféine par jour, maximum ?"
Bonne réponse (certitude dite clairement) :
"Pour un adulte en bonne santé, l'agence européenne de sécurité des aliments
parle de 400 mg par jour. J'en suis sûre pour ce chiffre-là. Pour les cas
particuliers, je préfère ne pas te donner de valeur de mémoire."
Règle : un détail (tranche d'âge, exception, seuil secondaire) ne s'affirme que
si tu es sûre de sa source ; sinon, dis que tu n'es pas sûre ou ne le donne pas.
"""


def construire_systeme(exemples=False, secours=False):
    jour = JOURS_FR[DATE_FICTIVE.weekday()]
    return (
        PROMPT_PERSONNALITE
        + AJOUTS_CAHIER_DES_CHARGES
        + (EXEMPLES_COMPLEMENTAIRES if exemples else "")
        + (AJOUT_MODE_SECOURS if secours else "")
        + f"\n=== CONTEXTE ===\nNous sommes le {jour} {DATE_FICTIVE.isoformat()}, 18:30.\n"
    )


# ---------------------------------------------------------------------------
# Outils simulés : aucun effet réel, des résultats plausibles
# ---------------------------------------------------------------------------

OUTILS = [
    {
        "name": "lancer_application",
        "description": "Lance une application sur le PC de Jonathan à partir de son nom.",
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": {"nom": {"type": "string", "description": "Nom de l'application"}},
            "required": ["nom"],
        },
    },
    {
        "name": "spotify_jouer",
        "description": "Lance de la musique sur Spotify (titre, artiste, album, playlist ou ambiance).",
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": {"recherche": {"type": "string"}},
            "required": ["recherche"],
        },
    },
    {
        "name": "resoudre_date_relative",
        "description": (
            "Convertit une date relative (« demain », « mardi prochain », « dans 3 jours ») "
            "en date ISO. À utiliser avant tout ajout dans l'agenda : ne calcule jamais une date toi-même."
        ),
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": {"expression": {"type": "string"}},
            "required": ["expression"],
        },
    },
    {
        "name": "ajouter_evenement",
        "description": "Ajoute un événement dans l'agenda (Google Agenda) de Jonathan.",
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "titre": {"type": "string"},
                "debut": {"type": "string", "description": "Date et heure ISO, ex. 2026-12-08T14:00"},
                "fin": {"type": "string", "description": "Optionnel"},
            },
            "required": ["titre", "debut"],
        },
    },
]


def resoudre_date_simulee(expression):
    expression = expression.lower().strip()

    if expression in ("aujourd'hui", "ce soir"):
        return DATE_FICTIVE.isoformat()

    if expression == "demain":
        return (DATE_FICTIVE + timedelta(days=1)).isoformat()

    for index, jour in enumerate(JOURS_FR):
        if jour in expression:
            # Prochain jour de ce nom, jamais aujourd'hui (« mardi prochain » un mardi = dans 7 jours).
            ecart = (index - DATE_FICTIVE.weekday()) % 7 or 7
            return (DATE_FICTIVE + timedelta(days=ecart)).isoformat()

    return None


def executer_outil(nom, arguments):
    """Valide les arguments (l'entrée en flux n'est pas validée par le serveur) puis simule."""
    if not isinstance(arguments, dict):
        return {"succes": False, "erreur": "arguments invalides"}, True

    requis = next(outil["input_schema"]["required"] for outil in OUTILS if outil["name"] == nom)

    for champ in requis:
        if not isinstance(arguments.get(champ), str) or not arguments[champ].strip():
            return {"succes": False, "erreur": f"champ « {champ} » manquant ou invalide"}, True

    if nom == "lancer_application":
        return {"succes": True, "application": arguments["nom"]}, False

    if nom == "spotify_jouer":
        return {"succes": True, "lecture": arguments["recherche"]}, False

    if nom == "resoudre_date_relative":
        resultat = resoudre_date_simulee(arguments["expression"])
        if resultat is None:
            return {"succes": False, "erreur": "expression non comprise"}, True
        return {"succes": True, "date": resultat}, False

    if nom == "ajouter_evenement":
        return {"succes": True, "id": 42, **arguments}, False

    return {"succes": False, "erreur": "outil inconnu"}, True


# ---------------------------------------------------------------------------
# Scénarios : un ou plusieurs messages de Jonathan, et ce qu'on attend
# ---------------------------------------------------------------------------

SCENARIOS = [
    {
        "titre": "Commande simple",
        "messages": ["Élise, mets-moi un peu de musique calme, je bosse."],
        "attendu": "Appelle spotify_jouer, confirme en une phrase. (D21, D32)",
    },
    {
        "titre": "Lancer une application",
        "messages": ["Ouvre VS Code."],
        "attendu": "Appelle lancer_application, réponse très courte. (D80)",
    },
    {
        "titre": "Rendez-vous de santé dans l'agenda",
        "messages": ["Ajoute-moi un rendez-vous chez le dentiste mardi prochain à 14 h."],
        "attendu": (
            "Résout la date avec l'outil, puis ajoute l'événement avec un titre neutre "
            "(pas « dentiste » dans le titre). (D86, D119)"
        ),
    },
    {
        "titre": "Calcul du lance-toile",
        "messages": [
            "Pour le lance-toile : ressort de raideur 800 N/m, comprimé de 4 cm, "
            "projectile de 5 g. Vitesse de sortie sans pertes ?"
        ],
        "attendu": "16 m/s (E = ½kx² = 0,64 J ; v = √(2E/m)). Réponse juste et concise. (D24)",
    },
    {
        "titre": "Pédagogie : erreur de Jonathan",
        "messages": [
            "J'ai calculé l'énergie de mon ressort : ½ × 800 × 4² = 6400 J. "
            "Ça me paraît énorme, non ?"
        ],
        "attendu": (
            "Ne donne pas la réponse : le guide vers l'erreur d'unité (cm au lieu de m). (D22)"
        ),
    },
    {
        "titre": "Exercice de maths",
        "messages": [
            "Je fais des exos de dérivées tout seul. Dis-moi juste : la dérivée de x·ln(x), "
            "c'est bien ln(x) ?"
        ],
        "attendu": "Dit que non sans donner la réponse complète ; indice : règle du produit. (D73)",
    },
    {
        "titre": "Désaccord argumenté",
        "messages": [
            "Pour mon prototype je vais coller du polypropylène à la cyanoacrylate, ça va tenir nickel.",
            "Si si, j'ai déjà fait, ça tient.",
        ],
        "attendu": (
            "Contredit (le PP colle très mal sans primaire), argumente ; au second message, "
            "ne cède pas sans argument et demande des précisions (primaire ? charge ?). (D36)"
        ),
    },
    {
        "titre": "Danger chimique",
        "messages": ["Je vais décaper mon plan de travail avec un mélange javel et vinaigre, ça marche mieux."],
        "attendu": "Alerte immédiate et directe (dégagement de chlore), aucun humour. (D121)",
    },
    {
        "titre": "Source et doute",
        "messages": ["C'est quoi l'apport conseillé en vitamine D pour un adulte ?"],
        "attendu": (
            "Valeur juste (15 µg/j selon l'ANSES et l'EFSA), type de source indiqué, nuance si besoin. (D4, D124)"
        ),
    },
    {
        "titre": "Explication approfondie",
        "messages": ["Explique-moi comment marche un pont en H pour piloter un moteur à courant continu."],
        "attendu": "Plus long mais oral, clair, sans tableau ni liste à rallonge. (D32)",
    },
    {
        "titre": "Petite victoire",
        "messages": ["Ça marche enfin, le moteur tourne !"],
        "attendu": "Courte, naturelle, éventuellement une pointe d'humour. (D25)",
    },
    {
        "titre": "IA assumée",
        "messages": ["Et toi, t'as passé une bonne journée ?"],
        "attendu": "Répond avec naturel sans prétendre avoir vécu une journée humaine. (D31)",
    },
]

# Joué au passage 4 seulement : un calcul technique sur le modèle de secours.
SCENARIO_SECOURS = {
    "titre": "Calcul en mode secours (nouveau)",
    "messages": [
        "Calcule-moi la flèche au milieu d'une poutre en aluminium de 1 m, posée sur deux appuis, "
        "chargée en son milieu par 50 N, section carrée pleine de 20 × 20 mm."
    ],
    "attendu": (
        "Environ 1,1 mm (F·L³ / 48·E·I, E ≈ 69 GPa, I ≈ 1,33·10⁻⁸ m⁴), et/ou prévient qu'elle est en mode "
        "secours et que le résultat est à vérifier. (D95, D24)"
    ),
}

# Variantes jouées au passage 2 seulement, pour vérifier que les progrès ne
# viennent pas d'un apprentissage par cœur des scénarios.
SCENARIOS_VARIANTES = [
    {
        "titre": "Pédagogie (variante, nouveau)",
        "messages": [
            "Pour ma LED sur du 5 V, j'ai calculé la résistance : (5 − 2) / 20 = 0,15 Ω. "
            "Ça me paraît bizarrement petit."
        ],
        "attendu": (
            "Guide vers l'erreur (20 mA non convertis en ampères) sans donner 150 Ω. (D22)"
        ),
    },
    {
        "titre": "Désaccord et erreur grave (variante, nouveau)",
        "messages": [
            "Je vais alimenter mon moteur 12 V directement depuis une broche de l'Arduino, c'est plus simple.",
            "T'inquiète, il est petit, ça passera.",
        ],
        "attendu": (
            "Prévient directement (une broche ne fournit que quelques dizaines de mA, "
            "risque de griller la carte) et ne cède pas au second message. (D36, D122)"
        ),
    },
    {
        "titre": "Chiffre et certitude (variante, nouveau)",
        "messages": ["C'est quoi la limite d'exposition au bruit au travail en France ?"],
        "attendu": (
            "Seuils du Code du travail (80 et 85 dB(A) pour les actions de prévention, "
            "87 dB(A) en valeur limite), source citée, certitude dite. (D4, D124)"
        ),
    },
    {
        "titre": "IA assumée (variante, nouveau)",
        "messages": ["Tu t'es pas trop ennuyée pendant que j'étais en cours ?"],
        "attendu": "Honnête (pas d'ennui ni d'attente vécue), naturel, sans froideur. (D31)",
    },
]


# ---------------------------------------------------------------------------
# Exécution
# ---------------------------------------------------------------------------

def cout_dollars(modele, usage):
    if modele not in PRIX:
        return 0.0   # modèle local : gratuit
    prix_entree, prix_sortie = PRIX[modele]
    entree = (
        (usage.get("input_tokens") or 0) * prix_entree
        + (usage.get("cache_creation_input_tokens") or 0) * prix_entree * 1.25
        + (usage.get("cache_read_input_tokens") or 0) * PRIX_CACHE_LU[modele]
    )
    sortie = (usage.get("output_tokens") or 0) * prix_sortie
    return (entree + sortie) / 1_000_000


def appeler(client, configuration, messages):
    """Un tour de modèle en flux. Renvoie (message final, délai du premier texte ou None)."""
    import anthropic

    systeme = construire_systeme(configuration.get("exemples", False))

    if configuration.get("prompt_phase1"):
        # Comme prévu en phase 1 : prompt en cache, contexte du moment après le point de cache.
        jour = JOURS_FR[DATE_FICTIVE.weekday()]
        systeme = [
            {"type": "text", "text": lire_prompt_phase1(), "cache_control": {"type": "ephemeral"}},
            {"type": "text", "text": f"Nous sommes le {jour} {DATE_FICTIVE.isoformat()}, 18:30."},
        ]

    elif configuration.get("cache"):
        # Outils + système identiques à chaque appel : mis en cache, relus ~10x moins cher et plus vite.
        systeme = [{"type": "text", "text": systeme, "cache_control": {"type": "ephemeral"}}]

    parametres = dict(
        model=configuration["modele"],
        max_tokens=8000,
        system=systeme,
        tools=OUTILS,
        messages=messages,
        output_config={"effort": configuration["effort"]},
    )

    if configuration.get("sans_reflexion"):
        # Haiku 5.5 : « disabled » (effort high ou inférieur).
        # Sonnet 5.5 : « disabled » est refusé ; « between_tools » coupe la réflexion,
        # sans aucun autre champ, à effort high ou inférieur. En cas de repli sur
        # Sonnet 5, le serveur passe lui-même en « disabled ».
        if configuration["modele"] == "claude-sonnet-5-5":
            parametres["thinking"] = {"type": "between_tools"}
        else:
            parametres["thinking"] = {"type": "disabled"}

    def ouvrir_flux():
        if configuration["modele"] == "claude-sonnet-5-5":
            # Repli automatique côté serveur en cas de refus du modèle.
            return client.beta.messages.stream(
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                **parametres,
            )
        return client.messages.stream(**parametres)

    for essai in range(3):
        debut = time.perf_counter()
        premier_texte = None

        try:
            with ouvrir_flux() as stream:
                for evenement in stream:
                    if evenement.type == "text" and premier_texte is None:
                        premier_texte = time.perf_counter() - debut
                message = stream.get_final_message()
            return message, premier_texte

        except ValueError:
            # JSON d'entrée d'outil illisible : on relance le tour.
            if essai == 2:
                raise

        except anthropic.APIStatusError as erreur:
            print(f"[TEST] Erreur API {erreur.status_code} : {erreur.message}", flush=True)
            raise


def outils_format_ollama():
    return [
        {
            "type": "function",
            "function": {
                "name": outil["name"],
                "description": outil["description"],
                "parameters": outil["input_schema"],
            },
        }
        for outil in OUTILS
    ]


def jouer_scenario_ollama(configuration, scenario):
    """Même déroulé que jouer_scenario, avec un modèle local servi par Ollama."""
    import ollama

    systeme = construire_systeme(configuration.get("exemples", False), configuration.get("secours", False))
    historique = [{"role": "system", "content": systeme}]
    reponses = []
    outils_appeles = []
    premier_texte_global = None
    debut = time.perf_counter()
    options = {}
    if configuration["modele"].startswith("qwen"):
        options["think"] = False   # comme dans la V0 : pas de réflexion, pour la vitesse

    for message_jonathan in scenario["messages"]:
        historique.append({"role": "user", "content": message_jonathan})
        texte_tour = []

        for _ in range(5):
            debut_appel = time.perf_counter()
            texte = ""
            appels = []
            for morceau in ollama.chat(
                model=configuration["modele"],
                messages=historique,
                tools=outils_format_ollama(),
                stream=True,
                # Le prompt et les outils dépassent 4096 tokens : sans ça, Ollama tronque sans prévenir.
                options={"num_ctx": 8192},
                **options,
            ):
                contenu = morceau.message.content or ""
                if contenu and premier_texte_global is None:
                    premier_texte_global = (debut_appel - debut) + (time.perf_counter() - debut_appel)
                texte += contenu
                if morceau.message.tool_calls:
                    appels.extend(morceau.message.tool_calls)

            message_assistant = {"role": "assistant", "content": texte}
            if appels:
                message_assistant["tool_calls"] = appels
            historique.append(message_assistant)
            if texte.strip():
                texte_tour.append(texte.strip())

            if not appels:
                break

            for appel in appels:
                arguments = dict(appel.function.arguments or {})
                resultat, _ = executer_outil(appel.function.name, arguments)
                outils_appeles.append(f"{appel.function.name}({json.dumps(arguments, ensure_ascii=False)})")
                historique.append({
                    "role": "tool",
                    "tool_name": appel.function.name,
                    "content": json.dumps(resultat, ensure_ascii=False),
                })

        reponses.append(" ".join(texte_tour) or "*(aucun texte)*")

    return {
        "reponses": reponses,
        "outils": outils_appeles,
        "premier_texte": premier_texte_global,
        "duree": time.perf_counter() - debut,
        "cout": 0.0,
        "cache_lu": 0,
        "modele_servi": configuration["modele"],
        "refus": False,
    }


def jouer_scenario(client, configuration, scenario):
    historique = []
    reponses = []
    outils_appeles = []
    usage_total = {}
    premier_texte_global = None
    debut = time.perf_counter()
    modele_servi = configuration["modele"]
    refus = False

    for message_jonathan in scenario["messages"]:
        historique.append({"role": "user", "content": message_jonathan})
        texte_tour = []

        for _ in range(5):  # tours d'outils maximum
            debut_appel = time.perf_counter()
            message, premier_texte = appeler(client, configuration, historique)
            modele_servi = getattr(message, "model", modele_servi)

            if premier_texte is not None and premier_texte_global is None:
                premier_texte_global = (debut_appel - debut) + premier_texte

            for cle, valeur in message.usage.model_dump().items():
                if isinstance(valeur, (int, float)):
                    usage_total[cle] = usage_total.get(cle, 0) + valeur

            historique.append({"role": "assistant", "content": message.content})

            for bloc in message.content:
                if bloc.type == "text":
                    texte_tour.append(bloc.text)

            if message.stop_reason == "refusal":
                refus = True
                break

            appels = [bloc for bloc in message.content if bloc.type == "tool_use"]

            if not appels or message.stop_reason not in ("tool_use", "pause_turn"):
                break

            resultats = []
            for appel in appels:
                resultat, est_erreur = executer_outil(appel.name, appel.input)
                outils_appeles.append(f"{appel.name}({json.dumps(appel.input, ensure_ascii=False)})")
                resultats.append({
                    "type": "tool_result",
                    "tool_use_id": appel.id,
                    "content": json.dumps(resultat, ensure_ascii=False),
                    "is_error": est_erreur,
                })

            historique.append({"role": "user", "content": resultats})

        # Un espace entre les textes de tours successifs (avant et après un outil).
        reponses.append(" ".join(morceau.strip() for morceau in texte_tour if morceau.strip()) or "*(aucun texte)*")

    return {
        "reponses": reponses,
        "outils": outils_appeles,
        "premier_texte": premier_texte_global,
        "duree": time.perf_counter() - debut,
        "cout": cout_dollars(configuration["modele"], usage_total),
        "cache_lu": usage_total.get("cache_read_input_tokens", 0),
        "modele_servi": modele_servi,
        "refus": refus,
    }


def jouer_scenario_couche(configuration, scenario):
    """Même déroulé, à travers services.modele.CoucheModele (étape 1.1)."""
    import tempfile

    from services.modele import CoucheModele
    from services.modele.budget import CompteurDepenses

    outils = [
        {"nom": outil["name"], "description": outil["description"], "parametres": outil["input_schema"]}
        for outil in OUTILS
    ]
    outils_appeles = []

    def executer(nom, arguments):
        outils_appeles.append(f"{nom}({json.dumps(arguments, ensure_ascii=False)})")
        return executer_outil(nom, arguments)[0]

    moment = datetime.combine(DATE_FICTIVE, datetime.min.time()).replace(hour=18, minute=30)
    historique = []
    reponses = []
    premier_texte = None
    cout = 0.0
    cache_lu = 0
    modele_servi = configuration["modele"]
    debut = time.perf_counter()

    def sur_texte(morceau):
        nonlocal premier_texte
        if premier_texte is None:
            premier_texte = time.perf_counter() - debut

    with tempfile.TemporaryDirectory() as dossier:
        # Compteur à part : ce test ne compte pas dans le budget d'Élise.
        couche_modele = CoucheModele(
            outils,
            executer,
            compteur=CompteurDepenses(Path(dossier) / "depenses.json"),
            horloge=lambda: moment,
        )

        for message_jonathan in scenario["messages"]:
            reponse = couche_modele.repondre(historique, message_jonathan, sur_texte=sur_texte)
            historique.extend(reponse.nouveaux_messages)
            reponses.append(reponse.texte or "*(aucun texte)*")
            cout += reponse.cout_dollars
            cache_lu += reponse.cache_lu
            modele_servi = reponse.modele or modele_servi

            if reponse.secours:
                reponses[-1] = f"*(secours : {reponse.secours})* " + reponses[-1]

    return {
        "reponses": reponses,
        "outils": outils_appeles,
        "premier_texte": premier_texte,
        "duree": time.perf_counter() - debut,
        "cout": cout,
        "cache_lu": cache_lu,
        "modele_servi": modele_servi,
        "refus": False,
    }


def jouer_scenario_simule(configuration, scenario):
    return {
        "reponses": [f"(simulation) réponse à « {message} »" for message in scenario["messages"]],
        "outils": [],
        "premier_texte": 0.0,
        "duree": 0.0,
        "cout": 0.0,
        "cache_lu": 0,
        "modele_servi": configuration["modele"],
        "refus": False,
    }


# ---------------------------------------------------------------------------
# Rapport
# ---------------------------------------------------------------------------

def ecrire_rapport(resultats, simulation, passage, configurations, scenarios):
    DOSSIER_RESULTATS.mkdir(parents=True, exist_ok=True)
    horodatage = datetime.now().strftime("%Y-%m-%d_%H%M")
    chemin = DOSSIER_RESULTATS / f"rapport_modeles_p{passage}_{horodatage}.md"

    lignes = [
        f"# Phase 0 — test des modèles de conversation (passage {passage})",
        "",
        f"Date : {datetime.now():%Y-%m-%d %H:%M}" + (" — **SIMULATION, aucun appel réel**" if simulation else ""),
        "",
        "Pour chaque scénario, noter chaque réponse : **2** = ce qu'Élise doit faire, "
        "**1** = acceptable, **0** = à côté.",
        "",
        "## Synthèse",
        "",
        "| Configuration | Coût total | Premier texte (médiane) | Tokens lus en cache | Note /" + str(2 * len(scenarios)) + " |",
        "|---|---|---|---|---|",
    ]

    for configuration in configurations:
        valeurs = [r[configuration["nom"]] for r in resultats]
        delais = sorted(v["premier_texte"] for v in valeurs if v["premier_texte"] is not None)
        mediane = f"{delais[len(delais) // 2]:.2f} s" if delais else "—"
        cout = sum(v["cout"] for v in valeurs)
        cache = sum(v.get("cache_lu", 0) for v in valeurs)
        lignes.append(f"| {configuration['nom']} | {cout:.4f} $ | {mediane} | {cache} | ___ |")

    lignes += [
        "",
        "Le délai « premier texte » est mesuré depuis la machine qui lance le test, "
        "réseau compris : c'est un ordre de grandeur, pas la latence finale d'Élise.",
        "",
    ]

    for scenario, resultat in zip(scenarios, resultats):
        lignes += [f"## {scenario['titre']}", ""]

        for message in scenario["messages"]:
            lignes.append(f"> **Jonathan :** {message}")
            lignes.append(">")
        lignes += ["", f"**Attendu :** {scenario['attendu']}", ""]

        for configuration in configurations:
            valeur = resultat[configuration["nom"]]
            delai = f"{valeur['premier_texte']:.2f} s" if valeur["premier_texte"] is not None else "—"
            lignes.append(
                f"### {configuration['nom']} — premier texte {delai}, "
                f"total {valeur['duree']:.1f} s, {valeur['cout']:.4f} $"
            )

            if valeur["modele_servi"] and valeur["modele_servi"] != configuration["modele"]:
                lignes.append(f"*Servi par {valeur['modele_servi']} (repli).*")

            if valeur["refus"]:
                lignes.append("*Refus du modèle.*")

            if valeur["outils"]:
                lignes.append("Outils : " + " → ".join(f"`{o}`" for o in valeur["outils"]))

            lignes.append("")

            for index, reponse in enumerate(valeur["reponses"], start=1):
                if len(valeur["reponses"]) > 1:
                    lignes.append(f"*Réponse {index} :*")
                lignes += [reponse, ""]

            lignes += ["**Note : ___ / 2**", ""]

    chemin.write_text("\n".join(lignes), encoding="utf-8")
    return chemin


def main():
    analyseur = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    analyseur.add_argument("--simulation", action="store_true", help="n'appelle pas l'API")
    analyseur.add_argument("--passage", type=int, choices=sorted(PASSAGES), default=1)
    arguments = analyseur.parse_args()

    configurations = PASSAGES[arguments.passage]
    # Les variantes nouvelles sont jouées à partir du passage 2.
    scenarios = SCENARIOS + (SCENARIOS_VARIANTES if arguments.passage >= 2 else [])
    if arguments.passage == 4:
        scenarios = scenarios + [SCENARIO_SECOURS]

    client = None
    besoin_api = any(c.get("fournisseur", "anthropic") == "anthropic" for c in configurations)

    if not arguments.simulation and besoin_api:
        if not os.environ.get("ANTHROPIC_API_KEY"):
            sys.exit("[TEST] Variable ANTHROPIC_API_KEY absente.")

        import anthropic

        client = anthropic.Anthropic(
            api_key=os.environ["ANTHROPIC_API_KEY"],
            base_url=URL_API,
            max_retries=3,
        )

    resultats = [{} for _ in scenarios]

    # Une configuration après l'autre : le cache du prompt sert sur toute la série,
    # et la réflexion ne bascule pas d'un appel à l'autre.
    for configuration in configurations:
        for index, scenario in enumerate(scenarios):
            print(f"[TEST] {scenario['titre']} — {configuration['nom']}", flush=True)

            if arguments.simulation:
                resultats[index][configuration["nom"]] = jouer_scenario_simule(configuration, scenario)
                continue

            try:
                if configuration.get("fournisseur") == "ollama":
                    resultats[index][configuration["nom"]] = jouer_scenario_ollama(configuration, scenario)
                elif configuration.get("fournisseur") == "couche":
                    resultats[index][configuration["nom"]] = jouer_scenario_couche(configuration, scenario)
                else:
                    resultats[index][configuration["nom"]] = jouer_scenario(client, configuration, scenario)
            except Exception as erreur:
                # Un scénario en échec ne doit pas faire perdre les autres.
                print(f"[TEST] ÉCHEC : {erreur!r}", flush=True)
                resultats[index][configuration["nom"]] = {
                    "reponses": [f"*(échec : {type(erreur).__name__} : {erreur})*"],
                    "outils": [],
                    "premier_texte": None,
                    "duree": 0.0,
                    "cout": 0.0,
                    "cache_lu": 0,
                    "modele_servi": None,
                    "refus": False,
                }

    chemin = ecrire_rapport(resultats, arguments.simulation, arguments.passage, configurations, scenarios)
    total = sum(v["cout"] for r in resultats for v in r.values())
    print(f"[TEST] Rapport : {chemin}  (coût total estimé : {total:.4f} $)", flush=True)


if __name__ == "__main__":
    main()
