"""
Ouverture des flux audio (étape 1.6) : sous Windows, son et micro par WASAPI,
dont la latence est de quelques dizaines de millisecondes, au lieu de MME
(environ 100 ms annoncés pour la sortie). Les périphériques sont ceux choisis
par défaut dans Windows. Si WASAPI refuse (périphérique, pilote), le flux
s'ouvre comme avant, sans autre effet.
"""

import sys

import config


def reglages_wasapi(entree):
    """Options WASAPI pour sounddevice, ou {} (autre système, désactivé, absent)."""
    if not config.AUDIO_WASAPI or sys.platform != "win32":
        return {}

    try:
        import sounddevice as sd

        for api in sd.query_hostapis():
            if "WASAPI" not in api["name"]:
                continue

            appareil = api["default_input_device" if entree else "default_output_device"]

            if appareil is None or appareil < 0:
                return {}

            # auto_convert : Windows convertit la fréquence (16 ou 24 kHz)
            # vers celle du mélangeur ; sans lui, le mode partagé refuse.
            return {
                "device": appareil,
                "latency": "low",
                "extra_settings": sd.WasapiSettings(auto_convert=True),
            }

    except Exception as erreur:
        print("[AUDIO] WASAPI introuvable :", repr(erreur), flush=True)

    return {}


def ouvrir_flux(fabrique, entree, **options):
    """
    fabrique : sd.InputStream ou sd.OutputStream. Essaie WASAPI d'abord,
    puis les réglages habituels.
    """
    reglages = reglages_wasapi(entree)

    if reglages:
        try:
            flux = fabrique(**{**options, **reglages})
            print(f"[AUDIO] {'Micro' if entree else 'Sortie'} en WASAPI.", flush=True)
            return flux

        except Exception as erreur:
            print(
                f"[AUDIO] WASAPI refusé pour {'le micro' if entree else 'la sortie'}, "
                f"repli sur les réglages habituels : {erreur!r}",
                flush=True
            )

    return fabrique(**options)
