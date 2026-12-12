"""
Verrou réseau : refuse toute connexion sortante vers une autre machine.

Une fois activé, une bibliothèque qui tenterait de joindre Internet
(téléchargement, télémétrie, vérification de mise à jour) reçoit une erreur
au lieu de partir. Seules les connexions vers la machine elle-même
(127.0.0.1, ::1, « localhost ») restent permises : c'est ce qu'utilise
l'interface dans le navigateur.

Le serveur, lui, ne fait qu'écouter : il n'est pas concerné.
"""

import ipaddress
import os
import socket


_actif = False
_connect_original = socket.socket.connect
_connect_ex_original = socket.socket.connect_ex
_getaddrinfo_original = socket.getaddrinfo

# Tentatives refusées, pour les afficher dans l'interface.
tentatives_bloquees: list[str] = []


class ConnexionBloquee(ConnectionRefusedError):
    pass


def _est_locale(hote) -> bool:
    if hote is None:
        return True
    if isinstance(hote, bytes):
        hote = hote.decode(errors="ignore")
    hote = str(hote).strip("[]").lower()
    if hote in ("", "localhost"):
        return True
    try:
        return ipaddress.ip_address(hote.split("%")[0]).is_loopback
    except ValueError:
        return False


def _verifier(sock, adresse):
    if sock.family not in (socket.AF_INET, socket.AF_INET6):
        return  # sockets Unix et autres : locales par nature
    hote = adresse[0] if isinstance(adresse, tuple) else adresse
    if not _est_locale(hote):
        cible = f"{hote}:{adresse[1]}" if isinstance(adresse, tuple) and len(adresse) > 1 else str(hote)
        tentatives_bloquees.append(cible)
        raise ConnexionBloquee(f"Verrou réseau : connexion vers {cible} refusée (rien ne sort du PC).")


def _connect(self, adresse):
    _verifier(self, adresse)
    return _connect_original(self, adresse)


def _connect_ex(self, adresse):
    _verifier(self, adresse)
    return _connect_ex_original(self, adresse)


def _getaddrinfo(hote, *args, **kwargs):
    # Refuse aussi la résolution DNS d'un nom extérieur : la requête DNS
    # dirait déjà à quelqu'un ce qu'on cherche à joindre.
    if not _est_locale(hote):
        tentatives_bloquees.append(f"DNS {hote}")
        raise ConnexionBloquee(f"Verrou réseau : résolution de {hote} refusée (rien ne sort du PC).")
    return _getaddrinfo_original(hote, *args, **kwargs)


VARIABLES_PROXY = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "FTP_PROXY")


def _neutraliser_proxys():
    """Un proxy installé sur la machine écoute sur 127.0.0.1 : sans ça, une
    bibliothèque pourrait passer par lui pour sortir. On retire les proxys
    déclarés et on demande de ne jamais en utiliser (NO_PROXY=*, respecté par
    urllib, requests et httpx, y compris pour les proxys du registre Windows)."""
    for nom in VARIABLES_PROXY:
        os.environ.pop(nom, None)
        os.environ.pop(nom.lower(), None)
    os.environ["NO_PROXY"] = "*"
    os.environ["no_proxy"] = "*"


def activer():
    global _actif
    _neutraliser_proxys()
    socket.socket.connect = _connect
    socket.socket.connect_ex = _connect_ex
    socket.getaddrinfo = _getaddrinfo
    _actif = True


def desactiver():
    global _actif
    socket.socket.connect = _connect_original
    socket.socket.connect_ex = _connect_ex_original
    socket.getaddrinfo = _getaddrinfo_original
    _actif = False


def est_actif() -> bool:
    return _actif
