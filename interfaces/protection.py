"""
Protection du serveur web (chapitre 09).

Le serveur n'écoute que sur la machine (127.0.0.1), mais un navigateur y
tourne aussi : sans contrôle, n'importe quel site ouvert dans un onglet
pouvait se connecter au WebSocket et lire les conversations en direct, ou
rouvrir le micro (constaté le 2027-01-02). Seule la page d'Élise est donc
acceptée :

- adresse demandée (Host) : celle d'Élise, pas un nom de domaine piégé qui
  pointe vers la machine ;
- origine (Origin) et Sec-Fetch-Site : la page d'Élise, pas un autre site ;
- en-têtes de réponse : la page ne charge rien d'ailleurs, n'exécute aucun
  script glissé dans un texte et ne s'affiche pas dans le cadre d'un autre
  site.
"""

import config


HOTES = frozenset(
    f"{nom}:{config.PORT_WEB}" for nom in (config.HOTE_WEB, "localhost")
)
ORIGINES = frozenset(f"http://{hote}" for hote in HOTES)

POLITIQUE_CONTENU = "; ".join([
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    # Pas d'image distante : une adresse d'image écrite dans une réponse
    # suffirait à faire sortir des données.
    "img-src 'self' data:",
    "connect-src 'self' " + " ".join(sorted(f"ws://{hote}" for hote in HOTES)),
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
])

ENTETES = [
    (b"content-security-policy", POLITIQUE_CONTENU.encode("ascii")),
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"cross-origin-resource-policy", b"same-origin"),
    # Interface toujours relue après une mise à jour, et aucune réponse
    # personnelle gardée dans le cache du navigateur.
    (b"cache-control", b"no-store"),
]


def motif_refus(methode, chemin, entetes):
    """Pourquoi refuser cette demande, ou None. entetes : noms en minuscules."""
    if entetes.get("host") not in HOTES:
        return "adresse inattendue"

    origine = entetes.get("origin")

    if origine is not None and origine not in ORIGINES:
        return "autre site"

    # Un navigateur précise d'où vient la demande, même sans Origin.
    if entetes.get("sec-fetch-site") in ("cross-site", "same-site"):
        # L'écran de démarrage (page de Tauri) ouvre ensuite l'interface.
        ouverture = (
            methode == "GET" and chemin == "/"
            and entetes.get("sec-fetch-mode") == "navigate"
        )

        if not ouverture:
            return "autre site"

    return None


class Protection:
    """Intergiciel ASGI : HTTP et WebSocket."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        entetes = {
            nom.decode("latin-1").lower(): valeur.decode("latin-1")
            for nom, valeur in scope["headers"]
        }
        motif = motif_refus(scope.get("method", "GET"), scope["path"], entetes)

        if motif is not None:
            # repr : un chemin piégé ne peut pas écrire de fausse ligne.
            print(f"[SECURITE] Demande refusée ({motif}) : {scope['path'][:80]!r}", flush=True)
            await self._refuser(scope, send)
            return

        if scope["type"] == "websocket":
            await self.app(scope, receive, send)
            return

        async def envoyer(message):
            if message["type"] == "http.response.start":
                noms = {nom for nom, _ in ENTETES}
                message = {**message, "headers": [
                    *(e for e in message.get("headers", []) if e[0].lower() not in noms),
                    *ENTETES,
                ]}

            await send(message)

        await self.app(scope, receive, envoyer)

    @staticmethod
    async def _refuser(scope, send):
        if scope["type"] == "websocket":
            # Refus avant l'ouverture : le client reçoit un 403.
            await send({"type": "websocket.close", "code": 1008})
            return

        await send({
            "type": "http.response.start",
            "status": 403,
            "headers": [(b"content-type", b"text/plain; charset=utf-8"), *ENTETES],
        })
        await send({"type": "http.response.body", "body": "Accès refusé.".encode("utf-8")})
