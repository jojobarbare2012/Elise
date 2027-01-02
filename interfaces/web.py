from fastapi import FastAPI
from pydantic import BaseModel
from core.confirmation_vocale import ConfirmationVocale
from core.dialogue import Dialogue
from services.echo import creer_suppresseur
from services.ecoute import EcoutePermanente
from services.volume import DiffuseurVolume
from core.elise import Elise, decouper_pour_tts
from core.etat import etat_visible
from core.journal import apercu
from modules.applications import lancer_application_locale
from modules.taches import (
    outil_ajouter_tache,
    outil_lister_taches,
    outil_modifier_statut,
    outil_supprimer_tache,
)
from modules.calendrier import (outil_ajouter_evenement,
                               outil_lister_evenements,
                               outil_modifier_evenement,
                               outil_supprimer_evenement,
                               outil_rechercher_evenements,
                               outil_resoudre_date_relative,
                               lister_evenements,
                               abonner_modifications)
from modules.spotify import outil_spotify_jouer, outil_spotify_controle
from modules.memoire import (outil_retenir,
                             outil_oublier,
                             outil_chercher_memoire)
from fastapi import HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from queue import Queue
from fastapi.staticfiles import StaticFiles
from threading import Thread, Lock
from services import stt, tts
from services.voix.pocket import charger_moteur as charger_moteur_voix
import asyncio
from fastapi import WebSocket, WebSocketDisconnect
import time
import sys

import config

sys.stdout.reconfigure(
    encoding="utf-8",
    errors="replace"
)




app = FastAPI()
@app.middleware("http")
async def desactiver_cache_dev(request, call_next):
    response = await call_next(request)

    if request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"

    return response
app.mount(
    "/static",
    StaticFiles(directory=config.DOSSIER_STATIC),
    name="static",
)

print("[WEB INIT] chargement STT", flush=True)

if not stt.demarrer():
    print("[WEB INIT] erreur chargement STT", flush=True)
# La voix est chargée avant d'ouvrir l'interface : Élise parle dès la
# première réponse (choix de Jonathan, étape 1.2).
print("[WEB INIT] chargement de la voix", flush=True)
moteur_voix = charger_moteur_voix()

# Amorce en français pour l'écoute des phrases courtes (dite par la voix).
if config.AMORCE_ACTIVE and stt.obtenir() is not None and moteur_voix is not None:
    try:
        from services.voix.pocket import synthetiser

        stt.obtenir().definir_amorce(
            synthetiser(moteur_voix, config.AMORCE_FRANCAIS),
            moteur_voix.frequence,
        )
    except Exception as erreur:
        print("[WEB INIT] Amorce de l'écoute impossible :", repr(erreur), flush=True)

print("[WEB INIT] avant Elise", flush=True)

assistant = Elise(
    [
        lancer_application_locale,
        outil_ajouter_tache,
        outil_lister_taches,
        outil_modifier_statut,
        outil_supprimer_tache,
        outil_ajouter_evenement,
        outil_lister_evenements,
        outil_modifier_evenement,
        outil_supprimer_evenement,
        outil_rechercher_evenements,
        outil_resoudre_date_relative,
        outil_spotify_jouer,
        outil_spotify_controle,
        outil_retenir,
        outil_oublier,
        outil_chercher_memoire,
    ],
)

print("[WEB INIT] après Elise", flush=True)


confirmation_vocale = ConfirmationVocale()
# Créé plus bas, une fois toutes les fonctions d'envoi définies.
dialogue = None


gestionnaire_tts = tts.GestionnaireTTS(moteur_voix)

gestionnaire_tts.callback_debut_lecture = (
    lambda: assistant.etat.changer("SPEAKING")
)


def fin_de_lecture():
    assistant.etat.changer("IDLE")
    # L'état interne était souvent déjà IDLE (texte fini avant la voix) :
    # l'interface doit quand même savoir qu'Élise s'est tue.
    envoyer_etat()


gestionnaire_tts.callback_fin_lecture = fin_de_lecture
websockets_actifs = set()
verrou_websockets = Lock()
boucle_asyncio = None


class MessageUtilisateur(BaseModel):
    message: str

def envoyer_confirmation_memoire(texte):
    print(
        "[MEM CONF] callback appelé",
        apercu(texte),
        flush=True
    )
    envoyer_evenement_websocket({
        "type": "memory_confirmation",
        "content": texte
    })

    # Lue à voix haute par le dialogue, quand Élise est libre.
    if dialogue is not None and dialogue.ecoute_active():
        confirmation_vocale.proposer(
            assistant.id_modification_proposee,
            texte
        )


@app.post("/message")
def recevoir_message(donnees: MessageUtilisateur):
    reponse = assistant.repondre(donnees.message)

    return {
        "reponse": reponse
    }



def worker_reponse(message, file_stream):
    try:
        assistant.repondre(
            message,
            callback_stream=lambda morceau: file_stream.put(morceau),
            callback_confirmation=envoyer_confirmation_memoire
        )

    except Exception as erreur:
        print("[REPONSE] ERREUR :", repr(erreur), flush=True)
        file_stream.put(f"\n\n*Erreur : {erreur}*")

    finally:
        file_stream.put(None)


def lire_stream(file_stream: FileResponse):
    while True:
        morceau = file_stream.get()
        if morceau is None:
            break

        yield morceau

@app.post("/message-stream")
def recevoir_message_stream(donnees: MessageUtilisateur):
    file_stream = Queue()
    thread = Thread(
        target=worker_reponse,
        args=(donnees.message,file_stream,),
        daemon=True
    )

    thread.start()

    return StreamingResponse(
        lire_stream(file_stream),
        media_type="text/plain"
    )


def etat_complet():
    return {
        "etat": etat_visible(
            assistant.etat.obtenir(),
            elise_parle=gestionnaire_tts.est_occupe(),
            jonathan_parle=dialogue is not None and dialogue.jonathan_parle(),
        ),
        "conversation": dialogue is not None and dialogue.conversation_ouverte,
        "ecoute": dialogue is not None and dialogue.ecoute_active(),
        "muet": dialogue is not None and dialogue.muet,
    }


@app.get("/etat")
def obtenir_etat():
    return etat_complet()


@app.get("/calendrier/evenements")
def route_lister_evenements(
    debut: str | None = None,
    fin: str | None = None,
):
    """
    Événements dont le début est dans [debut, fin[ (dates ISO 8601).
    Utilisé par l'interface pour afficher le calendrier.
    """
    try:
        evenements = lister_evenements(
            debut_periode=debut,
            fin_periode=fin,
        )
    except ValueError as erreur:
        raise HTTPException(status_code=400, detail=str(erreur))

    return {
        "evenements": evenements
    }

def envoyer_reponse_websocket(morceau):

    envoyer_evenement_websocket({
        "type": "reponse",
        "contenu": morceau
    })



def envoyer_au_tts(phrase):
    if assistant.debut_reponse is not None:
        delai = time.perf_counter() - assistant.debut_reponse

        print(
            f"[PERF] Première phrase envoyée au TTS : {delai:.3f}s",
            flush=True
        )

    gestionnaire_tts.envoyer(phrase)



def envoyer_evenement_websocket(evenement):
    with verrou_websockets:
        clients = list(websockets_actifs)

    # Une ligne par morceau de réponse noyait le journal : seulement en
    # mode détaillé, et jamais pour les volumes (vingt par seconde). Les
    # erreurs d'envoi restent toujours affichées.
    if config.JOURNAUX_DETAILLES and evenement.get("type") != "volume":
        print(
            "[WS] tentative envoi :",
            evenement.get("type"),
            "| clients connectés :",
            len(clients),
            "| boucle asyncio :",
            boucle_asyncio is not None,
            flush=True
        )

    if not clients or boucle_asyncio is None:
        return

    for client in clients:
        futur = asyncio.run_coroutine_threadsafe(
            client.send_json(evenement),
            boucle_asyncio
        )

        def verifier_envoi(futur, client=client):
            try:
                futur.result()
            except Exception as erreur:
                print("[WS] ERREUR ENVOI :", repr(erreur), flush=True)

                with verrou_websockets:
                    websockets_actifs.discard(client)

        futur.add_done_callback(verifier_envoi)


def notifier_calendrier_modifie(action, id_evenement):
    envoyer_evenement_websocket({
        "type": "calendrier_modifie",
        "action": action,
        "id": id_evenement
    })


abonner_modifications(notifier_calendrier_modifie)

# Dépense du mois et mode secours, après chaque réponse.
assistant.couche.abonner(envoyer_evenement_websocket)


# Conversation à la voix (étape 1.4) : écoute permanente et dialogue.
dialogue = Dialogue(
    assistant,
    gestionnaire_tts,
    envoyer_evenement=envoyer_evenement_websocket,
    envoyer_au_tts=envoyer_au_tts,
    callback_stream=envoyer_reponse_websocket,
    callback_confirmation=envoyer_confirmation_memoire,
    confirmation_vocale=confirmation_vocale,
    decouper=decouper_pour_tts,
)

if stt.obtenir() is not None and config.SECOND_AVIS_REVEIL:
    try:
        stt.obtenir().charger_second_avis()
        dialogue.second_avis = stt.obtenir().transcrire_en_francais
        dialogue.frequence_audio = stt.obtenir().frequence
    except Exception as erreur:
        print("[WEB INIT] Second avis (Canary) indisponible :", repr(erreur), flush=True)


def phrase_entendue(texte, audio):
    dialogue.sur_phrase(texte, audio)
    # Jonathan a fini de parler : l'état montré change même si l'état
    # interne n'a pas bougé (phrase ignorée, commande).
    envoyer_etat()


if stt.obtenir() is not None:
    dialogue.ecoute = EcoutePermanente(
        stt.obtenir(),
        sur_debut=dialogue.sur_debut_parole,
        sur_parole_soutenue=dialogue.sur_parole_soutenue,
        sur_texte_partiel=dialogue.sur_texte_partiel,
        sur_phrase=phrase_entendue,
        # La voix d'Élise captée par le micro est retirée avant l'écoute.
        echo=creer_suppresseur(stt.obtenir().frequence, gestionnaire_tts.lecteur),
    )

    if config.ECOUTE_AU_DEMARRAGE:
        dialogue.reprendre_ecoute()

else:
    print("[WEB INIT] Pas d'écoute : la reconnaissance vocale n'a pas démarré.", flush=True)


# États envoyés à l'interface à chaque changement (D126).
def envoyer_etat():
    envoyer_evenement_websocket({"type": "etat", **etat_complet()})


assistant.etat.abonner(envoyer_etat)
dialogue.sur_changement = envoyer_etat


# Volume de la voix en cours, pour le logo animé.
voix_mesurees = {}

if gestionnaire_tts.lecteur is not None:
    voix_mesurees["SPEAKING"] = gestionnaire_tts.lecteur.niveau

if dialogue.ecoute is not None:
    voix_mesurees["LISTENING"] = dialogue.ecoute.niveau

DiffuseurVolume(
    etat=lambda: etat_complet()["etat"],
    voix=voix_mesurees,
    envoyer=envoyer_evenement_websocket,
).demarrer()


# Première réponse plus rapide (étape 1.5) : cache du prompt et mémoire
# préparés en arrière-plan, sans retarder l'ouverture de l'interface.
def prechauffer():
    if config.PRECHAUFFER_CACHE:
        assistant.couche.prechauffer()

    if config.PRECHARGER_MEMOIRE:
        try:
            debut = time.perf_counter()
            from core.memoire import generer_embedding

            generer_embedding("Préchauffage de la mémoire.")
            print(f"[MEMOIRE] bge-m3 préchargé en {time.perf_counter() - debut:.1f} s.", flush=True)
        except Exception as erreur:
            print("[MEMOIRE] Préchargement impossible :", repr(erreur), flush=True)


Thread(target=prechauffer, daemon=True).start()

if config.GARDER_CACHE_CHAUD:
    Thread(target=assistant.couche.garder_chaud, daemon=True).start()


@app.get("/budget")
def route_budget():
    return assistant.couche.etat_budget()


@app.get("/")
def afficher_interface():
    response = FileResponse(config.DOSSIER_STATIC / "index.html")
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    return response

@app.get("/vocal")
def etat_vocal():
    return {
        "vocal_actif": dialogue.ecoute_active()
    }

@app.post("/vocal/activer")
def active_vocal():
    """Bouton « Reprendre l'écoute »."""
    dialogue.reprendre_ecoute()

    return {
        "vocal_actif": dialogue.ecoute_active()
    }

@app.post("/vocal/desactiver")
def desactive_vocal():
    """Bouton « Mettre l'écoute en pause » : micro fermé, Élise se tait."""
    dialogue.pause_ecoute()

    return {
        "vocal_actif": False
    }

@app.post("/voix/muet/activer")
def activer_muet():
    """Bouton « Mode muet » : Élise se tait, écoute et répond à l'écran."""
    dialogue.activer_muet()

    return {"muet": True}

@app.post("/voix/muet/desactiver")
def desactiver_muet():
    dialogue.desactiver_muet()

    return {"muet": False}

@app.post("/voix/couper")
def couper_voix():
    """Bouton « Couper » et touche Échap : Élise se tait tout de suite."""
    gestionnaire_tts.interrompre()

    return {
        "coupe": True
    }

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    global boucle_asyncio

    await websocket.accept()

    boucle_asyncio = asyncio.get_running_loop()

    with verrou_websockets:
        websockets_actifs.add(websocket)
        nombre_clients = len(websockets_actifs)

    print(
        "WebSocket connecté :",
        id(websocket),
        "| clients :",
        nombre_clients
    )

    try:
        while True:
            await websocket.receive_text()

    except WebSocketDisconnect:
        print("WebSocket déconnecté :", id(websocket))

    finally:
        with verrou_websockets:
            websockets_actifs.discard(websocket)

@app.get("/health")
def health():
    return {"status": "ok"}
