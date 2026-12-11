"""
Couche d'abstraction du modèle (chapitre 08, D93 à D98).

Le cœur d'Élise ne parle qu'à cette couche, jamais à un fournisseur. Elle :
- choisit le modèle : Haiku pour la conversation, Sonnet si Jonathan le
  demande, le secours local si le budget est atteint ou l'API injoignable ;
- assemble le prompt (partie en cache, historique, message, contexte du
  moment) ;
- déroule la boucle d'outils ;
- compte les dépenses, prévient à 80 % du plafond et bascule au plafond.

Les textes prédéfinis ci-dessous sont dits tels quels, sans passer par le
modèle.
"""

import json
import time
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from threading import Event

import config

from .anthropic_api import FournisseurAnthropic
from .budget import CompteurDepenses
from .communs import ErreurModeleIndisponible
from .ollama_local import FournisseurOllama
from .outils import pour_anthropic, pour_ollama, valider_arguments
from .prompt import contexte_du_moment, lire_prompt
from core.moment import est_nuit


MAX_TOURS_OUTILS = 5

TEXTE_SECOURS = {
    "budget": (
        "Le budget du mois est atteint : je passe sur mon modèle local, "
        "plus limité."
    ),
    "connexion": (
        "Je n'arrive pas à joindre mon modèle principal : je te réponds "
        "avec mon modèle local, plus limité."
    ),
}
TEXTE_AUCUN_MODELE = "Je n'arrive à joindre aucun de mes modèles pour l'instant."
TEXTE_COUPURE = "La connexion à mon modèle a été coupée en cours de route."
TEXTE_LIMITE_OUTILS = "Je n'ai pas réussi à terminer l'action correctement."
TEXTE_REFUS = "Je ne peux pas répondre à ça."
TEXTE_ALERTE_BUDGET = (
    "Au passage : j'ai utilisé {pourcentage} % du budget du mois."
)
# Ajouté dans l'historique (jamais dit) : le prompt demande de ne pas
# reprendre une réponse coupée.
MARQUE_COUPEE = "[Réponse coupée ici par Jonathan.]"


@dataclass
class Reponse:
    texte: str
    # À ajouter à l'historique : message de Jonathan (sans la mémoire),
    # réponses d'Élise et résultats d'outils.
    nouveaux_messages: list
    modele: str
    cout_dollars: float
    # Tokens relus depuis le cache du prompt (vérification du cache).
    cache_lu: int
    # "budget" ou "connexion" si le secours a répondu, sinon None.
    secours: str | None
    # Jonathan a coupé la réponse.
    annulee: bool = False


def _sans_accents(texte):
    return "".join(
        caractere
        for caractere in unicodedata.normalize("NFD", texte.lower())
        if unicodedata.category(caractere) != "Mn"
    )


def choisir_niveau(message):
    """« complexe » si Jonathan demande Sonnet, sinon « conversation »."""
    normalise = _sans_accents(message)

    if any(declencheur in normalise for declencheur in config.DECLENCHEURS_COMPLEXE):
        return "complexe"

    return "conversation"


def tronquer_historique(historique, maximum=None, gardes=None):
    """
    Retire les échanges les plus anciens, par paquets (voir config).
    Coupe toujours au début d'un message de Jonathan. Renvoie le nombre de
    messages retirés.
    """
    maximum = maximum or config.HISTORIQUE_MAX_ECHANGES
    gardes = gardes or config.HISTORIQUE_ECHANGES_GARDES

    debuts = [
        index
        for index, message in enumerate(historique)
        if message["role"] == "user"
    ]

    if len(debuts) <= maximum:
        return 0

    coupe = debuts[-gardes]
    del historique[:coupe]
    return coupe


class CoucheModele:
    def __init__(
            self,
            outils,
            executer_outil,
            conversation=None,
            complexe=None,
            secours=None,
            compteur=None,
            prompt=None,
            horloge=datetime.now,
    ):
        """
        outils : descriptions neutres (services.modele.outils.decrire_outils).
        executer_outil(nom, arguments) -> résultat (sérialisable en JSON).
        """
        self.outils = {outil["nom"]: outil for outil in outils}
        self.outils_anthropic = pour_anthropic(outils)
        self.outils_ollama = pour_ollama(outils)
        self.executer_outil = executer_outil

        self.fournisseurs = {
            "conversation": conversation or FournisseurAnthropic(
                config.MODELE_CONVERSATION,
                config.EFFORT_CONVERSATION,
                reflexion=config.REFLEXION_CONVERSATION,
            ),
            "complexe": complexe or FournisseurAnthropic(
                config.MODELE_COMPLEXE,
                config.EFFORT_COMPLEXE,
                max_tokens=32000,
                replis=True,
            ),
        }
        self.secours = secours or FournisseurOllama()
        self.compteur = compteur or CompteurDepenses()
        self.prompt = prompt or lire_prompt()
        self.horloge = horloge

        # Motif du secours en cours, pour ne l'annoncer qu'une fois.
        self.motif_secours = None
        self._abonnes = []

        # Annulation de la réponse en cours (Jonathan coupe Élise).
        self._annulation = Event()
        self._fournisseur_courant = None

        # Mode muet (posé par le dialogue) : dit au modèle dans le contexte.
        self.mode_muet = False

        # Pour garder le cache chaud (time.monotonic()).
        self.dernier_appel_api = None
        self.derniere_activite = time.monotonic()

    # ------------------------------------------------------------
    # Cache du prompt : préchauffage et cache gardé chaud
    # ------------------------------------------------------------

    def prechauffer(self):
        """Écrit le cache du prompt de la conversation (au démarrage)."""
        fournisseur = self.fournisseurs["conversation"]

        if not hasattr(fournisseur, "prechauffer") or self.compteur.plafond_atteint():
            return False

        debut = time.perf_counter()

        try:
            usage = fournisseur.prechauffer(self.prompt.systeme, self.outils_anthropic)

        except Exception as erreur:
            cause = "aucune clé API" if isinstance(erreur, TypeError) else type(erreur).__name__
            print(f"[MODELE] Préchauffage impossible : {cause}", flush=True)
            return False

        self.dernier_appel_api = time.monotonic()
        cout, _ = self.compteur.ajouter(fournisseur.nom(), usage)

        print(
            f"[MODELE] Cache préchauffé en {time.perf_counter() - debut:.2f} s "
            f"(écrit : {usage.get('cache_creation_input_tokens') or 0}, "
            f"relu : {usage.get('cache_read_input_tokens') or 0} tokens, {cout:.5f} $)",
            flush=True
        )
        return True

    def doit_rafraichir_cache(self, maintenant=None):
        """Le cache expire après 5 min : on le rafraîchit juste avant, si Élise sert."""
        if not config.GARDER_CACHE_CHAUD or self.dernier_appel_api is None:
            return False

        maintenant = maintenant if maintenant is not None else time.monotonic()

        return (
            maintenant - self.dernier_appel_api >= config.INTERVALLE_CACHE_CHAUD_S
            and maintenant - self.derniere_activite <= config.CACHE_CHAUD_APRES_ACTIVITE_S
        )

    def garder_chaud(self, periode=30):
        """Boucle (fil à part) : rafraîchit le cache tant qu'Élise sert."""
        while True:
            time.sleep(periode)

            try:
                if self.doit_rafraichir_cache():
                    self.prechauffer()
            except Exception as erreur:
                print(f"[MODELE] Cache chaud : {erreur!r}", flush=True)

    def nouvelle_reponse(self):
        """Oublie une annulation arrivée trop tard pour la réponse précédente."""
        self._annulation.clear()

    def annuler(self):
        """Arrête la réponse en cours au plus vite (depuis un autre fil)."""
        self._annulation.set()
        fournisseur = self._fournisseur_courant

        if fournisseur is not None and hasattr(fournisseur, "interrompre"):
            fournisseur.interrompre()

    # ------------------------------------------------------------
    # Événements pour l'interface (dépense, secours)
    # ------------------------------------------------------------

    def abonner(self, callback):
        self._abonnes.append(callback)

    def _notifier(self, evenement):
        for callback in list(self._abonnes):
            try:
                callback(evenement)
            except Exception as erreur:
                print(f"[MODELE] Erreur d'un abonné : {erreur!r}", flush=True)

    def etat_budget(self):
        return {**self.compteur.etat(), "secours": self.motif_secours}

    # ------------------------------------------------------------
    # Réponse
    # ------------------------------------------------------------

    def repondre(
            self,
            historique,
            message,
            contexte_memoire=None,
            sur_texte=None,
            sur_fin_appel=None,
            niveau=None,
    ):
        """
        historique : échanges précédents (format neutre, non modifié ici).
        contexte_memoire : ajouté au message pour cette requête seulement.
        sur_texte(morceau) : texte au fil de l'eau.
        sur_fin_appel() : fin d'un appel au modèle (avant un outil, par exemple).
        """
        sur_texte = sur_texte or (lambda morceau: None)
        sur_fin_appel = sur_fin_appel or (lambda: None)
        niveau = niveau or choisir_niveau(message)

        try:
            return self._repondre(
                historique, message, contexte_memoire, sur_texte, sur_fin_appel, niveau
            )

        finally:
            # Une annulation ne vaut que pour la réponse en cours.
            self._annulation.clear()
            self._fournisseur_courant = None

    def _repondre(self, historique, message, contexte_memoire, sur_texte, sur_fin_appel, niveau):
        message_envoye = message

        if contexte_memoire:
            message_envoye = message + "\n\n" + contexte_memoire

        maintenant = self.horloge()
        contexte = contexte_du_moment(maintenant, muet=self.mode_muet, nuit=est_nuit(maintenant))
        self.derniere_activite = time.monotonic()
        deroulement = Deroulement(self, sur_texte, sur_fin_appel)
        deroulement.entrees.append({"role": "user", "content": message})

        if self.compteur.plafond_atteint():
            self._repondre_en_secours(
                deroulement, "budget", historique, message_envoye, contexte
            )

        else:
            fournisseur = self.fournisseurs[niveau]

            try:
                deroulement.derouler(
                    fournisseur,
                    self.prompt.systeme,
                    historique,
                    message_envoye,
                    contexte,
                    self.outils_anthropic,
                )

                self.motif_secours = None

            except ErreurModeleIndisponible as erreur:
                print(
                    f"[MODELE] {fournisseur.nom()} indisponible : {erreur}",
                    flush=True
                )
                # Un début de texte a pu partir avant la coupure.
                deroulement.cloturer()

                if deroulement.outils_executes:
                    # Des actions ont déjà eu lieu : les rejouer avec un autre
                    # modèle risquerait de les faire deux fois.
                    deroulement.dire(TEXTE_COUPURE)
                    deroulement.cloturer()

                else:
                    self._repondre_en_secours(
                        deroulement, "connexion", historique, message_envoye, contexte
                    )

        if deroulement.alerte_budget:
            pourcentage = round(config.SEUIL_ALERTE_BUDGET * 100)
            deroulement.dire(TEXTE_ALERTE_BUDGET.format(pourcentage=pourcentage))
            deroulement.cloturer()
            print("[BUDGET] Seuil d'alerte atteint.", flush=True)

        etat = self.etat_budget()
        print(
            f"[MODELE] {deroulement.modele or 'aucun'} | "
            f"{deroulement.nombre_appels} appel(s) | "
            f"{deroulement.cout:.5f} $ | cache lu : {deroulement.cache_lu} tokens | "
            f"mois : {etat['depense_euros']:.2f} / {etat['plafond_euros']:.0f} €",
            flush=True
        )
        self._notifier({"type": "budget", **etat})

        return Reponse(
            texte=" ".join(deroulement.textes),
            nouveaux_messages=deroulement.entrees,
            modele=deroulement.modele,
            cout_dollars=deroulement.cout,
            cache_lu=deroulement.cache_lu,
            secours=deroulement.secours,
            annulee=deroulement.annulee,
        )

    def _repondre_en_secours(self, deroulement, motif, historique, message, contexte):
        deroulement.secours = motif

        # Annoncé une fois par panne, juste avant le premier mot du secours :
        # s'il ne répond pas non plus, on ne l'annonce pas.
        if self.motif_secours != motif:
            deroulement.annonce = TEXTE_SECOURS[motif]

        try:
            deroulement.derouler(
                self.secours,
                self.prompt.systeme + "\n\n" + self.prompt.secours,
                historique,
                message,
                contexte,
                self.outils_ollama,
            )

        except ErreurModeleIndisponible as erreur:
            print(f"[MODELE] Secours indisponible : {erreur}", flush=True)
            deroulement.annonce = None
            deroulement.dire(
                TEXTE_COUPURE if deroulement.outils_executes else TEXTE_AUCUN_MODELE
            )
            deroulement.cloturer()
            return

        if self.motif_secours != motif:
            print(f"[MODELE] Bascule sur le secours ({motif}).", flush=True)

        self.motif_secours = motif


class Deroulement:
    """État d'une réponse : textes, entrées d'historique, coût, chronométrage."""

    def __init__(self, couche, sur_texte, sur_fin_appel):
        self.couche = couche
        self._sur_texte = sur_texte
        self._sur_fin_appel = sur_fin_appel

        self.textes = []
        self.entrees = []
        self.cout = 0.0
        self.cache_lu = 0
        self.nombre_appels = 0
        self.modele = ""
        self.secours = None
        # Texte prédéfini à dire avant le premier mot du modèle.
        self.annonce = None
        self.alerte_budget = False
        self.outils_executes = False
        self.annulee = False

        self._debut = time.perf_counter()
        self._premier_texte_mesure = False
        self._texte_deja_emis = False
        self._texte_appel = False

    # ------------------------------------------------------------
    # Texte
    # ------------------------------------------------------------

    def _emettre(self, morceau):
        if self.annonce:
            self.dire_annonce()

        if not self._premier_texte_mesure:
            self._premier_texte_mesure = True
            print(
                f"[PERF] Premier texte du modèle : "
                f"{time.perf_counter() - self._debut:.3f}s",
                flush=True
            )

        # Un espace entre les textes de deux appels successifs.
        if not self._texte_appel and self._texte_deja_emis:
            morceau = " " + morceau.lstrip()

        self._texte_appel = True
        self._texte_deja_emis = True
        self._sur_texte(morceau)

    def dire(self, texte):
        """Texte prédéfini, dit sans passer par le modèle."""
        self._emettre(texte)
        self.textes.append(texte)
        self.entrees.append({"role": "assistant", "content": texte})

    def dire_annonce(self):
        annonce, self.annonce = self.annonce, None
        self.dire(annonce)
        self.cloturer()

    def cloturer(self):
        """Fin d'un bloc de texte : la voix peut dire ce qui reste en attente."""
        self._texte_appel = False
        self._sur_fin_appel()

    # ------------------------------------------------------------
    # Boucle d'outils
    # ------------------------------------------------------------

    def derouler(self, fournisseur, systeme, historique, message, contexte, outils):
        etat = fournisseur.nouvelle_conversation(
            systeme, historique, message, contexte, outils
        )
        annulation = self.couche._annulation
        self.couche._fournisseur_courant = fournisseur

        for numero_appel in range(MAX_TOURS_OUTILS + 1):
            if annulation.is_set():
                # Coupée avant cet appel (pendant un outil, par exemple).
                self._noter_coupure("")
                return

            tour = fournisseur.appeler(etat, self._emettre, arret=annulation)

            if tour.arret == "annule":
                self.cloturer()
                self.nombre_appels += 1
                self.modele = tour.modele or fournisseur.nom()
                # Une réponse coupée est payée aussi (estimation, voir anthropic_api).
                self._compter(fournisseur, tour)
                self._noter_coupure(tour.texte.strip())
                return

            if self.annonce:
                # Premier appel réussi sans texte (outils seulement) : on
                # annonce avant d'exécuter les outils.
                self.dire_annonce()

            self.cloturer()

            self.nombre_appels += 1
            self.modele = tour.modele or fournisseur.nom()
            self._compter(fournisseur, tour)

            texte = tour.texte.strip()

            if texte:
                self.textes.append(texte)

            if tour.arret == "refus":
                print(f"[MODELE] Refus ({tour.detail_refus}).", flush=True)

                if not texte:
                    self.dire(TEXTE_REFUS)
                    self.cloturer()
                else:
                    self.entrees.append({"role": "assistant", "content": texte})

                return

            # Fin normale, ou appels d'outils coupés par la limite de tokens
            # (arguments incomplets : on ne les exécute pas).
            if tour.arret != "outils" or not tour.appels:
                self.entrees.append({"role": "assistant", "content": texte})
                return

            if numero_appel == MAX_TOURS_OUTILS:
                print("[TOOLS] Limite maximale de tours atteinte.", flush=True)
                self.entrees.append({"role": "assistant", "content": texte})
                self.dire(TEXTE_LIMITE_OUTILS)
                self.cloturer()
                return

            resultats = [self._executer(appel) for appel in tour.appels]
            self.outils_executes = True

            self.entrees.append({
                "role": "assistant",
                "content": texte,
                "appels": [
                    {"id": appel.id, "nom": appel.nom, "arguments": appel.arguments}
                    for appel in tour.appels
                ],
            })

            for appel, contenu, est_erreur in resultats:
                entree = {
                    "role": "outil",
                    "id": appel.id,
                    "nom": appel.nom,
                    "contenu": contenu,
                }

                if est_erreur:
                    entree["erreur"] = True

                self.entrees.append(entree)

            fournisseur.ajouter_resultats(etat, tour, resultats)

    def _noter_coupure(self, texte):
        """La réponse coupée reste dans l'historique, avec la marque de coupure."""
        print("[MODELE] Réponse coupée par Jonathan.", flush=True)
        self.annulee = True

        if texte:
            self.textes.append(texte)

        self.entrees.append({
            "role": "assistant",
            "content": (texte + " " if texte else "") + MARQUE_COUPEE,
        })

    def _executer(self, appel):
        """Renvoie (appel, contenu JSON, est_erreur)."""
        outil = self.couche.outils.get(appel.nom)

        if outil is None:
            raison = f"outil inconnu : {appel.nom}"
        else:
            raison = valider_arguments(outil, appel.arguments)

        if raison is not None:
            print(f"[TOOL] {appel.nom} refusé : {raison}", flush=True)
            return appel, json.dumps({"succes": False, "erreur": raison}, ensure_ascii=False), True

        resultat = self.couche.executer_outil(appel.nom, appel.arguments)
        est_erreur = isinstance(resultat, dict) and resultat.get("succes") is False

        return (
            appel,
            json.dumps(resultat, ensure_ascii=False, default=str),
            est_erreur,
        )

    def _compter(self, fournisseur, tour):
        if not fournisseur.payant or not tour.usage:
            return

        self.couche.dernier_appel_api = time.monotonic()
        self.cache_lu += tour.usage.get("cache_read_input_tokens") or 0
        cout, alerte = self.couche.compteur.ajouter(tour.modele, tour.usage)
        self.cout += cout
        self.alerte_budget = self.alerte_budget or alerte
