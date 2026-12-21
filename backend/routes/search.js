import { Router } from 'express';
import {
  listSources,
  getSourceByName,
  searchAllSources,
  getChaptersFromSource,
  getPagesFromSource,
  browseSourceCatalog,
} from '../sources/index.js';
import {
  lookupMangaMetadata,
  fetchDiscoverCatalog,
  translateTextToFrench,
  fetchPersonalizedRecommendations,
} from '../utils/metadata.js';
import {
  DEFAULT_DOMAINS,
  getAllSourceDomains,
  setSourceDomains,
  resetSourceDomains,
} from '../config/domains.js';
import { searchCache, chaptersCache, pagesCache } from '../utils/cache.js';
import { migrateSourceUrls } from '../db/database.js';

const router = Router();

/**
 * GET /api/sources
 * Liste les sources actives configurées dans le backend.
 */
router.get('/sources', (_req, res) => {
  res.json({ sources: listSources() });
});

/**
 * GET /api/search?q=...&media=all|manga|comics
 * Recherche comparative en parallèle sur toutes les sources actives (ou filtrée par média).
 */
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const media = String(req.query.media || 'all').trim();
  if (q.length < 2) {
    return res.status(400).json({ error: 'Veuillez saisir au moins 2 caractères.' });
  }

  try {
    const data = await searchAllSources(q, { media });
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Erreur lors de la recherche multi-sources.' });
  }
});

/**
 * GET /api/chapters?source=...&mangaUrl=...
 * Récupère la liste ordonnée des chapitres depuis la source sélectionnée (avec cache TTL).
 */
router.get('/chapters', async (req, res) => {
  const sourceName = String(req.query.source || '').trim();
  const mangaUrl = String(req.query.mangaUrl || '').trim();
  const bypassCache = req.query.refresh === 'true';

  if (!sourceName || !mangaUrl) {
    return res.status(400).json({ error: 'Les paramètres "source" et "mangaUrl" sont obligatoires.' });
  }

  const source = getSourceByName(sourceName);
  if (!source) {
    return res.status(404).json({ error: `Source inconnue : ${sourceName}` });
  }

  try {
    const chapters = await getChaptersFromSource(source.name, mangaUrl, { bypassCache });
    res.json({
      source: source.name,
      referer: source.baseUrl,
      mangaUrl,
      total: chapters.length,
      chapters,
    });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de récupérer les chapitres.' });
  }
});

/**
 * GET /api/comics/sommaire?editionUrl=...
 * Charge à la demande le sommaire (numéros inclus + numéros de pages + covers) d'un album Comics Tracker.
 */
router.get('/comics/sommaire', async (req, res) => {
  const editionUrl = String(req.query.editionUrl || '').trim();
  if (!editionUrl) {
    return res.status(400).json({ error: 'Le paramètre "editionUrl" est obligatoire.' });
  }

  const source = getSourceByName('Comics Tracker');
  if (!source || typeof source.getEditionSommaire !== 'function') {
    return res.status(404).json({ error: 'Source Comics Tracker indisponible.' });
  }

  try {
    const data = await source.getEditionSommaire(editionUrl);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de charger le sommaire.' });
  }
});

/**
 * GET /api/pages?source=...&chapterUrl=...
 * Récupère la liste des URLs d'images brutes d'un chapitre (avec cache TTL).
 */
router.get('/pages', async (req, res) => {
  const sourceName = String(req.query.source || '').trim();
  const chapterUrl = String(req.query.chapterUrl || '').trim();

  if (!sourceName || !chapterUrl) {
    return res.status(400).json({ error: 'Les paramètres "source" et "chapterUrl" sont obligatoires.' });
  }

  const source = getSourceByName(sourceName);
  if (!source) {
    return res.status(404).json({ error: `Source inconnue : ${sourceName}` });
  }

  try {
    const pages = await getPagesFromSource(source.name, chapterUrl);
    res.json({
      source: source.name,
      referer: source.baseUrl,
      chapterUrl,
      total: pages.length,
      pages,
    });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de récupérer les planches du chapitre.' });
  }
});

/**
 * GET /api/metadata?title=...
 * Récupère le statut officiel (Terminé / En cours / En pause / Annulé) via AniList + fallback MyAnimeList.
 */
router.get('/metadata', async (req, res) => {
  const title = String(req.query.title || '').trim();
  const source = String(req.query.source || '').trim();
  const mangaUrl = String(req.query.mangaUrl || '').trim();
  if (title.length < 2) {
    return res.status(400).json({ error: 'Le paramètre "title" est obligatoire.' });
  }

  try {
    const metadata = await lookupMangaMetadata(title, { source, mangaUrl });
    res.json(metadata);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de récupérer les métadonnées officielles.' });
  }
});

/**
 * GET /api/discover?source=ALL|Aniverse|Anime-Sama|MangasKaï|SushiScan|MangaDex%20(VF)&category=...&genre=...&page=1
 * Renvoie soit le catalogue AniList global, soit directement le catalogue de la source choisie.
 */
router.get('/discover', async (req, res) => {
  const source = String(req.query.source || '').trim();
  const category = String(req.query.category || 'trending').trim();
  const genre = String(req.query.genre || '').trim();
  const page = Number.parseInt(req.query.page || '1', 10) || 1;

  try {
    if (source && source.toLowerCase() !== 'all' && source.toLowerCase() !== 'anilist') {
      const catalog = await browseSourceCatalog(source, { category, genre, page });
      return res.json(catalog);
    }
    const catalog = await fetchDiscoverCatalog({ category, genre, page });
    res.json(catalog);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de charger le catalogue Découvrir.' });
  }
});

/**
 * POST /api/recommendations
 * Recommandations personnalisées AniList basées sur les favoris / mieux notés.
 */
router.post('/recommendations', async (req, res) => {
  const titles = Array.isArray(req.body?.titles) ? req.body.titles : [];
  if (titles.length === 0) {
    return res.json({ seeds: [], items: [] });
  }

  try {
    const result = await fetchPersonalizedRecommendations(titles);
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de charger les recommandations.' });
  }
});

/**
 * POST /api/translate
 * Traduit un synopsis anglais vers le français à la demande (avec cache 12h).
 */
router.post('/translate', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (text.length < 5) {
    return res.status(400).json({ error: 'Texte trop court pour être traduit.' });
  }

  try {
    const result = await translateTextToFrench(text);
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Impossible de traduire ce texte.' });
  }
});

/**
 * GET /api/domains
 * Retourne les domaines actifs et par défaut des sources.
 */
router.get('/domains', (_req, res) => {
  res.json({
    domains: getAllSourceDomains(),
    defaults: DEFAULT_DOMAINS,
  });
});

/**
 * PUT /api/domains
 * Met à jour les domaines des sources, vide les caches et migre automatiquement
 * les URLs déjà enregistrées dans SQLite / Turso.
 */
router.put('/domains', async (req, res) => {
  const updates = req.body?.domains || req.body;
  try {
    const { domains, changed } = await setSourceDomains(updates);
    let migratedCount = 0;

    if (changed.length > 0) {
      searchCache.clear();
      chaptersCache.clear();
      pagesCache.clear();

      for (const ch of changed) {
        migratedCount += await migrateSourceUrls(ch.sourceName, ch.newBaseUrl);
      }
    }

    res.json({
      domains,
      defaults: DEFAULT_DOMAINS,
      changed,
      migratedCount,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Impossible de mettre à jour les domaines.' });
  }
});

/**
 * POST /api/domains/reset
 * Réinitialise tous les domaines aux valeurs par défaut et migre SQLite / Turso.
 */
router.post('/domains/reset', async (_req, res, next) => {
  try {
    const { domains, changed } = await resetSourceDomains();
    let migratedCount = 0;

    if (changed.length > 0) {
      searchCache.clear();
      chaptersCache.clear();
      pagesCache.clear();
      for (const ch of changed) {
        migratedCount += await migrateSourceUrls(ch.sourceName, ch.newBaseUrl);
      }
    }

    res.json({
      domains,
      defaults: DEFAULT_DOMAINS,
      changed,
      migratedCount,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
