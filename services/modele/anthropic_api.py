"""
Fournisseur : API Claude (Haiku pour la conversation, Sonnet pour le complexe).

Configuration validée en phase 0 (D130) : réflexion adaptative, effort
réglé par modèle, prompt système en cache. Le contexte du moment est un
message système placé après l'historique : il change à chaque minute sans
casser le cache de ce qui précède.

Points de cache (4 au plus par requête) :
1. fin du prompt système (les outils, rendus avant, sont inclus) ;
2. fin de l'historique des échanges précédents ;
3. automatique, en fin de requête, pour les tours d'outils de la réponse.
"""

import time
from threading import Lock

import config

from .communs import AppelOutil, ErreurModeleIndisponible, TourModele


_client = None
_verrou_client = Lock()

# Une erreur passagère du serveur (surcharge, 429, 5xx) est réessayée une
# fois après ce délai, si aucun texte n'est encore parti.
DELAI_NOUVEL_ESSAI = 1.0

# Réponse coupée : l'API ne renvoie pas le décompte final. Les tokens
# d'entrée sont connus dès le début du flux ; ceux de sortie sont estimés
# d'après le texte reçu (environ 3,5 caractères par token en français ; la
# réflexion, invisible, n'est pas comptée).
CARACTERES_PAR_TOKEN = 3.5


def usage_coupe(usage_debut, morceaux):
    usage = dict(usage_debut or {})
    texte = "".join(morceaux)
    usage["output_tokens"] = max(usage.get("output_tokens") or 0, round(len(texte) / CARACTERES_PAR_TOKEN))
    return usage


ARRETS = {
    "tool_use": "outils",
    "refusal": "refus",
    "max_tokens": "limite",
}


def obtenir_client():
    """Client partagé, créé au premier appel (la clé est lue à ce moment-là)."""
    global _client

    with _verrou_client:
        if _client is None:
            import anthropic
            from dotenv import load_dotenv

            # .env complète l'environnement sans écraser une variable déjà définie.
            load_dotenv(config.FICHIER_ENV)

            _client = anthropic.Anthropic(
                base_url=config.URL_API_ANTHROPIC,
                # Hors ligne, on veut passer vite au secours : connexion
                # courte. Une fois connecté, la réflexion peut laisser le
                # flux silencieux un moment.
                timeout=anthropic.Timeout(120.0, connect=3.0),
                # Pas de nouvelles tentatives automatiques : réseau coupé, le
                # SDK en ferait deux de plus avant d'abandonner (9 s mesurées
                # le 2026-12-03 avec le chargement du secours). Les erreurs
                # passagères du serveur sont réessayées dans appeler().
                max_retries=0,
            )

        return _client


def _bloc_texte(texte):
    return {"type": "text", "text": texte}


def convertir_historique(historique):
    """
    Historique neutre -> messages de l'API.

    Un appel d'outil sans résultat (ou l'inverse) est retiré : l'API
    refuserait la requête. Les textes vides sont ignorés.
    """
    ids_appels = {
        appel["id"]
        for message in historique
        if message["role"] == "assistant"
        for appel in message.get("appels", [])
    }
    ids_resultats = {
        message["id"]
        for message in historique
        if message["role"] == "outil"
    }

    messages = []

    for message in historique:
        role = message["role"]

        if role == "user":
            if message["content"]:
                messages.append({
                    "role": "user",
                    "content": [_bloc_texte(message["content"])]
                })

        elif role == "assistant":
            blocs = []

            if message.get("content", "").strip():
                blocs.append(_bloc_texte(message["content"]))

            for appel in message.get("appels", []):
                if appel["id"] in ids_resultats:
                    blocs.append({
                        "type": "tool_use",
                        "id": appel["id"],
                        "name": appel["nom"],
                        "input": appel["arguments"],
                    })

            if blocs:
                messages.append({"role": "assistant", "content": blocs})

        elif role == "outil":
            if message["id"] not in ids_appels:
                continue

            bloc = {
                "type": "tool_result",
                "tool_use_id": message["id"],
                "content": message["contenu"],
            }

            if message.get("erreur"):
                bloc["is_error"] = True

            precedent = messages[-1] if messages else None

            if (
                precedent
                and precedent["role"] == "user"
                and precedent["content"][-1]["type"] == "tool_result"
            ):
                precedent["content"].append(bloc)
            else:
                messages.append({"role": "user", "content": [bloc]})

    # L'API exige que la conversation commence par Jonathan.
    while messages and messages[0]["role"] != "user":
        messages.pop(0)

    return messages


class FournisseurAnthropic:
    payant = True

    def __init__(self, modele, effort, max_tokens=16000, replis=False, client=None, reflexion=True):
        self.modele = modele
        self.effort = effort
        # Réflexion adaptative (True) ou désactivée (False : Haiku 5.5 la
        # refuse au-dessus de l'effort « high »). Étape 1.6, à mesurer.
        self.reflexion = reflexion
        self.max_tokens = max_tokens
        # Sonnet 5.5 : en cas de refus, le serveur relance lui-même la
        # requête sur un autre modèle (testé en phase 0).
        self.replis = replis
        self._client = client
        self._flux_courant = None

    def nom(self):
        return self.modele

    def nouvelle_conversation(self, systeme, historique, message, contexte, outils):
        messages = convertir_historique(historique)

        if messages:
            messages[-1]["content"][-1]["cache_control"] = {"type": "ephemeral"}

        messages.append({"role": "user", "content": [_bloc_texte(message)]})
        messages.append({"role": "system", "content": contexte})

        return {
            "systeme": [{
                "type": "text",
                "text": systeme,
                "cache_control": {"type": "ephemeral"},
            }],
            "outils": outils,
            "messages": messages,
        }

    def _ouvrir_flux(self, etat):
        client = self._client or obtenir_client()

        parametres = dict(
            model=self.modele,
            max_tokens=self.max_tokens,
            system=etat["systeme"],
            tools=etat["outils"],
            messages=etat["messages"],
            thinking=self._reflexion(),
            output_config={"effort": self.effort},
            cache_control={"type": "ephemeral"},
        )

        if self.replis:
            return client.beta.messages.stream(
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                **parametres,
            )

        return client.messages.stream(**parametres)

    def prechauffer(self, systeme, outils):
        """
        Écrit (ou rafraîchit) le cache du prompt système et des outils, sans
        réponse : max_tokens à 0, mêmes réglages que les vraies requêtes,
        point de cache sur le système seulement. Renvoie l'usage.
        """
        client = self._client or obtenir_client()

        reponse = client.messages.create(
            model=self.modele,
            max_tokens=0,
            system=[{
                "type": "text",
                "text": systeme,
                "cache_control": {"type": "ephemeral"},
            }],
            tools=outils,
            messages=[{"role": "user", "content": "Préchauffage."}],
            thinking=self._reflexion(),
            output_config={"effort": self.effort},
        )

        return reponse.usage.model_dump()

    def _reflexion(self):
        return {"type": "adaptive"} if self.reflexion else {"type": "disabled"}

    def interrompre(self):
        """Ferme le flux en cours (appelé depuis un autre fil, à l'annulation)."""
        flux = self._flux_courant

        if flux is not None:
            try:
                flux.close()
            except Exception:
                pass

    def appeler(self, etat, sur_texte, arret=None):
        """arret (Event) : réponse annulée, on rend ce qui a déjà été écrit."""
        import anthropic

        essais_json = 0
        erreur_passagere_reessayee = False

        def annulee():
            return arret is not None and arret.is_set()

        while True:
            texte_emis = False
            morceaux = []
            usage_debut = None

            def coupe():
                return TourModele(
                    texte="".join(morceaux),
                    arret="annule",
                    modele=self.modele,
                    usage=usage_coupe(usage_debut, morceaux) if usage_debut else None,
                )

            try:
                with self._ouvrir_flux(etat) as flux:
                    self._flux_courant = flux

                    for evenement in flux:
                        if annulee():
                            break

                        if evenement.type == "message_start":
                            usage_debut = evenement.message.usage.model_dump()

                        if evenement.type == "text" and evenement.text:
                            texte_emis = True
                            morceaux.append(evenement.text)
                            sur_texte(evenement.text)

                    if not annulee():
                        final = flux.get_final_message()

                if annulee():
                    return coupe()

                break

            except ValueError:
                if annulee():
                    return coupe()

                # Arguments d'outil illisibles : on relance l'appel.
                essais_json += 1

                if essais_json > 2:
                    raise ErreurModeleIndisponible("arguments d'outil illisibles")

            except anthropic.APIConnectionError as erreur:
                if annulee():
                    return coupe()

                # Réseau coupé ou délai dépassé : le secours répond tout de suite.
                raise ErreurModeleIndisponible(type(erreur).__name__) from erreur

            except anthropic.APIStatusError as erreur:
                passagere = erreur.status_code == 429 or erreur.status_code >= 500

                # Un seul nouvel essai, et seulement si rien n'a encore été dit
                # (sinon Jonathan entendrait le début deux fois).
                if passagere and not texte_emis and not erreur_passagere_reessayee and not annulee():
                    erreur_passagere_reessayee = True
                    print(
                        f"[MODELE] Erreur passagère ({erreur.status_code}), nouvel essai.",
                        flush=True
                    )
                    time.sleep(DELAI_NOUVEL_ESSAI)
                    continue

                raise ErreurModeleIndisponible(type(erreur).__name__) from erreur

            except anthropic.AnthropicError as erreur:
                raise ErreurModeleIndisponible(type(erreur).__name__) from erreur

            except TypeError as erreur:
                # Le SDK lève TypeError quand aucune clé n'est configurée.
                raise ErreurModeleIndisponible("aucune clé API") from erreur

            except Exception:
                # Flux fermé par interrompre() pendant la lecture : pas une panne.
                if annulee():
                    return coupe()

                raise

            finally:
                self._flux_courant = None

        texte = "".join(
            bloc.text
            for bloc in final.content
            if bloc.type == "text"
        )

        appels = [
            AppelOutil(id=bloc.id, nom=bloc.name, arguments=bloc.input)
            for bloc in final.content
            if bloc.type == "tool_use"
        ]

        detail_refus = None
        if final.stop_reason == "refusal" and getattr(final, "stop_details", None):
            detail_refus = getattr(final.stop_details, "category", None)

        return TourModele(
            texte=texte,
            appels=appels,
            arret=ARRETS.get(final.stop_reason, "fin"),
            modele=final.model,
            usage=final.usage.model_dump(),
            brut=final.content,
            detail_refus=detail_refus,
        )

    def ajouter_resultats(self, etat, tour, resultats):
        """resultats : liste de (AppelOutil, contenu texte, est_erreur)."""
        # La réflexion est renvoyée telle quelle pendant la réponse.
        etat["messages"].append({"role": "assistant", "content": tour.brut})

        blocs = []

        for appel, contenu, est_erreur in resultats:
            bloc = {
                "type": "tool_result",
                "tool_use_id": appel.id,
                "content": contenu,
            }

            if est_erreur:
                bloc["is_error"] = True

            blocs.append(bloc)

        # Tous les résultats dans un seul message, comme l'API l'attend.
        etat["messages"].append({"role": "user", "content": blocs})
