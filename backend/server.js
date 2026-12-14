import './utils/loadEnv.js';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initDatabase,
  getDbMode,
  closeDatabase,
  getLibraryByUrl,
  upsertLibraryItem,
  updateProgress,
} from './db/database.js';
import { initDomainsFromDb } from './config/domains.js';
import {
  isAuthEnabled,
  isRequestAuthenticated,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
} from './utils/auth.js';
import proxyRouter from './routes/proxy.js';
import libraryRouter from './routes/library.js';
import searchRouter from './routes/search.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';

app.set('trust proxy', 1);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '2mb' }));

function getNetworkUrls(port) {
  const interfaces = os.networkInterfaces();
  const lan = [];
  const tailscale = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      const ip = addr.address;
      const url = `http://${ip}:${port}`;

      const octets = ip.split('.').map(Number);
      const isTailscale =
        /tailscale/i.test(name) || (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127);

      if (isTailscale) {
        tailscale.push({ interface: name, ip, url });
      } else if (!ip.startsWith('169.254.')) {
        lan.push({ interface: name, ip, url });
      }
    }
  }

  return {
    local: `http://127.0.0.1:${port}`,
    port,
    lan,
    tailscale,
  };
}

// Routes publiques (santé + authentification)
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    dbMode: getDbMode(),
    authEnabled: isAuthEnabled(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/status', (req, res) => {
  res.json({
    authEnabled: isAuthEnabled(),
    authenticated: isRequestAuthenticated(req),
  });
});

app.post('/api/auth/login', async (req, res) => {
  if (!isAuthEnabled()) {
    return res.json({ authEnabled: false, authenticated: true });
  }

  const password = String(req.body?.password || '');
  if (!verifyPassword(password)) {
    // Petit délai anti brute-force
    await new Promise((r) => setTimeout(r, 350));
    return res.status(401).json({ error: 'Mot de passe incorrect.' });
  }

  setSessionCookie(req, res);
  return res.json({ authEnabled: true, authenticated: true });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ authenticated: false });
});

// Toutes les autres routes /api/* sont protégées si APP_PASSWORD est configuré
app.use('/api', requireAuth);

app.get('/api/network-info', (_req, res) => {
  res.json(getNetworkUrls(PORT));
});

app.use('/api/proxy', proxyRouter);
app.use('/api/library', libraryRouter);
app.use('/api', searchRouter);

/**
 * POST /api/external-progress
 * Passerelle Phase 2 (Tampermonkey / Userscript).
 */
app.post('/api/external-progress', async (req, res, next) => {
  try {
    const {
      title,
      manga_url,
      chapter_number,
      chapter_url,
      cover_url,
      latest_available_chapter,
      source_name = 'Japscan',
      status,
    } = req.body || {};

    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'Le champ "title" est obligatoire.' });
    }
    if (!manga_url || typeof manga_url !== 'string' || !manga_url.trim()) {
      return res.status(400).json({ error: 'Le champ "manga_url" est obligatoire.' });
    }

    const cleanUrl = manga_url.trim();
    const numericChapter =
      chapter_number !== undefined &&
      chapter_number !== null &&
      Number.isFinite(Number(chapter_number))
        ? Number(chapter_number)
        : null;
    const numericLatest =
      latest_available_chapter !== undefined &&
      latest_available_chapter !== null &&
      Number.isFinite(Number(latest_available_chapter))
        ? Number(latest_available_chapter)
        : numericChapter || 0;

    const existing = await getLibraryByUrl(cleanUrl);
    let item = await upsertLibraryItem({
      title: title.trim(),
      cover_url: cover_url || null,
      preferred_source: String(source_name || 'Japscan').trim(),
      manga_url: cleanUrl,
      last_read_chapter: numericChapter ?? (existing?.last_read_chapter || 0),
      last_read_chapter_url: chapter_url || existing?.last_read_chapter_url || null,
      latest_available_chapter: Math.max(numericLatest, numericChapter || 0),
      status:
        status ||
        (numericChapter && numericChapter > 0 ? 'READING' : existing?.status || 'PLAN_TO_READ'),
    });

    if (existing && numericChapter !== null) {
      item = await updateProgress(item.id, {
        last_read_chapter: numericChapter,
        last_read_chapter_url: chapter_url || null,
        last_read_page: 1,
        last_scroll_percent: 0,
        status: existing.status === 'PLAN_TO_READ' && numericChapter > 0 ? 'READING' : undefined,
      });
    }

    res.status(existing ? 200 : 201).json({ synced: true, item });
  } catch (err) {
    next(err);
  }
});

// Route 404 dédiée aux endpoints /api/* inconnus
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint API introuvable.' });
});

// En mode production, sert directement le build Vite (1 seul processus léger)
const frontendDistPath = path.resolve(__dirname, '../frontend/dist');
if (fs.existsSync(frontendDistPath)) {
  app.use(express.static(frontendDistPath));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
}

// Gestionnaire d'erreurs global
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON invalide dans le corps de la requête.' });
  }
  console.error('[Server Error]', err);
  res.status(500).json({ error: 'Erreur interne du serveur.' });
});

await initDatabase();
await initDomainsFromDb();

const server = app.listen(PORT, HOST, () => {
  const net = getNetworkUrls(PORT);
  console.log(
    `Serveur Scan Aggregator prêt sur ${net.local} (DB: ${getDbMode()}, Auth: ${
      isAuthEnabled() ? 'activée' : 'désactivée'
    })`
  );
  if (process.env.NODE_ENV !== 'production') {
    for (const item of net.lan) {
      console.log(`  → Téléphone (Wi-Fi local) : ${item.url} (${item.interface})`);
    }
    for (const item of net.tailscale) {
      console.log(`  → Téléphone (Tailscale)   : ${item.url}`);
    }
  }
});

function shutdown() {
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
