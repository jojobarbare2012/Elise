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
- Étape 1.5 : phrase d'attente si Sonnet tarde (D61), mode muet (D14) :
  « Élise, mute » / « Élise, reviens », réponses à l'écran seulement.
- Filet de sécurité contre l'écho : une phrase qui reprend ce qu'Élise vient
  de dire est ignorée (la suppression d'écho, services.echo, fait l'essentiel).

Les réponses tournent dans un fil à part : l'écoute continue pendant ce temps.
"""

import random
import re
import time
import unicodedata
from difflib import SequenceMatcher
from threading import Event, Lock, Thread

import config
from services.correction_stt import reconnaitre_commande
from services.modele.couche import choisir_niveau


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


def est_echo(texte, phrases_elise):
    """
    La phrase entendue reprend-elle ce qu'Élise vient de dire (sa voix captée
    par le micro) ? Courte (1 ou 2 mots) : seulement si c'est une de ses
    phrases entière (« Je regarde. »), pour ne jamais jeter un « oui ».
    Sinon : config.SEUIL_FILET_ECHO de ses mots retrouvés, dans l'ordre.
    """
    mots = _mots(texte)
    dites = [_mots(phrase) for phrase in phrases_elise]

    if not mots or not any(dites):
        return False

    if len(mots) < 3:
        return any(phrase == mots for phrase in dites)

    tous = [mot for phrase in dites for mot in phrase]
    blocs = SequenceMatcher(None, mots, tous, autojunk=False).get_matching_blocks()
    communs = sum(bloc.size for bloc in blocs)

    return communs / len(mots) >= config.SEUIL_FILET_ECHO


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
        self.muet = False
        # Prévenu à chaque changement visible (conversation, muet).
        self.sur_changement = None
        self._derniere_phrase_attente = None
        self._coupures = 0
        self.conversation_ouverte = False
        self._fin_fenetre = None
        self._jonathan_parle = False
        self._fil_reponse = None
        self._verrou = Lock()

        # Mesures, pour les tests et les journaux.
        self.mesures = {"interruption": [], "reponse": []}
        # Chronométrage de la réponse en cours (étape 1.6).
        self._chrono = None

        if hasattr(tts, "sur_premier_son"):
            tts.sur_premier_son = self._noter_premier_son

        Thread(target=self._veille, daemon=True).start()

    # ------------------------------------------------------------
    # État
    # ------------------------------------------------------------

    def elise_occupee(self):
        return self.assistant.reponse_en_cours() or self.tts.est_occupe()

    def jonathan_parle(self):
        return self._jonathan_parle

    def _ouvrir(self):
        with self._verrou:
            deja = self.conversation_ouverte
            self.conversation_ouverte = True
            self._fin_fenetre = None

        if not deja:
            print("[DIALOGUE] Conversation ouverte.", flush=True)
            self.envoyer_evenement({"type": "conversation", "ouverte": True})
            self._signaler()

    def fermer(self, raison):
        with self._verrou:
            deja_fermee = not self.conversation_ouverte
            self.conversation_ouverte = False
            self._fin_fenetre = None

        if not deja_fermee:
            print(f"[DIALOGUE] Conversation fermée ({raison}).", flush=True)
            self.envoyer_evenement({"type": "conversation", "ouverte": False})
            self._signaler()

    def _signaler(self):
        if self.sur_changement:
            try:
                self.sur_changement()
            except Exception as erreur:
                print("[DIALOGUE] Erreur de signalement :", repr(erreur), flush=True)

    # ------------------------------------------------------------
    # Mode muet (D14)
    # ------------------------------------------------------------

    def activer_muet(self):
        """Élise se tait, continue d'écouter, répond à l'écran."""
        self.muet = True
        self.tts.interrompre()
        self._regler_couche_muette(True)
        print("[DIALOGUE] Mode muet.", flush=True)
        self.envoyer_evenement({"type": "muet", "actif": True})
        self._signaler()

    def desactiver_muet(self):
        self.muet = False
        self._regler_couche_muette(False)
        print("[DIALOGUE] Fin du mode muet.", flush=True)
        self.envoyer_evenement({"type": "muet", "actif": False})
        self._signaler()

    def _regler_couche_muette(self, actif):
        couche = getattr(self.assistant, "couche", None)

        if couche is not None:
            couche.mode_muet = actif

    def _dire(self, phrase):
        """Vers la voix, sauf en mode muet (le texte reste à l'écran)."""
        if not self.muet:
            self.envoyer_au_tts(phrase)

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
        # Rien à l'écran (ni recherche) tant qu'on ne sait pas que c'est pour Élise.
        if self.conversation_ouverte or adresse_a_elise(texte):
            self.envoyer_evenement({"type": "transcription_partielle", "contenu": texte})

            # Étape 1.6 : la mémoire est cherchée pendant que Jonathan parle.
            preparer = getattr(self.assistant, "preparer_memoire", None)

            if preparer is not None:
                preparer(texte)

    def sur_phrase(self, texte, audio=None):
        self._jonathan_parle = False
        texte_pret = time.perf_counter()
        fin_parole = getattr(self.ecoute, "fin_parole", None)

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

        commande = reconnaitre_commande(texte)

        if commande in config.COMMANDES_MUET:
            self.envoyer_evenement({"type": "transcription_ignoree"})
            self.activer_muet()
            self._ouvrir()
            self._retour_au_repos()
            return

        if commande in config.COMMANDES_REPRISE and self.muet:
            self.envoyer_evenement({"type": "transcription_ignoree"})
            self.desactiver_muet()
            self._ouvrir()
            self._retour_au_repos()
            return

        if est_fermeture(texte):
            self.envoyer_evenement({"type": "transcription_ignoree"})
            self.fermer("merci, c'est bon")
            self._retour_au_repos()
            return

        if self._est_echo(texte):
            print("[DIALOGUE] Phrase ignorée : écho de la voix d'Élise.", flush=True)
            self._retour_au_repos()
            self.envoyer_evenement({"type": "transcription_ignoree"})
            return

        self._ouvrir()
        self.envoyer_evenement({"type": "transcription", "contenu": texte})
        self.lancer_reponse(texte, fin_parole=fin_parole, texte_pret=texte_pret)

    def _est_echo(self, texte):
        recentes = getattr(self.tts, "phrases_recentes", None)

        if recentes is None:
            return False

        return est_echo(texte, recentes(config.FENETRE_FILET_ECHO_S))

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
        self._coupures += 1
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

    def lancer_reponse(self, texte, fin_parole=None, texte_pret=None):
        precedent = self._fil_reponse
        chrono = {
            "fin": fin_parole,
            "texte_pret": texte_pret,
            "premiere_phrase": None,
            "mesuree": False,
        }
        self._chrono = chrono

        def travail():
            # Après une coupure, la réponse précédente s'arrête vite.
            if precedent is not None:
                precedent.join(timeout=15)

            self.tts.nouvelle_reponse()
            texte_recu = Event()
            finie = Event()

            def flux(morceau):
                texte_recu.set()

                if self.callback_stream:
                    self.callback_stream(morceau)

            def dire(phrase):
                texte_recu.set()

                if chrono["premiere_phrase"] is None:
                    chrono["premiere_phrase"] = time.perf_counter()

                self._dire(phrase)

            self._lancer_phrase_attente(texte, texte_recu, finie)

            try:
                self.assistant.repondre(
                    texte,
                    callback=dire,
                    callback_stream=flux,
                    callback_confirmation=self.callback_confirmation,
                    source="vocal",
                )

            except Exception as erreur:
                print("[DIALOGUE] Erreur de réponse :", repr(erreur), flush=True)

                if self.callback_stream:
                    self.callback_stream(f"\n\n*Erreur : {erreur}*")

                self.assistant.etat.changer("IDLE")

            finally:
                finie.set()

        self._fil_reponse = Thread(target=travail, daemon=True)
        self._fil_reponse.start()

    def _noter_premier_son(self, instant):
        """
        Premier son de la réponse : mesure de bout en bout, de la fin de la
        parole de Jonathan (latence du micro comprise) au son entendu
        (latence de la sortie comprise). Le son d'une phrase d'attente, parti
        avant la première phrase de la réponse, n'est pas compté.
        """
        chrono = self._chrono

        if (
                chrono is None
                or chrono["mesuree"]
                or chrono["fin"] is None
                or chrono["texte_pret"] is None
                or chrono["premiere_phrase"] is None
                or instant < chrono["premiere_phrase"]
        ):
            return

        chrono["mesuree"] = True
        lecteur = getattr(self.tts, "lecteur", None)
        entendu = instant + (getattr(lecteur, "latence_sortie", None) or 0.0)

        etapes = {
            "écoute": chrono["texte_pret"] - chrono["fin"],
            "mémoire": getattr(self.assistant, "duree_memoire", None) or 0.0,
        }
        etapes["modèle"] = chrono["premiere_phrase"] - chrono["texte_pret"] - etapes["mémoire"]
        etapes["voix"] = entendu - chrono["premiere_phrase"]
        total = entendu - chrono["fin"]

        self.mesures["reponse"].append({"total": total, **etapes})
        detail = ", ".join(f"{nom} {duree:.2f}" for nom, duree in etapes.items())
        print(f"[PERF] Réponse entendue {total:.2f} s après la fin de ta parole ({detail})", flush=True)

    def _lancer_phrase_attente(self, message, texte_recu, finie):
        """
        Si le modèle n'a rien écrit au bout de config.DELAI_PHRASE_ATTENTE_S,
        Élise dit une phrase d'attente (D61). Seulement avec Sonnet si
        config.PHRASE_ATTENTE_SEULEMENT_SONNET (choix de Jonathan).
        """
        if self.muet or not config.PHRASES_ATTENTE:
            return

        if config.PHRASE_ATTENTE_SEULEMENT_SONNET and choisir_niveau(message) != "complexe":
            return

        delai = config.DELAI_PHRASE_ATTENTE_S
        coupures = self._coupures

        def attendre():
            if texte_recu.wait(delai):
                return

            if self.muet or self._coupures != coupures or finie.is_set():
                return

            choix = [p for p in config.PHRASES_ATTENTE if p != self._derniere_phrase_attente]
            phrase = random.choice(choix or config.PHRASES_ATTENTE)
            self._derniere_phrase_attente = phrase
            print(f"[DIALOGUE] Phrase d'attente après {delai:.1f} s.", flush=True)
            self.envoyer_au_tts(phrase)

        Thread(target=attendre, daemon=True).start()

    def lire_confirmation(self):
        """Question de la mémoire, lue quand Élise est libre."""
        if self.confirmation_vocale is None:
            return

        texte = self.confirmation_vocale.prendre(self.assistant.id_modification_proposee)

        if texte is None:
            return

        # Jonathan peut répondre « oui » sans dire « Élise ».
        self._ouvrir()

        if self.muet:
            # La question est déjà à l'écran.
            return

        print("[DIALOGUE] Lecture d'une question de la mémoire.", flush=True)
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
