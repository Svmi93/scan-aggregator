import { httpClient } from '../utils/http.js';
import { summarizeEntries } from '../utils/chapters.js';

const API_BASE = 'https://api.mangadex.org';
const SITE_BASE = 'https://mangadex.org';
const COVERS_BASE = 'https://uploads.mangadex.org/covers';
// MangaDex demande officiellement un User-Agent applicatif dédié sur api.mangadex.org
const MANGADEX_HEADERS = {
  'User-Agent': 'ScanAggregator/1.0 (personal-reader)',
  Accept: 'application/json',
};

function pickBestTitle(titleObj, altTitles = []) {
  if (!titleObj || typeof titleObj !== 'object') return '';
  if (titleObj.fr) return titleObj.fr;
  const frAlt = altTitles.find((t) => t && t.fr)?.fr;
  if (frAlt) return frAlt;
  return titleObj.en || titleObj['ja-ro'] || titleObj['ko-ro'] || Object.values(titleObj)[0] || '';
}

function extractMangaId(mangaUrl) {
  const m = String(mangaUrl || '').match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
}

export const mangadexSource = {
  name: 'MangaDex (VF)',
  baseUrl: SITE_BASE,

  async search(query) {
    const params = new URLSearchParams();
    params.set('title', query);
    params.set('limit', '8');
    params.append('availableTranslatedLanguage[]', 'fr');
    params.append('includes[]', 'cover_art');
    params.set('order[relevance]', 'desc');
    params.append('contentRating[]', 'safe');
    params.append('contentRating[]', 'suggestive');
    params.append('contentRating[]', 'erotica');

    const { data } = await httpClient.get(`${API_BASE}/manga?${params.toString()}`, {
      headers: MANGADEX_HEADERS,
      timeout: 10_000,
    });

    const list = Array.isArray(data?.data) ? data.data : [];
    const results = [];

    for (const manga of list) {
      const id = manga?.id;
      const attr = manga?.attributes;
      if (!id || !attr) continue;

      const title = pickBestTitle(attr.title, attr.altTitles);
      if (!title) continue;

      const coverRel = (manga.relationships || []).find((r) => r.type === 'cover_art');
      const coverFile = coverRel?.attributes?.fileName;
      const cover = coverFile ? `${COVERS_BASE}/${id}/${coverFile}.512.jpg` : null;

      // Récupère rapidement le dernier numéro VF connu via aggregate (1 requête légère) ou lastChapter
      const rawLast = Number.parseFloat(attr.lastChapter);
      const latestChapterNumber = Number.isFinite(rawLast) ? rawLast : 0;

      results.push({
        title: title.trim(),
        url: `${SITE_BASE}/title/${id}`,
        cover,
        sourceName: 'MangaDex (VF)',
        latestChapterNumber,
        latestTomeNumber: 0,
        totalChapters: Math.floor(latestChapterNumber),
        unitKind: 'chapter',
      });
    }

    // Enrichit les 4 premiers résultats avec le vrai dernier chapitre VF disponible via /aggregate
    await Promise.allSettled(
      results.slice(0, 4).map(async (item) => {
        const id = extractMangaId(item.url);
        if (!id) return;
        const { data: agg } = await httpClient.get(
          `${API_BASE}/manga/${id}/aggregate?translatedLanguage[]=fr`,
          {
            headers: MANGADEX_HEADERS,
            timeout: 6000,
          }
        );
        const volumes = agg?.volumes || {};
        const entries = [];
        for (const vol of Object.values(volumes)) {
          const chaps = vol?.chapters || {};
          for (const chKey of Object.keys(chaps)) {
            const num = Number.parseFloat(chKey);
            if (Number.isFinite(num)) {
              entries.push({ number: num, kind: 'chapter' });
            }
          }
        }
        if (entries.length > 0) {
          Object.assign(item, summarizeEntries(entries));
        }
      })
    );

    return results;
  },

  async getChapters(mangaUrl) {
    const mangaId = extractMangaId(mangaUrl);
    if (!mangaId) {
      throw new Error(`URL MangaDex invalide : ${mangaUrl}`);
    }

    const chaptersByNumber = new Map();
    let offset = 0;
    const limit = 100;
    let total = Infinity;

    // Pagine jusqu'à 500 chapitres VF (5 requêtes max)
    while (offset < total && offset < 500) {
      const feedParams = new URLSearchParams();
      feedParams.append('translatedLanguage[]', 'fr');
      feedParams.set('order[chapter]', 'asc');
      feedParams.set('limit', String(limit));
      feedParams.set('offset', String(offset));
      feedParams.append('contentRating[]', 'safe');
      feedParams.append('contentRating[]', 'suggestive');
      feedParams.append('contentRating[]', 'erotica');

      const { data } = await httpClient.get(`${API_BASE}/manga/${mangaId}/feed?${feedParams.toString()}`, {
        headers: MANGADEX_HEADERS,
        timeout: 10_000,
      });

      const list = Array.isArray(data?.data) ? data.data : [];
      total = Number(data?.total) || 0;
      if (list.length === 0) break;

      for (const ch of list) {
        const attr = ch?.attributes;
        if (!ch?.id || !attr) continue;
        // Ignore les chapitres hébergés uniquement sur un site externe sans pages MangaDex
        if (attr.externalUrl && (!attr.pages || attr.pages === 0)) continue;

        const rawNum = attr.chapter ?? '0';
        const number = Number.parseFloat(rawNum);
        if (!Number.isFinite(number)) continue;

        const subTitle = attr.title ? String(attr.title).trim() : '';
        const title = subTitle ? `Chapitre ${rawNum} — ${subTitle}` : `Chapitre ${rawNum}`;
        const date = attr.publishAt || attr.readableAt || attr.updatedAt || null;

        // En cas de plusieurs teams pour le même chapitre, garde celui qui a le plus de pages
        const existing = chaptersByNumber.get(number);
        const pageCount = Number(attr.pages) || 0;
        if (!existing || pageCount > existing._pages) {
          chaptersByNumber.set(number, {
            number,
            kind: 'chapter',
            title,
            url: `${SITE_BASE}/chapter/${ch.id}`,
            date,
            _pages: pageCount,
          });
        }
      }

      offset += limit;
    }

    return Array.from(chaptersByNumber.values())
      .map(({ _pages: _p, ...rest }) => rest)
      .sort((a, b) => a.number - b.number);
  },

  async getPages(chapterUrl) {
    const chapterId = extractMangaId(chapterUrl);
    if (!chapterId) {
      throw new Error(`URL de chapitre MangaDex invalide : ${chapterUrl}`);
    }

    const { data } = await httpClient.get(`${API_BASE}/at-home/server/${chapterId}`, {
      headers: MANGADEX_HEADERS,
      timeout: 10_000,
    });

    const baseUrl = data?.baseUrl;
    const hash = data?.chapter?.hash;
    // Utilise dataSaver si dispo pour économiser la bande passante sur mobile/école, sinon data
    const files =
      Array.isArray(data?.chapter?.data) && data.chapter.data.length > 0
        ? { dir: 'data', list: data.chapter.data }
        : { dir: 'data-saver', list: data?.chapter?.dataSaver || [] };

    if (!baseUrl || !hash || !Array.isArray(files.list)) {
      return [];
    }

    return files.list.map((filename) => `${baseUrl}/${files.dir}/${hash}/${filename}`);
  },

  async browse({ category = 'popular', page = 1 } = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const limit = 24;
    const offset = (safePage - 1) * limit;

    const params = new URLSearchParams();
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    params.append('availableTranslatedLanguage[]', 'fr');
    params.append('includes[]', 'cover_art');
    params.append('contentRating[]', 'safe');
    params.append('contentRating[]', 'suggestive');
    params.append('contentRating[]', 'erotica');

    if (category === 'latest') {
      params.set('order[latestUploadedChapter]', 'desc');
    } else if (category === 'top') {
      params.set('order[rating]', 'desc');
    } else {
      params.set('order[followedCount]', 'desc');
    }

    if (category === 'popular_manga') {
      params.append('originalLanguage[]', 'ja');
    } else if (category === 'popular_manhwa') {
      params.append('originalLanguage[]', 'ko');
      params.append('originalLanguage[]', 'zh');
      params.append('originalLanguage[]', 'zh-hk');
    } else if (category === 'finished') {
      params.append('status[]', 'completed');
    }

    const { data } = await httpClient.get(`${API_BASE}/manga?${params.toString()}`, {
      headers: MANGADEX_HEADERS,
      timeout: 10_000,
    });

    const list = Array.isArray(data?.data) ? data.data : [];
    const total = Number(data?.total) || 0;

    const mapLang = (l) => {
      if (l === 'ja') return 'JP';
      if (l === 'ko') return 'KR';
      if (l === 'zh' || l === 'zh-hk') return 'CN';
      return null;
    };

    const mapStatus = (s) => {
      if (s === 'completed') return 'FINISHED';
      if (s === 'ongoing') return 'RELEASING';
      if (s === 'hiatus') return 'HIATUS';
      if (s === 'cancelled') return 'CANCELLED';
      return null;
    };

    const items = list
      .map((manga) => {
        const id = manga?.id;
        const attr = manga?.attributes;
        if (!id || !attr) return null;

        const title = pickBestTitle(attr.title, attr.altTitles);
        if (!title) return null;

        const coverRel = (manga.relationships || []).find((r) => r.type === 'cover_art');
        const coverFile = coverRel?.attributes?.fileName;
        const cover = coverFile ? `${COVERS_BASE}/${id}/${coverFile}.512.jpg` : null;
        const desc = attr.description?.fr || attr.description?.en || null;
        const genres = (attr.tags || [])
          .filter((t) => t?.attributes?.group === 'genre')
          .map((t) => t?.attributes?.name?.fr || t?.attributes?.name?.en)
          .filter(Boolean)
          .slice(0, 4);

        const rawLast = Number.parseFloat(attr.lastChapter);

        return {
          id: `mangadex::${id}`,
          title: title.trim(),
          url: `${SITE_BASE}/title/${id}`,
          sourceName: 'MangaDex (VF)',
          referer: SITE_BASE,
          cover,
          bannerImage: null,
          description: desc ? String(desc).replace(/\s+/g, ' ').trim() : null,
          countryOfOrigin: mapLang(attr.originalLanguage),
          status: mapStatus(attr.status),
          averageScore: null,
          year: attr.year || null,
          chapters: Number.isFinite(rawLast) && rawLast > 0 ? rawLast : null,
          genres,
        };
      })
      .filter(Boolean);

    return {
      source: 'MangaDex (VF)',
      category,
      page: safePage,
      hasNextPage: offset + list.length < total && offset + limit < 2000,
      items,
    };
  },
};

export default mangadexSource;
