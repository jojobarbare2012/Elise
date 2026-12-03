"""
Fournisseur : modèle local de secours via Ollama (D95, D136).

Utilisé quand le budget du mois est atteint ou que l'API est injoignable.
Gratuit, mais moins fiable : le prompt lui ajoute le mode secours (rôle
restreint). Chargé par Ollama au premier appel seulement.
"""

import uuid

import config

from .communs import AppelOutil, ErreurModeleIndisponible, TourModele


def convertir_historique(historique):
    messages = []

    for message in historique:
        role = message["role"]

        if role == "user":
            messages.append({"role": "user", "content": message["content"]})

        elif role == "assistant":
            converti = {"role": "assistant", "content": message.get("content", "")}

            if message.get("appels"):
                converti["tool_calls"] = [
                    {"function": {"name": appel["nom"], "arguments": appel["arguments"]}}
                    for appel in message["appels"]
                ]

            messages.append(converti)

        elif role == "outil":
            messages.append({
                "role": "tool",
                "tool_name": message["nom"],
                "content": message["contenu"],
            })

    return messages


class FournisseurOllama:
    payant = False

    def __init__(self, modele=None, client=None):
        self.modele = modele or config.MODELE_SECOURS
        self._client = client

    def nom(self):
        return self.modele

    def _client_ollama(self):
        if self._client is None:
            import ollama

            self._client = ollama.Client(host=config.URL_OLLAMA)

        return self._client

    def nouvelle_conversation(self, systeme, historique, message, contexte, outils):
        # En local, pas de cache à préserver : le contexte va dans le système.
        return {
            "outils": outils,
            "messages": (
                [{"role": "system", "content": systeme + "\n\n" + contexte}]
                + convertir_historique(historique)
                + [{"role": "user", "content": message}]
            ),
        }

    def interrompre(self):
        """Rien à fermer : appeler() vérifie l'annulation à chaque morceau."""

    def appeler(self, etat, sur_texte, arret=None):
        texte = ""
        appels = []

        try:
            flux = self._client_ollama().chat(
                model=self.modele,
                messages=etat["messages"],
                tools=etat["outils"],
                stream=True,
                options={"num_ctx": config.TAILLE_CONTEXTE_SECOURS},
            )

            for morceau in flux:
                if arret is not None and arret.is_set():
                    return TourModele(texte=texte, arret="annule", modele=self.modele)

                contenu = morceau.message.content or ""

                if contenu:
                    sur_texte(contenu)
                    texte += contenu

                for appel in morceau.message.tool_calls or []:
                    appels.append(AppelOutil(
                        # Ollama ne numérote pas les appels : on leur donne un
                        # identifiant, utile si l'API reprend la conversation.
                        id="secours_" + uuid.uuid4().hex[:16],
                        nom=appel.function.name,
                        arguments=dict(appel.function.arguments or {}),
                    ))

        except Exception as erreur:
            # Ollama absent, modèle non téléchargé, connexion coupée...
            raise ErreurModeleIndisponible(f"Ollama : {type(erreur).__name__}") from erreur

        return TourModele(
            texte=texte,
            appels=appels,
            arret="outils" if appels else "fin",
            modele=self.modele,
        )

    def ajouter_resultats(self, etat, tour, resultats):
        etat["messages"].append({
            "role": "assistant",
            "content": tour.texte,
            "tool_calls": [
                {"function": {"name": appel.nom, "arguments": appel.arguments}}
                for appel in tour.appels
            ],
        })

        for appel, contenu, _ in resultats:
            etat["messages"].append({
                "role": "tool",
                "tool_name": appel.nom,
                "content": contenu,
            })
