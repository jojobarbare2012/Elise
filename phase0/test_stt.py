"""
Phase 0 — test de la reconnaissance vocale (cahier des charges, D27, D29, D91).

Jonathan enregistre une fois dix phrases types avec son micro habituel (y compris
une phrase avec hésitations), puis chaque moteur transcrit les mêmes fichiers.
On mesure le taux d'erreur sur les mots, le temps de calcul et la mémoire
graphique. Les enregistrements restent sur le PC (dossier ignoré par Git) et
peuvent être supprimés après le test.

    python -m phase0.test_stt --enregistrer              # enregistre les dix phrases
    python -m phase0.test_stt --enregistrer --phrase 4   # refait la phrase 4
    python -m phase0.test_stt --moteur whisper_medium    # la V0
    python -m phase0.test_stt --moteur whisper_turbo     # Whisper large-v3-turbo
    python -m phase0.test_stt --moteur kyutai            # Kyutai STT 1B (français/anglais)
    python -m phase0.test_stt --moteur parakeet          # NVIDIA Parakeet TDT 0.6B v3, sur le processeur
    python -m phase0.test_stt --rapport                  # assemble le rapport

Guide d'installation : phase0/stt/GUIDE.md.
"""

import argparse
import json
import re
import subprocess
import sys
import time
import unicodedata
from datetime import datetime
from pathlib import Path

from phase0.test_voix import nombre_en_lettres

DOSSIER_STT = Path("phase0/stt")
DOSSIER_ENREGISTREMENTS = DOSSIER_STT / "enregistrements"
DOSSIER_SORTIES = DOSSIER_STT / "sorties"
DOSSIER_RESULTATS = Path("phase0/resultats")
FREQUENCE = 16000

# « consigne » : comment la dire. « reference » : ce qu'un bon moteur doit écrire
# (les hésitations sont retirées des deux côtés avant comparaison).
PHRASES = [
    {"texte": "Élise, ajoute un rendez-vous chez le dentiste mardi prochain à 14 heures."},
    {"texte": "Ouvre VS Code et lance le terminal."},
    {"texte": "Le ressort fait 800 newtons par mètre et il est comprimé de 4 centimètres."},
    {
        "texte": "Attends, non, mets plutôt la musique un peu moins fort.",
        "consigne": "Avec des hésitations, comme si tu cherchais tes mots : « Euh… attends… non, mets plutôt… la musique un peu moins fort. »",
    },
    {"texte": "Je révise la glycolyse et le cycle de Krebs pour mon partiel de biochimie."},
    {"texte": "Élise, mode muet."},
    {"texte": "C'est quoi la différence entre un MOSFET et un transistor bipolaire ?"},
    {"texte": "Rappelle-moi de commander du filament PLA demain matin."},
    {"texte": "Mets une résistance de 150 ohms en série avec la LED."},
    {"texte": "Tu peux me rappeler ce qu'on a dit hier sur le lance-toile ?"},
]

# Mots-clés donnés à Whisper, comme dans la V0 (services/stt.py).
MOTS_CLES = "Élise Jonathan tâches priorité statut applications VS Code biochimie"

HESITATIONS = {"euh", "heu", "hum", "hmm", "bah", "ben", "eh"}


# ---------------------------------------------------------------------------
# Enregistrement
# ---------------------------------------------------------------------------

def chemin_enregistrement(index):
    return DOSSIER_ENREGISTREMENTS / f"phrase_{index:02d}.wav"


def enregistrer(seulement=None):
    import numpy as np
    import sounddevice as sd
    import soundfile as sf

    DOSSIER_ENREGISTREMENTS.mkdir(parents=True, exist_ok=True)
    print("[STT] Micro utilisé :", sd.query_devices(kind="input")["name"], flush=True)
    print("[STT] Parle à ta distance et à ton débit habituels, comme si tu parlais à Élise.\n", flush=True)

    for index, phrase in enumerate(PHRASES, start=1):
        if seulement is not None and index != seulement:
            continue

        print(f"--- Phrase {index}/{len(PHRASES)} ---")
        print(phrase.get("consigne", f"« {phrase['texte']} »"))
        input("Entrée pour commencer à parler… ")

        blocs = []

        def rappel(donnees, trames, temps, statut):
            blocs.append(donnees.copy())

        with sd.InputStream(samplerate=FREQUENCE, channels=1, dtype="float32", callback=rappel):
            input("… parle, puis Entrée pour arrêter. ")

        audio = np.concatenate(blocs).reshape(-1) if blocs else np.zeros(1, dtype="float32")
        sf.write(str(chemin_enregistrement(index)), audio, FREQUENCE, subtype="PCM_16")
        print(f"[STT] Enregistré : {chemin_enregistrement(index)} ({len(audio) / FREQUENCE:.1f} s)\n", flush=True)


def charger_audio(index):
    import numpy as np
    import soundfile as sf

    audio, frequence = sf.read(str(chemin_enregistrement(index)), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if frequence != FREQUENCE:
        audio = reechantillonner(audio, frequence, FREQUENCE)
    return np.ascontiguousarray(audio, dtype="float32")


def reechantillonner(audio, frequence_entree, frequence_sortie):
    """Interpolation linéaire : suffisant pour ce test (16 kHz vers 24 kHz pour Kyutai)."""
    import numpy as np

    duree = len(audio) / frequence_entree
    temps_entree = np.arange(len(audio)) / frequence_entree
    temps_sortie = np.arange(int(duree * frequence_sortie)) / frequence_sortie
    return np.interp(temps_sortie, temps_entree, audio).astype("float32")


# ---------------------------------------------------------------------------
# Mesures
# ---------------------------------------------------------------------------

def memoire_graphique_utilisee_mo():
    """Mémoire graphique occupée sur toute la carte (nvidia-smi), quel que soit le moteur."""
    try:
        sortie = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=10,
        )
        return int(sortie.stdout.strip().splitlines()[0])
    except Exception:
        return None


def normaliser_pour_comparaison(texte):
    texte = texte.lower().replace("’", "'")
    texte = re.sub(r"\d+", lambda c: nombre_en_lettres(int(c.group(0))), texte)
    texte = unicodedata.normalize("NFD", texte)
    texte = "".join(c for c in texte if unicodedata.category(c) != "Mn")   # sans accents
    texte = re.sub(r"[^a-z0-9]+", " ", texte)                                # ponctuation, tirets, apostrophes
    return [mot for mot in texte.split() if mot not in HESITATIONS]


def taux_erreur_mots(reference, hypothese):
    """Distance d'édition sur les mots, divisée par le nombre de mots de la référence."""
    ref = normaliser_pour_comparaison(reference)
    hyp = normaliser_pour_comparaison(hypothese)
    precedente = list(range(len(hyp) + 1))

    for i, mot_ref in enumerate(ref, start=1):
        courante = [i] + [0] * len(hyp)
        for j, mot_hyp in enumerate(hyp, start=1):
            courante[j] = min(
                precedente[j] + 1,
                courante[j - 1] + 1,
                precedente[j - 1] + (mot_ref != mot_hyp),
            )
        precedente = courante

    return precedente[-1] / max(len(ref), 1)


# ---------------------------------------------------------------------------
# Moteurs : chacun renvoie (fonction de transcription, temps de chargement)
# ---------------------------------------------------------------------------

def charger_whisper(nom_modele, calcul, faisceau):
    try:
        import torch  # noqa: F401 — sous Windows, rend les bibliothèques CUDA de PyTorch visibles
    except ImportError:
        pass
    from faster_whisper import WhisperModel

    modele = WhisperModel(nom_modele, device="cuda", compute_type=calcul)

    def transcrire(audio):
        segments, _ = modele.transcribe(
            audio,
            language="fr",
            beam_size=faisceau,
            vad_filter=True,
            condition_on_previous_text=False,
            hotwords=MOTS_CLES,
        )
        return " ".join(segment.text.strip() for segment in segments)

    return transcrire


def moteur_whisper_medium():
    # Réglages de la V0 (services/stt.py).
    return charger_whisper("medium", "int8_float16", 5)


def moteur_whisper_turbo():
    return charger_whisper("large-v3-turbo", "float16", 1)


def moteur_kyutai():
    import os

    # transformers compile le modèle pendant la génération, ce qui exige Triton,
    # absent sous Windows : on coupe la compilation (aussi via disable_compile ci-dessous).
    os.environ.setdefault("TORCHDYNAMO_DISABLE", "1")
    from transformers import KyutaiSpeechToTextForConditionalGeneration, KyutaiSpeechToTextProcessor

    identifiant = "kyutai/stt-1b-en_fr-trfs"
    processeur = KyutaiSpeechToTextProcessor.from_pretrained(identifiant)
    modele = KyutaiSpeechToTextForConditionalGeneration.from_pretrained(identifiant, device_map="auto")

    def transcrire(audio):
        # Le modèle attend de l'audio à 24 kHz. Avec transformers 5, l'audio doit être
        # nommé : le premier argument positionnel du processeur est une image.
        entrees = processeur(audio=reechantillonner(audio, FREQUENCE, 24000), sampling_rate=24000)
        entrees.to(modele.device)
        jetons = modele.generate(**entrees, disable_compile=True)
        return processeur.batch_decode(jetons, skip_special_tokens=True)[0]

    return transcrire


def moteur_parakeet():
    import onnx_asr

    modele = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3")

    def transcrire(audio):
        return modele.recognize(audio, sample_rate=FREQUENCE)

    return transcrire


def moteur_factice():
    def transcrire(audio):
        return "Élise, ajoute un rendez-vous chez le dentiste mardi prochain à 14 heures."

    return transcrire


MOTEURS = {
    "whisper_medium": moteur_whisper_medium,
    "whisper_turbo": moteur_whisper_turbo,
    "kyutai": moteur_kyutai,
    "parakeet": moteur_parakeet,
    "factice": moteur_factice,
}


def tester(nom_moteur):
    manquants = [i for i in range(1, len(PHRASES) + 1) if not chemin_enregistrement(i).exists()]
    if manquants:
        sys.exit(f"[STT] Enregistrements manquants : phrases {manquants}. Lance d'abord --enregistrer.")

    vram_avant = memoire_graphique_utilisee_mo()
    debut = time.perf_counter()
    transcrire = MOTEURS[nom_moteur]()
    chargement = time.perf_counter() - debut
    print(f"[STT] {nom_moteur} chargé en {chargement:.1f} s", flush=True)

    # Premier passage à blanc : le premier appel inclut souvent des initialisations.
    transcrire(charger_audio(1))

    mesures = []
    vram_max = memoire_graphique_utilisee_mo()

    for index, phrase in enumerate(PHRASES, start=1):
        audio = charger_audio(index)
        debut = time.perf_counter()
        texte = transcrire(audio).strip()
        calcul = time.perf_counter() - debut
        duree = len(audio) / FREQUENCE
        erreur = taux_erreur_mots(phrase["texte"], texte)
        vram = memoire_graphique_utilisee_mo()
        if vram is not None and (vram_max is None or vram > vram_max):
            vram_max = vram

        mesures.append({
            "phrase": index,
            "reference": phrase["texte"],
            "transcription": texte,
            "erreur_mots": round(erreur, 3),
            "calcul_s": round(calcul, 3),
            "audio_s": round(duree, 2),
        })
        print(f"[STT] {index:2d} | {erreur:5.0%} | {calcul:5.2f} s | {texte}", flush=True)

    resume = {
        "moteur": nom_moteur,
        "date": datetime.now().isoformat(timespec="minutes"),
        "chargement_s": round(chargement, 1),
        "vram_mo": (vram_max - vram_avant) if vram_max is not None and vram_avant is not None else None,
        "mesures": mesures,
    }
    DOSSIER_SORTIES.mkdir(parents=True, exist_ok=True)
    chemin = DOSSIER_SORTIES / f"{nom_moteur}.json"
    chemin.write_text(json.dumps(resume, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[STT] Mesures : {chemin}", flush=True)


# ---------------------------------------------------------------------------
# Rapport
# ---------------------------------------------------------------------------

def ecrire_rapport():
    resumes = [json.loads(c.read_text(encoding="utf-8")) for c in sorted(DOSSIER_SORTIES.glob("*.json"))]
    if not resumes:
        sys.exit("[STT] Aucun moteur testé pour l'instant.")

    lignes = [
        "# Phase 0 — test de la reconnaissance vocale",
        "",
        f"Date : {datetime.now():%Y-%m-%d %H:%M}",
        "",
        "Erreur sur les mots : proportion de mots faux, manquants ou en trop (accents, ponctuation et "
        "hésitations ignorés ; nombres comparés en toutes lettres). Plus c'est bas, mieux c'est.",
        "",
        "| Moteur | Erreur sur les mots (moyenne) | Calcul par phrase (moyenne) | Chargement | VRAM utilisée |",
        "|---|---|---|---|---|",
    ]

    for resume in resumes:
        mesures = resume["mesures"]
        erreur = sum(m["erreur_mots"] for m in mesures) / len(mesures)
        calcul = sum(m["calcul_s"] for m in mesures) / len(mesures)
        vram = f"{resume['vram_mo']} Mo" if resume["vram_mo"] is not None else "—"
        lignes.append(f"| {resume['moteur']} | {erreur:.1%} | {calcul:.2f} s | {resume['chargement_s']} s | {vram} |")

    lignes += [
        "",
        "Le calcul est mesuré après la fin de la phrase : c'est le délai ajouté avant qu'Élise commence à réfléchir. "
        "Kyutai est testé ici phrase par phrase ; en usage réel, il transcrit pendant qu'on parle (0,5 s de retard).",
        "",
        "## Transcriptions",
        "",
    ]

    for index, phrase in enumerate(PHRASES, start=1):
        lignes += [f"### {index}. {phrase['texte']}", ""]
        for resume in resumes:
            mesure = next(m for m in resume["mesures"] if m["phrase"] == index)
            lignes.append(f"- **{resume['moteur']}** ({mesure['erreur_mots']:.0%}) : {mesure['transcription']}")
        lignes.append("")

    DOSSIER_RESULTATS.mkdir(parents=True, exist_ok=True)
    chemin = DOSSIER_RESULTATS / f"rapport_stt_{datetime.now():%Y-%m-%d_%H%M}.md"
    chemin.write_text("\n".join(lignes), encoding="utf-8")
    print(f"[STT] Rapport : {chemin}", flush=True)


def main():
    analyseur = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    analyseur.add_argument("--enregistrer", action="store_true", help="enregistre les phrases au micro")
    analyseur.add_argument("--phrase", type=int, help="avec --enregistrer : une seule phrase")
    analyseur.add_argument("--moteur", choices=sorted(MOTEURS))
    analyseur.add_argument("--rapport", action="store_true")
    arguments = analyseur.parse_args()

    if arguments.enregistrer:
        enregistrer(arguments.phrase)
    elif arguments.moteur:
        tester(arguments.moteur)
    elif arguments.rapport:
        ecrire_rapport()
    else:
        analyseur.print_help()


if __name__ == "__main__":
    main()
