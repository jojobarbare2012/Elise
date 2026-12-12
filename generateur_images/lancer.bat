@echo off
rem Lance le générateur d'images (hors ligne, verrou réseau actif).
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Environnement absent : lance d'abord installer.ps1
    pause
    exit /b 1
)
".venv\Scripts\python.exe" serveur.py
pause
