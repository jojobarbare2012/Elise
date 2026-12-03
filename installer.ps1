# Installation d'Élise sur Windows 11, depuis un dossier neuf.
#
# Lancement, depuis la racine du projet :
#   powershell -ExecutionPolicy Bypass -File installer.ps1
#
# Prérequis (voir docs/installation.md) : Python 3.12 (lanceur « py »),
# Node.js, Rust, Ollama. Le script peut être relancé sans risque : il ne
# refait que ce qui manque, et ne touche jamais au dossier data/.

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# Mémoire (qwen3:4b, bge-m3) et secours (ministral-3:8b).
$ModelesOllama = @("ministral-3:8b", "qwen3:4b", "bge-m3")

function Etape($texte) {
    Write-Host ""
    Write-Host "[INSTALL] $texte" -ForegroundColor Cyan
}

function Verifier($commande, $message) {
    if (-not (Get-Command $commande -ErrorAction SilentlyContinue)) {
        Write-Host "[INSTALL] $message" -ForegroundColor Red
        exit 1
    }
}

function Executer($description) {
    # Les programmes externes ne déclenchent pas $ErrorActionPreference :
    # on vérifie leur code de sortie.
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[INSTALL] Échec : $description (code $LASTEXITCODE)" -ForegroundColor Red
        exit 1
    }
}

Etape "Vérification des prérequis"
Verifier "py" "Lanceur Python « py » introuvable : installer Python 3.12 depuis python.org."
& py -3.12 --version
Executer "Python 3.12 introuvable (py -3.12)"
Verifier "npm" "npm introuvable : installer Node.js."
Verifier "cargo" "cargo introuvable : installer Rust (rustup), nécessaire à Tauri."
Verifier "ollama" "ollama introuvable : installer Ollama."

Etape "Environnement Python .venv"
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    & py -3.12 -m venv .venv
    Executer "création de .venv"
}
$Python = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

& $Python -m pip install --upgrade pip
Executer "mise à jour de pip"

Etape "PyTorch (CUDA 12.8)"
& $Python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
Executer "installation de torch"

Etape "Dépendances Python (requirements.txt)"
& $Python -m pip install -r requirements.txt
Executer "installation de requirements.txt"

Etape "Dépendances de l'interface (npm)"
& npm install
Executer "npm install"

Etape "Modèles Ollama"
& ollama list | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Host "[INSTALL] Ollama ne répond pas : lance l'application Ollama, puis relance ce script." -ForegroundColor Red
    exit 1
}
foreach ($modele in $ModelesOllama) {
    & ollama pull $modele
    Executer "ollama pull $modele"
}

Etape "Vérification des imports"
& $Python -c "import config, core.elise, core.memoire, services.modele, services.stt, services.tts, modules.taches, modules.calendrier; print('[INSTALL] Imports OK')"
Executer "import des modules d'Élise"

if (-not (Test-Path ".env") -and -not $env:ANTHROPIC_API_KEY) {
    Write-Host ""
    Write-Host "[INSTALL] Aucune clé API : crée le fichier .env (voir docs/installation.md)." -ForegroundColor Yellow
    Write-Host "[INSTALL] Sans clé, Élise répond avec le modèle local de secours." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "[INSTALL] Terminé. Lancement : npx tauri dev" -ForegroundColor Green
