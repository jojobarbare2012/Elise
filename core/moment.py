"""Moment de la journée : la nuit change la voix et la longueur des réponses."""

from datetime import datetime

import config


def est_nuit(maintenant=None):
    """
    Entre config.HEURE_DEBUT_NUIT et config.HEURE_FIN_NUIT (par-dessus
    minuit). Toujours faux si la voix de nuit est désactivée
    (config.VOIX_NUIT_ACTIVE).
    """
    if not config.VOIX_NUIT_ACTIVE:
        return False

    heure = (maintenant or datetime.now()).hour
    debut, fin = config.HEURE_DEBUT_NUIT, config.HEURE_FIN_NUIT

    if debut <= fin:
        return debut <= heure < fin

    return heure >= debut or heure < fin
