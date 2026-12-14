# Projet : Agrégateur & Lecteur de Scans Personnel (Anti-Pub & Comparateur)

## 1. Vision & Objectifs du Projet
Créer une application web personnelle (utilisable sur PC en local, et accessible sur mobile via réseau local / Tailscale ou déploiement hybride) qui permet de :
1. **Comparer plusieurs sites sources** lors de la recherche d'une œuvre afin d'identifier et sélectionner automatiquement **la source ayant le plus grand nombre de chapitres disponibles**.
2. **Lire sans publicités ni pop-ups** grâce à un système de scraping pur (extraction uniquement des URLs des planches) couplé à un proxy d'images local qui contourne les protections anti-hotlinking (`Referer` / CORS).
3. **Suivre et sauvegarder la progression de lecture** dans une base de données persistante (dernier chapitre lu, statut de lecture, alertes de nouveaux chapitres).
4. **Rester évolutif et modulaire** pour ajouter facilement de nouveaux connecteurs (scrapers) ou une passerelle Userscript pour les sites fortement protégés.

---

## 2. Stack Technique Recommandée (Optimisée Légèreté & Fluidité)
* **Frontend :** React (via Vite), CSS moderne / Tailwind CSS (thème sombre par défaut optimisé lecture nocturne). En usage quotidien, le build (`frontend/dist`) est servi directement par Express afin de n'avoir **qu'un seul processus Node.js léger** qui tourne (~30–80 Mo de RAM).
* **Backend :** Node.js avec Express.js.
* **Scraping & Parsing :** `axios` (avec `keepAlive: true` et timeouts courts de 5–8 s) + `cheerio` en priorité (HTTP pur, instantané et quasi nul en RAM/CPU). *Éviter Playwright/FlareSolverr en tâche de fond ; privilégier la passerelle Userscript (Phase 2) pour les sites sous protection Cloudflare stricte.*
* **Base de données locale :** SQLite via `better-sqlite3` (zéro configuration, fichier local unique `database.sqlite`, aucun serveur BDD séparé, facilement migratable vers Turso/PostgreSQL plus tard).

---

## 3. Architecture des Dossiers

```text
scan-aggregator/
├── PLAN.md                      # Ce fichier de spécifications
├── backend/
│   ├── package.json
│   ├── server.js                # Point d'entrée API Express + Proxy d'images
│   ├── db/
│   │   └── database.js          # Initialisation SQLite & requêtes CRUD progression
│   └── sources/                 # Architecture modulaire par site (Adapters)
│       ├── index.js             # Orchestrateur (exécute les recherches en parallèle)
│       ├── templateSource.js    # Modèle standardisé pour ajouter un site
│       └── [nomSource].js       # Implémentations spécifiques (ex: sushiscan.js, etc.)
└── frontend/
    ├── package.json
    └── src/
        ├── App.jsx              # Routeur principal / Gestion des vues
        ├── api/
        │   └── client.js        # Appels vers le backend local
        ├── components/
        │   ├── SearchBar.jsx    # Recherche multi-sources avec tri par nb chapitres
        │   ├── Library.jsx      # Bibliothèque personnelle & suivi d'avancement
        │   └── Reader.jsx       # Lecteur vertical (mode Webtoon) & navigation chapitres
        └── index.css
```

---

## 4. Fonctionnalités Détaillées & Spécifications API

### A. Architecture Modulaire des Sources (`backend/sources/`)
Chaque fichier source doit exporter une interface uniforme :
* `name`: String (ex: `"SushiScan"`)
* `baseUrl`: String
* `search(query)`: Retourne un tableau d'objets `{ title, url, cover, sourceName, latestChapterNumber, totalChapters }`.
* `getChapters(mangaUrl)`: Retourne la liste ordonnée des chapitres `{ number, title, url, date }`.
* `getPages(chapterUrl)`: Retourne un tableau d'URLs d'images brutes `["https://.../01.jpg", ...]`.

**Logique du Comparateur (`GET /api/search?q=...`) :**
* Interroge toutes les sources actives en parallèle via `Promise.allSettled()` avec un **timeout court (5–8 s par source)** afin qu'un site lent ou hors ligne ne bloque jamais la recherche.
* **Cache mémoire (TTL 5–10 min)** sur les recherches et listes de chapitres pour éviter de re-scraper à chaque navigation.
* Regroupe les résultats similaires (normalisation des titres : minuscules, suppression des caractères spéciaux).
* Trie et met en avant la source possédant le `latestChapterNumber` le plus élevé, tout en conservant les autres sources disponibles en secours.

### B. Proxy d'Images Anti-Hotlink (`GET /api/proxy`)
* **Paramètres :** `imageUrl` (encodé) et `referer` (URL d'origine du site source).
* **Comportement :** Le serveur Node.js transfère l'image en **streaming pur** (`stream.pipe(res)`, zéro buffering complet en RAM) avec un agent HTTP `keepAlive: true`, un `User-Agent` navigateur réaliste et le header `Referer` correspondant au domaine source, puis renvoie le flux directement au frontend avec un header `Cache-Control` long (mise en cache navigateur).
* **Objectif :** Éliminer 100 % des publicités, trackers et blocages CORS/403 liés à l'affichage direct des images, tout en gardant une empreinte mémoire minimale.

### C. Base de Données & Suivi de Progression Précis (`backend/db/database.js`)
Table SQLite `library` :
* `id` : INTEGER PRIMARY KEY AUTOINCREMENT
* `title` : TEXT NOT NULL
* `cover_url` : TEXT
* `preferred_source` : TEXT (nom de la source choisie)
* `manga_url` : TEXT NOT NULL
* `last_read_chapter` : REAL DEFAULT 0 (supporte les chapitres décimaux type `10.5`)
* `last_read_chapter_url` : TEXT (URL directe pour reprendre instantanément)
* `last_read_page` : INTEGER DEFAULT 0 (index de la dernière planche affichée / position exacte dans le chapitre)
* `last_scroll_percent` : REAL DEFAULT 0 (pourcentage de lecture du chapitre en cours, utile pour reprendre au milieu d'un long Webtoon)
* `latest_available_chapter` : REAL DEFAULT 0
* `status` : TEXT DEFAULT `'READING'` (`READING`, `PLAN_TO_READ`, `COMPLETED`)
* `updated_at` : DATETIME DEFAULT CURRENT_TIMESTAMP

**Endpoints associés :**
* `GET /api/library` : Récupère toutes les œuvres suivies triées par dernière lecture (`updated_at DESC`).
* `POST /api/library` : Ajoute une œuvre ou met à jour la source.
* `PATCH /api/library/:id/progress` : Met à jour automatiquement `last_read_chapter`, `last_read_page` et `last_scroll_percent` (sauvegarde à l'ouverture d'un chapitre + sauvegarde périodique/throttlée pendant le scroll et à la fermeture de l'onglet).
* `POST /api/library/refresh` : Vérifie en arrière-plan s'il existe de nouveaux chapitres sur les sources pour les œuvres en cours (`READING`), avec une **concurrence limitée (2 à 3 séries en parallèle)** pour éviter les pics CPU/réseau et les rate limits.

### D. Interface Utilisateur (`frontend/`)
1. **Vue Bibliothèque (Accueil) :**
   * Affiche les séries en cours avec couverture, progression exacte (`Chapitre 42 / 45` + barre d'avancement), date de dernière lecture et un badge visuel (`+3 nouveaux`) si `latest_available_chapter > last_read_chapter`.
   * Bouton direct **« Reprendre »** (revient exactement au chapitre et à la position enregistrée si en cours, ou ouvre directement le chapitre `N + 1` si le chapitre précédent a été terminé).
2. **Vue Recherche & Comparateur :**
   * Barre de recherche globale.
   * Affiche les résultats avec un comparatif clair des sources trouvées (ex: *Source A : 112 chapitres [Recommandé]* vs *Source B : 98 chapitres*).
3. **Vue Lecteur (`Reader.jsx`) :**
   * Affichage vertical sans marge entre les images (optimisé Webtoon / Manhwa) + option d'ajustement de la largeur.
   * **Fluidité 60 FPS & faible RAM :** `loading="lazy"`, `decoding="async"`, et CSS `content-visibility: auto` pour éviter de saturer la mémoire navigateur sur les longs chapitres.
   * **Reprise & suivi automatique :** restaure la position de lecture à l'ouverture et sauvegarde automatiquement la progression (chapitre + page/scroll) en arrière-plan.
   * Barre de navigation flottante discrète : indicateur de progression (`Ch. 42 — Page 14/38`), Chapitre précédent, Sélecteur de chapitre, Chapitre suivant, Retour bibliothèque.
   * Raccourcis clavier : `Flèche Gauche` (chapitre précédent), `Flèche Droite` (chapitre suivant).

---

## 5. Évolutions Futures (Phase 2)
* **Passerelle Userscript (Tampermonkey) :** Endpoint `POST /api/external-progress` permettant à un script navigateur local de synchroniser automatiquement la progression lorsqu'un chapitre est lu directement sur un site très protégé (ex: Japscan).
* **Accessibilité Mobile :** Écoute sur `0.0.0.0` pour accès via réseau local Wi-Fi ou VPN privé **Tailscale** depuis un smartphone.
* **Déploiement Cloud Optionnel :** Séparation possible du frontend (GitHub Pages) et du backend (Render/Koyeb + base Turso).

---

## 6. Feuille de Route pour l'Implémentation (Étape par Étape)
1. **Étape 1 :** Initialiser la structure `backend/` et `frontend/`, installer les dépendances et configurer SQLite (`database.js`).
2. **Étape 2 :** Créer le serveur Express avec la route `/api/proxy` et les endpoints CRUD de la bibliothèque (`/api/library`).
3. **Étape 3 :** Implémenter l'architecture `sources/` avec un adaptateur de test fonctionnel et la route de recherche comparative `/api/search`.
4. **Étape 4 :** Développer l'interface React (Bibliothèque, Recherche comparative, Lecteur vertical avec sauvegarde automatique de progression).