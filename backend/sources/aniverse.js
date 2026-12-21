import { httpClient, runWithConcurrency } from '../utils/http.js';
import { summarizeEntries } from '../utils/chapters.js';
import { chaptersCache } from '../utils/cache.js';
import { getSourceBaseUrl, rewriteUrlToCurrentDomain } from '../config/domains.js';

const getBaseUrl = () => getSourceBaseUrl('Aniverse');

function extractNextFlightData(html) {
  const chunks = [];
  for (const match of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try {
      chunks.push(JSON.parse(`"${match[1]}"`));
    } catch {
      // Ignore les chunks malformés
    }
  }
  return chunks.join('');
}

function extractSlug(mangaUrl) {
  const match = String(mangaUrl).match(/\/manga\/([^/?#]+)/);
  return match ? match[1] : null;
}

export const aniverseSource = {
  name: 'Aniverse',
  get baseUrl() {
    return getBaseUrl();
  },

  async search(query) {
    const baseUrl = getBaseUrl();
    const { data } = await httpClient.get(`${baseUrl}/api/anime/search`, {
      params: { media: 'manga', q: query },
      headers: { Referer: `${baseUrl}/search?media=manga` },
    });

    const items = Array.isArray(data?.data) ? data.data : Array.isArray(data?.items) ? data.items : [];
    const candidates = items
      .filter((item) => item?.slug && (item.title || item.titleEnglish || item.titleRomaji))
      .slice(0, 4);

    const results = [];

    // Récupère le découpage réel (tomes vs chapitres) sur la fiche manga
    await runWithConcurrency(candidates, 3, async (item) => {
      const title = item.title || item.titleEnglish || item.titleRomaji;
      const mangaUrl = `${baseUrl}/manga/${item.slug}`;

      let summary = {
        latestChapterNumber: 0,
        latestTomeNumber: 0,
        totalChapters: 0,
        unitKind: 'chapter',
      };

      try {
        const chapters = await aniverseSource.getChapters(mangaUrl);
        if (chapters.length > 0) {
          chaptersCache.set(`aniverse::${mangaUrl}`, chapters);
          summary = summarizeEntries(chapters);
        }
      } catch {
        // Fallback rapide sur /api/manga/card-info si la fiche échoue
        if (item.id) {
          try {
            const { data: cardData } = await httpClient.get(`${baseUrl}/api/manga/card-info`, {
              params: { id: item.id },
              headers: { Referer: `${baseUrl}/search?media=manga` },
              timeout: 4000,
            });
            const count = Number(cardData?.chapters) || 0;
            summary = {
              latestChapterNumber: count,
              latestTomeNumber: 0,
              totalChapters: count,
              unitKind: 'chapter',
            };
          } catch {
            // Garde 0
          }
        }
      }

      results.push({
        title: String(title).trim(),
        url: mangaUrl,
        cover: item.image || null,
        sourceName: 'Aniverse',
        ...summary,
      });
    });

    return results;
  },

  async getChapters(mangaUrl) {
    const baseUrl = getBaseUrl();
    const resolvedUrl = rewriteUrlToCurrentDomain('Aniverse', mangaUrl);
    const slug = extractSlug(resolvedUrl);
    if (!slug) {
      throw new Error(`URL Aniverse invalide : ${mangaUrl}`);
    }

    const { data: html } = await httpClient.get(resolvedUrl, {
      headers: { Referer: `${baseUrl}/manga` },
    });

    const flight = extractNextFlightData(html);
    const chaptersMap = new Map();

    // Supporte les chapitres classiques ET les tomes ("kind":"tome"), avec ou sans "previewImage".
    // Les recommandations latérales n'ont jamais la clé "title", donc elles sont automatiquement exclues.
    const itemRegex =
      /\{"id":"([0-9a-f-]{36})","number":"([0-9.]+)"(?:,"kind":"([^"]*)")?,"title":"((?:[^"\\]|\\.)*)","updatedAt":"([^"]*)"(?:,"previewImage":(?:"[^"]*"|null))?\}/g;

    for (const match of flight.matchAll(itemRegex)) {
      const [, id, rawNum, rawKind, rawTitle, updatedAt] = match;
      const number = Number.parseFloat(rawNum);
      if (!Number.isFinite(number)) continue;

      const isTome = String(rawKind || '').toLowerCase() === 'tome';
      const unitLabel = isTome ? 'Tome' : 'Chapitre';

      let cleanTitle = '';
      try {
        cleanTitle = rawTitle ? JSON.parse(`"${rawTitle}"`).trim() : '';
      } catch {
        cleanTitle = rawTitle.trim();
      }

      if (!chaptersMap.has(id)) {
        chaptersMap.set(id, {
          number,
          kind: isTome ? 'tome' : 'chapter',
          title: cleanTitle ? `${unitLabel} ${rawNum} — ${cleanTitle}` : `${unitLabel} ${rawNum}`,
          url: `${baseUrl}/read/${slug}/${id}`,
          date: updatedAt || null,
        });
      }
    }

    // Fallback si la structure JSON change légèrement (ordre de clés différent)
    if (chaptersMap.size === 0) {
      const fallbackRegex =
        /"chapters":\[((?:\{"id":"[0-9a-f-]{36}"[^[\]]*\},?)+)\]/g;
      for (const arrMatch of flight.matchAll(fallbackRegex)) {
        try {
          const parsed = JSON.parse(`[${arrMatch[1]}]`);
          for (const ch of parsed) {
            const number = Number.parseFloat(ch.number);
            if (!ch.id || !Number.isFinite(number)) continue;
            const isTome = String(ch.kind || '').toLowerCase() === 'tome';
            const unitLabel = isTome ? 'Tome' : 'Chapitre';
            chaptersMap.set(ch.id, {
              number,
              kind: isTome ? 'tome' : 'chapter',
              title: ch.title ? `${unitLabel} ${ch.number} — ${ch.title}` : `${unitLabel} ${ch.number}`,
              url: `${baseUrl}/read/${slug}/${ch.id}`,
              date: ch.updatedAt || null,
            });
          }
        } catch {
          // Ignore les blocs incomplets
        }
      }
    }

    return Array.from(chaptersMap.values()).sort((a, b) => a.number - b.number);
  },

  async getPages(chapterUrl) {
    const baseUrl = getBaseUrl();
    const resolvedUrl = rewriteUrlToCurrentDomain('Aniverse', chapterUrl);
    const { data: html } = await httpClient.get(resolvedUrl, {
      headers: { Referer: `${baseUrl}/manga` },
    });

    const flight = extractNextFlightData(html);
    const pagesBlockMatch = flight.match(/"pages":\[(\{[\s\S]*?\})\]/);
    if (!pagesBlockMatch) {
      return [];
    }

    try {
      const pages = JSON.parse(`[${pagesBlockMatch[1]}]`);
      return pages.map((p) => p?.src).filter((src) => typeof src === 'string' && src.startsWith('http'));
    } catch {
      const urls = [];
      const seen = new Set();
      for (const m of pagesBlockMatch[1].matchAll(/"src":"(https?:\/\/[^"]+)"/g)) {
        if (!seen.has(m[1])) {
          seen.add(m[1]);
          urls.push(m[1]);
        }
      }
      return urls;
    }
  },

  async browse({ category = 'popular', page = 1 } = {}) {
    const baseUrl = getBaseUrl();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const { data } = await httpClient.get(`${baseUrl}/api/anime/search`, {
      params: { media: 'manga', page: safePage },
      headers: { Referer: `${baseUrl}/manga` },
      timeout: 10_000,
    });

    const rawList = Array.isArray(data?.data) ? data.data : [];
    const pageSize = Number(data?.pageSize) || 28;
    const total = Number(data?.total) || 0;

    const mapOrigin = (t) => {
      const low = String(t || '').toLowerCase();
      if (low.includes('manhwa')) return 'KR';
      if (low.includes('manhua')) return 'CN';
      if (low.includes('manga')) return 'JP';
      return null;
    };

    const mapStatus = (s) => {
      const low = String(s || '').toLowerCase();
      if (low.includes('finish') || low.includes('complet')) return 'FINISHED';
      if (low.includes('hiatus') || low.includes('pause')) return 'HIATUS';
      if (low.includes('releas') || low.includes('ongo')) return 'RELEASING';
      return null;
    };

    const stripHtml = (html) =>
      String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    let items = rawList
      .filter((item) => item?.slug && (item.title || item.titleEnglish || item.titleRomaji))
      .map((item) => {
        const title = String(item.title || item.titleEnglish || item.titleRomaji).trim();
        const url = `${baseUrl}/manga/${item.slug}`;
        const rawRating = Number(item.rating);
        const averageScore =
          Number.isFinite(rawRating) && rawRating > 0
            ? rawRating <= 10
              ? Math.round(rawRating * 10)
              : Math.round(rawRating)
            : null;
        return {
          id: `aniverse::${item.slug}`,
          title,
          romajiTitle: item.titleRomaji || null,
          url,
          sourceName: 'Aniverse',
          referer: baseUrl,
          cover: item.image || null,
          bannerImage: item.coverImage || null,
          description: stripHtml(item.description) || null,
          countryOfOrigin: mapOrigin(item.type),
          status: mapStatus(item.status),
          averageScore,
          year: item.year || null,
          chapters: null,
          genres: [],
        };
      });

    if (category === 'popular_manga') {
      items = items.filter((i) => !i.countryOfOrigin || i.countryOfOrigin === 'JP');
    } else if (category === 'popular_manhwa') {
      items = items.filter((i) => i.countryOfOrigin === 'KR' || i.countryOfOrigin === 'CN');
    } else if (category === 'finished') {
      items = items.filter((i) => i.status === 'FINISHED');
    }

    return {
      source: 'Aniverse',
      category,
      page: safePage,
      hasNextPage: total > 0 ? safePage * pageSize < total : rawList.length >= pageSize,
      items,
    };
  },
};

export default aniverseSource;
