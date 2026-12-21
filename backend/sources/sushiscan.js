import * as cheerio from 'cheerio';
import { httpClient, runWithConcurrency } from '../utils/http.js';
import { summarizeEntries } from '../utils/chapters.js';
import { chaptersCache } from '../utils/cache.js';
import { getSourceBaseUrl, rewriteUrlToCurrentDomain } from '../config/domains.js';

const getBaseUrl = () => getSourceBaseUrl('SushiScan');

const FRENCH_MONTHS = {
  janvier: 0,
  'janv.': 0,
  fevrier: 1,
  février: 1,
  'fev.': 1,
  'fév.': 1,
  mars: 2,
  avril: 3,
  'avr.': 3,
  mai: 4,
  juin: 5,
  juillet: 6,
  'juil.': 6,
  aout: 7,
  août: 7,
  septembre: 8,
  'sept.': 8,
  octobre: 9,
  'oct.': 9,
  novembre: 10,
  'nov.': 10,
  decembre: 11,
  décembre: 11,
  'dec.': 11,
  'déc.': 11,
};

function parseFrenchDate(rawText) {
  if (!rawText) return null;
  const cleaned = String(rawText).trim().toLowerCase().replace(/\s+/g, ' ');
  const match = cleaned.match(/^(\d{1,2})\s+([a-zàâäéèêëîïôöùûüç.]+)\s+(\d{4})$/);
  if (match) {
    const day = Number.parseInt(match[1], 10);
    const month = FRENCH_MONTHS[match[2]];
    const year = Number.parseInt(match[3], 10);
    if (month !== undefined && day >= 1 && day <= 31 && year >= 1990) {
      return new Date(Date.UTC(year, month, day, 12, 0, 0)).toISOString();
    }
  }
  const fallback = Date.parse(rawText);
  return Number.isNaN(fallback) ? null : new Date(fallback).toISOString();
}

function extractNumber(text) {
  const match = String(text || '').match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return null;
  const num = Number.parseFloat(match[1].replace(',', '.'));
  return Number.isFinite(num) ? num : null;
}

function toAbsoluteUrl(rawUrl) {
  if (!rawUrl) return null;
  const trimmed = String(rawUrl).trim();
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return `${getBaseUrl()}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

export const sushiscanSource = {
  name: 'SushiScan',
  get baseUrl() {
    return getBaseUrl();
  },

  async search(query) {
    const baseUrl = getBaseUrl();
    const { data: html } = await httpClient.get(`${baseUrl}/`, {
      params: { s: query },
      headers: { Referer: `${baseUrl}/` },
    });

    const $ = cheerio.load(html);
    const seen = new Set();
    const results = [];

    $('.bs .bsx a').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || !href.includes('/catalogue/')) return;

      const absUrl = toAbsoluteUrl(href);
      if (!absUrl || seen.has(absUrl)) return;

      const title =
        $(el).find('.tt').text().trim() ||
        $(el).attr('title')?.trim() ||
        '';
      if (!title) return;

      const cover = toAbsoluteUrl(
        $(el).find('img').attr('data-src') ||
          $(el).find('img').attr('data-lazy-src') ||
          $(el).find('img').attr('src')
      );
      const epText = $(el).find('.epxs').text().trim();
      const epNum = extractNumber(epText) || 0;
      const isTome = /^(?:volume|vol\.?|tome)\b/i.test(epText);

      seen.add(absUrl);
      results.push({
        title,
        url: absUrl,
        cover,
        sourceName: 'SushiScan',
        latestChapterNumber: isTome ? 0 : epNum,
        latestTomeNumber: isTome ? epNum : 0,
        totalChapters: Math.floor(epNum),
        unitKind: isTome ? 'tome' : 'chapter',
      });
    });

    const lowerQuery = String(query || '').trim().toLowerCase();
    const candidates = results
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
      try {
        const chapters = await sushiscanSource.getChapters(item.url);
        if (chapters.length > 0) {
          chaptersCache.set(`sushiscan::${item.url}`, chapters);
          enriched.push({
            ...item,
            ...summarizeEntries(chapters),
          });
          return;
        }
      } catch {
        // Fallback sur le badge .epxs déjà extrait de la carte de recherche
      }
      enriched.push(item);
    });

    return enriched;
  },

  async getChapters(mangaUrl) {
    const baseUrl = getBaseUrl();
    const resolvedUrl = rewriteUrlToCurrentDomain('SushiScan', mangaUrl);
    const { data: html } = await httpClient.get(resolvedUrl, {
      headers: { Referer: `${baseUrl}/` },
    });

    const $ = cheerio.load(html);
    const chapters = [];
    const seenUrls = new Set();

    $('#chapterlist li').each((_, li) => {
      const a = $(li).find('a').first();
      const absUrl = toAbsoluteUrl(a.attr('href'));
      if (!absUrl || seenUrls.has(absUrl)) return;

      const rawLabel =
        $(li).find('.chapternum').text().trim().replace(/\s+/g, ' ') ||
        $(li).attr('data-num')?.trim() ||
        a.text().trim().replace(/\s+/g, ' ');
      const rawDate = $(li).find('.chapterdate').text().trim();

      const number = extractNumber(rawLabel) ?? extractNumber($(li).attr('data-num'));
      if (number === null) return;

      const isTome = /^(?:volume|vol\.?|tome)\b/i.test(rawLabel);

      seenUrls.add(absUrl);
      chapters.push({
        number,
        kind: isTome ? 'tome' : 'chapter',
        title: rawLabel || `${isTome ? 'Volume' : 'Chapitre'} ${number}`,
        url: absUrl,
        date: parseFrenchDate(rawDate),
      });
    });

    return chapters.sort((a, b) => {
      // Si une œuvre mélange Volumes et Chapitres (ex. Vol 1-14 puis Ch 163-200), garde les volumes en premier
      if (a.kind !== b.kind) {
        return a.kind === 'tome' ? -1 : 1;
      }
      return a.number - b.number;
    });
  },

  async getPages(chapterUrl) {
    const baseUrl = getBaseUrl();
    const resolvedUrl = rewriteUrlToCurrentDomain('SushiScan', chapterUrl);
    const { data: html } = await httpClient.get(resolvedUrl, {
      headers: { Referer: `${baseUrl}/` },
    });

    // 1. Extraction rapide via ts_reader.run({...}) (format standard SushiScan / Themesia)
    const tsMatch = html.match(/ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)\s*;/);
    if (tsMatch) {
      try {
        const parsed = JSON.parse(tsMatch[1]);
        const sourcesList = Array.isArray(parsed.sources) ? parsed.sources : [];
        for (const src of sourcesList) {
          if (Array.isArray(src?.images) && src.images.length > 0) {
            const imgs = src.images
              .map((u) => toAbsoluteUrl(u))
              .filter((u) => u && !u.startsWith('data:'));
            if (imgs.length > 0) return imgs;
          }
        }
      } catch {
        // Fallback DOM ci-dessous
      }
    }

    // 2. Fallback DOM (#readerarea img)
    const $ = cheerio.load(html);
    const pages = [];
    const seen = new Set();

    $('#readerarea img').each((_, el) => {
      const raw = $(el).attr('data-src') || $(el).attr('data-lazy-src') || $(el).attr('src');
      const abs = toAbsoluteUrl(raw);
      if (abs && !abs.startsWith('data:') && !seen.has(abs)) {
        seen.add(abs);
        pages.push(abs);
      }
    });

    return pages;
  },

  async browse({ category = 'popular', page = 1 } = {}) {
    const baseUrl = getBaseUrl();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const ORDER_MAP = {
      popular: 'popular',
      latest: 'update',
      new: 'latest',
      alpha: 'title',
    };
    const order = ORDER_MAP[category] || 'popular';

    const { data: html } = await httpClient.get(`${baseUrl}/catalogue/`, {
      params: { page: safePage, order },
      headers: { Referer: `${baseUrl}/catalogue/` },
      timeout: 10_000,
    });

    const $ = cheerio.load(html);
    const seen = new Set();
    const items = [];

    $('.bs .bsx a').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || !href.includes('/catalogue/')) return;
      const absUrl = toAbsoluteUrl(href);
      if (!absUrl || seen.has(absUrl)) return;

      const title = $(el).find('.tt').text().trim() || $(el).attr('title')?.trim() || '';
      if (!title) return;

      const cover = toAbsoluteUrl(
        $(el).find('img').attr('data-src') ||
          $(el).find('img').attr('data-lazy-src') ||
          $(el).find('img').attr('src')
      );
      const epText = $(el).find('.epxs').text().trim();
      const epNum = extractNumber(epText);
      const rawScore = Number.parseFloat($(el).find('.numscore').text().trim().replace(',', '.'));
      const averageScore =
        Number.isFinite(rawScore) && rawScore > 0
          ? rawScore <= 10
            ? Math.round(rawScore * 10)
            : Math.round(rawScore)
          : null;

      seen.add(absUrl);
      items.push({
        id: `sushiscan::${absUrl}`,
        title,
        url: absUrl,
        sourceName: 'SushiScan',
        referer: baseUrl,
        cover,
        bannerImage: null,
        description: null,
        countryOfOrigin: null,
        status: null,
        averageScore,
        year: null,
        chapters: epNum && !/^(?:volume|vol\.?|tome)\b/i.test(epText) ? epNum : null,
        badgeLabel: epText || null,
        genres: [],
      });
    });

    const hasNextPage =
      $('.hpage a.r, a.next.page-numbers').length > 0 ||
      $(`a[href*="page=${safePage + 1}"]`).length > 0;

    return {
      source: 'SushiScan',
      category,
      page: safePage,
      hasNextPage,
      items,
    };
  },
};

export default sushiscanSource;
