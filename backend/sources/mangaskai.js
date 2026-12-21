import * as cheerio from 'cheerio';
import { httpClient, runWithConcurrency } from '../utils/http.js';
import { summarizeEntries } from '../utils/chapters.js';
import { chaptersCache } from '../utils/cache.js';
import { getSourceBaseUrl, rewriteUrlToCurrentDomain } from '../config/domains.js';

const getBaseUrl = () => getSourceBaseUrl('MangasKaï');

function toAbsoluteUrl(rawUrl) {
  if (!rawUrl) return null;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
  return `${getBaseUrl()}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
}

function parseChapterNumberFromUrl(href) {
  const match = String(href).match(/\/(?:chapitre|tome|volume)-([0-9]+(?:[.-][0-9]+)*)\/?$/i);
  if (!match) return null;
  const parts = match[1].split(/[.-]/);
  const normalized = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : parts[0];
  const num = Number.parseFloat(normalized);
  return Number.isFinite(num) ? num : null;
}

function isTomeSlug(slugOrHref) {
  return /(?:^|\/)(?:tome|volume)-/i.test(String(slugOrHref || ''));
}

function extractChaptersFromHtml(html, mangaUrl) {
  const $ = cheerio.load(html);
  const slugMatch = String(mangaUrl).match(/\/manga\/([^/]+)/);
  const slug = slugMatch ? slugMatch[1] : null;
  const cleanMangaBase = String(mangaUrl).replace(/\/+$/, '');

  const chaptersByNumber = new Map();

  // 1. Payload Nuxt (__NUXT_DATA__) : contient 100 % des chapitres/tomes + leur date Unix exacte
  const nuxtRaw = $('#__NUXT_DATA__').text();
  if (nuxtRaw) {
    try {
      const arr = JSON.parse(nuxtRaw);
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (
            !item ||
            typeof item !== 'object' ||
            Array.isArray(item) ||
            typeof item.slug !== 'number' ||
            typeof item.date !== 'number'
          ) {
            continue;
          }

          const rawSlug = arr[item.slug];
          if (
            typeof rawSlug !== 'string' ||
            !/^(?:chapitre|tome|volume)-[0-9]+(?:-[0-9]+)*$/i.test(rawSlug)
          ) {
            continue;
          }

          const number = parseChapterNumberFromUrl(`/${rawSlug}/`);
          if (number === null) continue;

          const tome = isTomeSlug(rawSlug);
          const rawName = typeof item.nom === 'number' ? arr[item.nom] : null;
          const rawExt = typeof item.ext === 'number' ? arr[item.ext] : null;
          const baseTitle =
            typeof rawName === 'string' && rawName.trim()
              ? rawName.trim()
              : `${tome ? 'Tome' : 'Chapitre'} ${number}`;
          const subtitle = typeof rawExt === 'string' && rawExt.trim() ? rawExt.trim() : '';
          const fullTitle =
            subtitle && !baseTitle.toLowerCase().includes(subtitle.toLowerCase())
              ? `${baseTitle} — ${subtitle}`
              : baseTitle;

          const rawTimestamp = arr[item.date];
          let isoDate = null;
          if (typeof rawTimestamp === 'number' && rawTimestamp > 1_000_000_000) {
            isoDate = new Date(rawTimestamp * 1000).toISOString();
          } else if (typeof rawTimestamp === 'string' && !Number.isNaN(Date.parse(rawTimestamp))) {
            isoDate = new Date(rawTimestamp).toISOString();
          }

          if (!chaptersByNumber.has(number)) {
            chaptersByNumber.set(number, {
              number,
              kind: tome ? 'tome' : 'chapter',
              title: fullTitle,
              url: `${cleanMangaBase}/${rawSlug}/`,
              date: isoDate,
            });
          }
        }
      }
    } catch {
      // Fallback regex / DOM ci-dessous si la structure Nuxt change
    }
  }

  // 2. Fallback liens rendus dans le DOM
  $('a[href*="chapitre-"], a[href*="tome-"], a[href*="volume-"]').each((_, el) => {
    const rawHref = $(el).attr('href');
    if (!rawHref) return;
    if (slug && !rawHref.includes(`/manga/${slug}/`)) return;

    const number = parseChapterNumberFromUrl(rawHref);
    if (number === null) return;

    const tome = isTomeSlug(rawHref);
    const absUrl = toAbsoluteUrl(rawHref);
    if (!chaptersByNumber.has(number)) {
      chaptersByNumber.set(number, {
        number,
        kind: tome ? 'tome' : 'chapter',
        title: `${tome ? 'Tome' : 'Chapitre'} ${number}`,
        url: absUrl,
        date: null,
      });
    }
  });

  // 3. Fallback regex dans __NUXT_DATA__ si besoin
  if (chaptersByNumber.size === 0 && nuxtRaw) {
    for (const match of nuxtRaw.matchAll(/(chapitre|tome|volume)-([0-9]+(?:-[0-9]+)?)/gi)) {
      const prefix = match[1].toLowerCase();
      const rawSlugPart = match[2];
      const number = Number.parseFloat(rawSlugPart.replace(/-/g, '.'));
      if (!Number.isFinite(number)) continue;

      const tome = prefix !== 'chapitre';
      if (!chaptersByNumber.has(number)) {
        chaptersByNumber.set(number, {
          number,
          kind: tome ? 'tome' : 'chapter',
          title: `${tome ? 'Tome' : 'Chapitre'} ${number}`,
          url: `${cleanMangaBase}/${prefix}-${rawSlugPart}/`,
          date: null,
        });
      }
    }
  }

  return Array.from(chaptersByNumber.values()).sort((a, b) => a.number - b.number);
}

export const mangaskaiSource = {
  name: 'MangasKaï',
  get baseUrl() {
    return getBaseUrl();
  },

  async search(query) {
    const baseUrl = getBaseUrl();
    const { data: html } = await httpClient.get(`${baseUrl}/catalogue/`, {
      params: { q: query },
      headers: { Referer: `${baseUrl}/catalogue/` },
    });

    const $ = cheerio.load(html);
    const byUrl = new Map();

    $('a[href^="/manga/"]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || !/^\/manga\/[^/]+\/$/.test(href)) return;

      const absUrl = toAbsoluteUrl(href);
      if (!byUrl.has(absUrl)) {
        byUrl.set(absUrl, { title: '', url: absUrl, cover: null });
      }
      const entry = byUrl.get(absUrl);

      const img = $(el).find('img').attr('src') || $(el).find('img').attr('data-src');
      if (img && !entry.cover) {
        entry.cover = toAbsoluteUrl(img);
      }

      const text = $(el).text().trim().replace(/\s+/g, ' ');
      // Ignore les notes purement numériques type "4,7" ou "4.5"
      if (text && !/^\d+[,.]\d+$/.test(text) && text.length > entry.title.length) {
        entry.title = text;
      }
    });

    const lowerQuery = String(query || '').trim().toLowerCase();
    const candidates = Array.from(byUrl.values())
      .filter((item) => item.title)
      .sort((a, b) => {
        const la = a.title.toLowerCase();
        const lb = b.title.toLowerCase();
        const sa = la === lowerQuery ? 2 : la.startsWith(lowerQuery) ? 1 : 0;
        const sb = lb === lowerQuery ? 2 : lb.startsWith(lowerQuery) ? 1 : 0;
        return sb - sa;
      })
      .slice(0, 4);

    const enriched = [];
    await runWithConcurrency(candidates, 3, async (item) => {
      let summary = {
        latestChapterNumber: 0,
        latestTomeNumber: 0,
        totalChapters: 0,
        unitKind: 'chapter',
      };
      try {
        const { data: mangaHtml } = await httpClient.get(item.url, {
          headers: { Referer: `${baseUrl}/catalogue/` },
          timeout: 6000,
        });
        const chapters = extractChaptersFromHtml(mangaHtml, item.url);
        if (chapters.length > 0) {
          chaptersCache.set(`mangaskaï::${item.url}`, chapters);
        }
        summary = summarizeEntries(chapters);
      } catch {
        // On conserve le résultat même si le détail timeout
      }

      enriched.push({
        title: item.title,
        url: item.url,
        cover: item.cover,
        sourceName: 'MangasKaï',
        ...summary,
      });
    });

    return enriched;
  },

  async getChapters(mangaUrl) {
    const baseUrl = getBaseUrl();
    const resolvedUrl = rewriteUrlToCurrentDomain('MangasKaï', mangaUrl);
    const { data: html } = await httpClient.get(resolvedUrl, {
      headers: { Referer: `${baseUrl}/catalogue/` },
    });
    return extractChaptersFromHtml(html, resolvedUrl);
  },

  async getPages(chapterUrl) {
    const baseUrl = getBaseUrl();
    const resolvedUrl = rewriteUrlToCurrentDomain('MangasKaï', chapterUrl);
    const { data: html } = await httpClient.get(resolvedUrl, {
      headers: { Referer: `${baseUrl}/` },
    });

    const seen = new Set();
    const pages = [];

    // Les planches sont présentes dans le rendu SSR Nuxt sous /i/w/ (quel que soit le domaine actif)
    const escapedHost = new URL(baseUrl).host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const imgRegex = new RegExp(`https?:\\/\\/${escapedHost}\\/i\\/w\\/[^"'\\\\\\s<>]+`, 'g');
    const matches = html.match(imgRegex) || html.match(/https?:\/\/[^"'\\\s<>]+\/i\/w\/[^"'\\\s<>]+/g) || [];
    for (const url of matches) {
      if (!seen.has(url)) {
        seen.add(url);
        pages.push(url);
      }
    }

    // Fallback DOM si certaines images utilisent un autre chemin
    if (pages.length === 0) {
      const $ = cheerio.load(html);
      $('img').each((_, el) => {
        const raw = $(el).attr('data-src') || $(el).attr('src');
        if (!raw || raw.startsWith('data:') || raw.includes('/couvertures/') || raw.includes('/c/')) {
          return;
        }
        const abs = toAbsoluteUrl(raw);
        if (abs && !seen.has(abs)) {
          seen.add(abs);
          pages.push(abs);
        }
      });
    }

    return pages;
  },

  async browse({ category = 'latest', page = 1 } = {}) {
    const baseUrl = getBaseUrl();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const { data: html } = await httpClient.get(`${baseUrl}/catalogue/`, {
      params: { page: safePage },
      headers: { Referer: `${baseUrl}/catalogue/` },
      timeout: 10_000,
    });

    const $ = cheerio.load(html);
    const byUrl = new Map();

    $('a[href^="/manga/"]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || !/^\/manga\/[^/]+\/$/.test(href)) return;

      const absUrl = toAbsoluteUrl(href);
      if (!byUrl.has(absUrl)) {
        byUrl.set(absUrl, { title: '', url: absUrl, cover: null, rating: null });
      }
      const entry = byUrl.get(absUrl);

      const img = $(el).find('img').attr('src') || $(el).find('img').attr('data-src');
      if (img && !entry.cover) {
        entry.cover = toAbsoluteUrl(img);
      }

      const text = $(el).text().trim().replace(/\s+/g, ' ');
      if (/^\d+[,.]\d+$/.test(text)) {
        const score = Number.parseFloat(text.replace(',', '.'));
        if (Number.isFinite(score) && score > 0 && score <= 5) {
          entry.rating = Math.round(score * 20);
        }
      } else if (text && text.length > entry.title.length) {
        entry.title = text;
      }
    });

    const items = Array.from(byUrl.values())
      .filter((entry) => entry.title)
      .map((entry) => ({
        id: `mangaskai::${entry.url}`,
        title: entry.title,
        url: entry.url,
        sourceName: 'MangasKaï',
        referer: baseUrl,
        cover: entry.cover,
        bannerImage: null,
        description: null,
        countryOfOrigin: null,
        status: null,
        averageScore: entry.rating,
        year: null,
        chapters: null,
        genres: [],
      }));

    return {
      source: 'MangasKaï',
      category,
      page: safePage,
      hasNextPage: items.length >= 24,
      items,
    };
  },
};

export default mangaskaiSource;
