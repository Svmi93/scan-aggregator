# Installer Scan Aggregator sur Android (Termux + Turso)

Cette méthode fait tourner le serveur **directement sur ton téléphone Android** (~50 Mo de RAM) en partageant **la même base Turso** que ton PC :
* **Les 5 sources fonctionnent toutes (`HTTP 200`)** : Aniverse, Anime-Sama, MangasKaï, SushiScan et MangaDex (VF).
* **Marche partout** : 4G / 5G, Wi-Fi de l’école, **même PC éteint**.
* **Synchro temps réel PC ↔ Téléphone** via Turso.

---

## Étape 1 — Installer Termux (1 fois)
1. Télécharge **Termux** depuis **F-Droid** (important : ne prends pas la vieille version du Play Store) :
   **https://f-droid.org/packages/com.termux/**
2. Ouvre Termux et installe Git + Node.js :
   ```bash
   pkg update -y && pkg upgrade -y
   pkg install -y git nodejs-lts
   ```

---

## Étape 2 — Récupérer ton projet depuis GitHub
1. Clone ton dépôt (remplace `TON_PSEUDO` et `scan-aggregator` par ton dépôt) :
   ```bash
   git clone https://github.com/TON_PSEUDO/scan-aggregator.git
   cd scan-aggregator
   ```
   *(Si ton dépôt est privé, GitHub te demandera ton pseudo + un Personal Access Token comme mot de passe.)*
2. Installe les 4 dépendances 100 % JavaScript du serveur (prend ~3 secondes, zéro compilation native) :
   ```bash
   npm run android:setup
   ```

---

## Étape 3 — Connecter la base Turso (synchro PC ↔ Android)
Crée le fichier `.env` dans Termux avec tes 2 identifiants Turso (les mêmes que sur Render) :
```bash
cat << 'EOF' > .env
TURSO_DATABASE_URL=libsql://TON-URL-TURSO.turso.io
TURSO_AUTH_TOKEN=TON-TOKEN-TURSO
EOF
```

*(Fais pareil sur ton PC en créant un fichier `.env` à la racine du projet avec ces 2 mêmes lignes : ton PC et ton Android liront exactement la même base !)*

---

## Étape 4 — Lancer et lire sur ton téléphone !
1. Dans Termux, lance :
   ```bash
   npm start
   ```
2. Ouvre **Chrome** sur ton téléphone et va sur :
   **`http://127.0.0.1:3001`**
3. Dans Chrome, clique sur **⋮ → « Ajouter à l’écran d’accueil »** pour l’avoir en mode appli plein écran !

### Astuce : lancer en 1 mot les fois suivantes
Crée un raccourci `scans` dans Termux (1 seule fois) :
```bash
echo 'alias scans="cd ~/scan-aggregator && npm start"' >> ~/.bashrc
source ~/.bashrc
```
Ensuite, il te suffira d’ouvrir Termux et de taper **`scans`** !

### Mettre à jour plus tard
Si tu fais des modifications sur ton PC et que tu `git push`, sur Android il suffit de taper :
```bash
cd ~/scan-aggregator && git pull && npm run android:setup
```
