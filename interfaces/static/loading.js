/* Écran de démarrage (page de Tauri) : suit le lanceur, puis ouvre Élise. */

const noms = {
    ollama: "Ollama",
    web: "Serveur Élise"
};

const textesStatut = {
    WAITING: "en attente",
    STARTING: "démarrage",
    READY: "prêt",
    ERROR: "erreur, voir le dossier logs"
};

window.__TAURI__.event.listen("setup-status", (evenement) => {

    const [service, statut] = evenement.payload.split(" ");

    const ligne = document.getElementById(service);

    if (!ligne) {
        return;
    }

    ligne.classList.remove(
        "waiting",
        "loading",
        "ready",
        "error"
    );

    ligne.classList.add(statut.toLowerCase());

    ligne.textContent = `${noms[service]} : ${textesStatut[statut] || statut}`;

    if (service === "web" && statut === "READY") {
        // Doit correspondre à HOTE_WEB et PORT_WEB de config.py.
        setTimeout(() => {
            window.location.href = "http://127.0.0.1:8000/";
        }, 800);
    }
});
