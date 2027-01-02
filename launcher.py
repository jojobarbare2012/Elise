import json
import subprocess
import sys
import time
import urllib.request, urllib.error
from services import ollama
import threading
import os

import config

RACINE_PROJET = config.RACINE_PROJET

DOSSIER_LOGS = config.DOSSIER_LOGS

FICHIER_SHUTDOWN = config.FICHIER_ARRET

# Un seul environnement (.venv) : le serveur web tourne avec le même
# Python que le lanceur.
PYTHON_WEB = sys.executable

FICHIER_LOG = config.FICHIER_LOG_WEB


demande_arret = threading.Event()

DOSSIER_LOGS.mkdir(exist_ok=True)

print("Launcher démarré.")






def lancer_web():

    log = open(
        FICHIER_LOG,
        "w",
        encoding="utf-8"
    )

    processus = subprocess.Popen(
        [
            PYTHON_WEB,
            "-u",
            "-m",
            "uvicorn",
            "interfaces.web:app",
            "--host",
            config.HOTE_WEB,
            "--port",
            str(config.PORT_WEB),
            "--no-access-log"
        ],
        cwd=RACINE_PROJET,
        stdin=subprocess.DEVNULL,
        stdout=log,
        stderr=subprocess.STDOUT
    )

    log.close()

    return processus

def attendre_web(processus):
    url = f"{config.URL_WEB}/health"
    debut = time.perf_counter()
    print(f"[DEBUG] Web lancé PID={processus.pid}", flush=True)

    while True:
        if arret_demande():
            print("Démarrage Web interrompu.", flush=True)
            return False

        if processus.poll() is not None:
            print(
                f"Le serveur web s'est arrêté "
                f"(code {processus.returncode})."
            )
            return False

        if time.perf_counter() - debut > 180:
            print("Le serveur web n'a pas démarré dans le délai imparti.")
            return False

        try:
            with urllib.request.urlopen(url, timeout=1) as reponse:
                if reponse.status == 200:
                    print("Serveur web prêt.")
                    return True

        except Exception:
            time.sleep(1)

def web_est_pret():
    """Élise (et pas un autre programme) répond sur son port."""
    url = f"{config.URL_WEB}/health"
    try:
        with urllib.request.urlopen(url, timeout=1) as reponse:
            return json.loads(reponse.read(1000)) == {"status": "ok"}
    except urllib.error.HTTPError as erreur:
        print("Serveur trouvé, mais /health répond :", erreur.code)
        return False
    except Exception:
        return False


def trouver_pids_ecoute(sortie_netstat, port):
    """
    Retourne les PID des processus TCP en écoute sur `port`
    à partir de la sortie de `netstat -ano`.

    Une ligne en écoute a une adresse distante 0.0.0.0:0 (IPv4)
    ou [::]:0 (IPv6). Ce critère ne dépend pas de la langue
    de Windows, contrairement au mot "LISTENING".
    """
    pids = []

    for ligne in sortie_netstat.splitlines():
        colonnes = ligne.split()

        if len(colonnes) < 5 or colonnes[0] != "TCP":
            continue

        adresse_locale = colonnes[1]
        adresse_distante = colonnes[2]
        pid = colonnes[-1]

        if not adresse_locale.endswith(f":{port}"):
            continue

        if adresse_distante not in ("0.0.0.0:0", "[::]:0"):
            continue

        if pid != "0" and pid not in pids:
            pids.append(pid)

    return pids


def arreter_port_web():
    try:
        sortie = subprocess.check_output(
            ["netstat", "-ano"],
            text=True,
            errors="replace"
        )

        pids = trouver_pids_ecoute(sortie, config.PORT_WEB)

        if not pids:
            print(f"Aucun serveur web actif sur le port {config.PORT_WEB}.", flush=True)
            return False

        for pid in pids:
            print(
                f"Arrêt du serveur web PID {pid}...",
                flush=True
            )

            subprocess.run(
                ["taskkill", "/PID", pid, "/F"],
                check=False
            )

        return True

    except Exception as erreur:
        print(
            f"Impossible d'arrêter le serveur web : {erreur!r}",
            flush=True
        )
        return False

def arreter_processus(processus, nom):
    if processus is None:
        return

    if processus.poll() is None:
        print(f"Arrêt de {nom}...")
        processus.terminate()

        try:
            processus.wait(timeout=5)
        except subprocess.TimeoutExpired:
            print(f"{nom} ne répond pas, arrêt forcé.")
            processus.kill()


def arret_demande():
    return os.path.exists(FICHIER_SHUTDOWN)


if os.path.exists(FICHIER_SHUTDOWN):
    os.remove(FICHIER_SHUTDOWN)

if ollama.est_actif():
    print("Ollama déjà actif.")
    print("[SETUP] ollama READY", flush=True)

else:
    print("[SETUP] ollama STARTING", flush=True)

    if ollama.demarrer():
        print("[SETUP] ollama READY", flush=True)

    else:
        print("[SETUP] ollama ERROR", flush=True)

# Le modèle de conversation est distant (API Claude) : plus rien à
# précharger. Ollama sert à la mémoire et au secours, chargés à la demande.


processus_web = None

if web_est_pret():
    # Un serveur resté ouvert tournerait avec l'ancien code après une mise à
    # jour (piège rencontré deux fois pendant la phase 1) : on le remplace.
    print("Un ancien serveur web tourne encore : arrêt.", flush=True)
    arreter_port_web()

    for _ in range(20):
        if not web_est_pret():
            break
        time.sleep(0.5)

if web_est_pret():
    print("L'ancien serveur ne s'arrête pas.", flush=True)
    print("[SETUP] web ERROR", flush=True)
else:
    processus_web = lancer_web()

    if attendre_web(processus_web):
        print("[SETUP] web READY", flush=True)
    else:
        if not demande_arret.is_set():
            print("[SETUP] web ERROR", flush=True)

        arreter_processus(processus_web, "serveur web")
        processus_web = None





try:
    print("Élise est lancée.", flush=True)

    while not arret_demande():
        time.sleep(0.5)

except KeyboardInterrupt:
    print("\nFermeture d'Élise...")

finally:
    print("Nettoyage des services...", flush=True)

    arreter_processus(processus_web, "serveur web")

    # Seulement si c'est encore Élise qui répond : le port peut servir à un
    # autre programme, qu'il ne faut pas arrêter.
    if web_est_pret():
        arreter_port_web()

    # Libère la mémoire graphique : secours (s'il a servi) et mémoire.
    ollama.decharger_modele()
    ollama.decharger_embedding()

    if os.path.exists(FICHIER_SHUTDOWN):
        os.remove(FICHIER_SHUTDOWN)

    print("Élise arrêtée.", flush=True)
    print("[SHUTDOWN] READY", flush=True)