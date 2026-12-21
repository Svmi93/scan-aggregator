import * as cheerio from 'cheerio';
import { httpClient } from './http.js';
import { TTLCache } from './cache.js';
import { rewriteUrlToCurrentDomain } from '../config/domains.js';

const metadataCache = new TTLCache({
  maxEntries: 250,
  defaultTtlMs: 12 * 60 * 60 * 1000, // 12 heures
});

const sourceFallbackCache = new TTLCache({
  maxEntries: 200,
  defaultTtlMs: 6 * 60 * 60 * 1000, // 6 heures
});

const discoverCache = new TTLCache({
  maxEntries: 60,
  defaultTtlMs: 15 * 60 * 1000, // 15 minutes
});

const translateCache = new TTLCache({
  maxEntries: 150,
  defaultTtlMs: 12 * 60 * 60 * 1000, // 12 heures
});

const recsCache = new TTLCache({
  maxEntries: 40,
  defaultTtlMs: 30 * 60 * 1000, // 30 minutes
});

const RELATION_FR = {
  SEQUEL: 'Suite',
  PREQUEL: 'Préquelle',
  SIDE_STORY: 'Histoire parallèle',
  SPIN_OFF: 'Spin-off',
  ALTERNATIVE: 'Alternative',
  PARENT: 'Œuvre principale',
};

const GENRE_FR = {
  Action: 'Action',
  Adventure: 'Aventure',
  Comedy: 'Comédie',
  Drama: 'Drame',
  Ecchi: 'Ecchi',
  Fantasy: 'Fantaisie',
  Horror: 'Horreur',
  'Mahou Shoujo': 'Magical Girl',
  Mecha: 'Mecha',
  Music: 'Musique',
  Mystery: 'Mystère',
  Psychological: 'Psychologique',
  Romance: 'Romance',
  'Sci-Fi': 'Sci-Fi',
  'Slice of Life': 'Tranche de vie',
  Sports: 'Sport',
  Supernatural: 'Surnaturel',
  Thriller: 'Thriller',
};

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
      bannerImage
      genres
      description(asHtml: false)
      startDate {
        year
      }
      title {
        romaji
        english
        native
      }
      synonyms
      relations {
        edges {
          relationType(version: 2)
          node {
            id
            type
            format
            status
            title {
              english
              romaji
            }
            coverImage {
              large
              medium
            }
          }
        }
      }
    }
  }
}
`;

const ANILIST_RECS_QUERY = `
query ($search: String) {
  Media(search: $search, type: MANGA, sort: SEARCH_MATCH) {
    id
    title {
      english
      romaji
    }
    recommendations(perPage: 10, sort: RATING_DESC) {
      nodes {
        rating
        mediaRecommendation {
          id
          type
          format
          isAdult
          status
          chapters
          averageScore
          countryOfOrigin
          genres
          siteUrl
          startDate {
            year
          }
          coverImage {
            large
            extraLarge
          }
          title {
            english
            romaji
          }
        }
      }
    }
  }
}
`;

const ANILIST_DISCOVER_QUERY = `
query ($page: Int, $perPage: Int, $sort: [MediaSort], $genre: String, $country: CountryCode, $status: MediaStatus) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      currentPage
      hasNextPage
    }
    media(
      type: MANGA
      format_in: [MANGA, ONE_SHOT]
      isAdult: false
      sort: $sort
      genre: $genre
      countryOfOrigin: $country
      status: $status
    ) {
      id
      idMal
      status
      chapters
      volumes
      averageScore
      countryOfOrigin
      siteUrl
      bannerImage
      genres
      description(asHtml: false)
      startDate {
        year
      }
      coverImage {
        large
        extraLarge
      }
      title {
        romaji
        english
      }
    }
  }
}
`;

function cleanDescription(raw) {
  if (!raw || typeof raw !== 'string') return null;
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function translateGenres(genres) {
  if (!Array.isArray(genres)) return [];
  const ignored = new Set(['manga', 'manhwa', 'manhua', 'webtoon', 'scan', 'scans', 'vf', 'vostfr']);
  const seen = new Set();
  const out = [];
  for (const raw of genres) {
    const clean = String(raw || '').trim();
    if (!clean || ignored.has(clean.toLowerCase())) continue;
    const label = GENRE_FR[clean] || clean;
    const key = label.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(label);
    }
    if (out.length >= 6) break;
  }
  return out;
}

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

  const relations = Array.isArray(best.relations?.edges)
    ? best.relations.edges
        .filter(
          (edge) =>
            edge?.node?.type === 'MANGA' &&
            edge?.node?.format !== 'NOVEL' &&
            RELATION_FR[edge.relationType]
        )
        .map((edge) => ({
          id: edge.node.id,
          relationType: edge.relationType,
          relationLabel: RELATION_FR[edge.relationType],
          title: edge.node.title?.english || edge.node.title?.romaji || 'Sans titre',
          cover: edge.node.coverImage?.large || edge.node.coverImage?.medium || null,
          status: edge.node.status || null,
        }))
        .slice(0, 6)
    : [];

  return {
    found: true,
    provider: 'AniList',
    matchScore: bestScore,
    title: best.title?.english || best.title?.romaji || title,
    status: best.status || null,
    officialChapters: Number.isInteger(best.chapters) ? best.chapters : null,
    volumes: Number.isInteger(best.volumes) ? best.volumes : null,
    averageScore: Number.isFinite(best.averageScore) ? best.averageScore : null,
    countryOfOrigin: best.countryOfOrigin || null,
    year: best.startDate?.year || null,
    bannerImage: best.bannerImage || null,
    genres: translateGenres(best.genres),
    description: cleanDescription(best.description),
    relations,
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
    year: best.published?.prop?.from?.year || null,
    bannerImage: null,
    genres: translateGenres((best.genres || []).map((g) => g.name)),
    description: cleanDescription(best.synopsis),
    siteUrl: best.url || null,
    malUrl: best.url || null,
  };
}

function decodeNextFlight(html) {
  const chunks = [];
  const regex = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  for (const m of html.matchAll(regex)) {
    try {
      chunks.push(JSON.parse(`"${m[1]}"`));
    } catch {
      // Ignore chunk invalide
    }
  }
  return chunks.join('\n');
}

function cleanSourceSynopsis(raw) {
  const cleaned = cleanDescription(raw);
  if (!cleaned) return null;
  // Écarte les descriptions SEO génériques sans vrai synopsis
  if (/^lisez\b.*\ben scan vf gratuitement\b/i.test(cleaned) && cleaned.length < 180) {
    return null;
  }
  if (cleaned.length < 25) return null;
  return cleaned;
}

/**
 * Fallback léger sur la page de la source (Aniverse, MangasKaï, SushiScan, Anime-Sama, MangaDex)
 * UNIQUEMENT appelé si AniList et MyAnimeList n'ont pas fourni de synopsis ou de genres.
 */
async function fetchFallbackFromSource(sourceName, mangaUrl) {
  const src = String(sourceName || '').trim();
  const url = String(mangaUrl || '').trim();
  if (!src || !url || src.toLowerCase() === 'japscan') return null;

  const cacheKey = `${src.toLowerCase()}::${url}`;
  const cached = sourceFallbackCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let description = null;
  let genres = [];
  let year = null;

  try {
    const lower = src.toLowerCase();

    if (lower === 'aniverse') {
      const resolved = rewriteUrlToCurrentDomain('Aniverse', url);
      const { data: html } = await httpClient.get(resolved, { timeout: 6000 });
      const flight = decodeNextFlight(html);

      const descMatch = flight.match(/"description":"((?:[^"\\]|\\.)*)"/);
      if (descMatch) {
        try {
          description = cleanSourceSynopsis(JSON.parse(`"${descMatch[1]}"`));
        } catch {
          description = cleanSourceSynopsis(descMatch[1]);
        }
      }

      const genresMatch = flight.match(/"genres":\[([^\]]{1,400})\]/);
      if (genresMatch) {
        try {
          const parsed = JSON.parse(`[${genresMatch[1]}]`);
          genres = translateGenres(parsed.map((g) => (typeof g === 'string' ? g : g?.name || g?.label)));
        } catch {
          // Ignore
        }
      }
    } else if (lower === 'mangaskaï' || lower === 'mangaskai') {
      const resolved = rewriteUrlToCurrentDomain('MangasKaï', url);
      const { data: html } = await httpClient.get(resolved, { timeout: 6000 });
      const $ = cheerio.load(html);
      const nuxtRaw = $('#__NUXT_DATA__').html() || '';

      if (nuxtRaw) {
        try {
          const arr = JSON.parse(nuxtRaw);
          const obj = arr.find(
            (x) => x && typeof x === 'object' && !Array.isArray(x) && ('synopsis' in x || 'chapitres' in x)
          );
          if (obj) {
            if (typeof obj.synopsis === 'number' && typeof arr[obj.synopsis] === 'string') {
              description = cleanSourceSynopsis(arr[obj.synopsis]);
            }
            if (typeof obj.genres === 'number' && Array.isArray(arr[obj.genres])) {
              const rawGenres = arr[obj.genres]
                .map((idx) => {
                  const g = arr[idx];
                  if (typeof g === 'string') return g;
                  if (g && typeof g === 'object' && typeof g.nom === 'number') return arr[g.nom];
                  return null;
                })
                .filter(Boolean);
              genres = translateGenres(rawGenres);
            }
            if (typeof obj.annee === 'number') {
              const y = Number.parseInt(arr[obj.annee], 10);
              if (y >= 1950 && y <= 2100) year = y;
            }
          }
        } catch {
          // Fallback meta description
        }
      }

      if (!description) {
        description = cleanSourceSynopsis(
          $('meta[property="og:description"]').attr('content') ||
            $('meta[name="description"]').attr('content')
        );
      }
    } else if (lower === 'sushiscan') {
      const resolved = rewriteUrlToCurrentDomain('SushiScan', url);
      const { data: html } = await httpClient.get(resolved, { timeout: 6000 });
      const $ = cheerio.load(html);

      const rawDesc =
        $('.entry-content[itemprop="description"]').first().text() ||
        $('.synops').first().text() ||
        $('meta[property="og:description"]').attr('content') ||
        '';
      description = cleanSourceSynopsis(rawDesc);

      const rawGenres = $('.seriestugenre a, .infox .mgen a, .wd-full .mgen a')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      genres = translateGenres(rawGenres);
    } else if (lower === 'anime-sama') {
      const resolved = rewriteUrlToCurrentDomain('Anime-Sama', url).replace(
        /\/scan[^/]*\/[^/]+\/?$/i,
        '/'
      );
      const { data: html } = await httpClient.get(resolved, { timeout: 6000 });
      const $ = cheerio.load(html);

      $('h2').each((_, el) => {
        const heading = $(el).text().trim();
        if (!description && /^synopsis$/i.test(heading)) {
          description = cleanSourceSynopsis($(el).next().text());
        } else if (genres.length === 0 && /^genres?$/i.test(heading)) {
          const text = $(el).next().text().trim();
          if (text) {
            genres = translateGenres(text.split(/[,/•|-]+/));
          }
        }
      });
    } else if (lower.startsWith('mangadex')) {
      const idMatch = url.match(/\/title\/([0-9a-f-]{36})/i);
      if (idMatch) {
        const { data } = await httpClient.get(`https://api.mangadex.org/manga/${idMatch[1]}`, {
          headers: {
            'User-Agent': 'ScanAggregator/1.0 (personal-reader)',
            Accept: 'application/json',
          },
          timeout: 6000,
        });
        const attr = data?.data?.attributes;
        description = cleanSourceSynopsis(attr?.description?.fr || attr?.description?.en);
        const rawGenres = (attr?.tags || [])
          .filter((t) => t?.attributes?.group === 'genre')
          .map((t) => t?.attributes?.name?.en)
          .filter(Boolean);
        genres = translateGenres(rawGenres);
        if (Number.isInteger(attr?.year)) year = attr.year;
      }
    }
  } catch {
    // Source indisponible : on renvoie simplement null sans bloquer la fiche
  }

  const fallback =
    description || genres.length > 0
      ? { description, genres, year, provider: src }
      : null;

  sourceFallbackCache.set(cacheKey, fallback);
  return fallback;
}

function stripComicTitleNoise(rawTitle) {
  return String(rawTitle || '')
    .replace(/\s*\(scantrad[^)]*\)\s*/gi, '')
    .replace(/\s*(?:tome|vol\.?|volume|intégrale|integrale|n°|#)\s*\d+[\s\S]*$/i, '')
    .replace(/\s*\(\d{4}\)\s*$/g, '')
    .replace(/\s*[-–—:]\s*$/, '')
    .trim();
}

function humanizeCreatorSlug(slug) {
  return String(slug || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function formatPublisherName(raw) {
  const low = String(raw || '').toLowerCase();
  if (low === 'dc') return 'DC Comics';
  if (low === 'marvel') return 'Marvel';
  if (low === 'independant') return 'Indépendant';
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : null;
}

async function fetchWikipediaSummary(cleanTitle, lang = 'fr') {
  const host = lang === 'fr' ? 'fr.wikipedia.org' : 'en.wikipedia.org';
  const wikiHeaders = { 'User-Agent': 'ScanAggregator/1.0 (personal-reader)' };
  const suffix = lang === 'fr' ? 'comics' : 'comics';

  const queries = [`"${cleanTitle}" ${suffix}`, cleanTitle];
  let bestPageTitle = null;

  for (const q of queries) {
    try {
      const { data } = await httpClient.get(`https://${host}/w/api.php`, {
        params: {
          action: 'query',
          list: 'search',
          srsearch: q,
          srlimit: 5,
          format: 'json',
        },
        headers: wikiHeaders,
        timeout: 6000,
      });
      const hits = Array.isArray(data?.query?.search) ? data.query.search : [];
      if (hits.length === 0) continue;

      const normQ = normalize(cleanTitle);
      const ranked = hits
        .map((h) => {
          const scoreTitle = scoreTitleMatch(normQ, [h.title]);
          const snippet = `${h.title} ${h.snippet || ''}`.toLowerCase();
          const comicBoost =
            /comic|bande dessin|super-h|superhero|marvel|dc comics|image comics|vertigo|dark horse|scénaris|dessinateur|graphic novel/.test(
              snippet
            )
              ? 35
              : 0;
          return { title: h.title, score: scoreTitle + comicBoost };
        })
        .sort((a, b) => b.score - a.score);

      if (ranked[0] && ranked[0].score >= 55) {
        bestPageTitle = ranked[0].title;
        break;
      }
    } catch {
      // Essaie la requête suivante
    }
  }

  if (!bestPageTitle) return null;

  try {
    const { data } = await httpClient.get(`https://${host}/w/api.php`, {
      params: {
        action: 'query',
        prop: 'extracts',
        exintro: 1,
        explaintext: 1,
        redirects: 1,
        titles: bestPageTitle,
        format: 'json',
      },
      headers: wikiHeaders,
      timeout: 6000,
    });
    const pages = data?.query?.pages || {};
    const pageObj = Object.values(pages)[0];
    const extract = cleanDescription(pageObj?.extract);
    if (!extract || extract.length < 40) return null;

    return {
      description: extract.slice(0, 1400),
      siteUrl: `https://${host}/wiki/${encodeURIComponent(bestPageTitle.replace(/ /g, '_'))}`,
      provider: lang === 'fr' ? 'Wikipédia FR' : 'Wikipedia EN',
      lang,
    };
  } catch {
    return null;
  }
}

async function lookupComicsMetadata(rawTitle, mangaUrl = '') {
  const baseTitle = stripComicTitleNoise(rawTitle) || String(rawTitle || '').trim();
  const cacheKey = `comics::${normalize(baseTitle)}::${mangaUrl}`;
  const cached = metadataCache.get(cacheKey);
  if (cached) return { ...cached, cached: true };

  let nativeDesc = null;
  let publisher = null;
  let periodName = null;
  let writers = [];
  let pencillers = [];
  let year = null;
  let status = null;
  let siteUrl = mangaUrl || null;

  // 1. Métadonnées natives depuis Comics Tracker (éditeur, période, auteurs, année, description)
  if (mangaUrl && /comics-tracker/i.test(mangaUrl)) {
    try {
      const resolved = rewriteUrlToCurrentDomain('Comics Tracker', mangaUrl);
      const parsedUrl = new URL(resolved);
      const pathname = parsedUrl.pathname.replace(/\/+$/, '');
      if (
        pathname.startsWith('/guide/') ||
        pathname === '/avengers-doomsday' ||
        pathname.startsWith('/comics/') ||
        pathname.startsWith('/serie/') ||
        pathname.startsWith('/run/') ||
        pathname.startsWith('/period/')
      ) {
        const { data: html } = await httpClient.get(resolved, { timeout: 6500 });
        if (pathname.startsWith('/guide/') || pathname === '/avengers-doomsday') {
          const $g = cheerio.load(html);
          const metaDesc = cleanDescription(
            $g('meta[name="description"]').attr('content') ||
              $g('meta[property="og:description"]').attr('content')
          );
          if (metaDesc && !/ordres de lecture, éditions VF et catalogue Marvel, DC/i.test(metaDesc)) {
            nativeDesc = metaDesc;
          }
          periodName = 'Guide de lecture';
        }
        const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
        const pp = m ? JSON.parse(m[1]).props?.pageProps || {} : {};

        publisher = formatPublisherName(
          pp.publisher || pp.periodPublisher || pp.run?.publisher || pp.period?.publisher
        );
        periodName =
          pp.backLabel ||
          pp.periodName ||
          pp.period?.name ||
          pp.parentPeriod?.name ||
          null;
        if (pp.run?.description) nativeDesc = cleanDescription(pp.run.description);
        if (pp.serieInfo?.year) year = Number(pp.serieInfo.year) || null;
        if (!year && pp.edition?.release_date) {
          const y = Number.parseInt(String(pp.edition.release_date).slice(0, 4), 10);
          if (Number.isFinite(y) && y > 1930) year = y;
        }

        const issueSamples = Array.isArray(pp.sommaire)
          ? pp.sommaire
          : Array.isArray(pp.serieIssues)
            ? pp.serieIssues.slice(0, 5)
            : [];
        const writerSet = new Set();
        const pencillerSet = new Set();
        for (const iss of issueSamples) {
          for (const w of Array.isArray(iss?.writers) ? iss.writers : []) {
            writerSet.add(humanizeCreatorSlug(w));
          }
          for (const p of Array.isArray(iss?.pencillers) ? iss.pencillers : []) {
            pencillerSet.add(humanizeCreatorSlug(p));
          }
        }
        writers = Array.from(writerSet).slice(0, 4);
        pencillers = Array.from(pencillerSet).slice(0, 4);
      }
    } catch {
      // Continue avec Wikipédia
    }
  }

  // 2. Résumé en français via Wikipédia FR (puis Wikipédia EN si absent)
  let wiki = null;
  if (!nativeDesc && baseTitle.length >= 2) {
    wiki = await fetchWikipediaSummary(baseTitle, 'fr');
    if (!wiki) {
      wiki = await fetchWikipediaSummary(baseTitle, 'en');
    }
  }

  const genres = ['Comics'];
  if (publisher) genres.push(publisher);
  if (periodName && periodName !== publisher && !genres.includes(periodName)) {
    genres.push(periodName);
  }

  const payload = {
    found: Boolean(nativeDesc || wiki || publisher || writers.length > 0),
    provider: wiki?.provider || 'Comics Tracker',
    status,
    officialChapters: null,
    volumes: null,
    averageScore: null,
    countryOfOrigin: 'US',
    mediaType: 'comics',
    publisher,
    periodName,
    writers,
    pencillers,
    siteUrl: wiki?.siteUrl || siteUrl,
    malUrl: null,
    bannerImage: null,
    description: nativeDesc || wiki?.description || null,
    descriptionLang: nativeDesc || wiki?.lang === 'fr' ? 'fr' : wiki?.lang || null,
    genres,
    year,
    relations: [],
  };

  metadataCache.set(cacheKey, payload);
  return { ...payload, cached: false };
}

export async function lookupMangaMetadata(rawTitle, { source = '', mangaUrl = '' } = {}) {
  const cleanTitle = String(rawTitle || '').trim();
  const queryNorm = normalize(cleanTitle);
  if (!queryNorm) {
    return { found: false };
  }

  if (
    String(source || '').toLowerCase() === 'comics tracker' ||
    /comics-tracker/i.test(String(mangaUrl || ''))
  ) {
    return lookupComicsMetadata(cleanTitle, mangaUrl);
  }

  let basePayload = metadataCache.get(queryNorm);
  let fromCache = Boolean(basePayload);

  if (!basePayload) {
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
        // Aucun fournisseur officiel disponible
      }
    }

    basePayload = result || { found: false, provider: null, status: null, officialChapters: null };
    metadataCache.set(queryNorm, basePayload);
  }

  // Fallback sur la page de la source UNIQUEMENT si synopsis ou genres manquants
  const missingDescription = !basePayload.description;
  const missingGenres = !Array.isArray(basePayload.genres) || basePayload.genres.length === 0;

  if ((missingDescription || missingGenres) && source && mangaUrl) {
    const fb = await fetchFallbackFromSource(source, mangaUrl);
    if (fb) {
      return {
        ...basePayload,
        found: Boolean(basePayload.found || fb.description || fb.genres.length > 0),
        provider: basePayload.provider || fb.provider,
        description: basePayload.description || fb.description || null,
        genres: missingGenres ? fb.genres : basePayload.genres,
        year: basePayload.year || fb.year || null,
        cached: fromCache,
      };
    }
  }

  return { ...basePayload, cached: fromCache };
}

/**
 * Catalogue Découvrir / Tendances alimenté par AniList (cache TTL 15 min).
 */
export async function fetchDiscoverCatalog({ category = 'trending', genre = '', page = 1 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeGenre = String(genre || '').trim();
  const safeCategory = String(category || 'trending').trim();

  const cacheKey = `${safeCategory}::${safeGenre}::${safePage}`;
  const cached = discoverCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const variables = {
    page: safePage,
    perPage: 20,
    sort: ['TRENDING_DESC', 'POPULARITY_DESC'],
    genre: safeGenre || undefined,
    country: undefined,
    status: undefined,
  };

  if (safeCategory === 'popular_manga') {
    variables.country = 'JP';
    variables.sort = ['POPULARITY_DESC'];
  } else if (safeCategory === 'popular_manhwa') {
    variables.country = 'KR';
    variables.sort = ['POPULARITY_DESC'];
  } else if (safeCategory === 'top') {
    variables.sort = ['SCORE_DESC', 'POPULARITY_DESC'];
  } else if (safeCategory === 'finished') {
    variables.status = 'FINISHED';
    variables.sort = ['POPULARITY_DESC'];
  }

  const { data } = await httpClient.post(
    'https://graphql.anilist.co',
    {
      query: ANILIST_DISCOVER_QUERY,
      variables,
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      timeout: 8000,
    }
  );

  const pageData = data?.data?.Page;
  const mediaList = Array.isArray(pageData?.media) ? pageData.media : [];

  const items = mediaList.map((m) => ({
    id: m.id,
    title: m.title?.english || m.title?.romaji || 'Sans titre',
    romajiTitle: m.title?.romaji || null,
    cover: m.coverImage?.extraLarge || m.coverImage?.large || null,
    bannerImage: m.bannerImage || null,
    status: m.status || null,
    chapters: Number.isInteger(m.chapters) ? m.chapters : null,
    volumes: Number.isInteger(m.volumes) ? m.volumes : null,
    averageScore: Number.isFinite(m.averageScore) ? m.averageScore : null,
    countryOfOrigin: m.countryOfOrigin || null,
    year: m.startDate?.year || null,
    genres: translateGenres(m.genres),
    description: cleanDescription(m.description),
    siteUrl: m.siteUrl || null,
  }));

  const payload = {
    category: safeCategory,
    genre: safeGenre,
    page: pageData?.pageInfo?.currentPage || safePage,
    hasNextPage: Boolean(pageData?.pageInfo?.hasNextPage),
    items,
  };

  discoverCache.set(cacheKey, payload);
  return { ...payload, cached: false };
}

/**
 * Traduit un texte (ex. synopsis AniList EN) vers le français avec cache 12h.
 * Utilise l'endpoint public Google Translate GTX + fallback MyMemory (0 clé API).
 */
export async function translateTextToFrench(rawText) {
  const clean = String(rawText || '').trim().slice(0, 3000);
  if (!clean) {
    throw new Error('Texte vide à traduire.');
  }

  const cached = translateCache.get(clean);
  if (cached) {
    return { translated: cached, cached: true };
  }

  // 1. Google Translate endpoint public GTX (rapide et gère bien les paragraphes)
  try {
    const { data } = await httpClient.get('https://translate.googleapis.com/translate_a/single', {
      params: {
        client: 'gtx',
        sl: 'auto',
        tl: 'fr',
        dt: 't',
        q: clean,
      },
      timeout: 7000,
    });

    if (Array.isArray(data) && Array.isArray(data[0])) {
      const translated = data[0]
        .map((seg) => (Array.isArray(seg) ? seg[0] : ''))
        .join('')
        .trim();
      if (translated) {
        translateCache.set(clean, translated);
        return { translated, cached: false };
      }
    }
  } catch {
    // Fallback MyMemory ci-dessous
  }

  // 2. Fallback MyMemory (par morceaux <= 450 caractères)
  const chunks = [];
  let cursor = clean;
  while (cursor.length > 0) {
    if (cursor.length <= 450) {
      chunks.push(cursor);
      break;
    }
    let cut = cursor.lastIndexOf('. ', 450);
    if (cut < 120) cut = cursor.lastIndexOf(' ', 450);
    if (cut < 80) cut = 450;
    chunks.push(cursor.slice(0, cut + 1).trim());
    cursor = cursor.slice(cut + 1).trim();
  }

  const translatedParts = [];
  for (const part of chunks.slice(0, 6)) {
    const { data } = await httpClient.get('https://api.mymemory.translated.net/get', {
      params: { q: part, langpair: 'en|fr' },
      timeout: 7000,
    });
    const text = data?.responseData?.translatedText;
    if (!text) throw new Error('Traduction indisponible pour le moment.');
    translatedParts.push(text.trim());
  }

  const translated = translatedParts.join(' ').trim();
  translateCache.set(clean, translated);
  return { translated, cached: false };
}

/**
 * Génère des recommandations personnalisées via AniList à partir des séries favorites / mieux notées.
 */
export async function fetchPersonalizedRecommendations(seedTitles = []) {
  const seeds = Array.from(
    new Set(
      (Array.isArray(seedTitles) ? seedTitles : [])
        .map((t) => String(t || '').trim())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 4);

  if (seeds.length === 0) {
    return { seeds: [], items: [] };
  }

  const cacheKey = seeds.map((s) => normalize(s)).sort().join('||');
  const cached = recsCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const seedNorms = new Set(seeds.map((s) => normalize(s)));
  const recMap = new Map();

  await Promise.allSettled(
    seeds.map(async (seedTitle) => {
      const { data } = await httpClient.post(
        'https://graphql.anilist.co',
        {
          query: ANILIST_RECS_QUERY,
          variables: { search: seedTitle },
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          timeout: 7000,
        }
      );

      const media = data?.data?.Media;
      const nodes = Array.isArray(media?.recommendations?.nodes)
        ? media.recommendations.nodes
        : [];
      const sourceLabel = media?.title?.english || media?.title?.romaji || seedTitle;

      for (const node of nodes) {
        const m = node?.mediaRecommendation;
        if (!m || m.type !== 'MANGA' || m.format === 'NOVEL' || m.isAdult) continue;
        const recTitle = m.title?.english || m.title?.romaji;
        if (!recTitle) continue;
        if (seedNorms.has(normalize(recTitle))) continue;

        const existing = recMap.get(m.id);
        const recWeight = Math.max(1, Number(node.rating) || 1);
        if (existing) {
          existing._score += recWeight + 25;
          if (!existing.recommendedBecause.includes(sourceLabel)) {
            existing.recommendedBecause.push(sourceLabel);
          }
        } else {
          recMap.set(m.id, {
            id: m.id,
            title: recTitle,
            romajiTitle: m.title?.romaji || null,
            cover: m.coverImage?.extraLarge || m.coverImage?.large || null,
            status: m.status || null,
            chapters: Number.isInteger(m.chapters) ? m.chapters : null,
            averageScore: Number.isFinite(m.averageScore) ? m.averageScore : null,
            countryOfOrigin: m.countryOfOrigin || null,
            year: m.startDate?.year || null,
            genres: translateGenres(m.genres),
            siteUrl: m.siteUrl || null,
            recommendedBecause: [sourceLabel],
            _score: recWeight + (Number(m.averageScore) || 0) * 0.2,
          });
        }
      }
    })
  );

  const items = Array.from(recMap.values())
    .sort((a, b) => b._score - a._score)
    .slice(0, 20)
    .map(({ _score, ...rest }) => rest);

  const payload = { seeds, items };
  recsCache.set(cacheKey, payload);
  return { ...payload, cached: false };
}
