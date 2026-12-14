import { httpClient } from './http.js';
import { TTLCache } from './cache.js';

const metadataCache = new TTLCache({
  maxEntries: 250,
  defaultTtlMs: 12 * 60 * 60 * 1000, // 12 heures
});

const ANILIST_QUERY = `
query ($search: String) {
  Page(perPage: 6) {
    media(search: $search, type: MANGA, format_in: [MANGA, ONE_SHOT], sort: SEARCH_MATCH) {
      id
      idMal
      status
      chapters
      volumes
      averageScore
      countryOfOrigin
      siteUrl
      title {
        romaji
        english
        native
      }
      synonyms
    }
  }
}
`;

function normalize(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function scoreTitleMatch(queryNorm, candidateTitles) {
  const queryWords = new Set(queryNorm.split(' ').filter(Boolean));
  let bestScore = 0;

  for (const rawTitle of candidateTitles) {
    const norm = normalize(rawTitle);
    if (!norm) continue;

    if (norm === queryNorm) return 100;

    if (norm.startsWith(queryNorm) || queryNorm.startsWith(norm)) {
      const lengthRatio = Math.min(norm.length, queryNorm.length) / Math.max(norm.length, queryNorm.length);
      bestScore = Math.max(bestScore, Math.round(70 + lengthRatio * 25));
      continue;
    }

    const candWords = new Set(norm.split(' ').filter(Boolean));
    let common = 0;
    for (const w of queryWords) {
      if (candWords.has(w)) common++;
    }
    const union = new Set([...queryWords, ...candWords]).size;
    if (union > 0) {
      const jaccard = common / union;
      bestScore = Math.max(bestScore, Math.round(jaccard * 85));
    }
  }

  return bestScore;
}

async function fetchFromAniList(title, queryNorm) {
  const { data } = await httpClient.post(
    'https://graphql.anilist.co',
    {
      query: ANILIST_QUERY,
      variables: { search: title },
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      timeout: 6000,
    }
  );

  const list = data?.data?.Page?.media;
  if (!Array.isArray(list) || list.length === 0) return null;

  let best = null;
  let bestScore = 0;

  for (const media of list) {
    const titles = [
      media.title?.english,
      media.title?.romaji,
      media.title?.native,
      ...(Array.isArray(media.synonyms) ? media.synonyms : []),
    ].filter(Boolean);

    const score = scoreTitleMatch(queryNorm, titles);
    if (score > bestScore) {
      bestScore = score;
      best = media;
    }
  }

  if (!best || bestScore < 45) return null;

  return {
    found: true,
    provider: 'AniList',
    matchScore: bestScore,
    title: best.title?.english || best.title?.romaji || title,
    status: best.status || null, // FINISHED | RELEASING | HIATUS | CANCELLED | NOT_YET_RELEASED
    officialChapters: Number.isInteger(best.chapters) ? best.chapters : null,
    volumes: Number.isInteger(best.volumes) ? best.volumes : null,
    averageScore: Number.isFinite(best.averageScore) ? best.averageScore : null,
    countryOfOrigin: best.countryOfOrigin || null,
    siteUrl: best.siteUrl || null,
    malUrl: best.idMal ? `https://myanimelist.net/manga/${best.idMal}` : null,
  };
}

function mapMalStatus(rawStatus) {
  const s = String(rawStatus || '').toLowerCase();
  if (s.includes('finished')) return 'FINISHED';
  if (s.includes('publishing')) return 'RELEASING';
  if (s.includes('hiatus')) return 'HIATUS';
  if (s.includes('discontinued')) return 'CANCELLED';
  if (s.includes('not yet')) return 'NOT_YET_RELEASED';
  return null;
}

async function fetchFromJikan(title, queryNorm) {
  const { data } = await httpClient.get('https://api.jikan.moe/v4/manga', {
    params: { q: title, limit: 6 },
    timeout: 6000,
  });

  const list = data?.data;
  if (!Array.isArray(list) || list.length === 0) return null;

  let best = null;
  let bestScore = 0;

  for (const item of list) {
    const type = String(item.type || '').toLowerCase();
    if (type.includes('novel')) continue;

    const titles = [
      item.title,
      item.title_english,
      item.title_japanese,
      ...(Array.isArray(item.title_synonyms) ? item.title_synonyms : []),
    ].filter(Boolean);

    const score = scoreTitleMatch(queryNorm, titles);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  if (!best || bestScore < 45) return null;

  return {
    found: true,
    provider: 'MyAnimeList',
    matchScore: bestScore,
    title: best.title_english || best.title || title,
    status: mapMalStatus(best.status),
    officialChapters: Number.isInteger(best.chapters) ? best.chapters : null,
    volumes: Number.isInteger(best.volumes) ? best.volumes : null,
    averageScore: Number.isFinite(best.score) ? Math.round(best.score * 10) : null,
    countryOfOrigin: best.type === 'Manhwa' ? 'KR' : best.type === 'Manhua' ? 'CN' : 'JP',
    siteUrl: best.url || null,
    malUrl: best.url || null,
  };
}

/**
 * Récupère le statut officiel de publication (Terminé / En cours / En pause / Annulé)
 * via AniList en priorité puis MyAnimeList (Jikan) en secours, avec cache TTL 12 h.
 */
export async function lookupMangaMetadata(rawTitle) {
  const cleanTitle = String(rawTitle || '').trim();
  const queryNorm = normalize(cleanTitle);
  if (!queryNorm) {
    return { found: false };
  }

  const cached = metadataCache.get(queryNorm);
  if (cached) {
    return { ...cached, cached: true };
  }

  let result = null;
  try {
    result = await fetchFromAniList(cleanTitle, queryNorm);
  } catch {
    // Fallback sur MyAnimeList (Jikan)
  }

  if (!result) {
    try {
      result = await fetchFromJikan(cleanTitle, queryNorm);
    } catch {
      // Aucun fournisseur disponible
    }
  }

  const payload = result || { found: false, provider: null, status: null, officialChapters: null };
  metadataCache.set(queryNorm, payload);
  return { ...payload, cached: false };
}
