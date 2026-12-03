"""
Description des outils pour les modèles.

Les outils d'Élise sont des fonctions Python : leur signature et leur
docstring (section « Args: ») forment leur description. Ce module en tire
une description neutre, puis la met au format de chaque fournisseur.

Description neutre : {"nom", "description", "parametres"}, où "parametres"
est un schéma JSON (type object).
"""

import inspect
import re
import types
import typing


TYPES_JSON = {
    str: "string",
    int: "integer",
    float: "number",
    bool: "boolean",
    list: "array",
    dict: "object",
}

SECTIONS_DOCSTRING = ("Args:", "Returns:", "Raises:", "Exemples:", "Examples:")


def _type_json(annotation):
    """str -> "string" ; str | None -> "string" ; inconnu -> "string"."""
    if annotation is inspect.Parameter.empty:
        return "string"

    origine = typing.get_origin(annotation)

    if origine in (typing.Union, types.UnionType):
        candidats = [
            argument
            for argument in typing.get_args(annotation)
            if argument is not type(None)
        ]
        return _type_json(candidats[0]) if candidats else "string"

    if origine is not None:
        annotation = origine

    return TYPES_JSON.get(annotation, "string")


def _decouper_docstring(docstring):
    """
    Sépare le texte d'introduction et les descriptions des paramètres.

    Accepte les deux formes présentes dans le code :
        nom: description sur la même ligne,
            suite indentée
    et
        nom:
            description sur les lignes suivantes
    """
    lignes = inspect.cleandoc(docstring or "").splitlines()

    introduction = []
    parametres = {}
    section = None
    nom_courant = None
    indentation_noms = None

    for ligne in lignes:
        texte = ligne.strip()

        if texte in SECTIONS_DOCSTRING:
            section = texte
            nom_courant = None
            indentation_noms = None
            continue

        if section is None:
            introduction.append(ligne)
            continue

        if section != "Args:" or not texte:
            continue

        indentation = len(ligne) - len(ligne.lstrip())
        entete = re.match(r"^(\w+)\s*:\s*(.*)$", texte)

        if entete and (indentation_noms is None or indentation <= indentation_noms):
            indentation_noms = indentation
            nom_courant = entete.group(1)
            parametres[nom_courant] = [entete.group(2)] if entete.group(2) else []
            continue

        if nom_courant is not None:
            parametres[nom_courant].append(texte)

    description = "\n".join(introduction).strip()

    return description, {
        nom: " ".join(morceaux).strip()
        for nom, morceaux in parametres.items()
    }


def decrire_outil(fonction):
    """Description neutre d'une fonction outil."""
    description, aides = _decouper_docstring(fonction.__doc__)
    signature = inspect.signature(fonction)

    proprietes = {}
    requis = []

    for nom, parametre in signature.parameters.items():
        propriete = {"type": _type_json(parametre.annotation)}

        if aides.get(nom):
            propriete["description"] = aides[nom]

        proprietes[nom] = propriete

        if parametre.default is inspect.Parameter.empty:
            requis.append(nom)

    return {
        "nom": fonction.__name__,
        "description": description or fonction.__name__,
        "parametres": {
            "type": "object",
            "properties": proprietes,
            "required": requis,
        },
    }


def decrire_outils(fonctions):
    """
    Descriptions triées par nom : la liste des outils ne change jamais
    d'ordre d'un appel à l'autre (sinon le cache du prompt est perdu).
    """
    return sorted(
        (decrire_outil(fonction) for fonction in fonctions),
        key=lambda outil: outil["nom"]
    )


def pour_anthropic(outils):
    return [
        {
            "name": outil["nom"],
            "description": outil["description"],
            "input_schema": outil["parametres"],
            # Les arguments arrivent en flux dès qu'ils sont écrits ; en
            # contrepartie, le serveur ne les valide plus (voir valider_arguments).
            "eager_input_streaming": True,
        }
        for outil in outils
    ]


def pour_ollama(outils):
    return [
        {
            "type": "function",
            "function": {
                "name": outil["nom"],
                "description": outil["description"],
                "parameters": outil["parametres"],
            },
        }
        for outil in outils
    ]


VERIFICATIONS_TYPES = {
    "string": lambda valeur: isinstance(valeur, str),
    "integer": lambda valeur: isinstance(valeur, int) and not isinstance(valeur, bool),
    "number": lambda valeur: isinstance(valeur, (int, float)) and not isinstance(valeur, bool),
    "boolean": lambda valeur: isinstance(valeur, bool),
    "array": lambda valeur: isinstance(valeur, list),
    "object": lambda valeur: isinstance(valeur, dict),
}


def valider_arguments(outil, arguments):
    """
    Renvoie None si les arguments respectent le schéma, sinon la raison.
    Un argument nul (None) vaut un argument absent.
    """
    if not isinstance(arguments, dict):
        return "arguments illisibles"

    schema = outil["parametres"]
    proprietes = schema.get("properties", {})

    for nom in schema.get("required", []):
        if arguments.get(nom) is None:
            return f"argument « {nom} » manquant"

    for nom, valeur in arguments.items():
        if nom not in proprietes:
            return f"argument « {nom} » inconnu"

        if valeur is None:
            continue

        verifier = VERIFICATIONS_TYPES.get(proprietes[nom].get("type"))

        if verifier and not verifier(valeur):
            return f"argument « {nom} » du mauvais type"

    return None
