"""
Dialogue (étape 1.4, D14, D111) : reçoit ce que l'écoute permanente entend
et décide quoi en faire.

- Hors conversation, seule une phrase adressée à Élise (son nom parmi les
  premiers mots) est traitée ; les autres sont jetées aussitôt.
- Après une réponse, la conversation reste ouverte : plus besoin de dire
  « Élise ». Elle se ferme après config.FENETRE_CONVERSATION_S de silence
  (comptés depuis la fin de la réponse) ou sur « merci, c'est bon ».
- Si Jonathan parle pendant qu'Élise parle ou réfléchit, elle se tait et la
  réponse s'arrête ; sa phrase est ensuite traitée normalement.
- Les questions de la mémoire sont lues quand Élise est libre.

Les réponses tournent dans un fil à part : l'écoute continue pendant ce temps.
"""

import re
import time
import unicodedata
from difflib import SequenceMatcher
from threading import Lock, Thread

import config
from services.correction_stt import reconnaitre_commande


def _mots(texte):
    texte = unicodedata.normalize("NFD", texte.lower())
    texte = "".join(c for c in texte if unicodedata.category(c) != "Mn")
    return re.findall(r"[a-z0-9']+", texte)


def _est_le_nom(mot):
    if mot in config.MOTS_REVEIL:
        return True

    if mot in config.FAUX_REVEILS:
        return False

    return SequenceMatcher(None, mot, "elise").ratio() >= config.SEUIL_REVEIL


def adresse_a_elise(texte):
    """« Élise, … », « Dis Élise, … » : son nom (ou presque) parmi les premiers mots."""
    debut = _mots(texte)[:config.MOTS_MAX_AVANT_REVEIL]
    return any(_est_le_nom(mot) for mot in debut)


def seulement_le_nom(texte):
    """« Élise. » ou « Dis Élise ? » : Jonathan appelle, la suite va venir."""
    mots = [mot for mot in _mots(texte) if mot not in ("dis", "he", "eh", "hey", "ok")]
    return len(mots) == 1 and _est_le_nom(mots[0])


# Bruits de bouche : coupent Élise mais n'appellent pas de réponse.
HESITATIONS = {"mm", "mmh", "hum", "hmm", "euh", "heu", "ah", "oh", "bah", "ben"}


def est_hesitation(texte):
    mots = _mots(texte)
    return bool(mots) and all(mot in HESITATIONS for mot in mots)


def est_fermeture(texte):
    return reconnaitre_commande(texte) in config.COMMANDES_FERMETURE


class Dialogue:
    PERIODE_VEILLE_S = 0.2

    def __init__(
            self,
            assistant,
            tts,
            envoyer_evenement,
            envoyer_au_tts,
            callback_stream=None,
            callback_confirmation=None,
            confirmation_vocale=None,
            decouper=None,
            second_avis=None,
            frequence_audio=16000,
            horloge=time.monotonic,
    ):
        """
        assistant : core.elise.Elise ; tts : services.tts.GestionnaireTTS.
        envoyer_evenement(dict) : vers l'interface (WebSocket).
        envoyer_au_tts(phrase), callback_stream(morceau), callback_confirmation(texte) :
            comme pour Elise.repondre.
        decouper(texte) -> phrases, pour lire les questions de la mémoire.
        second_avis(audio) -> texte : transcription en français imposé, pour
            réentendre « Élise » sur une phrase courte (None : pas de second avis).
        """
        self.assistant = assistant
        self.tts = tts
        self.envoyer_evenement = envoyer_evenement
        self.envoyer_au_tts = envoyer_au_tts
        self.callback_stream = callback_stream
        self.callback_confirmation = callback_confirmation
        self.confirmation_vocale = confirmation_vocale
        self.decouper = decouper or (lambda texte: [texte])
        self.second_avis = second_avis
        self.frequence_audio = frequence_audio
        self.horloge = horloge

        self.ecoute = None
        self.conversation_ouverte = False
        self._fin_fenetre = None
        self._jonathan_parle = False
        self._fil_reponse = None
        self._verrou = Lock()

        # Mesures, pour les tests et les journaux.
        self.mesures = {"interruption": []}

        Thread(target=self._veille, daemon=True).start()

    # ------------------------------------------------------------
    # État
    # ------------------------------------------------------------

    def elise_occupee(self):
        return self.assistant.reponse_en_cours() or self.tts.est_occupe()

    def _ouvrir(self):
        with self._verrou:
            deja = self.conversation_ouverte
            self.conversation_ouverte = True
            self._fin_fenetre = None

        if not deja:
            print("[DIALOGUE] Conversation ouverte.", flush=True)
            self.envoyer_evenement({"type": "conversation", "ouverte": True})

    def fermer(self, raison):
        with self._verrou:
            deja_fermee = not self.conversation_ouverte
            self.conversation_ouverte = False
            self._fin_fenetre = None

        if not deja_fermee:
            print(f"[DIALOGUE] Conversation fermée ({raison}).", flush=True)
            self.envoyer_evenement({"type": "conversation", "ouverte": False})

    # ------------------------------------------------------------
    # Événements de l'écoute
    # ------------------------------------------------------------

    def sur_debut_parole(self, instant):
        self._jonathan_parle = True

        if not self.elise_occupee():
            self.assistant.etat.changer("LISTENING")

    def sur_parole_soutenue(self, instant):
        if self.elise_occupee():
            self.interrompre(instant)

    def sur_texte_partiel(self, texte):
        # Rien à l'écran tant qu'on ne sait pas que c'est pour Élise.
        if self.conversation_ouverte or adresse_a_elise(texte):
            self.envoyer_evenement({"type": "transcription_partielle", "contenu": texte})

    def sur_phrase(self, texte, audio=None):
        self._jonathan_parle = False

        if not self.conversation_ouverte and not adresse_a_elise(texte):
            texte = self._reentendre(texte, audio)

        if not texte or est_hesitation(texte):
            self._retour_au_repos()
            self.envoyer_evenement({"type": "transcription_ignoree"})
            return

        if not self.conversation_ouverte and not adresse_a_elise(texte):
            # Jamais envoyée, jamais gardée (chapitre 09).
            print("[DIALOGUE] Phrase ignorée : pas adressée à Élise.", flush=True)
            self._retour_au_repos()
            self.envoyer_evenement({"type": "transcription_ignoree"})
            return

        if seulement_le_nom(texte):
            # « Élise… » puis une pause : la conversation s'ouvre, Élise
            # attend la suite au lieu de répondre à son seul nom.
            print("[DIALOGUE] Appel seul, en attente de la suite.", flush=True)
            self.envoyer_evenement({"type": "transcription_ignoree"})
            self._ouvrir()
            self._retour_au_repos()
            return

        if est_fermeture(texte):
            self.envoyer_evenement({"type": "transcription_ignoree"})
            self.fermer("merci, c'est bon")
            self._retour_au_repos()
            return

        self._ouvrir()
        self.envoyer_evenement({"type": "transcription", "contenu": texte})
        self.lancer_reponse(texte)

    def _reentendre(self, texte, audio):
        """
        Parakeet a pu entendre de l'anglais à la place de « Élise » sur une
        phrase courte : second avis en français imposé (Canary).
        """
        if (
                self.second_avis is None
                or audio is None
                or len(audio) / self.frequence_audio > config.DUREE_MAX_SECOND_AVIS_S
        ):
            return texte

        try:
            autre = self.second_avis(audio)
        except Exception as erreur:
            print("[DIALOGUE] Second avis impossible :", repr(erreur), flush=True)
            return texte

        if autre and adresse_a_elise(autre):
            print("[DIALOGUE] « Élise » reconnu au second avis.", flush=True)
            return autre

        return texte

    def _retour_au_repos(self):
        if not self.elise_occupee():
            self.assistant.etat.changer("IDLE")

    # ------------------------------------------------------------
    # Interruption et réponses
    # ------------------------------------------------------------

    def interrompre(self, instant_debut_parole=None):
        self.tts.interrompre()
        # Hors du fil d'écoute : fermer la connexion au modèle peut attendre
        # un moment, et l'écoute ne doit jamais rester bloquée.
        Thread(target=self.assistant.annuler, daemon=True).start()

        if instant_debut_parole is not None:
            delai = time.perf_counter() - instant_debut_parole
            self.mesures["interruption"].append(delai)
            print(
                f"[PERF] Interruption : {delai:.2f} s après le début de ta parole "
                "(+ la latence de la sortie audio)",
                flush=True
            )

        self.envoyer_evenement({"type": "interruption"})

    def lancer_reponse(self, texte):
        precedent = self._fil_reponse

        def travail():
            # Après une coupure, la réponse précédente s'arrête vite.
            if precedent is not None:
                precedent.join(timeout=15)

            self.tts.nouvelle_reponse()

            try:
                self.assistant.repondre(
                    texte,
                    callback=self.envoyer_au_tts,
                    callback_stream=self.callback_stream,
                    callback_confirmation=self.callback_confirmation,
                    source="vocal",
                )

            except Exception as erreur:
                print("[DIALOGUE] Erreur de réponse :", repr(erreur), flush=True)

                if self.callback_stream:
                    self.callback_stream(f"\n\n*Erreur : {erreur}*")

                self.assistant.etat.changer("IDLE")

        self._fil_reponse = Thread(target=travail, daemon=True)
        self._fil_reponse.start()

    def lire_confirmation(self):
        """Question de la mémoire, lue quand Élise est libre."""
        if self.confirmation_vocale is None:
            return

        texte = self.confirmation_vocale.prendre(self.assistant.id_modification_proposee)

        if texte is None:
            return

        print("[DIALOGUE] Lecture d'une question de la mémoire.", flush=True)
        # Jonathan peut répondre « oui » sans dire « Élise ».
        self._ouvrir()
        self.tts.nouvelle_reponse()

        for phrase in self.decouper(texte):
            self.envoyer_au_tts(phrase)

    # ------------------------------------------------------------
    # Pause de l'écoute (bouton)
    # ------------------------------------------------------------

    def reprendre_ecoute(self):
        if self.ecoute is not None:
            self.ecoute.demarrer()

    def pause_ecoute(self):
        if self.ecoute is not None:
            self.ecoute.pause()

        self.tts.interrompre()
        self.assistant.annuler()
        self.fermer("écoute en pause")
        self.assistant.etat.changer("IDLE")

    def ecoute_active(self):
        return self.ecoute is not None and self.ecoute.est_active()

    # ------------------------------------------------------------
    # Veille : fermeture de la fenêtre, questions de la mémoire
    # ------------------------------------------------------------

    def _veille(self):
        while True:
            time.sleep(self.PERIODE_VEILLE_S)

            try:
                self._verifier()
            except Exception as erreur:
                print("[DIALOGUE] Erreur de veille :", repr(erreur), flush=True)

    def _verifier(self):
        occupee = self.elise_occupee()

        if (
                self.confirmation_vocale is not None
                and self.confirmation_vocale.evenement.is_set()
                and not occupee
                and not self._jonathan_parle
        ):
            self.lire_confirmation()
            return

        fermer = False

        with self._verrou:
            if not self.conversation_ouverte:
                return

            if occupee or self._jonathan_parle:
                # Le compte à rebours part de la fin de la réponse d'Élise.
                self._fin_fenetre = None

            elif self._fin_fenetre is None:
                self._fin_fenetre = self.horloge() + config.FENETRE_CONVERSATION_S

            elif self.horloge() >= self._fin_fenetre:
                fermer = True

        if fermer:
            self.fermer("silence")
