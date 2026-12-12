# Installation du générateur d'images sur Windows 11.
#
# Lancement, depuis le dossier generateur_images :
#   powershell -ExecutionPolicy Bypass -File installer.ps1
#
# Prérequis : Python 3.12 (lanceur « py »), pilote NVIDIA à jour.
# Le script peut être relancé sans risque.

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Etape($texte) {
    Write-Host ""
    Write-Host "[INSTALL] $texte" -ForegroundColor Cyan
}

function Executer($description) {
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[INSTALL] Échec : $description (code $LASTEXITCODE)" -ForegroundColor Red
        exit 1
    }
}

Etape "Vérification de Python 3.12"
& py -3.12 --version
Executer "Python 3.12 introuvable (py -3.12) : l'installer depuis python.org"

Etape "Environnement Python .venv (propre au générateur)"
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    & py -3.12 -m venv .venv
    Executer "création de .venv"
}
$Python = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

& $Python -m pip install --upgrade pip
Executer "mise à jour de pip"

Etape "PyTorch (CUDA 12.8, même version qu'Élise)"
& $Python -m pip install "torch==2.11.0" --index-url https://download.pytorch.org/whl/cu128
Executer "installation de torch"

Etape "Dépendances (requirements.txt)"
& $Python -m pip install -r requirements.txt
Executer "installation de requirements.txt"
# Le paquet « kernels » est incompatible avec transformers 5.5.4 : retiré s'il est là.
& $Python -c "import importlib.util, subprocess, sys; importlib.util.find_spec('kernels') and subprocess.call([sys.executable, '-m', 'pip', 'uninstall', '-y', 'kernels'])"

Etape "Vérification de la carte graphique"
& $Python -c "import torch; print('[INSTALL] CUDA :', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else '')"
Executer "import de torch"

Etape "Configurations SD 1.5 / SDXL (quelques Mo, une seule fois)"
& $Python telecharger.py preparer
Executer "téléchargement des configurations"

Write-Host ""
Write-Host "[INSTALL] Terminé." -ForegroundColor Green
Write-Host "[INSTALL] 1. Dépose un modèle .safetensors dans le dossier modeles\ (voir : .venv\Scripts\python telecharger.py suggestions)" -ForegroundColor Green
Write-Host "[INSTALL] 2. Lance lancer.bat" -ForegroundColor Green
