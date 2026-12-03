"""
Préparation du texte pour la voix (D131) : ce qui est lu de travers par la
synthèse est écrit en toutes lettres avant (nombres, heures, dates, unités,
symboles). Le premier test de Pocket TTS a montré qu'une phrase de l'agenda
avec des chiffres était incompréhensible.

Appelé avant le nettoyage de la V0 (services/tts.py, nettoyer_texte), qui
ajoute des espaces après la ponctuation et casserait « 0,15 » ou « 14:30 ».
"""

import re
from datetime import date

# ---------------------------------------------------------------------------
# Nombres
# ---------------------------------------------------------------------------

UNITES = [
    "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix",
    "onze", "douze", "treize", "quatorze", "quinze", "seize",
]
DIZAINES = {2: "vingt", 3: "trente", 4: "quarante", 5: "cinquante", 6: "soixante"}


def _moins_de_cent(n):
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
        return "soixante-et-onze" if n == 71 else "soixante-" + _moins_de_cent(n - 60)
    if n == 80:
        return "quatre-vingts"
    return "quatre-vingt-" + _moins_de_cent(n - 80)


def _moins_de_mille(n):
    centaines, reste = divmod(n, 100)
    if centaines == 0:
        return _moins_de_cent(reste)
    debut = "cent" if centaines == 1 else UNITES[centaines] + "-cent"
    if reste == 0:
        return debut + ("s" if centaines > 1 else "")
    return debut + "-" + _moins_de_cent(reste)


def nombre_en_lettres(n):
    """Entier en toutes lettres (orthographe de 1990, avec des traits d'union)."""
    if n < 0:
        return "moins " + nombre_en_lettres(-n)

    if n >= 1_000_000_000_000:
        return str(n)

    morceaux = []

    for valeur, singulier, pluriel in (
            (1_000_000_000, "un-milliard", "milliards"),
            (1_000_000, "un-million", "millions"),
    ):
        quantite, n = divmod(n, valeur)
        if quantite == 1:
            morceaux.append(singulier)
        elif quantite > 1:
            morceaux.append(_moins_de_mille(quantite).removesuffix("s") + "-" + pluriel)

    milliers, reste = divmod(n, 1000)
    if milliers == 1:
        morceaux.append("mille")
    elif milliers > 1:
        morceaux.append(_moins_de_mille(milliers).removesuffix("s") + "-mille")

    if reste or not morceaux:
        # « quatre-vingts » et « deux-cents » perdent leur s devant un autre nombre,
        # mais pas en fin de nombre.
        morceaux.append(_moins_de_mille(reste))

    texte = "-".join(morceaux)
    return texte


def _feminin(texte):
    """« vingt-et-un » -> « vingt-et-une » (devant un nom féminin)."""
    if texte == "un" or texte.endswith("-un"):
        return texte + "e"
    return texte


def _decimales_en_lettres(chiffres):
    """« 05 » -> « zéro cinq », « 15 » -> « quinze »."""
    zeros = len(chiffres) - len(chiffres.lstrip("0"))
    reste = chiffres[zeros:]
    mots = ["zéro"] * zeros
    if reste:
        mots.append(nombre_en_lettres(int(reste)))
    return " ".join(mots)


def nombre_texte_en_lettres(texte, feminin=False):
    """« 0,15 », « 1.5 », « 10 000 », « -3 » -> en lettres."""
    texte = texte.replace(" ", "").replace(" ", "").replace(" ", "")
    negatif = texte.startswith(("-", "−"))
    texte = texte.lstrip("-−")

    entier, _, decimales = texte.replace(".", ",").partition(",")
    lettres = nombre_en_lettres(int(entier or "0"))

    if feminin and not decimales:
        lettres = _feminin(lettres)

    if decimales:
        lettres += " virgule " + _decimales_en_lettres(decimales)

    return ("moins " if negatif else "") + lettres


def _valeur(texte):
    texte = texte.replace(" ", "").replace(" ", "").replace(" ", "")
    return float(texte.lstrip("-−").replace(",", "."))


def ordinal_en_lettres(n, feminin=False):
    if n == 1:
        return "première" if feminin else "premier"

    lettres = nombre_en_lettres(n)

    if lettres.endswith("cinq"):
        return lettres + "uième"
    if lettres.endswith("neuf"):
        return lettres[:-1] + "vième"
    if lettres.endswith(("cents", "vingts")):
        lettres = lettres[:-1]
    if lettres.endswith("e"):
        lettres = lettres[:-1]

    return lettres + "ième"


# ---------------------------------------------------------------------------
# Expressions régulières communes
# ---------------------------------------------------------------------------

# Nombre : séparateurs de milliers (espace, espace insécable), décimales.
NOMBRE = r"\d{1,3}(?:[   ]\d{3})+(?:[,.]\d+)?|\d+(?:[,.]\d+)?"
# Pas collé à une lettre ou un chiffre avant (évite « A4 », « 3.12.1 » mal lus).
AVANT = r"(?<![\w.,])"
APRES = r"(?![\w])"

MOIS = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
]
JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]


# ---------------------------------------------------------------------------
# Heures et dates
# ---------------------------------------------------------------------------

def heure_en_lettres(heures, minutes=0):
    if heures == 0 and minutes == 0:
        return "minuit"
    if heures == 12 and minutes == 0:
        return "midi"

    texte = _feminin(nombre_en_lettres(heures)) + (" heure" if heures <= 1 else " heures")

    if minutes:
        texte += " " + _feminin(nombre_en_lettres(minutes))

    return texte


def date_en_lettres(jour, mois, annee, aujourd_hui):
    """« mardi 8 décembre », avec l'année seulement si ce n'est pas l'année en cours."""
    try:
        quand = date(annee, mois, jour)
    except ValueError:
        return None

    texte = (
        f"{JOURS[quand.weekday()]} "
        f"{'premier' if jour == 1 else nombre_en_lettres(jour)} {MOIS[mois - 1]}"
    )

    if annee != aujourd_hui.year:
        texte += " " + nombre_en_lettres(annee)

    return texte


def _remplacer_dates(texte, aujourd_hui):
    def iso(correspondance):
        annee, mois, jour = (int(correspondance.group(i)) for i in (1, 2, 3))
        lettres = date_en_lettres(jour, mois, annee, aujourd_hui)

        if lettres is None:
            return correspondance.group(0)

        if correspondance.group(4) is not None:
            heures, minutes = int(correspondance.group(4)), int(correspondance.group(5))
            if heures < 24 and minutes < 60:
                lettres += " à " + heure_en_lettres(heures, minutes)

        return lettres

    texte = re.sub(
        AVANT + r"(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?" + APRES,
        iso,
        texte,
    )

    def francaise(correspondance):
        jour, mois, annee = (int(correspondance.group(i)) for i in (1, 2, 3))
        lettres = date_en_lettres(jour, mois, annee, aujourd_hui)
        return lettres if lettres is not None else correspondance.group(0)

    return re.sub(AVANT + r"(\d{1,2})/(\d{1,2})/(\d{4})" + APRES, francaise, texte)


def _remplacer_heures(texte):
    def heure(correspondance):
        heures = int(correspondance.group(1))
        minutes = int(correspondance.group(2) or 0)

        if heures > 24 or minutes > 59:
            return correspondance.group(0)

        return heure_en_lettres(heures, minutes)

    # « 14 h », « 14h30 », « 14 h 05 »
    texte = re.sub(AVANT + r"(\d{1,2}) ?h ?(\d{2})?" + APRES, heure, texte)
    # « 14:30 »
    return re.sub(AVANT + r"(\d{1,2}):(\d{2})" + APRES, heure, texte)


# ---------------------------------------------------------------------------
# Unités : symbole -> (singulier, pluriel, féminin)
# ---------------------------------------------------------------------------

UNITES_MESURE = {
    # Masse
    "kg": ("kilogramme", "kilogrammes", False),
    "mg": ("milligramme", "milligrammes", False),
    "µg": ("microgramme", "microgrammes", False),
    "μg": ("microgramme", "microgrammes", False),
    "ug": ("microgramme", "microgrammes", False),
    "g": ("gramme", "grammes", False),
    # Volume
    "mL": ("millilitre", "millilitres", False),
    "ml": ("millilitre", "millilitres", False),
    "cL": ("centilitre", "centilitres", False),
    "cl": ("centilitre", "centilitres", False),
    "dL": ("décilitre", "décilitres", False),
    "L": ("litre", "litres", False),
    "l": ("litre", "litres", False),
    # Longueur
    "km": ("kilomètre", "kilomètres", False),
    "cm": ("centimètre", "centimètres", False),
    "mm": ("millimètre", "millimètres", False),
    "µm": ("micromètre", "micromètres", False),
    "nm": ("nanomètre", "nanomètres", False),
    "m": ("mètre", "mètres", False),
    # Temps
    "ms": ("milliseconde", "millisecondes", True),
    "min": ("minute", "minutes", True),
    "s": ("seconde", "secondes", True),
    "j": ("jour", "jours", False),
    # Électricité
    "kV": ("kilovolt", "kilovolts", False),
    "mV": ("millivolt", "millivolts", False),
    "V": ("volt", "volts", False),
    "mA": ("milliampère", "milliampères", False),
    "A": ("ampère", "ampères", False),
    "kWh": ("kilowattheure", "kilowattheures", False),
    "Wh": ("wattheure", "wattheures", False),
    "kW": ("kilowatt", "kilowatts", False),
    "W": ("watt", "watts", False),
    "kΩ": ("kilohm", "kilohms", False),
    "MΩ": ("mégohm", "mégohms", False),
    "Ω": ("ohm", "ohms", False),
    "GHz": ("gigahertz", "gigahertz", False),
    "MHz": ("mégahertz", "mégahertz", False),
    "kHz": ("kilohertz", "kilohertz", False),
    "Hz": ("hertz", "hertz", False),
    "µF": ("microfarad", "microfarads", False),
    "nF": ("nanofarad", "nanofarads", False),
    # Énergie, force, pression
    "kcal": ("kilocalorie", "kilocalories", True),
    "cal": ("calorie", "calories", True),
    "kJ": ("kilojoule", "kilojoules", False),
    "J": ("joule", "joules", False),
    "N": ("newton", "newtons", False),
    "kPa": ("kilopascal", "kilopascals", False),
    "Pa": ("pascal", "pascals", False),
    "bar": ("bar", "bars", False),
    # Divers
    "dB(A)": ("décibel A", "décibels A", False),
    "dB(C)": ("décibel C", "décibels C", False),
    "dB": ("décibel", "décibels", False),
    "°C": ("degré Celsius", "degrés Celsius", False),
    "°": ("degré", "degrés", False),
    "mol": ("mole", "moles", True),
    "mmol": ("millimole", "millimoles", True),
    "UI": ("unité internationale", "unités internationales", True),
    "Go": ("gigaoctet", "gigaoctets", False),
    "Mo": ("mégaoctet", "mégaoctets", False),
    "ko": ("kilooctet", "kilooctets", False),
    "€": ("euro", "euros", False),
    "$": ("dollar", "dollars", False),
    "%": ("pour cent", "pour cent", False),
}

# Après « / » : « par jour », « par seconde »...
DIVISEURS = {
    "j": "jour",
    "jour": "jour",
    "h": "heure",
    "s": "seconde",
    "min": "minute",
    "m": "mètre",
    "km": "kilomètre",
    "kg": "kilogramme",
    "g": "gramme",
    "L": "litre",
    "l": "litre",
    "mL": "millilitre",
    "m²": "mètre carré",
    "m³": "mètre cube",
}

# Les plus longs d'abord : « mmol » avant « m », « dB(A) » avant « dB ».
_SYMBOLES = sorted(UNITES_MESURE, key=len, reverse=True)
_UNITE = "|".join(re.escape(symbole) for symbole in _SYMBOLES)
_DIVISEUR = "|".join(re.escape(symbole) for symbole in sorted(DIVISEURS, key=len, reverse=True))


def _remplacer_mesures(texte):
    motif = (
        AVANT + r"(" + NOMBRE + r")\s?(" + _UNITE + r")"
        + r"(?:/(" + _DIVISEUR + r"))?"
        # Après l'unité : rien de collé, sauf « ² » et « ³ ».
        + r"(?![\w(])"
    )

    def mesure(correspondance):
        nombre, symbole, diviseur = correspondance.groups()
        singulier, pluriel, feminin = UNITES_MESURE[symbole]

        texte_unite = pluriel if _valeur(nombre) >= 2 else singulier
        lettres = nombre_texte_en_lettres(nombre, feminin=feminin)
        resultat = f"{lettres} {texte_unite}"

        if diviseur:
            resultat += " par " + DIVISEURS[diviseur]

        return resultat

    return re.sub(motif, mesure, texte)


# ---------------------------------------------------------------------------
# Symboles et fractions
# ---------------------------------------------------------------------------

FRACTIONS = {
    "½": "un demi", "⅓": "un tiers", "¼": "un quart", "¾": "trois quarts",
    "1/2": "un demi", "1/3": "un tiers", "2/3": "deux tiers",
    "1/4": "un quart", "3/4": "trois quarts",
}

SYMBOLES = [
    ("≈", " environ "),
    ("≤", " inférieur ou égal à "),
    ("≥", " supérieur ou égal à "),
    ("±", " plus ou moins "),
    ("×", " fois "),
    ("÷", " divisé par "),
    ("√", " racine de "),
    ("→", " donne "),
    ("²", " au carré"),
    ("³", " au cube"),
    ("·", " fois "),
]


def _remplacer_symboles(texte):
    for fraction in ("½", "⅓", "¼", "¾"):
        texte = texte.replace(fraction, " " + FRACTIONS[fraction] + " ")

    texte = re.sub(
        AVANT + r"([1-3])/([2-4])" + r"(?![\d/])",
        lambda c: FRACTIONS.get(c.group(0), c.group(0)),
        texte,
    )

    for symbole, remplacement in SYMBOLES:
        texte = texte.replace(symbole, remplacement)

    # « = », « < », « > » entre deux espaces ou entre des nombres
    texte = re.sub(r"\s?=\s?", " égale ", texte)
    texte = re.sub(r"(?<=[\d\s])<(?=[\s\d])", " inférieur à ", texte)
    texte = re.sub(r"(?<=[\d\s])>(?=[\s\d])", " supérieur à ", texte)
    # « a/b » entre deux nombres : « a sur b »
    texte = re.sub(r"(?<=\d)\s?/\s?(?=\d)", " sur ", texte)

    return texte


def _remplacer_signes(texte):
    """« ~20 » -> « environ 20 », « -3 » -> « moins 3 » (avant les unités)."""
    texte = re.sub(r"~\s?(?=\d)", "environ ", texte)
    return re.sub(r"(?:(?<=^)|(?<=[\s(]))[-−](?=\d)", "moins ", texte)


# Noms féminins courants après un nombre : « vingt-et-une minutes ».
NOMS_FEMININS = (
    "minute", "seconde", "heure", "fois", "semaine", "année", "personne",
    "page", "tâche", "étape", "question", "calorie", "fiche", "carte", "séance",
)


def _remplacer_ordinaux(texte):
    def ordinal(correspondance):
        n = int(correspondance.group(1))
        suffixe = correspondance.group(2)
        return ordinal_en_lettres(n, feminin=suffixe in ("re", "ère"))

    return re.sub(AVANT + r"(\d+)(er|re|ère|e|ème|ᵉ)" + APRES, ordinal, texte)


def _remplacer_nombres(texte):
    feminins = "|".join(NOMS_FEMININS)

    texte = re.sub(
        AVANT + "(" + NOMBRE + r")(?=\s(?:" + feminins + r"))",
        lambda c: nombre_texte_en_lettres(c.group(1), feminin=True),
        texte,
    )

    return re.sub(
        AVANT + "(" + NOMBRE + ")" + r"(?![\d])",
        lambda c: nombre_texte_en_lettres(c.group(1)),
        texte,
    )


# ---------------------------------------------------------------------------
# Point d'entrée
# ---------------------------------------------------------------------------

def normaliser_pour_la_voix(texte, aujourd_hui=None):
    """Texte prêt à être lu : nombres, heures, dates, unités et symboles en lettres."""
    aujourd_hui = aujourd_hui or date.today()

    texte = _remplacer_dates(texte, aujourd_hui)
    texte = _remplacer_signes(texte)
    texte = _remplacer_heures(texte)
    texte = _remplacer_mesures(texte)
    texte = _remplacer_ordinaux(texte)
    texte = _remplacer_symboles(texte)
    texte = _remplacer_nombres(texte)

    return re.sub(r"[ \t]{2,}", " ", texte).strip()
