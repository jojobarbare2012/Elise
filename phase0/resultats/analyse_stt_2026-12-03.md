# Analyse du test de reconnaissance vocale — 2026-12-03

Rapport : `rapport_stt_2026-12-03_0427.md` (10 phrases enregistrées par Jonathan, micro habituel).

## Résultats

| Moteur | Erreur brute | Erreur sans « s'il te plaît » | … et sans la phrase 6 | Calcul après la phrase | VRAM |
|---|---|---|---|---|---|
| **Parakeet TDT 0.6B v3** (processeur) | 20,5 % | **13,1 %** | **7,2 %** | 0,30 s (max 0,41 s) | **aucune** |
| Whisper large-v3-turbo (carte graphique) | 22,0 % | 18,0 % | 12,6 % | **0,19 s** | 2,3 Go |
| Whisper medium (V0) | 31,1 % | 23,7 % | 18,9 % | 0,28 s | 1,1 Go |
| Kyutai STT 1B | 87,7 % | — | — | 2,34 s | 2,5 Go |

Correction appliquée : sur les phrases 4 et 9, Parakeet et les deux Whisper écrivent tous « s'il te plaît », que Jonathan a très probablement ajouté en parlant. Ces mots ne sont pas des erreurs des moteurs.

## Constats

1. **Parakeet est le plus précis** : sans faute sur le rendez-vous, le ressort, la biochimie (« glycolyse », « Krebs »), le MOSFET et le filament PLA. Il écrit les nombres en toutes lettres.
2. **Whisper turbo est le plus rapide** (0,19 s) et reconnaît mieux « VS Code » et « ohms », grâce aux mots-clés qu'on lui donne. Il occupe 2,3 Go de VRAM.
3. **Whisper medium (la V0) est le moins bon** des trois qui fonctionnent : la V0 perdait déjà de la précision à cet endroit.
4. **Kyutai a échoué** : il répond en anglais incompréhensible et met 2,3 s. C'est très probablement un problème de mise en œuvre sous Windows avec `transformers` (le modèle est conçu pour son propre serveur, en flux) plutôt que du modèle lui-même. Test non concluant, pas une élimination définitive.
5. **« Élise, mode muet » est raté par tous** (« menu », « bonne nuit », « Manuil »). Une commande courte et sans contexte est le cas le plus difficile. La même chose arrive à « ohms » (entendu « hommes ») et « en série » (« sans série »).

## Recommandation

- **Moteur : Parakeet TDT 0.6B v3 sur le processeur.** Le plus précis, et il laisse toute la carte graphique libre (D128, D129). Le délai de 0,3 s après la phrase tient dans le budget de latence de la phase 1. À surveiller : il partagera le processeur avec la voix (Pocket TTS), à mesurer en phase 1.
- **Alternative : Whisper turbo sur la carte graphique**, si le processeur sature.
- **Couche de correction après la transcription** (phase 1) :
  - **commandes courtes** (« mode muet », « stop », « Élise ») reconnues par ressemblance, pas mot pour mot ;
  - **vocabulaire de Jonathan** (« VS Code », « ohms », « lance-toile », « Élise ») corrigé par une liste ;
  - le **modèle de langage** comprend déjà le sens malgré une faute de transcription : une erreur sur un mot n'est pas une erreur de compréhension.
