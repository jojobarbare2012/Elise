"""
Essai de l'écoute (validation de l'étape 1.3), depuis la racine du projet.

    python -m services.essai_ecoute --dossier D:\\EliseV0\\phase0\\stt\\enregistrements
        Rejoue les dix enregistrements de la phase 0, en temps réel, à travers
        toute la chaîne (détection de parole, fin de phrase, Parakeet,
        correction) : taux d'erreur sur les mots et délai après la parole.

    python -m services.essai_ecoute --micro
        Écoute au micro, phrase après phrase (Ctrl+C pour arrêter).

    Ajouter --comparer : chaque essai est fait sans puis avec l'amorce en
    français (voix d'Élise placée avant les phrases courtes).

    python -m services.essai_ecoute --dossier ... --canary
        Les mêmes enregistrements avec Canary 1B v2, français imposé
        (téléchargé au premier lancement, plusieurs centaines de Mo).

Les enregistrements restent sur le PC : rien n'est envoyé ni écrit.
"""

import argparse
import re
import statistics
import threading
import time
from pathlib import Path
from unittest import mock

import numpy as np

import config
from services import stt


class MicroFichier:
    """Remplace le micro : délivre un enregistrement en temps réel, puis du silence."""

    def __init__(self, audio, callback, taille_bloc, frequence):
        self.audio = audio
        self.callback = callback
        self.taille_bloc = taille_bloc
        self.duree_bloc = taille_bloc / frequence
        self.fini = threading.Event()

    def __enter__(self):
        threading.Thread(target=self._debiter, daemon=True).start()
        return self

    def _debiter(self):
        position = 0
        prochain = time.perf_counter()

        while not self.fini.is_set():
            bloc = self.audio[position:position + self.taille_bloc]
            position += self.taille_bloc

            if len(bloc) < self.taille_bloc:
                bloc = np.pad(bloc, (0, self.taille_bloc - len(bloc)))

            self.callback(bloc.reshape(-1, 1).astype("float32"), self.taille_bloc, None, None)

            prochain += self.duree_bloc
            attente = prochain - time.perf_counter()
            if attente > 0:
                time.sleep(attente)

    def __exit__(self, *arguments):
        self.fini.set()


def charger(chemin, frequence):
    import soundfile as sf

    audio, frequence_fichier = sf.read(str(chemin), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)

    if frequence_fichier != frequence:
        duree = len(audio) / frequence_fichier
        temps = np.arange(len(audio)) / frequence_fichier
        audio = np.interp(np.arange(int(duree * frequence)) / frequence, temps, audio)

    # Un peu de silence avant, comme quand Élise attend qu'on parle.
    return np.concatenate([np.zeros(frequence // 2), audio]).astype("float32")


def essai_enregistrements(moteur, dossier):
    from phase0.test_stt import PHRASES, taux_erreur_mots

    lignes = []

    for index, phrase in enumerate(PHRASES, start=1):
        chemin = Path(dossier) / f"phrase_{index:02d}.wav"

        if not chemin.exists():
            print(f"[ESSAI] {chemin} introuvable, phrase ignorée.")
            continue

        audio = charger(chemin, moteur.frequence)
        actif = threading.Event()
        actif.set()

        def faux_micro(callback, **options):
            return MicroFichier(audio, callback, moteur.taille_bloc, moteur.frequence)

        with mock.patch.object(stt.sd, "InputStream", faux_micro):
            texte = moteur.ecouter(stop_event=actif) or ""

        mesure = moteur.derniere_mesure or {}
        lignes.append({
            "index": index,
            "reference": phrase["texte"],
            "texte": texte,
            "brut": mesure.get("texte_brut", ""),
            "erreur": taux_erreur_mots(phrase["texte"], texte),
            "erreur_brute": taux_erreur_mots(phrase["texte"], mesure.get("texte_brut", "")),
            # Comme en phase 0 : « s'il te plaît », ajouté en parlant, n'est pas
            # une erreur du moteur.
            "erreur_comparable": taux_erreur_mots(
                phrase["texte"],
                re.sub(r"s'il te pla[iî]t", "", texte, flags=re.IGNORECASE),
            ),
            "apres_parole": mesure.get("apres_parole"),
            "transcription": mesure.get("transcription"),
        })

    print("\n=== RÉSULTATS ===")

    for ligne in lignes:
        print(
            f"\n{ligne['index']:2d}. attendu : {ligne['reference']}\n"
            f"    entendu : {ligne['texte']}\n"
            f"    erreur {ligne['erreur'] * 100:.0f} % | texte prêt "
            f"{ligne['apres_parole'] or 0:.2f} s après la parole "
            f"(transcription {ligne['transcription'] or 0:.2f} s)"
        )

        if ligne["brut"] != ligne["texte"]:
            print(f"    avant correction : {ligne['brut']}")

    if not lignes:
        return

    def moyenne(cle):
        return statistics.mean(ligne[cle] for ligne in lignes) * 100

    delais = [ligne["apres_parole"] for ligne in lignes if ligne["apres_parole"] is not None]
    calculs = [ligne["transcription"] for ligne in lignes if ligne["transcription"] is not None]

    print(
        f"\nErreur sur les mots : {moyenne('erreur'):.1f} % après correction "
        f"({moyenne('erreur_brute'):.1f} % avant), phase 0 : 20,5 % brut"
    )
    print(
        f"Sans « s'il te plaît » (comparable à la phase 0, 13,1 %) : "
        f"{moyenne('erreur_comparable'):.1f} %"
    )
    print(
        f"Texte prêt après la fin de la parole : médiane {statistics.median(delais):.2f} s "
        f"(dont {config.FIN_DE_PHRASE_S} s de silence attendu ; V0 : 1,3 s + Whisper)"
    )
    print(f"Transcription seule : médiane {statistics.median(calculs):.2f} s")

    return lignes


def essai_micro(moteur):
    actif = threading.Event()
    actif.set()

    print("[ESSAI] Parle, puis attends le texte. Ctrl+C pour arrêter.\n")

    try:
        while True:
            texte = moteur.ecouter(
                stop_event=actif,
                sur_texte_partiel=lambda partiel: print(f"   … {partiel}", flush=True),
            )
            mesure = moteur.derniere_mesure or {}
            print(f"=> {texte}  ({mesure.get('apres_parole', 0):.2f} s après la parole)\n", flush=True)

    except KeyboardInterrupt:
        print("\n[ESSAI] Fin.")


def main():
    analyseur = argparse.ArgumentParser(description="Essai de l'écoute d'Élise.")
    analyseur.add_argument("--dossier", default="phase0/stt/enregistrements",
                           help="dossier des enregistrements de la phase 0")
    analyseur.add_argument("--micro", action="store_true", help="essai en direct au micro")
    analyseur.add_argument("--sans-amorce", action="store_true", help="sans l'amorce en français")
    analyseur.add_argument("--comparer", action="store_true", help="sans puis avec l'amorce")
    analyseur.add_argument("--canary", action="store_true", help="Canary 1B v2, français imposé")
    arguments = analyseur.parse_args()

    if arguments.canary:
        moteur = stt.STT(modele=CanaryFrancais())
        essai_enregistrements(moteur, arguments.dossier)
        return

    moteur = stt.STT()

    if arguments.comparer and not arguments.micro:
        print("\n##### SANS AMORCE #####")
        sans = essai_enregistrements(moteur, arguments.dossier) or []
        amorcer(moteur)
        print("\n##### AVEC AMORCE #####")
        avec = essai_enregistrements(moteur, arguments.dossier) or []

        print("\n=== COMPARAISON ===")
        for ligne_sans, ligne_avec in zip(sans, avec):
            if ligne_sans["texte"] != ligne_avec["texte"]:
                print(
                    f"{ligne_sans['index']:2d}. sans : {ligne_sans['texte']}\n"
                    f"    avec : {ligne_avec['texte']}"
                )
        return

    if not arguments.sans_amorce:
        amorcer(moteur)

    if arguments.micro:
        essai_micro(moteur)
    else:
        essai_enregistrements(moteur, arguments.dossier)


class CanaryFrancais:
    """Canary 1B v2 avec le français imposé (pas de bascule en anglais)."""

    def __init__(self):
        import time as horloge

        import onnx_asr

        debut = horloge.perf_counter()

        try:
            self.modele = onnx_asr.load_model(config.MODELE_STT_FRANCAIS, quantization="int8")
            version = "int8"
        except Exception as erreur:
            print(f"[ESSAI] Pas de version int8 ({erreur!r}), version complète.")
            self.modele = onnx_asr.load_model(config.MODELE_STT_FRANCAIS)
            version = "complète"

        print(f"[ESSAI] Canary ({version}) chargé en {horloge.perf_counter() - debut:.1f} s.")

    def recognize(self, audio, sample_rate):
        return self.modele.recognize(
            audio, sample_rate=sample_rate, language="fr", target_language="fr", pnc=True
        )


def amorcer(moteur):
    """Charge la voix d'Élise pour dire l'amorce en français."""
    from services.voix.pocket import charger_moteur, synthetiser

    voix = charger_moteur()

    if voix is None:
        print("[ESSAI] Voix indisponible : pas d'amorce.")
        return

    moteur.definir_amorce(synthetiser(voix, config.AMORCE_FRANCAIS), voix.frequence)


if __name__ == "__main__":
    main()
