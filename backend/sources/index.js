import aniverseSource from './aniverse.js';
import animesamaSource from './animesama.js';
import mangaskaiSource from './mangaskai.js';
import sushiscanSource from './sushiscan.js';
import mangadexSource from './mangadex.js';
import comicsTrackerSource from './comicstracker.js';
import { searchCache, chaptersCache, pagesCache } from '../utils/cache.js';
import { formatCoverageLabel } from '../utils/chapters.js';

export const sources = [
  aniverseSource,
  animesamaSource,
  mangaskaiSource,
  sushiscanSource,
  mangadexSource,
  comicsTrackerSource,
];

const SOURCE_TIMEOUT_MS = 15_000;

export function listSources() {
  return sources.map((s) => ({
    name: s.name,
    baseUrl: s.baseUrl,
    mediaType: s.mediaType || 'manga',
  }));
}

export function getSourceByName(name) {
  if (!name) return null;
  const target = String(name).trim().toLowerCase();
  return sources.find((s) => s.name.toLowerCase() === target) || null;
}

/**
 * Normalise un titre pour regrouper la même œuvre trouvée sur plusieurs sites.
 */
export function normalizeTitle(title) {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms) sur ${label}`)), ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Recherche comparative en parallèle sur toutes les sources actives.
 * Regroupe les œuvres similaires et met en avant la source avec le plus de chapitres.
 */
export async function searchAllSources(query, { media = 'all' } = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { query: '', media, results: [], sourceStatus: [] };
  }

  const normalizedMedia = ['manga', 'comics'].includes(String(media).toLowerCase())
    ? String(media).toLowerCase()
    : 'all';

  const activeSources = sources.filter((s) => {
    const type = s.mediaType || 'manga';
    if (normalizedMedia === 'comics') return type === 'comics';
    if (normalizedMedia === 'manga') return type !== 'comics';
    return true;
  });

  const cacheKey = `${normalizedMedia}::${normalizeTitle(cleanQuery)}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const settled = await Promise.allSettled(
    activeSources.map(async (source) => {
      const startedAt = Date.now();
      const items = await withTimeout(source.search(cleanQuery), SOURCE_TIMEOUT_MS, source.name);
      return {
        sourceName: source.name,
        durationMs: Date.now() - startedAt,
        items: Array.isArray(items) ? items : [],
      };
    })
  );

  const sourceStatus = [];
  const flatItems = [];

  settled.forEach((outcome, index) => {
    const source = activeSources[index];
    if (outcome.status === 'fulfilled') {
      sourceStatus.push({
        source: source.name,
        ok: true,
        count: outcome.value.items.length,
        durationMs: outcome.value.durationMs,
      });
      for (const item of outcome.value.items) {
        if (item && item.title && item.url) {
          const latestChapterNumber = Number(item.latestChapterNumber) || 0;
          const latestTomeNumber = Number(item.latestTomeNumber) || 0;
          const unitKind =
            item.unitKind ||
            (latestTomeNumber > 0 && latestChapterNumber > 0
              ? 'mixed'
              : latestTomeNumber > 0
                ? 'tome'
                : 'chapter');

          flatItems.push({
            title: item.title.trim(),
            url: item.url,
            cover: item.cover || null,
            sourceName: item.sourceName || source.name,
            variantLabel: item.variantLabel || null,
            referer: source.baseUrl,
            latestChapterNumber,
            latestTomeNumber,
            totalChapters: Number(item.totalChapters) || 0,
            unitKind,
            coverageLabel: formatCoverageLabel({
              unitKind,
              latestTomeNumber,
              latestChapterNumber,
            }),
          });
        }
      }
    } else {
      const err = outcome.reason;
      const status = err?.response?.status;
      const shortError = status
        ? `HTTP ${status}`
        : /timeout/i.test(err?.message || err?.code || '')
          ? 'Timeout'
          : err?.code || err?.message || 'Indisponible';

      sourceStatus.push({
        source: source.name,
        ok: false,
        count: 0,
        error: shortError,
      });
    }
  });

  // Regroupement par titre normalisé
  const groupsMap = new Map();
  for (const item of flatItems) {
    const norm = normalizeTitle(item.title);
    if (!norm) continue;

    if (!groupsMap.has(norm)) {
      groupsMap.set(norm, {
        normalizedTitle: norm,
        title: item.title,
        cover: item.cover,
        sources: [],
      });
    }

    const group = groupsMap.get(norm);
    // Évite les doublons exacts d'une même source + variante (conserve ex. Anime-Sama Couleur ET Noir et blanc)
    const itemVariantKey = String(item.variantLabel || '').toLowerCase();
    const existingFromSource = group.sources.find(
      (s) =>
        s.sourceName.toLowerCase() === item.sourceName.toLowerCase() &&
        String(s.variantLabel || '').toLowerCase() === itemVariantKey
    );
    if (!existingFromSource) {
      group.sources.push(item);
    } else if (item.latestChapterNumber > existingFromSource.latestChapterNumber) {
      Object.assign(existingFromSource, item);
    }

    if (!group.cover && item.cover) {
      group.cover = item.cover;
    }
  }

  const normQuery = normalizeTitle(cleanQuery);

  function getComparableScore(src) {
    if (src.latestChapterNumber > 0) return src.latestChapterNumber;
    // Estimation prudente (1 tome ≈ 6 chapitres) pour éviter qu'une série de 42 tomes soit classée comme "42 chapitres"
    if (src.latestTomeNumber > 0) return src.latestTomeNumber * 6;
    return src.totalChapters || 0;
  }

  // Tri des sources dans chaque groupe : couverture la plus avancée en premier (Recommandé)
  const results = Array.from(groupsMap.values()).map((group) => {
    group.sources.sort((a, b) => {
      const scoreDiff = getComparableScore(b) - getComparableScore(a);
      if (scoreDiff !== 0) return scoreDiff;
      return b.totalChapters - a.totalChapters;
    });

    const recommended = group.sources[0];
    return {
      title: recommended.title || group.title,
      cover: recommended.cover || group.cover,
      recommendedSource: recommended,
      bestLatestChapter: recommended.latestChapterNumber || recommended.latestTomeNumber,
      sources: group.sources.map((s, idx) => ({
        ...s,
        isRecommended: idx === 0,
      })),
    };
  });

  // Tri global des œuvres : correspondance exacte / début de titre en premier, puis nb de sources & chapitres
  results.sort((a, b) => {
    const normA = normalizeTitle(a.title);
    const normB = normalizeTitle(b.title);
    const scoreA =
      (normA === normQuery ? 100 : normA.startsWith(normQuery) ? 50 : normA.includes(normQuery) ? 20 : 0) +
      a.sources.length * 10;
    const scoreB =
      (normB === normQuery ? 100 : normB.startsWith(normQuery) ? 50 : normB.includes(normQuery) ? 20 : 0) +
      b.sources.length * 10;

    if (scoreB !== scoreA) return scoreB - scoreA;
    return b.bestLatestChapter - a.bestLatestChapter;
  });

  const payload = {
    query: cleanQuery,
    total: results.length,
    results,
    sourceStatus,
  };

  searchCache.set(cacheKey, payload);
  return { ...payload, cached: false };
}

export async function getChaptersFromSource(sourceName, mangaUrl, { bypassCache = false } = {}) {
  const source = getSourceByName(sourceName);
  if (!source) {
    throw new Error(`Source inconnue : ${sourceName}`);
  }

  const key = `${source.name.toLowerCase()}::${mangaUrl}`;
  if (!bypassCache) {
    const cached = chaptersCache.get(key);
    if (cached) return cached;
  }

  const chapters = await withTimeout(source.getChapters(mangaUrl), SOURCE_TIMEOUT_MS, source.name);
  const normalized = (Array.isArray(chapters) ? chapters : [])
    .filter((ch) => ch && ch.url)
    .sort((a, b) => {
      if (a.kind && b.kind && a.kind !== b.kind) {
        return a.kind === 'tome' ? -1 : 1;
      }
      return a.number - b.number;
    });

  chaptersCache.set(key, normalized);
  return normalized;
}

export async function getPagesFromSource(sourceName, chapterUrl, { bypassCache = false } = {}) {
  const source = getSourceByName(sourceName);
  if (!source) {
    throw new Error(`Source inconnue : ${sourceName}`);
  }

  const key = `${source.name.toLowerCase()}::${chapterUrl}`;
  if (!bypassCache) {
    const cached = pagesCache.get(key);
    if (cached) return cached;
  }

  const pages = await withTimeout(source.getPages(chapterUrl), SOURCE_TIMEOUT_MS, source.name);
  const cleanPages = (Array.isArray(pages) ? pages : []).filter((u) => typeof u === 'string' && u.length > 0);

  if (cleanPages.length > 0) {
    pagesCache.set(key, cleanPages);
  }
  return cleanPages;
}

export async function browseSourceCatalog(
  sourceName,
  { category = 'popular', genre = '', page = 1 } = {}
) {
  const source = getSourceByName(sourceName);
  if (!source) {
    throw new Error(`Source inconnue : ${sourceName}`);
  }
  if (typeof source.browse !== 'function') {
    throw new Error(`La source ${source.name} ne supporte pas le mode Découvrir.`);
  }

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const cacheKey = `browse::${source.name.toLowerCase()}::${category}::${genre}::${safePage}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const result = await withTimeout(
    source.browse({ category, genre, page: safePage }),
    SOURCE_TIMEOUT_MS,
    source.name
  );

  if (result?.items?.length > 0) {
    searchCache.set(cacheKey, result);
  }
  return { ...result, cached: false };
}
