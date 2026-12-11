from .etat import EtatElise
import time
from .memoire import (
    initialiser_memoire,
    enregistrer_echange,
    analyser_message_pour_memoire,
    traiter_nouveau_souvenir,
    trouver_souvenirs_similaires,
    lister_socle,
    appliquer_modification_en_attente,
    annuler_modification_en_attente
)
from threading import Thread, Lock, Condition
from difflib import SequenceMatcher
import config

from services.modele import CoucheModele, decrire_outils, tronquer_historique

from .journal import apercu

# La question posée à Jonathan est à la fin de la réplique.
TAILLE_MAX_REPLIQUE = 300


REPONSES_POSITIVES = {
    "oui",
    "yes",
    "ok",
    "d'accord",
    "vas-y",
    "go"
}

REPONSES_NEGATIVES = {
    "non",
    "no",
    "annule",
    "laisse",
    "ne change rien"
}

def filtrer_code_pour_tts(texte, dans_bloc_code):
    sortie = []
    i = 0

    while i < len(texte):
        if texte.startswith("```", i):
            dans_bloc_code = not dans_bloc_code
            i += 3

            # saute éventuellement le nom du langage
            if dans_bloc_code:
                while i < len(texte) and texte[i] != "\n":
                    i += 1

            continue

        if not dans_bloc_code:
            sortie.append(texte[i])

        i += 1

    return "".join(sortie), dans_bloc_code


def normaliser_reponse_confirmation(message: str):
    # "Oui." (transcription), " OK ! " → "oui", "ok"
    message = message.lower().strip(" \t\n.!?,;…")
    message = " ".join(message.split())

    if message in REPONSES_POSITIVES:
        return True

    if message in REPONSES_NEGATIVES:
        return False

    return None


def formater_souvenir(souvenir):
    # La date permet de situer « il y a deux semaines » ou « en mars ».
    return f"- {souvenir['contenu']} (noté le {souvenir['date_ajout']})"


def construire_texte_confirmation(confirmation):
    # Les souvenirs finissent souvent par un point : on l'enlève
    # pour éviter « ... . ». dans la phrase.
    anciens = [
        souvenir["contenu"].rstrip(" .")
        for souvenir in confirmation["anciens_souvenirs"]
    ]
    nouveau = confirmation["nouveau_souvenir"]["contenu"].rstrip(" .")

    texte_anciens = " ".join(f"« {ancien} »" for ancien in anciens)

    return (
        f"Tu m'avais dit : {texte_anciens}. "
        f"Nouvelle information : « {nouveau} ». "
        "Je mets à jour ma mémoire ?"
    )

def couper_premier_morceau(buffer, taille_min=None):
    """
    Début de la réponse, avant toute fin de phrase : coupé à la première
    virgule (ou « ; », « : ») après taille_min caractères, pour que la voix
    parte plus tôt (étape 1.6). Renvoie (morceau, reste) ; morceau vide si
    rien à couper (la découpe habituelle s'en charge).
    """
    taille_min = config.TAILLE_MIN_PREMIER_MORCEAU if taille_min is None else taille_min

    for position, caractere in enumerate(buffer):
        if caractere in ".!?\n":
            # Une phrase finit avant : découpe habituelle.
            return "", buffer

        if (
                caractere in ",;:"
                and position + 1 >= taille_min
                # Le caractère suivant doit être arrivé : « 3,5 » n'est pas une pause.
                and position + 1 < len(buffer)
                and buffer[position + 1].isspace()
        ):
            return buffer[:position + 1].strip(), buffer[position + 1:].lstrip()

    return "", buffer


def decouper_pour_tts(texte):
    """Découpe un texte complet, hors streaming, en phrases pour le TTS."""
    segments, reste = extraire_segments_tts(texte)

    if reste.strip():
        segments.append(reste.strip())

    return segments


def extraire_segments_tts(
    buffer,
    taille_min_coupure=90,
    taille_max_phrase=160,
    taille_hard_max=190
):
    segments = []

    while buffer:
        # ============================================================
        # 1. PRIORITÉ ABSOLUE : vraie fin de phrase
        # ============================================================

        fin_phrase = None

        for i, caractere in enumerate(buffer):
            if caractere in "!?":
                fin_phrase = i + 1
                break

            if caractere == ".":
                avant = buffer[i - 1] if i > 0 else ""
                apres = buffer[i + 1] if i + 1 < len(buffer) else ""

                # évite certains cas comme 1.5 ou listes "1."
                if not (avant.isdigit() and apres.isdigit()):
                    fin_phrase = i + 1
                    break

            if caractere == "\n":
                fin_phrase = i + 1
                break

        # Phrase complète et taille acceptable :
        # on la garde ENTIÈRE.
        if fin_phrase is not None and fin_phrase <= taille_max_phrase:
            segment = buffer[:fin_phrase].strip()
            buffer = buffer[fin_phrase:].lstrip()

            if segment:
                segments.append(segment)

            continue

        # ============================================================
        # 2. PAS ENCORE ASSEZ LONG → on attend la suite du modèle
        # ============================================================

        if len(buffer) < taille_max_phrase:
            break

        # ============================================================
        # 3. PHRASE LONGUE :
        # chercher une vraie respiration syntaxique
        # ============================================================

        limite = min(len(buffer), taille_hard_max)

        position_coupure = None

        # D'abord ; et :
        for i in range(limite - 1, taille_min_coupure - 1, -1):
            if buffer[i] in ";:":
                position_coupure = i + 1
                break

        # Puis virgule seulement si nécessaire
        if position_coupure is None:
            for i in range(limite - 1, taille_min_coupure - 1, -1):
                if buffer[i] == ",":
                    position_coupure = i + 1
                    break

        # ============================================================
        # 4. HARD LIMIT :
        # uniquement pour empêcher une phrase monstrueuse
        # ============================================================

        if position_coupure is None and len(buffer) >= taille_hard_max:
            for i in range(taille_hard_max - 1, taille_min_coupure - 1, -1):
                if buffer[i].isspace():
                    position_coupure = i
                    break

        if position_coupure is None:
            break

        segment = buffer[:position_coupure].strip()
        buffer = buffer[position_coupure:].lstrip()

        if segment:
            segments.append(segment)

    return segments, buffer

import re

EMOJI_PATTERN = re.compile(
    "["
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F780-\U0001F7FF"
    "\U0001F800-\U0001F8FF"
    "\U0001F900-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\U00002600-\U000026FF"
    "\U00002700-\U000027BF"
    "]+",
    flags=re.UNICODE,
)

def nettoyer_morceau(texte):
    return EMOJI_PATTERN.sub("", texte)

def nettoyer_reponse_complete(texte):
    texte = texte.strip()

    if (
        len(texte) >= 2
        and texte.startswith('"')
        and texte.endswith('"')
    ):
        texte = texte[1:-1]

    return texte

class FiltreTTSCODE:
    def __init__(self):
        self.dans_bloc_code = False
        self.buffer = ""

    def traiter(self, morceau):
        self.buffer += morceau
        sortie = []

        while True:
            # Cherche une fence complète
            pos = self.buffer.find("```")

            if pos == -1:
                # Important :
                # on garde les 2 derniers caractères,
                # car ils peuvent devenir le début de ``` au chunk suivant
                if len(self.buffer) > 2:
                    texte_sur = self.buffer[:-2]

                    if not self.dans_bloc_code:
                        sortie.append(texte_sur)

                    self.buffer = self.buffer[-2:]

                break

            # Texte avant la fence
            avant = self.buffer[:pos]

            if not self.dans_bloc_code:
                sortie.append(avant)

            # On bascule code / hors code
            self.dans_bloc_code = not self.dans_bloc_code

            # Retire la fence
            self.buffer = self.buffer[pos + 3:]

            # À l'entrée d'un bloc code :
            # supprimer "python", "javascript", etc. jusqu'au retour ligne
            if self.dans_bloc_code:
                fin_ligne = self.buffer.find("\n")

                if fin_ligne != -1:
                    self.buffer = self.buffer[fin_ligne + 1:]
                else:
                    # Le nom du langage peut arriver au prochain chunk
                    break

        return "".join(sortie)

    def flush(self):
        if self.dans_bloc_code:
            self.buffer = ""
            return ""

        texte = self.buffer
        self.buffer = ""
        return texte







class SortieTexte:
    """
    Texte du modèle au fil de l'eau : l'interface reçoit chaque morceau,
    la voix reçoit des phrases complètes, sans le code.
    """

    def __init__(self, callback=None, callback_stream=None):
        self.callback = callback
        self.callback_stream = callback_stream
        self.filtre_code = FiltreTTSCODE()
        self.buffer_phrase = ""
        self.premier_morceau = True
        # Rien encore envoyé à la voix (premier morceau à la virgule, 1.6).
        self.rien_dit = True

    def texte(self, morceau):
        morceau = nettoyer_morceau(morceau)

        if not morceau:
            return

        if self.premier_morceau:
            self.premier_morceau = False

            if morceau.startswith('"'):
                morceau = morceau[1:]

        if self.callback_stream and morceau:
            self.callback_stream(morceau)

        self.buffer_phrase += self.filtre_code.traiter(morceau)
        segments = []

        if self.rien_dit and config.PREMIER_MORCEAU_A_LA_VIRGULE:
            premier, self.buffer_phrase = couper_premier_morceau(self.buffer_phrase)

            if premier:
                segments.append(premier)

        suite, self.buffer_phrase = extraire_segments_tts(self.buffer_phrase)
        segments += suite

        for segment in segments:
            self.rien_dit = False

            if self.callback:
                self.callback(segment)

    def fin_appel(self):
        """Fin d'un appel au modèle : la voix dit ce qui reste, avant l'outil."""
        self.buffer_phrase += self.filtre_code.flush()

        if self.buffer_phrase.strip() and self.callback:
            self.rien_dit = False
            self.callback(self.buffer_phrase.strip())

        self.buffer_phrase = ""
        self.filtre_code = FiltreTTSCODE()


def textes_proches(a, b):
    """Deux transcriptions de la même phrase (provisoire et finale) ?"""
    mots_a, mots_b = re.findall(r"\w+", a.lower()), re.findall(r"\w+", b.lower())

    if not mots_a or not mots_b:
        return False

    return SequenceMatcher(None, mots_a, mots_b).ratio() >= config.SEUIL_MEMOIRE_ANTICIPEE


class Elise:
    def __init__(self, outils, **options_couche):
        """
        outils : fonctions Python (signature + docstring = description).
        options_couche : fournisseurs ou compteur à remplacer (tests).
        """
        # Historique neutre (voir services/modele/communs.py), sans prompt
        # système : la couche du modèle l'ajoute.
        self.conversation = []
        self.outils = outils
        self.outils_disponibles = {
            outil.__name__: outil
            for outil in outils
        }
        self.etat = EtatElise()
        # dans Elise.__init__
        self.debut_reponse = None
        # Durée de la dernière recherche dans la mémoire (mesure de 1.6).
        self.duree_memoire = None
        # Recherche anticipée sur le texte provisoire (étape 1.6) : une
        # seule à la fois ; la plus récente demande attend son tour.
        self._preparation = Condition()
        self._texte_a_preparer = None
        self._en_preparation = None
        self._memoire_preparee = None
        # Une seule réponse à la fois (vocal, PC, téléphone).
        self.verrou_reponse = Lock()
        self._reponse_en_cours = False
        # Modification mémoire proposée à l'utilisateur, valable
        # uniquement pour son prochain message.
        self.id_modification_proposee = None
        # Confirmations qui attendent un moment sans question en cours.
        self.confirmations_en_file = []
        self.couche = CoucheModele(
            decrire_outils(outils),
            self._executer_outil,
            **options_couche
        )
        initialiser_memoire()


    def _journaliser(self, role, contenu, source):
        """Une panne du journal ne doit jamais bloquer une réponse."""
        if not contenu:
            return

        try:
            enregistrer_echange(role, contenu, source)

        except Exception as erreur:
            print("[JOURNAL] ERREUR :", repr(erreur), flush=True)

    def _lancer_memorisation_background(
            self,
            message,
            callback_stream=None,
            replique_precedente=None
    ):
        """
        Lance la mémorisation dans un thread daemon afin de ne pas
        ralentir la réponse visible par l'utilisateur.
        """
        Thread(
            target=self._memoriser_message_background,
            args=(message, callback_stream, replique_precedente),
            daemon=True
        ).start()

    def _derniere_replique(self):
        """Fin de la dernière réplique d'Élise, pour l'extraction."""
        for message in reversed(self.conversation):
            if message["role"] == "assistant" and message["content"]:
                return message["content"][-TAILLE_MAX_REPLIQUE:]

        return None

    def _dernier_message_jonathan(self):
        for message in reversed(self.conversation):
            if message["role"] == "user":
                return message["content"]

        return None

    # ------------------------------------------------------------
    # Recherche anticipée (étape 1.6)
    # ------------------------------------------------------------

    def preparer_memoire(self, texte):
        """
        Lance la recherche dans la mémoire sur le texte provisoire, pendant
        que Jonathan parle encore. Sans attente : un fil s'en charge.
        """
        if not config.MEMOIRE_ANTICIPEE or not texte or not texte.strip():
            return

        demande = (texte, self._dernier_message_jonathan())

        with self._preparation:
            self._texte_a_preparer = demande

            if self._en_preparation is not None:
                return

            self._en_preparation = demande

        Thread(target=self._preparer, daemon=True).start()

    def _preparer(self):
        while True:
            with self._preparation:
                demande = self._en_preparation
                self._texte_a_preparer = None if self._texte_a_preparer == demande else self._texte_a_preparer

            texte, precedent = demande

            try:
                contexte = self._recuperer_contexte_memoire(texte, precedent)
                resultat = (texte, precedent, contexte)
            except Exception as erreur:
                print("[MEMOIRE] Recherche anticipée impossible :", type(erreur).__name__, flush=True)
                resultat = None

            with self._preparation:
                if resultat is not None:
                    self._memoire_preparee = resultat

                suivante = self._texte_a_preparer
                self._texte_a_preparer = None
                self._en_preparation = suivante
                self._preparation.notify_all()

                if suivante is None:
                    return

    def _prendre_memoire_preparee(self, message, message_precedent):
        """
        (True, contexte) : résultat d'une recherche anticipée sur un texte
        assez proche du message, avec le même message précédent ; sinon
        (False, None). Attend une recherche en cours seulement si elle porte
        sur un tel texte.
        """
        if not config.MEMOIRE_ANTICIPEE:
            return False, None

        def convient(demande):
            return (
                demande is not None
                and demande[1] == message_precedent
                and textes_proches(demande[0], message)
            )

        with self._preparation:
            if convient(self._en_preparation):
                self._preparation.wait_for(
                    lambda: not convient(self._en_preparation),
                    timeout=config.ATTENTE_MAX_MEMOIRE_ANTICIPEE_S,
                )

            preparee = self._memoire_preparee
            self._memoire_preparee = None

        if preparee is not None and convient(preparee[:2]):
            return True, preparee[2]

        return False, None

    def _recuperer_contexte_memoire(self, message, message_precedent=None):
        socle = lister_socle()
        ids_socle = {souvenir["id"] for souvenir in socle}

        try:
            similaires = trouver_souvenirs_similaires(
                message,
                message_precedent
            )

        except Exception as erreur:
            # La recherche passe par Ollama (bge-m3). S'il est absent,
            # Élise répond quand même, avec le socle seulement.
            print(
                "[MEMOIRE] Recherche impossible, socle seul :",
                type(erreur).__name__,
                flush=True
            )
            similaires = []

        souvenirs = list(socle) + [
            candidat["souvenir"]
            for candidat in similaires
            if candidat["souvenir"]["id"] not in ids_socle
        ]

        if not souvenirs:
            return None

        return (
            "[Mémoire, à appliquer si c'est utile, sans la citer mot à mot]\n"
            + "\n".join(
                formater_souvenir(souvenir)
                for souvenir in souvenirs
            )
        )

    def _executer_outil(self, nom, arguments):
        """Exécute un outil demandé par le modèle (arguments déjà validés)."""
        fonction_cible = self.outils_disponibles.get(nom)

        if fonction_cible is None:
            return {"succes": False, "erreur": f"outil inconnu : {nom}"}

        print("[TOOL]", nom, apercu(arguments), flush=True)

        try:
            resultat = fonction_cible(**arguments)

        except Exception as erreur:
            print("[TOOL ERROR]", nom, type(erreur).__name__, flush=True)

            resultat = {
                "succes": False,
                "erreur": f"{type(erreur).__name__} : {erreur}"
            }

        print("[TOOL RESULT]", nom, apercu(resultat), flush=True)

        return resultat

    def _memoriser_message(self, message, replique_precedente=None):
        analyse = analyser_message_pour_memoire(
            message,
            replique_precedente
        )

        resultats = []

        for souvenir in analyse["souvenirs"]:
            resultat = traiter_nouveau_souvenir(souvenir)

            print(
                f"[MEMOIRE] {apercu(souvenir['contenu'])} -> {apercu(resultat)}"
            )

            resultats.append(resultat)

        return resultats

    def _memoriser_message_background(
            self,
            message,
            callback_confirmation=None,
            replique_precedente=None
    ):
        print("[MEMOIRE] THREAD lancé pour :", apercu(message), flush=True)

        try:
            resultats = self._memoriser_message(message, replique_precedente)

        except Exception as erreur:
            print("[MEMOIRE] ERREUR :", repr(erreur), flush=True)
            return

        confirmations = [
            resultat
            for resultat in resultats
            if isinstance(resultat, dict)
            and resultat.get("statut") == "confirmation_requise"
        ]

        if not confirmations:
            return

        # Attend la fin d'une éventuelle réponse en cours.
        with self.verrou_reponse:
            self.confirmations_en_file.extend(confirmations)
            self._proposer_confirmation(callback_confirmation)

    def _proposer_confirmation(self, callback_confirmation=None):
        """
        Pose la prochaine question mémoire, à appeler sous verrou_reponse.
        Si Élise vient de poser une question, on attend : le « oui » de
        Jonathan lui répondrait à elle, pas à la mémoire.
        """
        if self.id_modification_proposee is not None:
            return

        if not self.confirmations_en_file:
            return

        derniere_replique = self._derniere_replique() or ""

        if derniere_replique.rstrip().endswith("?"):
            print("[MEMOIRE] Confirmation différée.", flush=True)
            return

        confirmation = self.confirmations_en_file.pop(0)
        self.id_modification_proposee = confirmation["id_modification"]

        texte_confirmation = construire_texte_confirmation(confirmation)

        # Le modèle doit savoir ce qui a été demandé si Jonathan répond à côté.
        self.conversation.append({
            "role": "assistant",
            "content": texte_confirmation
        })
        self._journaliser("assistant", texte_confirmation, "memoire")

        if callback_confirmation:
            callback_confirmation(texte_confirmation)

    def repondre(
            self,
            message,
            callback=None,
            callback_stream=None,
            callback_fin=None,
            callback_confirmation=None,
            source="web"
    ):
        """
        Une seule réponse à la fois : les appels concurrents
        attendent leur tour.
        """
        with self.verrou_reponse:
            self.couche.nouvelle_reponse()
            self._reponse_en_cours = True
            self.duree_memoire = None

            try:
                return self._repondre(
                    message,
                    callback,
                    callback_stream,
                    callback_fin,
                    callback_confirmation,
                    source
                )

            finally:
                self._reponse_en_cours = False

    def reponse_en_cours(self):
        return self._reponse_en_cours

    def annuler(self):
        """Jonathan coupe Élise : la réponse en cours s'arrête (depuis un autre fil)."""
        if self._reponse_en_cours:
            self.couche.annuler()

    def _repondre(
            self,
            message,
            callback=None,
            callback_stream=None,
            callback_fin=None,
            callback_confirmation=None,
            source="web"
    ):
        self._journaliser("user", message, source)

        retires = tronquer_historique(self.conversation)

        if retires:
            print(f"[HISTORIQUE] {retires} message(s) ancien(s) retiré(s).", flush=True)

        # À lire avant d'ajouter le message de Jonathan et la réponse.
        replique_precedente = self._derniere_replique()
        message_precedent = self._dernier_message_jonathan()

        id_modification = self.id_modification_proposee

        if id_modification is not None:
            # La question ne vaut que pour ce message : on la consomme.
            self.id_modification_proposee = None

            confirmation = normaliser_reponse_confirmation(message)

            if confirmation is None:
                # Question ignorée : dans le doute, on ne modifie pas.
                annuler_modification_en_attente(id_modification)

                print(
                    "[MEMOIRE] Question ignorée, modification annulée.",
                    flush=True
                )

            else:
                self.conversation.append({
                    "role": "user",
                    "content": message
                })

                if confirmation:
                    appliquer_modification_en_attente(
                        id_modification
                    )
                    texte_confirmation = "Mémoire mise à jour."

                else:
                    annuler_modification_en_attente(
                        id_modification
                    )
                    texte_confirmation = "Modification de mémoire annulée."

                self.conversation.append({
                    "role": "assistant",
                    "content": texte_confirmation
                })

                self._journaliser(
                    "assistant",
                    texte_confirmation,
                    source
                )

                if callback_stream:
                    callback_stream(texte_confirmation)

                if callback:
                    callback(texte_confirmation)

                if callback_fin:
                    callback_fin()

                self._proposer_confirmation(callback_confirmation)

                return texte_confirmation

        debut_memoire = time.perf_counter()
        trouvee, preparee = self._prendre_memoire_preparee(message, message_precedent)

        if trouvee:
            contexte_memoire = preparee
            print("[MEMOIRE] Recherche faite pendant que tu parlais.", flush=True)
        else:
            contexte_memoire = self._recuperer_contexte_memoire(
                message,
                message_precedent
            )
        # Au premier message, bge-m3 est chargé dans la carte graphique : une
        # des causes possibles de la première réponse lente (à mesurer).
        self.duree_memoire = time.perf_counter() - debut_memoire
        print(
            f"[PERF] Mémoire : {self.duree_memoire:.2f} s",
            flush=True
        )

        self.etat.changer("THINKING")

        try:
            self.debut_reponse = time.perf_counter()
            sortie = SortieTexte(callback, callback_stream)

            # Mémoire dans le message de Jonathan, pour cette requête
            # seulement : mesuré le 2026-11-04 avec Qwen, le modèle en
            # tenait compte là (4/4) et l'ignorait dans le système (0/4).
            # self.conversation reste sans mémoire.
            reponse = self.couche.repondre(
                self.conversation,
                message,
                contexte_memoire=contexte_memoire,
                sur_texte=sortie.texte,
                sur_fin_appel=sortie.fin_appel,
            )

            self.conversation.extend(reponse.nouveaux_messages)
            texte_complet = nettoyer_reponse_complete(reponse.texte)

            self._journaliser("assistant", texte_complet, source)

            if callback_fin:
                callback_fin()

            self._proposer_confirmation(callback_confirmation)

            self._lancer_memorisation_background(
                message,
                callback_confirmation,
                replique_precedente
            )

            return texte_complet

        finally:
            self.etat.changer("IDLE")