# Déployer Scan Aggregator 24h/24 gratuitement (PC éteint + Wi-Fi école)

Ce guide te permet d'héberger ton lecteur **gratuitement (0 €/mois)** en HTTPS sur **Render** avec une base SQLite persistante sur **Turso**, protégé par ton **mot de passe personnel**.

---

## Étape 1 — Créer ta base de données gratuite sur Turso (2 min)
1. Va sur **https://turso.tech** et connecte-toi avec GitHub (plan gratuit : 5 Go, largement suffisant pour des milliers de mangas).
2. Crée une base nommée par exemple `scan-aggregator` (région Europe, ex. `aws-eu-west-1` ou `fra`).
3. Dans le tableau de bord de ta base, récupère deux valeurs :
   * **`TURSO_DATABASE_URL`** : ressemble à `libsql://scan-aggregator-tonpseudo.turso.io`
   * **`TURSO_AUTH_TOKEN`** : clique sur **Create Token** (lecture/écriture, sans expiration) et copie le token.

---

## Étape 2 — Mettre le projet sur un dépôt GitHub privé (1 min)
1. Crée un dépôt **Privé** sur **https://github.com/new** (ex. `scan-aggregator`).
2. Dans le dossier du projet, lance dans PowerShell :
   ```powershell
   git init
   git add .
   git commit -m "Scan Aggregator pret pour le cloud"
   git branch -M main
   git remote add origin https://github.com/TON_PSEUDO/scan-aggregator.git
   git push -u origin main
   ```
   *(Le fichier `.gitignore` exclut automatiquement `node_modules/`, `database.sqlite` et `domains.json`.)*

---

## Étape 3 — Déployer sur Render (2 min)
1. Va sur **https://render.com** et connecte-toi avec GitHub.
2. Clique sur **New + → Blueprint** (ou **Web Service**), puis sélectionne ton dépôt privé `scan-aggregator`.
   * Render détecte automatiquement le fichier `render.yaml` (`buildCommand: npm run render:build`, `startCommand: npm start`, région `Frankfurt`).
3. Remplis les 3 variables demandées :
   * `TURSO_DATABASE_URL` : l'URL `libsql://...` de Turso
   * `TURSO_AUTH_TOKEN` : le token Turso
   * `APP_PASSWORD` : le mot de passe / code PIN de ton choix pour verrouiller ton site privé
4. Clique sur **Apply / Deploy**. Au bout de ~1 à 2 minutes, Render te donne ton URL permanente :
   **`https://scan-aggregator-xxxx.onrender.com`**

---

## Étape 4 — Transférer ta bibliothèque locale vers le cloud (10 secondes)
1. Sur ta version locale (`http://127.0.0.1:3001`), clique sur **Exporter** dans la Bibliothèque (télécharge un fichier `.json`).
2. Ouvre ton URL Render (`https://scan-aggregator-xxxx.onrender.com`), tape ton mot de passe `APP_PASSWORD`, puis clique sur **Importer** et choisis ce fichier `.json`.
3. Sur ton téléphone (Chrome Android / Safari iPhone), ouvre cette URL HTTPS et fais **« Ajouter à l’écran d’accueil »** : ton lecteur fonctionne maintenant **partout (Wi-Fi école, 4G/5G, PC éteint)** avec la même progression synchronisée sur tous tes appareils !

---

### Notes utiles
* **Mise en veille Render Free :** après 15 min sans visite, Render met le serveur en veille ; le premier chargement prend ~25–30 s pour se réveiller, puis tout redevient instantané. Ta base Turso, elle, ne perd jamais aucune donnée.
* **Utilisation en local conservée :** sur ton PC, sans `TURSO_DATABASE_URL` ni `APP_PASSWORD`, `npm start` continue de fonctionner en mode local sans mot de passe avec ton `database.sqlite`.
