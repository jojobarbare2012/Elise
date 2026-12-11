"""
Modèle de réglages personnels. Copie ce fichier en config_local.py (jamais
envoyé sur GitHub) et décommente ce que tu veux changer : ces valeurs
remplacent celles de config.py, sans bloquer les mises à jour (git pull).

Après un changement, relance Élise. Le port du serveur ne se change pas
ici (il est aussi écrit dans interfaces/static/loading.html).
"""

# Journaux détaillés le temps d'un diagnostic (texte des échanges visible) :
# JOURNAUX_DETAILLES = True

# Rapidité (étape 1.6), à comparer avec python -m services.rapport_perf :
# FIN_DE_PHRASE_S = 0.35
# MEMOIRE_ANTICIPEE = False
# PREMIER_MORCEAU_A_LA_VIRGULE = False
# AUDIO_WASAPI = False
# REFLEXION_CONVERSATION = False

# Conversation :
# FENETRE_CONVERSATION_S = 45
# SEUIL_INTERRUPTION_S = 0.4
# Sans suppression d'écho (pour comparer, au casque seulement) :
# SUPPRESSION_ECHO = False
# Valeur conseillée par l'essai python -m services.essai_ecoute --echo :
# RETARD_REFERENCE_ECHO_MS = 300

# Voix :
# VOIX_NUIT_ACTIVE = True
# VITESSE_VOIX = 1.10
# DUREE_FONDU_COUPURE_S = 0.2
