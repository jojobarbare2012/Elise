"""
Accélération de la parole sans changer la hauteur de la voix (WSOLA :
recouvrement de fenêtres, chaque fenêtre calée sur la plus ressemblante
autour de sa position, pour éviter les sauts audibles).

Deux usages possibles (essai : python -m services.voix --essai-vitesse) :
- accélérer l'extrait qui sert au clonage : Pocket imite son rythme ;
- accélérer l'audio produit par Pocket.
"""

import numpy as np


def accelerer(audio, vitesse, frequence, duree_trame=0.03, tolerance=0.012):
    """
    Renvoie l'audio joué `vitesse` fois plus vite (1.15 = 15 % plus rapide),
    à la même hauteur. Mono, float32.
    """
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)

    if abs(vitesse - 1.0) < 1e-3 or len(audio) == 0:
        return audio.copy()

    taille = max(64, int(frequence * duree_trame))
    pas_sortie = taille // 2
    pas_entree = pas_sortie * vitesse
    marge = int(frequence * tolerance)
    fenetre = np.hanning(taille).astype(np.float32)

    # Bords : de quoi chercher sans sortir du signal.
    signal = np.concatenate([
        np.zeros(marge, dtype=np.float32),
        audio,
        np.zeros(taille + marge + pas_sortie, dtype=np.float32),
    ])

    nombre_trames = max(1, int((len(audio) - taille) / pas_entree) + 2)
    sortie = np.zeros(nombre_trames * pas_sortie + taille, dtype=np.float32)
    poids = np.zeros_like(sortie)

    precedente = marge

    for indice in range(nombre_trames):
        cible = marge + int(round(indice * pas_entree))

        if indice == 0:
            choisie = cible
        else:
            # Ce qui aurait suivi naturellement la trame précédente.
            reference = signal[precedente + pas_sortie:precedente + pas_sortie + taille]
            debut = max(0, cible - marge)
            zone = signal[debut:cible + marge + taille]

            if len(zone) < taille or len(reference) < taille:
                choisie = cible
            else:
                correlation = np.correlate(zone, reference, mode="valid")
                choisie = debut + int(np.argmax(correlation))

        trame = signal[choisie:choisie + taille]

        if len(trame) < taille:
            break

        position = indice * pas_sortie
        sortie[position:position + taille] += trame * fenetre
        poids[position:position + taille] += fenetre
        precedente = choisie

    poids[poids < 1e-3] = 1.0
    longueur = int(len(audio) / vitesse)

    return (sortie / poids)[:longueur].astype(np.float32)
