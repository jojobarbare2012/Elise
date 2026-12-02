"""
Phase 0 — test d'écoute des voix locales (cahier des charges, D38, D39, D65, D91, D128).

Fait dire les mêmes phrases d'Élise à chaque moteur de synthèse vocale, mesure
le délai avant le premier son, la vitesse et la mémoire graphique, et enregistre
les fichiers audio à écouter. Chaque moteur s'installe dans son propre
environnement Python (voir phase0/voix/GUIDE.md) : on lance le script une fois
par moteur, puis une dernière fois pour assembler le rapport.

    python -m phase0.test_voix --moteur pocket            # Kyutai Pocket TTS, sur le processeur
    python -m phase0.test_voix --moteur pocket --gpu      # idem sur la carte graphique
    python -m phase0.test_voix --moteur qwen              # Qwen3-TTS 1.7B (clonage + voix avec consignes)
    python -m phase0.test_voix --moteur qwen_06           # Qwen3-TTS 0.6B, clonage seul (plus rapide ?)
    python -m phase0.test_voix --moteur qwen_06_direct    # idem, sans simulation d'entrée en flux
    python -m phase0.test_voix --moteur kokoro            # Kokoro, voix française intégrée
    python -m phase0.test_voix --moteur fish              # Fish Speech de la V0 (service WSL lancé)
    python -m phase0.test_voix --moteur pocket --normaliser   # nombres écrits en toutes lettres avant la synthèse
    python -m phase0.test_voix --moteur pocket --variante 24l --normaliser --chuchoter
                                                          # modèle français plus gros, chuchotement par traitement du son
    python -m phase0.test_voix --rapport                  # assemble le rapport d'écoute

Les fichiers sont écrits dans phase0/voix/sorties/ et le rapport dans
phase0/resultats/. Aucun texte ni audio n'est envoyé sur Internet ; seuls les
modèles sont téléchargés au premier lancement.
"""

import argparse
import json
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

DOSSIER_VOIX = Path("phase0/voix")
DOSSIER_SORTIES = DOSSIER_VOIX / "sorties"
DOSSIER_RESULTATS = Path("phase0/resultats")

# Voix d'origine de la V0 : un MP3 malgré son extension .wav.
SOURCE_REFERENCE = Path("data/voices/voix_elise.wav")
REFERENCE = DOSSIER_VOIX / "reference_elise.wav"
# Transcription exacte de la référence, facultative : améliore le clonage de Qwen3-TTS.
TEXTE_REFERENCE = DOSSIER_VOIX / "reference.txt"
DUREE_MAX_REFERENCE_S = 15

# Phrases typiques d'Élise. « chuchote » : à dire à voix basse (la nuit, D39).
PHRASES = [
    {"id": "01_agenda", "texte": "C'est noté pour mardi 8 décembre à 14 heures, sous le titre Rendez-vous."},
    {"id": "02_humour", "texte": "Ah bah enfin. Tu vois, quand on lit la fiche technique, tout de suite ça marche mieux."},
    {"id": "03_question", "texte": "Tu veux que je lance de la musique, ou tu préfères le silence pour te concentrer ?"},
    {
        "id": "04_explication",
        "texte": (
            "Un pont en H, c'est quatre interrupteurs disposés en forme de H, avec le moteur au milieu. "
            "En fermant deux interrupteurs en diagonale, tu choisis dans quel sens le courant le traverse."
        ),
    },
    {"id": "05_alerte", "texte": "Stop, ne mélange pas javel et vinaigre ! Ça dégage du chlore. Aère la pièce tout de suite."},
    {"id": "06_desaccord", "texte": "Je maintiens. Montre-moi un vrai test de charge et je change d'avis, mais pas avant."},
    {"id": "07_chiffres", "texte": "Il te faut une résistance de 150 ohms, pour 20 milliampères sous 5 volts."},
    {
        "id": "08_chuchote",
        "texte": "Il est deux heures du matin. Ton rendez-vous est à neuf heures, essaie de dormir un peu.",
        "chuchote": True,
    },
]

# Consignes de style pour les moteurs qui en acceptent (Qwen3-TTS, modèle CustomVoice).
CONSIGNE_NORMALE = "Young French woman, calm, warm and natural conversational tone, not theatrical."
CONSIGNE_CHUCHOTEE = "Whisper softly in a very low, calm and gentle voice, as if someone is sleeping nearby."


# ---------------------------------------------------------------------------
# Outils communs
# ---------------------------------------------------------------------------

UNITES = [
    "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix",
    "onze", "douze", "treize", "quatorze", "quinze", "seize",
]
DIZAINES = {2: "vingt", 3: "trente", 4: "quarante", 5: "cinquante", 6: "soixante"}


def moins_de_cent(n):
    if n <= 16:
        return UNITES[n]
    if n < 20:
        return "dix-" + UNITES[n - 10]
    if n < 70:
        dizaine, unite = divmod(n, 10)
        if unite == 0:
            return DIZAINES[dizaine]
        return DIZAINES[dizaine] + ("-et-un" if unite == 1 else "-" + UNITES[unite])
    if n < 80:
        return "soixante-et-onze" if n == 71 else "soixante-" + moins_de_cent(n - 60)
    if n == 80:
        return "quatre-vingts"
    return "quatre-vingt-" + moins_de_cent(n - 80)


def moins_de_mille(n):
    centaines, reste = divmod(n, 100)
    if centaines == 0:
        return moins_de_cent(reste)
    debut = "cent" if centaines == 1 else UNITES[centaines] + "-cent"
    if reste == 0:
        return debut + ("s" if centaines > 1 else "")
    return debut + "-" + moins_de_cent(reste)


def nombre_en_lettres(n):
    """Nombre entier en toutes lettres, en français, jusqu'à 999 999."""
    if n >= 1_000_000:
        return str(n)
    milliers, reste = divmod(n, 1000)
    if milliers == 0:
        return moins_de_mille(reste)
    debut = "mille" if milliers == 1 else moins_de_mille(milliers).removesuffix("s") + "-mille"
    return debut if reste == 0 else debut + "-" + moins_de_mille(reste)


def normaliser_texte(texte):
    """
    Écrit les nombres en toutes lettres (« 14 heures » → « quatorze heures »,
    « 0,15 » → « zéro virgule quinze »). Certains moteurs lisent mal les chiffres :
    la phrase de l'agenda de Pocket TTS était incompréhensible au premier test.
    """
    import re

    def decimal(correspondance):
        entier, decimales = correspondance.group(1), correspondance.group(2)
        return f"{nombre_en_lettres(int(entier))} virgule {nombre_en_lettres(int(decimales))}"

    texte = re.sub(r"(\d+),(\d+)", decimal, texte)
    return re.sub(r"\d+", lambda c: nombre_en_lettres(int(c.group(0))), texte)


def chuchoter_audio(audio, frequence, volume=0.5, graine=0):
    """
    Transforme une voix normale en chuchotement, sans modèle : on garde
    l'enveloppe du spectre (la forme de la bouche, donc les mots) et on remplace
    la vibration des cordes vocales par un souffle (bruit), trame par trame.
    Les graves sont coupés et le volume baissé, comme dans un vrai chuchotement.
    """
    import numpy as np

    audio = np.asarray(audio, dtype="float64").reshape(-1)
    if audio.size == 0:
        return audio.astype("float32")

    taille = 1024 if frequence >= 22050 else 512
    pas = taille // 4
    fenetre = np.hanning(taille)
    nombre_coefficients = int(frequence / 1000) + 8   # finesse de l'enveloppe gardée
    generateur = np.random.default_rng(graine)

    longueur = len(audio)
    rembourre = np.concatenate([np.zeros(taille), audio, np.zeros(taille)])
    sortie = np.zeros(len(rembourre))
    normalisation = np.zeros(len(rembourre))
    frequences = np.fft.rfftfreq(taille, 1 / frequence)
    passe_haut = np.clip((frequences - 150) / 250, 0, 1)   # pas de graves en dessous de ~150-400 Hz

    for debut in range(0, len(rembourre) - taille, pas):
        trame = rembourre[debut:debut + taille] * fenetre
        spectre = np.fft.rfft(trame)
        amplitude = np.abs(spectre) + 1e-9

        # Enveloppe lissée par le cepstre : les formants, sans les harmoniques de la voix.
        cepstre = np.fft.irfft(np.log(amplitude))
        cepstre[nombre_coefficients:-nombre_coefficients] = 0
        enveloppe = np.exp(np.fft.rfft(cepstre).real)

        bruit = generateur.standard_normal(len(spectre)) + 1j * generateur.standard_normal(len(spectre))
        nouvelle = np.fft.irfft(enveloppe * passe_haut * bruit / np.sqrt(2), n=taille) * fenetre
        sortie[debut:debut + taille] += nouvelle
        normalisation[debut:debut + taille] += fenetre ** 2

    sortie = sortie / np.maximum(normalisation, 1e-6)
    sortie = sortie[taille:taille + longueur]

    rms_entree = np.sqrt(np.mean(audio ** 2)) + 1e-12
    rms_sortie = np.sqrt(np.mean(sortie ** 2)) + 1e-12
    sortie = sortie * (volume * rms_entree / rms_sortie)
    return np.clip(sortie, -1, 1).astype("float32")


def preparer_reference():
    """Convertit la voix de la V0 en vrai WAV mono, coupé à 15 s, pour le clonage."""
    import soundfile as sf

    if REFERENCE.exists():
        return REFERENCE

    audio, frequence = sf.read(str(SOURCE_REFERENCE), always_2d=True)
    audio = audio.mean(axis=1)[: int(DUREE_MAX_REFERENCE_S * frequence)]
    REFERENCE.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(REFERENCE), audio, frequence, subtype="PCM_16")
    print(f"[VOIX] Référence préparée : {REFERENCE} ({len(audio) / frequence:.1f} s)", flush=True)
    return REFERENCE


def lire_texte_reference():
    if TEXTE_REFERENCE.exists():
        texte = TEXTE_REFERENCE.read_text(encoding="utf-8").strip()
        return texte or None
    return None


def vram_debut():
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.reset_peak_memory_stats()
            return True
    except ImportError:
        pass
    return False


def vram_pic_mo():
    try:
        import torch

        if torch.cuda.is_available():
            return round(torch.cuda.max_memory_allocated() / 1024**2)
    except ImportError:
        pass
    return None


def ecrire_wav(chemin, audio, frequence):
    import numpy as np
    import soundfile as sf

    audio = np.asarray(audio, dtype="float32").reshape(-1)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(chemin), audio, frequence)
    return len(audio) / frequence


def en_numpy(morceau):
    if hasattr(morceau, "detach"):
        return morceau.detach().float().cpu().numpy().reshape(-1)
    import numpy as np

    return np.asarray(morceau, dtype="float32").reshape(-1)


# ---------------------------------------------------------------------------
# Moteurs : chacun produit une liste de « voix » (configurations) à écouter
# ---------------------------------------------------------------------------

# Échecs d'une voix qui n'empêchent pas de tester les autres voix du même moteur.
ERREURS_PARTIELLES = []

# Variante du modèle français de Pocket TTS (« 24l » = modèle plus gros), fixée par --variante.
OPTIONS = {"variante": None}

def moteur_pocket(gpu):
    """Kyutai Pocket TTS : 100 M de paramètres, prévu pour le processeur, sortie en flux."""
    from pocket_tts import TTSModel
    import numpy as np

    debut = time.perf_counter()
    langue = "french" + (f"_{OPTIONS['variante']}" if OPTIONS["variante"] else "")
    modele = TTSModel.load_model(language=langue)
    if gpu:
        modele = modele.to("cuda") or modele
    chargement = time.perf_counter() - debut

    voix = {"estelle": "estelle", "clone_elise": str(preparer_reference())}

    for nom_voix, source in voix.items():
        try:
            # Le clonage demande d'accepter les conditions du modèle sur Hugging Face
            # et d'être connecté (voir le guide) ; sans cela, seules les voix du catalogue marchent.
            etat = modele.get_state_for_audio_prompt(source)
        except Exception as erreur:
            ERREURS_PARTIELLES.append(f"{nom_voix} : {type(erreur).__name__} : {erreur}")
            print(f"[VOIX] {nom_voix} ignorée : {erreur}", flush=True)
            continue

        for phrase in PHRASES:
            debut = time.perf_counter()
            premier = None
            morceaux = []

            for morceau in modele.generate_audio_stream(etat, phrase["texte"]):
                if premier is None:
                    premier = time.perf_counter() - debut
                morceaux.append(en_numpy(morceau))

            duree_calcul = time.perf_counter() - debut
            audio = np.concatenate(morceaux) if morceaux else np.zeros(1, dtype="float32")
            yield nom_voix, phrase, audio, modele.sample_rate, premier, duree_calcul, chargement


def cloner_avec_qwen(nom_modele, nom_voix, non_streaming_mode=False):
    """
    Clonage de la voix d'Élise avec un modèle Base de Qwen3-TTS.

    non_streaming_mode : à False (valeur par défaut de Qwen3-TTS), le modèle simule
    une entrée de texte en flux, ce qui peut le ralentir ; à True, il reçoit le
    texte d'un bloc. Testé parce que le 0.6B n'est pas plus rapide que le 1.7B
    (0,6 fois le temps réel pour les deux), signe que la taille n'est pas en cause.
    """
    import torch
    from qwen_tts import Qwen3TTSModel

    reference = str(preparer_reference())
    texte_reference = lire_texte_reference()

    debut = time.perf_counter()
    modele = Qwen3TTSModel.from_pretrained(nom_modele, device_map="cuda:0", dtype=torch.bfloat16)
    chargement = time.perf_counter() - debut

    for phrase in PHRASES:
        debut = time.perf_counter()
        audios, frequence = modele.generate_voice_clone(
            text=phrase["texte"],
            language="French",
            ref_audio=reference,
            ref_text=texte_reference,
            x_vector_only_mode=texte_reference is None,
            non_streaming_mode=non_streaming_mode,
        )
        duree_calcul = time.perf_counter() - debut
        yield nom_voix, phrase, audios[0], frequence, None, duree_calcul, chargement

    del modele
    torch.cuda.empty_cache()


def moteur_qwen_06(gpu):
    """Qwen3-TTS 0.6B : même clonage que le 1.7B, pour mesurer le gain de vitesse."""
    yield from cloner_avec_qwen("Qwen/Qwen3-TTS-12Hz-0.6B-Base", "clone_elise_06")


def moteur_qwen_06_direct(gpu):
    """Qwen3-TTS 0.6B, texte donné d'un bloc : mesure l'effet de la simulation de flux."""
    yield from cloner_avec_qwen("Qwen/Qwen3-TTS-12Hz-0.6B-Base", "clone_elise_06_direct", non_streaming_mode=True)


def moteur_qwen(gpu):
    """Qwen3-TTS 1.7B : clonage de la voix de la V0, et voix avec consignes (dont le chuchotement)."""
    import torch
    from qwen_tts import Qwen3TTSModel

    # 1. Clonage de la voix d'Élise (modèle Base).
    yield from cloner_avec_qwen("Qwen/Qwen3-TTS-12Hz-1.7B-Base", "clone_elise")

    # 2. Voix prédéfinie guidée par une consigne de style (modèle CustomVoice).
    debut = time.perf_counter()
    modele = Qwen3TTSModel.from_pretrained(
        "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice", device_map="cuda:0", dtype=torch.bfloat16
    )
    chargement = time.perf_counter() - debut

    for locutrice in ("Serena", "Vivian"):
        for phrase in PHRASES:
            debut = time.perf_counter()
            audios, frequence = modele.generate_custom_voice(
                text=phrase["texte"],
                language="French",
                speaker=locutrice,
                instruct=CONSIGNE_CHUCHOTEE if phrase.get("chuchote") else CONSIGNE_NORMALE,
            )
            duree_calcul = time.perf_counter() - debut
            yield f"consigne_{locutrice.lower()}", phrase, audios[0], frequence, None, duree_calcul, chargement


def moteur_kokoro(gpu):
    """Kokoro 82M : très léger, voix française intégrée, sans clonage."""
    import numpy as np
    from kokoro import KPipeline

    debut = time.perf_counter()
    pipeline = KPipeline(lang_code="f", device="cuda" if gpu else "cpu")
    chargement = time.perf_counter() - debut

    # Nom de voix à vérifier sur la page Hugging Face de Kokoro-82M si l'appel échoue.
    for nom_voix in ("ff_siwis",):
        for phrase in PHRASES:
            debut = time.perf_counter()
            premier = None
            morceaux = []

            for _graphemes, _phonemes, audio in pipeline(phrase["texte"], voice=nom_voix):
                if premier is None:
                    premier = time.perf_counter() - debut
                morceaux.append(en_numpy(audio))

            duree_calcul = time.perf_counter() - debut
            yield nom_voix, phrase, np.concatenate(morceaux), 24000, premier, duree_calcul, chargement


def moteur_fish(gpu):
    """Fish Speech de la V0, servi dans WSL sur le port 8080 : la référence à battre."""
    import io

    import soundfile as sf

    for phrase in PHRASES:
        requete = urllib.request.Request(
            "http://127.0.0.1:8080/tts",
            data=json.dumps({"text": phrase["texte"]}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        debut = time.perf_counter()
        with urllib.request.urlopen(requete, timeout=120) as reponse:
            donnees = reponse.read()
        duree_calcul = time.perf_counter() - debut
        audio, frequence = sf.read(io.BytesIO(donnees), always_2d=True)
        yield "v0", phrase, audio.mean(axis=1), frequence, None, duree_calcul, 0.0


def moteur_factice(gpu):
    """Sons de test, pour vérifier la mécanique sans aucun modèle."""
    import numpy as np

    for phrase in PHRASES:
        temps = np.linspace(0, 1, 24000, endpoint=False)
        yield "bip", phrase, 0.1 * np.sin(2 * np.pi * 440 * temps), 24000, 0.01, 0.02, 0.0


MOTEURS = {
    "pocket": moteur_pocket,
    "qwen": moteur_qwen,
    "qwen_06": moteur_qwen_06,
    "qwen_06_direct": moteur_qwen_06_direct,
    "kokoro": moteur_kokoro,
    "fish": moteur_fish,
    "factice": moteur_factice,
}


# ---------------------------------------------------------------------------
# Exécution d'un moteur
# ---------------------------------------------------------------------------

def tester(nom_moteur, gpu, normaliser=False, variante=None, chuchoter=False):
    OPTIONS["variante"] = variante
    nom_complet = (
        nom_moteur
        + (f"_{variante}" if variante else "")
        + ("_gpu" if gpu else "")
        + ("_norm" if normaliser else "")
    )

    if normaliser:
        # Les moteurs lisent PHRASES : on remplace les textes avant de les lancer.
        for phrase in PHRASES:
            phrase["texte"] = normaliser_texte(phrase["texte"])
            print(f"[VOIX] Texte normalisé : {phrase['texte']}", flush=True)

    dossier = DOSSIER_SORTIES / nom_complet
    vram_suivie = vram_debut()
    ERREURS_PARTIELLES.clear()
    mesures = []
    chargement = None

    print(f"[VOIX] Moteur : {nom_complet}", flush=True)

    try:
        for nom_voix, phrase, audio, frequence, premier, duree_calcul, chargement in MOTEURS[nom_moteur](gpu):
            chemin = dossier / nom_voix / f"{phrase['id']}.wav"
            duree_audio = ecrire_wav(chemin, audio, frequence)
            mesures.append({
                "voix": nom_voix,
                "phrase": phrase["id"],
                "fichier": str(chemin),
                "premier_son_s": premier,
                "calcul_s": round(duree_calcul, 3),
                "audio_s": round(duree_audio, 2),
                "vitesse": round(duree_audio / duree_calcul, 2) if duree_calcul else None,
            })
            print(
                f"[VOIX] {nom_voix} / {phrase['id']} : {duree_calcul:.2f} s de calcul "
                f"pour {duree_audio:.1f} s d'audio",
                flush=True,
            )

            if chuchoter and phrase.get("chuchote"):
                debut = time.perf_counter()
                audio_chuchote = chuchoter_audio(audio, frequence)
                duree_traitement = time.perf_counter() - debut
                chemin = dossier / nom_voix / f"{phrase['id']}_dsp.wav"
                duree_audio = ecrire_wav(chemin, audio_chuchote, frequence)
                mesures.append({
                    "voix": nom_voix,
                    "phrase": phrase["id"] + "_dsp",
                    "fichier": str(chemin),
                    "premier_son_s": None,
                    "calcul_s": round(duree_traitement, 3),
                    "audio_s": round(duree_audio, 2),
                    "vitesse": None,
                })
                print(f"[VOIX] {nom_voix} / chuchotement : {duree_traitement:.2f} s de traitement", flush=True)
        erreur = " ; ".join(ERREURS_PARTIELLES) or None

    except Exception as exception:
        erreur = f"{type(exception).__name__} : {exception}"
        print(f"[VOIX] ÉCHEC : {erreur}", flush=True)

    resume = {
        "moteur": nom_complet,
        "date": datetime.now().isoformat(timespec="minutes"),
        "chargement_s": round(chargement, 1) if chargement else None,
        "vram_pic_mo": vram_pic_mo() if vram_suivie else None,
        "erreur": erreur,
        "mesures": mesures,
    }
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / "mesures.json").write_text(json.dumps(resume, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[VOIX] Mesures : {dossier / 'mesures.json'}", flush=True)


# ---------------------------------------------------------------------------
# Rapport d'écoute
# ---------------------------------------------------------------------------

def mediane(valeurs):
    valeurs = sorted(v for v in valeurs if v is not None)
    return valeurs[len(valeurs) // 2] if valeurs else None


def ecrire_rapport():
    resumes = [
        json.loads(chemin.read_text(encoding="utf-8"))
        for chemin in sorted(DOSSIER_SORTIES.glob("*/mesures.json"))
    ]
    if not resumes:
        sys.exit("[VOIX] Aucun moteur testé pour l'instant.")

    lignes = [
        "# Phase 0 — test d'écoute des voix",
        "",
        f"Date : {datetime.now():%Y-%m-%d %H:%M}",
        "",
        "Les fichiers sont dans `phase0/voix/sorties/<moteur>/<voix>/`. Pour chaque voix, écouter les huit "
        "phrases et noter de 1 à 5 : **naturel** (pas robotique), **expressivité** (sans excès), "
        "**prononciation** (chiffres, sigles), **chuchotement** (phrase 08), et dire si c'est **la voix d'Élise** "
        "(féminine, posée, chaleureuse — D38).",
        "",
        "## Mesures",
        "",
        "| Moteur | Voix | Chargement | Premier son (médiane) | Vitesse (× temps réel) | VRAM max | Statut |",
        "|---|---|---|---|---|---|---|",
    ]

    for resume in resumes:
        voix = sorted({m["voix"] for m in resume["mesures"]}) or ["—"]
        for nom_voix in voix:
            mesures = [m for m in resume["mesures"] if m["voix"] == nom_voix]
            premier = mediane(m["premier_son_s"] for m in mesures)
            vitesse = mediane(m["vitesse"] for m in mesures)
            lignes.append(
                f"| {resume['moteur']} | {nom_voix} | "
                f"{str(resume['chargement_s']) + ' s' if resume['chargement_s'] else '—'} | "
                f"{f'{premier:.2f} s' if premier is not None else 'pas de flux'} | "
                f"{f'{vitesse:.1f}' if vitesse else '—'} | "
                f"{str(resume['vram_pic_mo']) + ' Mo' if resume['vram_pic_mo'] else '—'} | "
                f"{'ok' if mesures else 'ÉCHEC'} |"
            )

    erreurs = [f"- **{r['moteur']}** : {r['erreur']}" for r in resumes if r["erreur"]]
    if erreurs:
        lignes += ["", "Erreurs :", ""] + erreurs

    lignes += [
        "",
        "« Vitesse » : secondes d'audio produites par seconde de calcul (au-dessus de 1, plus rapide que la parole). "
        "« Premier son » : seulement pour les moteurs qui produisent l'audio en flux.",
        "",
        "## Grille d'écoute",
        "",
        "| Moteur / voix | Naturel /5 | Expressivité /5 | Prononciation /5 | Chuchotement /5 | Voix d'Élise ? | Remarques |",
        "|---|---|---|---|---|---|---|",
    ]

    for resume in resumes:
        for nom_voix in sorted({m["voix"] for m in resume["mesures"]}):
            lignes.append(f"| {resume['moteur']} / {nom_voix} | | | | | | |")

    lignes += ["", "## Phrases", ""]
    for phrase in PHRASES:
        lignes.append(f"- **{phrase['id']}**{' (à chuchoter)' if phrase.get('chuchote') else ''} : {phrase['texte']}")

    DOSSIER_RESULTATS.mkdir(parents=True, exist_ok=True)
    chemin = DOSSIER_RESULTATS / f"rapport_voix_{datetime.now():%Y-%m-%d_%H%M}.md"
    chemin.write_text("\n".join(lignes) + "\n", encoding="utf-8")
    print(f"[VOIX] Rapport : {chemin}", flush=True)


def main():
    analyseur = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    analyseur.add_argument("--moteur", choices=sorted(MOTEURS))
    analyseur.add_argument("--gpu", action="store_true", help="carte graphique (Pocket TTS, Kokoro)")
    analyseur.add_argument("--normaliser", action="store_true", help="nombres écrits en toutes lettres")
    analyseur.add_argument("--variante", help="variante du modèle français de Pocket TTS, par exemple 24l")
    analyseur.add_argument("--chuchoter", action="store_true", help="chuchotement par traitement du son (phrase 08)")
    analyseur.add_argument("--rapport", action="store_true", help="assemble le rapport d'écoute")
    arguments = analyseur.parse_args()

    if arguments.rapport:
        ecrire_rapport()
    elif arguments.moteur:
        tester(arguments.moteur, arguments.gpu, arguments.normaliser, arguments.variante, arguments.chuchoter)
    else:
        analyseur.print_help()


if __name__ == "__main__":
    main()
