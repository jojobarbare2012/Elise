from threading import Lock


def etat_visible(etat, elise_parle, jonathan_parle):
    """
    L'état à montrer (logo, D126). L'état interne repasse à IDLE dès que le
    modèle a fini d'écrire, alors qu'Élise parle encore ; et il y reste quand
    Jonathan l'interrompt, alors qu'il est en train de parler.
    """
    if etat != "IDLE":
        return etat

    if elise_parle:
        return "SPEAKING"

    if jonathan_parle:
        return "LISTENING"

    return etat


class EtatElise:
    """
    État affiché par l'interface (et, plus tard, l'animation du logo, D126).
    Modifié par plusieurs fils : protégé. Les abonnés sont prévenus de chaque
    changement.
    """

    ETATS_AUTORISES = ("IDLE", "THINKING", "SPEAKING", "LISTENING")

    def __init__(self):
        self._verrou = Lock()
        self.etat = "IDLE"
        self._abonnes = []

    def abonner(self, callback):
        self._abonnes.append(callback)

    def changer(self, nouveau_etat):
        if nouveau_etat not in self.ETATS_AUTORISES:
            return False

        with self._verrou:
            change = self.etat != nouveau_etat
            self.etat = nouveau_etat

        if change:
            for callback in list(self._abonnes):
                try:
                    callback()
                except Exception as erreur:
                    print("[ETAT] Erreur d'un abonné :", repr(erreur), flush=True)

        return True

    def obtenir(self):
        with self._verrou:
            return self.etat
