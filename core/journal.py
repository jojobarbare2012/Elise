"""
Aide pour les journaux : le contenu des échanges (messages, mémoire,
résultats d'outils) n'y apparaît qu'en mode détaillé (config.JOURNAUX_DETAILLES).
"""

import config


def apercu(contenu):
    if config.JOURNAUX_DETAILLES:
        return repr(contenu)

    return f"<{len(str(contenu))} caractères>"
