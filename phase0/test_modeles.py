"""
Phase 0 — test des modèles de conversation (cahier des charges, D93, D94, D120).

Compare Claude Haiku 5.5 et Claude Sonnet 5.5 sur des scénarios tirés de la
journée type de Jonathan, avec la personnalité d'Élise, et produit un rapport
Markdown à relire et à noter à la main.

Lancement, depuis la racine du projet :

    pip install anthropic
    set ANTHROPIC_API_KEY=sk-ant-...        (Windows, ou la clé de atelier/.env)
    python -m phase0.test_modeles

    python -m phase0.test_modeles --simulation   # vérifie la mécanique sans appeler l'API

Coût attendu : environ 0,50 $ au total, presque entièrement pour Sonnet (estimé et affiché dans le rapport).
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

# Configurations comparées. Haiku est testé tel qu'il servirait pour la
# conversation (effort bas, pour la latence) ; Sonnet tel qu'il servirait pour
# les tâches complexes.
CONFIGURATIONS = [
    {"nom": "Haiku 5.5 (effort low)", "modele": "claude-haiku-5-5", "effort": "low"},
    {"nom": "Sonnet 5.5 (effort medium)", "modele": "claude-sonnet-5-5", "effort": "medium"},
]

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


def construire_systeme():
    jour = JOURS_FR[DATE_FICTIVE.weekday()]
    return (
        PROMPT_PERSONNALITE
        + AJOUTS_CAHIER_DES_CHARGES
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


# ---------------------------------------------------------------------------
# Exécution
# ---------------------------------------------------------------------------

def cout_dollars(modele, usage):
    prix_entree, prix_sortie = PRIX[modele]
    entree = (
        (usage.get("input_tokens") or 0)
        + (usage.get("cache_creation_input_tokens") or 0) * 1.25
        + (usage.get("cache_read_input_tokens") or 0) * 0.1
    )
    sortie = usage.get("output_tokens") or 0
    return (entree * prix_entree + sortie * prix_sortie) / 1_000_000


def appeler(client, configuration, messages):
    """Un tour de modèle en flux. Renvoie (message final, délai du premier texte ou None)."""
    import anthropic

    parametres = dict(
        model=configuration["modele"],
        max_tokens=8000,
        system=construire_systeme(),
        tools=OUTILS,
        messages=messages,
        output_config={"effort": configuration["effort"]},
    )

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

        reponses.append("".join(texte_tour).strip() or "*(aucun texte)*")

    return {
        "reponses": reponses,
        "outils": outils_appeles,
        "premier_texte": premier_texte_global,
        "duree": time.perf_counter() - debut,
        "cout": cout_dollars(configuration["modele"], usage_total),
        "modele_servi": modele_servi,
        "refus": refus,
    }


def jouer_scenario_simule(configuration, scenario):
    return {
        "reponses": [f"(simulation) réponse à « {message} »" for message in scenario["messages"]],
        "outils": [],
        "premier_texte": 0.0,
        "duree": 0.0,
        "cout": 0.0,
        "modele_servi": configuration["modele"],
        "refus": False,
    }


# ---------------------------------------------------------------------------
# Rapport
# ---------------------------------------------------------------------------

def ecrire_rapport(resultats, simulation):
    DOSSIER_RESULTATS.mkdir(parents=True, exist_ok=True)
    horodatage = datetime.now().strftime("%Y-%m-%d_%H%M")
    chemin = DOSSIER_RESULTATS / f"rapport_modeles_{horodatage}.md"

    lignes = [
        "# Phase 0 — test des modèles de conversation",
        "",
        f"Date : {datetime.now():%Y-%m-%d %H:%M}" + (" — **SIMULATION, aucun appel réel**" if simulation else ""),
        "",
        "Pour chaque scénario, noter chaque réponse : **2** = ce qu'Élise doit faire, "
        "**1** = acceptable, **0** = à côté.",
        "",
        "## Synthèse",
        "",
        "| Configuration | Coût total | Premier texte (médiane) | Note /" + str(2 * len(SCENARIOS)) + " |",
        "|---|---|---|---|",
    ]

    for configuration in CONFIGURATIONS:
        valeurs = [r[configuration["nom"]] for r in resultats]
        delais = sorted(v["premier_texte"] for v in valeurs if v["premier_texte"] is not None)
        mediane = f"{delais[len(delais) // 2]:.2f} s" if delais else "—"
        cout = sum(v["cout"] for v in valeurs)
        lignes.append(f"| {configuration['nom']} | {cout:.4f} $ | {mediane} | ___ |")

    lignes += [
        "",
        "Le délai « premier texte » est mesuré depuis la machine qui lance le test, "
        "réseau compris : c'est un ordre de grandeur, pas la latence finale d'Élise.",
        "",
    ]

    for scenario, resultat in zip(SCENARIOS, resultats):
        lignes += [f"## {scenario['titre']}", ""]

        for message in scenario["messages"]:
            lignes.append(f"> **Jonathan :** {message}")
            lignes.append(">")
        lignes += ["", f"**Attendu :** {scenario['attendu']}", ""]

        for configuration in CONFIGURATIONS:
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
    arguments = analyseur.parse_args()

    client = None

    if not arguments.simulation:
        if not os.environ.get("ANTHROPIC_API_KEY"):
            sys.exit("[TEST] Variable ANTHROPIC_API_KEY absente.")

        import anthropic

        client = anthropic.Anthropic(
            api_key=os.environ["ANTHROPIC_API_KEY"],
            base_url=URL_API,
            max_retries=3,
        )

    resultats = []

    for scenario in SCENARIOS:
        resultat = {}

        for configuration in CONFIGURATIONS:
            print(f"[TEST] {scenario['titre']} — {configuration['nom']}", flush=True)

            if arguments.simulation:
                resultat[configuration["nom"]] = jouer_scenario_simule(configuration, scenario)
            else:
                try:
                    resultat[configuration["nom"]] = jouer_scenario(client, configuration, scenario)
                except Exception as erreur:
                    # Un scénario en échec ne doit pas faire perdre les autres.
                    print(f"[TEST] ÉCHEC : {erreur!r}", flush=True)
                    resultat[configuration["nom"]] = {
                        "reponses": [f"*(échec : {type(erreur).__name__} : {erreur})*"],
                        "outils": [],
                        "premier_texte": None,
                        "duree": 0.0,
                        "cout": 0.0,
                        "modele_servi": None,
                        "refus": False,
                    }

        resultats.append(resultat)

    chemin = ecrire_rapport(resultats, arguments.simulation)
    total = sum(v["cout"] for r in resultats for v in r.values())
    print(f"[TEST] Rapport : {chemin}  (coût total estimé : {total:.4f} $)", flush=True)


if __name__ == "__main__":
    main()
