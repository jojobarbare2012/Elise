"""
Types partagés par la couche et les fournisseurs.

Historique neutre (indépendant du fournisseur), dans Elise.conversation :
    {"role": "user", "content": "texte"}
    {"role": "assistant", "content": "texte",
     "appels": [{"id": ..., "nom": ..., "arguments": {...}}]}   (appels : facultatif)
    {"role": "outil", "id": ..., "nom": ..., "contenu": "résultat en JSON"}

Chaque fournisseur le traduit dans son propre format. La réflexion du
modèle n'y est jamais gardée : elle ne sert qu'à l'intérieur d'une réponse.
"""

from dataclasses import dataclass, field


class ErreurModeleIndisponible(Exception):
    """Le modèle ne peut pas répondre (réseau, clé, serveur) : passer au secours."""


@dataclass
class AppelOutil:
    id: str
    nom: str
    arguments: object


@dataclass
class TourModele:
    """Résultat d'un appel au modèle, pendant une réponse."""

    texte: str
    appels: list = field(default_factory=list)
    # "fin", "outils", "refus", "limite" (réponse coupée par max_tokens)
    # ou "annule" (Jonathan a coupé Élise).
    arret: str = "fin"
    modele: str = ""
    # Tokens comptés par l'API (fournisseur payant seulement).
    usage: dict | None = None
    # Contenu brut, propre au fournisseur, pour continuer la réponse.
    brut: object = None
    # Catégorie du refus, si l'API l'indique.
    detail_refus: str | None = None
