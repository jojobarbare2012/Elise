from threading import Lock


class EtatElise:
    """État affiché par l'interface. Modifié par plusieurs fils : protégé."""

    ETATS_AUTORISES = ("IDLE", "THINKING", "SPEAKING", "LISTENING")

    def __init__(self):
        self._verrou = Lock()
        self.etat = "IDLE"

    def changer(self, nouveau_etat):
        if nouveau_etat not in self.ETATS_AUTORISES:
            return False

        with self._verrou:
            self.etat = nouveau_etat

        return True

    def obtenir(self):
        with self._verrou:
            return self.etat
