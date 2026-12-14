import * as cheerio from 'cheerio';
import { httpClient, runWithConcurrency } from '../utils/http.js';
import { getSourceBaseUrl, rewriteUrlToCurrentDomain } from '../config/domains.js';

const getBaseUrl = () => getSourceBaseUrl('Anime-Sama');

function toScanVfUrl(mangaUrl) {
  const resolved = rewriteUrlToCurrentDomain('Anime-Sama', mangaUrl);
  const clean = String(resolved).split('?')[0].split('#')[0].replace(/\/+$/, '');
  if (/\/scan(?:[^/]*)\/vf$/i.test(clean)) {
    return `${clean}/`;
  }
  return `${clean}/scan/vf/`;
}

async function fetchChapterCountsByOeuvre(oeuvreName) {
  if (!oeuvreName) return null;
  const baseUrl = getBaseUrl();
  try {
    const { data } = await httpClient.get(`${baseUrl}/s2/scans/get_nb_chap_et_img.php`, {
      params: { oeuvre: oeuvreName },
      headers: { Referer: `${baseUrl}/` },
      timeout: 5000,
    });
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      !data.error &&
      Object.keys(data).length > 0
    ) {
      return data;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extrait les labels personnalisés (creerListe, newSP, newSPF) dans leur ordre exact
 * depuis le script inline de la page /scan/vf/ d'Anime-Sama.
 */
function parseCustomLabels(html) {
  // Ignore les commentaires /* ... */ pour ne pas parser la doc en commentaire
  const cleaned = html.replace(/\/\*[\s\S]*?\*\//g, '');
  const orderedLabels = [];
  let hasCustomList = false;

  const tokenRegex =
    /(creerListe)\(\s*(\d+)\s*,\s*(\d+)\s*\)|(newSPF?)\(\s*["']([^"']+)["']\s*\)/g;

  for (const m of cleaned.matchAll(tokenRegex)) {
    if (m[1] === 'creerListe') {
      hasCustomList = true;
      const start = Number.parseInt(m[2], 10);
      const end = Number.parseInt(m[3], 10);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start < 5000) {
        for (let i = start; i <= end; i++) {
          orderedLabels.push(`Chapitre ${i}`);
        }
      }
    } else if (m[4]) {
      hasCustomList = true;
      const label = m[5].trim();
      if (label && label !== 'special') {
        orderedLabels.push(m[4] === 'newSP' ? `Chapitre ${label}` : label);
      }
    }
  }

  const isVolumeFormat =
    hasCustomList &&
    orderedLabels.length > 0 &&
    orderedLabels.every((l) => /^(?:volume|tome)\b/i.test(l));

  return { spfLabels: hasCustomList ? orderedLabels : [], isVolumeFormat };
}

async function resolveOeuvreAndCounts(mangaUrl, fallbackTitle = '') {
  const scanUrl = toScanVfUrl(mangaUrl);
  let directCounts = null;

  // Essai direct rapide avec le titre si fourni ; si <= 80 dossiers, on lit aussi /scan/vf/
  // pour détecter de façon fiable les œuvres en volumes (ex: newSPF("Volume 1"))
  if (fallbackTitle) {
    directCounts = await fetchChapterCountsByOeuvre(fallbackTitle);
    if (directCounts && Object.keys(directCounts).length > 80) {
      return {
        oeuvreName: fallbackTitle,
        counts: directCounts,
        scanUrl,
        spfLabels: [],
        isVolumeFormat: false,
      };
    }
  }

  // Lecture de la page /scan/vf/ pour récupérer le VRAI #titreOeuvre SANS .trim() et les labels newSPF/newSP
  // (Anime-Sama utilise document.getElementById('titreOeuvre').innerHTML tel quel, espaces inclus !)
  const baseUrl = getBaseUrl();
  try {
    const { data: html } = await httpClient.get(scanUrl, {
      headers: { Referer: `${baseUrl}/catalogue/` },
      timeout: 6000,
    });
    const $ = cheerio.load(html);
    const rawOeuvreName = $('#titreOeuvre').text() || fallbackTitle;
    const { spfLabels, isVolumeFormat } = parseCustomLabels(html);

    let oeuvreName = rawOeuvreName;
    let counts =
      directCounts && rawOeuvreName === fallbackTitle
        ? directCounts
        : await fetchChapterCountsByOeuvre(rawOeuvreName);

    // Essai de secours si trim ou non-trim diffère
    if (!counts && rawOeuvreName.trim() !== rawOeuvreName) {
      counts = await fetchChapterCountsByOeuvre(rawOeuvreName.trim());
      if (counts) oeuvreName = rawOeuvreName.trim();
    }

    if (!counts && directCounts) {
      counts = directCounts;
      oeuvreName = fallbackTitle;
    }

    return { oeuvreName, counts, scanUrl, spfLabels, isVolumeFormat };
  } catch {
    return {
      oeuvreName: fallbackTitle,
      counts: directCounts,
      scanUrl,
      spfLabels: [],
      isVolumeFormat: false,
    };
  }
}

function summarizeCounts(counts) {
  if (!counts) return { latestChapterNumber: 0, totalChapters: 0 };
  let maxNum = 0;
  let validCount = 0;
  for (const [key, val] of Object.entries(counts)) {
    const n = Number.parseFloat(key);
    const pages = Number.parseInt(val, 10) || 0;
    if (Number.isFinite(n) && pages > 0) {
      validCount++;
      if (n > maxNum) maxNum = n;
    }
  }
  return { latestChapterNumber: maxNum, totalChapters: validCount };
}

export const animesamaSource = {
  name: 'Anime-Sama',
  get baseUrl() {
    return getBaseUrl();
  },

  async search(query) {
    const baseUrl = getBaseUrl();
    const { data: html } = await httpClient.get(`${baseUrl}/catalogue/`, {
      params: { 'type[]': 'Scans', search: query },
      headers: { Referer: `${baseUrl}/catalogue/` },
    });

    const $ = cheerio.load(html);
    const seen = new Set();
    const candidates = [];

    $('a[href*="/catalogue/"]').each((_, el) => {
      const rawHref = $(el).attr('href');
      if (!rawHref) return;

      const absUrl = rawHref.startsWith('http')
        ? rewriteUrlToCurrentDomain('Anime-Sama', rawHref)
        : `${baseUrl}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
      const cleanUrl = absUrl.split('?')[0].split('#')[0].replace(/\/?$/, '/');

      let pathname = '';
      try {
        pathname = new URL(cleanUrl).pathname;
      } catch {
        return;
      }
      if (!/^\/catalogue\/[^/]+\/$/.test(pathname)) return;
      if (seen.has(cleanUrl)) return;

      // Extraction propre du titre sans les badges "Anime" / "Webtoon" / "Scans"
      const title =
        $(el).find('.as-carte-titre, h3, h2, h1, .card-title').first().text().trim() ||
        $(el).find('p').first().text().trim() ||
        $(el).attr('title')?.trim() ||
        '';

      if (!title) return;

      const cover = $(el).find('img').attr('src') || $(el).find('img').attr('data-src') || null;
      seen.add(cleanUrl);
      candidates.push({ title, url: cleanUrl, cover });
    });

    const topCandidates = candidates.slice(0, 6);
    const enriched = [];

    await runWithConcurrency(topCandidates, 3, async (item) => {
      const { counts, isVolumeFormat } = await resolveOeuvreAndCounts(item.url, item.title);
      const { latestChapterNumber, totalChapters } = summarizeCounts(counts);
      enriched.push({
        title: item.title,
        url: item.url,
        cover: item.cover,
        sourceName: 'Anime-Sama',
        latestChapterNumber: isVolumeFormat ? 0 : latestChapterNumber,
        latestTomeNumber: isVolumeFormat ? latestChapterNumber : 0,
        totalChapters,
        unitKind: isVolumeFormat ? 'tome' : 'chapter',
      });
    });

    return enriched;
  },

  async getChapters(mangaUrl) {
    const { oeuvreName, counts, scanUrl, spfLabels, isVolumeFormat } =
      await resolveOeuvreAndCounts(mangaUrl);
    if (!counts) return [];

    const chapters = [];
    for (const [chapKey, pageCountRaw] of Object.entries(counts)) {
      const number = Number.parseFloat(chapKey);
      const pageCount = Number.parseInt(pageCountRaw, 10) || 0;
      if (!Number.isFinite(number) || pageCount <= 0) continue;

      const params = new URLSearchParams({
        oeuvre: oeuvreName,
        chap: chapKey,
        count: String(pageCount),
      });

      const customLabel =
        Number.isInteger(number) && number >= 1 && spfLabels[number - 1]
          ? spfLabels[number - 1]
          : null;

      chapters.push({
        number,
        chapKey,
        kind: isVolumeFormat ? 'tome' : 'chapter',
        title: customLabel || (isVolumeFormat ? `Volume ${chapKey}` : `Chapitre ${chapKey}`),
        url: `${scanUrl}?${params.toString()}`,
        date: null,
      });
    }

    chapters.sort((a, b) => a.number - b.number);

    // Récupère la date Last-Modified des 10 derniers chapitres via HEAD léger (~200 ms)
    const baseUrl = getBaseUrl();
    const recentChapters = chapters.slice(-10);
    const encodedOeuvre = encodeURIComponent(oeuvreName);
    await runWithConcurrency(recentChapters, 5, async (ch) => {
      try {
        const res = await httpClient.head(
          `${baseUrl}/s2/scans/${encodedOeuvre}/${encodeURIComponent(ch.chapKey)}/1.jpg`,
          {
            headers: { Referer: `${baseUrl}/` },
            timeout: 3500,
          }
        );
        const lastMod = res.headers['last-modified'];
        if (lastMod && !Number.isNaN(Date.parse(lastMod))) {
          ch.date = new Date(lastMod).toISOString();
        }
      } catch {
        // Garde date: null si indisponible
      }
    });

    return chapters.map(({ chapKey: _k, ...rest }) => rest);
  },

  async getPages(chapterUrl) {
    const baseUrl = getBaseUrl();
    const parsed = new URL(rewriteUrlToCurrentDomain('Anime-Sama', chapterUrl));
    const oeuvre = parsed.searchParams.get('oeuvre');
    const chap = parsed.searchParams.get('chap');
    let count = Number.parseInt(parsed.searchParams.get('count') || '0', 10);

    if (!oeuvre || !chap) {
      throw new Error(`URL de chapitre Anime-Sama incomplète : ${chapterUrl}`);
    }

    if (!count || count <= 0) {
      const counts = await fetchChapterCountsByOeuvre(oeuvre);
      count = Number.parseInt(counts?.[chap] || '0', 10);
    }

    if (!count || count <= 0) return [];

    const encodedOeuvre = encodeURIComponent(oeuvre);
    const encodedChap = encodeURIComponent(chap);
    const pages = [];

    for (let i = 1; i <= count; i++) {
      pages.push(`${baseUrl}/s2/scans/${encodedOeuvre}/${encodedChap}/${i}.jpg`);
    }

    return pages;
  },
};

export default animesamaSource;
