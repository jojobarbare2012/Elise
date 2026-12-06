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
& $Python -m pip install "torch==2.11.0" --index-url https://download.pytorch.org/whl/cu128
Executer "installation de torch"

Etape "Dépendances Python (requirements.txt, versions de constraints.txt)"
& $Python -m pip install -r requirements.txt -c constraints.txt
Executer "installation de requirements.txt"

Etape "Modèles de l'écoute (Parakeet, Canary : environ 1,6 Go, une seule fois)"
& $Python -c "import onnx_asr; import config; onnx_asr.load_model(config.MODELE_STT); onnx_asr.load_model(config.MODELE_STT_FRANCAIS, quantization='int8'); print('[INSTALL] Modèles de l''écoute prêts')"
Executer "téléchargement des modèles de l'écoute"

Etape "Connexion Hugging Face (voix clonée de Pocket TTS)"
& $Python -c "import sys; from huggingface_hub import get_token; sys.exit(0 if get_token() else 1)"
if ($LASTEXITCODE -ne 0) {
    Write-Host "[INSTALL] Pas de connexion Hugging Face : la voix clonée ne pourra pas être créée." -ForegroundColor Yellow
    Write-Host "[INSTALL] Lance .venv\Scripts\hf auth login (voir docs/installation.md)." -ForegroundColor Yellow
}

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
& $Python -c "import config, core.elise, core.memoire, services.modele, services.stt, services.tts, services.voix.pocket, services.echo, pocket_tts, onnx_asr, livekit.rtc, modules.taches, modules.calendrier; print('[INSTALL] Imports OK')"
Executer "import des modules d'Élise"

if (-not (Test-Path ".env") -and -not $env:ANTHROPIC_API_KEY) {
    Write-Host ""
    Write-Host "[INSTALL] Aucune clé API : crée le fichier .env (voir docs/installation.md)." -ForegroundColor Yellow
    Write-Host "[INSTALL] Sans clé, Élise répond avec le modèle local de secours." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "[INSTALL] Terminé. Lancement : npx tauri dev" -ForegroundColor Green
