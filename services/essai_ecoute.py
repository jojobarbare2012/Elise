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

    python -m services.essai_ecoute --echo
        Suppression d'écho, au casque, volume habituel : Élise parle une
        dizaine de secondes, deux fois (d'abord tu te tais, puis tu parles
        par-dessus elle). Le micro et la voix jouée sont gardés en mémoire,
        puis la suppression est rejouée avec plusieurs retenues de la voix
        (casque Bluetooth : décalage long) : celle qui laisse le moins de
        voix détectée pendant qu'Élise parle seule est conseillée.
        Pour chaque passage, ce que l'écoute en aurait fait : coupures et
        phrases entendues. Élise n'est pas coupée pour de vrai.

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


TEXTE_ESSAI_ECHO = (
    "Voici un essai de la suppression d'écho. Je parle une dizaine de "
    "secondes, avec des phrases ordinaires, pour vérifier que le micro ne me "
    "prend pas pour toi. Si tout va bien, je ne me coupe pas toute seule, "
    "et je n'entends que ta voix."
)


def analyser_echo(moteur, blocs):
    """Ce que l'écoute permanente aurait fait de ces blocs : coupures, phrases."""
    coupures = []
    phrases = []
    reinitialiser = getattr(moteur.vad_model, "reset_states", None)

    if reinitialiser:
        reinitialiser()

    detecteur = stt.DetecteurPhrase(moteur, sur_parole_soutenue=lambda instant: coupures.append(instant))

    for bloc in blocs:
        if detecteur.traiter(bloc):
            phrases.append(detecteur.texte or "")
            detecteur.nouvelle_phrase()

    detecteur.terminer()
    return len(coupures), [phrase for phrase in phrases if phrase]


RETENUES_ESSAYEES_MS = tuple(range(0, 1600, 100))


def niveau_db(blocs):
    audio = np.concatenate(blocs).reshape(-1)
    return 10 * np.log10(np.mean(audio ** 2) + 1e-12)


def rejouer(moteur, frequence_voix, enregistrement, retard_ms):
    """
    Rejoue la suppression sur un passage enregistré (micro et son joué, dans
    l'ordre d'arrivée), avec une retenue donnée. Tout reste en mémoire.
    """
    from services.echo import SuppresseurEcho

    nettoyeur = SuppresseurEcho(moteur.frequence, frequence_voix, retard_ms=retard_ms)
    propres = []

    for bloc, joue in enregistrement:
        for morceau in joue:
            nettoyeur.reference(morceau)

        propres.append(nettoyeur.nettoyer(bloc))

    return propres


def part_de_voix(moteur, blocs):
    """Part des blocs que le détecteur prend pour de la voix (ce qui coupe Élise)."""
    reinitialiser = getattr(moteur.vad_model, "reset_states", None)

    if reinitialiser:
        reinitialiser()

    voix = sum(
        moteur.vad_model(stt.torch.from_numpy(bloc.squeeze()), moteur.frequence).item() > stt.SEUIL_VOIX
        for bloc in blocs
    )
    return voix / max(1, len(blocs))


def choisir_retenue(voix, reductions, actuel, tolerance=0.01):
    """
    Le critère est ce qui compte pour Élise : le moins de voix détectée
    pendant qu'elle parle seule (les décibels seuls trompent : premier
    conseil faux, le 2026-12-06). Le réglage actuel est gardé s'il fait
    partie des meilleurs ; sinon, parmi eux, la plus forte réduction.
    """
    minimum = min(voix.values())
    bonnes = [retard for retard, part in voix.items() if part <= minimum + tolerance]

    if actuel in bonnes:
        return actuel

    return max(bonnes, key=lambda retard: reductions[retard])


def essai_echo(moteur):
    import queue

    import sounddevice as sd

    from services.voix.lecture import LecteurAudio
    from services.voix.pocket import charger_moteur, synthetiser

    voix = charger_moteur()

    if voix is None:
        print("[ESSAI] Voix indisponible : essai impossible.")
        return

    phrase = synthetiser(voix, TEXTE_ESSAI_ECHO)
    duree = len(phrase) / voix.frequence
    lecteur = LecteurAudio(voix.frequence)
    lecteur.demarrer()
    joue = []
    lecteur.sur_son = lambda audio: joue.append(np.array(audio, dtype=np.float32))

    try:
        entree = sd.query_devices(kind="input")["name"]
        sortie = sd.query_devices(kind="output")["name"]
        print(f"\n[ESSAI] Micro : {entree}\n[ESSAI] Sortie : {sortie}")
    except Exception:
        pass

    passages = (
        ("Élise parle seule", "Reste silencieux pendant qu'elle parle."),
        ("tu parles par-dessus elle",
         "Parle par-dessus elle, par exemple « attends, stop, j'ai une question »."),
    )
    enregistrements = []

    print(f"\n[ESSAI] Casque sur les oreilles, volume habituel. Élise parle {duree:.0f} s par passage.")
    print("[ESSAI] L'essai ne la coupe pas pour de vrai : il compte ce que l'écoute aurait fait.")

    for numero, (titre, consigne) in enumerate(passages, start=1):
        input(f"\n[ESSAI] Passage {numero} : {consigne} Entrée pour commencer.")
        file = queue.Queue()
        enregistrement = []

        def recevoir(entree, nombre, infos, statut):
            file.put(entree.copy())

        from services.audio import ouvrir_flux

        with ouvrir_flux(sd.InputStream, entree=True, samplerate=moteur.frequence, channels=1,
                         dtype="float32", blocksize=moteur.taille_bloc, callback=recevoir) as flux:
            latence_micro = flux.latency
            lu = len(joue)
            lecteur.ajouter(phrase)
            fin = time.perf_counter() + duree + 2.0

            while time.perf_counter() < fin:
                try:
                    bloc = file.get(timeout=1.0)
                except queue.Empty:
                    continue

                # Ce qui a été joué depuis le bloc précédent, dans l'ordre.
                arrive = len(joue)
                enregistrement.append((bloc, joue[lu:arrive]))
                lu = arrive

        enregistrements.append(enregistrement)
        print(f"[ESSAI] Passage {numero} enregistré (latence annoncée : sortie "
              f"{(lecteur.latence_sortie or 0) * 1000:.0f} ms, micro {latence_micro * 1000:.0f} ms).")

    lecteur.arreter()

    # Retenue de la voix jouée : on essaie plusieurs valeurs sur le passage 1.
    print("\n[ESSAI] Recherche du décalage entre la voix jouée et le micro…")
    bruts_1 = [bloc for bloc, _ in enregistrements[0]]
    reductions = {}
    parts = {}

    for retard in RETENUES_ESSAYEES_MS:
        propres = rejouer(moteur, voix.frequence, enregistrements[0], retard)
        reductions[retard] = niveau_db(bruts_1) - niveau_db(propres)
        parts[retard] = part_de_voix(moteur, propres)

    print(f"  sans suppression : voix détectée {part_de_voix(moteur, bruts_1) * 100:.0f} % du temps")
    print("  retenue (ms)  : " + "  ".join(f"{retard:>4}" for retard in reductions))
    print("  écho réduit   : " + "  ".join(f"{valeur:4.0f}" for valeur in reductions.values()) + "  (dB)")
    print("  voix détectée : " + "  ".join(f"{part * 100:4.0f}" for part in parts.values()) + "  (%)")

    actuel = config.RETARD_REFERENCE_ECHO_MS

    if actuel not in parts:
        propres = rejouer(moteur, voix.frequence, enregistrements[0], actuel)
        reductions[actuel] = niveau_db(bruts_1) - niveau_db(propres)
        parts[actuel] = part_de_voix(moteur, propres)

    meilleur = choisir_retenue(parts, reductions, actuel)

    for numero, (titre, _) in enumerate(passages, start=1):
        enregistrement = enregistrements[numero - 1]
        bruts = [bloc for bloc, _ in enregistrement]
        print(f"\n=== Passage {numero} : {titre} ===")

        versions = [("sans suppression", bruts)]
        versions.append((f"retenue {actuel} ms (réglage actuel)",
                         rejouer(moteur, voix.frequence, enregistrement, actuel)))

        if meilleur != actuel:
            versions.append((f"retenue {meilleur} ms (conseillée)",
                             rejouer(moteur, voix.frequence, enregistrement, meilleur)))

        for nom, blocs in versions:
            coupures, entendues = analyser_echo(moteur, blocs)
            texte = " | ".join(f"« {phrase} »" for phrase in entendues) or "rien"
            print(f"{nom:>34} : {coupures} coupure(s) ; entendu : {texte}")

    print(
        "\nAttendu, avec la bonne retenue : passage 1, aucune coupure ni phrase ; "
        "passage 2, au moins une coupure et ta phrase reconnue."
    )

    if meilleur != actuel:
        print(f"Conseil : ajoute RETARD_REFERENCE_ECHO_MS = {meilleur} dans config_local.py.")
    else:
        print(f"Le réglage actuel ({actuel} ms) est parmi les meilleurs : rien à changer.")


def main():
    analyseur = argparse.ArgumentParser(description="Essai de l'écoute d'Élise.")
    analyseur.add_argument("--dossier", default="phase0/stt/enregistrements",
                           help="dossier des enregistrements de la phase 0")
    analyseur.add_argument("--micro", action="store_true", help="essai en direct au micro")
    analyseur.add_argument("--sans-amorce", action="store_true", help="sans l'amorce en français")
    analyseur.add_argument("--comparer", action="store_true", help="sans puis avec l'amorce")
    analyseur.add_argument("--canary", action="store_true", help="Canary 1B v2, français imposé")
    analyseur.add_argument("--echo", action="store_true", help="essai de la suppression d'écho, au casque")
    arguments = analyseur.parse_args()

    if arguments.echo:
        essai_echo(stt.STT())
        return

    if arguments.canary:
        moteur = stt.STT(modele=stt.CanaryFrancais())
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
