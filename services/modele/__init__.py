"""
Couche d'abstraction du modèle de langage (étape 1.1).

Point d'entrée unique : CoucheModele. Aucun autre module d'Élise n'appelle
directement l'API Claude ou Ollama pour la conversation.
"""

from .communs import ErreurModeleIndisponible
from .couche import CoucheModele, Reponse, choisir_niveau, tronquer_historique
from .outils import decrire_outils
