import * as cheerio from 'cheerio';
import { httpClient, runWithConcurrency } from '../utils/http.js';
import { getSourceBaseUrl, rewriteUrlToCurrentDomain } from '../config/domains.js';

const getBaseUrl = () => getSourceBaseUrl('Anime-Sama');

function hasExplicitScanPath(url) {
  const clean = String(url || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  return /\/scan[^/]*\/[^/]+$/i.test(clean);
}

function toScanVfUrl(mangaUrl) {
  const resolved = rewriteUrlToCurrentDomain('Anime-Sama', mangaUrl);
  const clean = String(resolved).split('?')[0].split('#')[0].replace(/\/+$/, '');
  if (hasExplicitScanPath(clean)) {
    return `${clean}/`;
  }
  return `${clean}/scan/vf/`;
}

function toCatalogueBaseUrl(mangaUrl) {
  const resolved = rewriteUrlToCurrentDomain('Anime-Sama', mangaUrl);
  const clean = String(resolved).split('?')[0].split('#')[0].replace(/\/+$/, '');
  return `${clean.replace(/\/scan[^/]*\/[^/]+$/i, '')}/`;
}

function cleanVariantLabel(rawLabel) {
  const text = String(rawLabel || '').trim();
  if (!text) return null;
  // "Scans (couleur)" -> "Couleur", "Scans (noir et blanc)" -> "Noir et blanc"
  const paren = text.match(/^scans?\s*\(([^)]+)\)$/i);
  if (paren && paren[1]) {
    const inner = paren[1].trim();
    return inner.charAt(0).toUpperCase() + inner.slice(1);
  }
  if (/^scans?$/i.test(text)) return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Extrait tous les panneaux scan (panneauScan("Nom", "chemin")) de la fiche /catalogue/<slug>/.
 */
async function fetchScanPanels(catalogueUrl) {
  const baseUrl = getBaseUrl();
  const catBase = toCatalogueBaseUrl(catalogueUrl);

  try {
    const { data: html } = await httpClient.get(catBase, {
      headers: { Referer: `${baseUrl}/catalogue/` },
      timeout: 6000,
    });

    const cleaned = html
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

    const panels = [];
    const seen = new Set();
    const regex = /panneauScan\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*\)/g;

    for (const m of cleaned.matchAll(regex)) {
      const rawLabel = m[1].trim();
      const rawPath = m[2].trim().replace(/^\/+/, '').replace(/\/+$/, '');
      if (!rawPath || rawPath === 'url') continue;

      const panelUrl = `${catBase}${rawPath}/`;
      if (seen.has(panelUrl)) continue;
      seen.add(panelUrl);

      panels.push({
        rawLabel,
        variantLabel: cleanVariantLabel(rawLabel),
        url: panelUrl,
      });
    }

    return panels;
  } catch {
    return [];
  }
}

async function fetchChapterCountsByOeuvre(oeuvreName) {
  if (!oeuvreName) return null;
  const baseUrl = getBaseUrl();
  try {
    const { data } = await httpClient.get(`${baseUrl}/s2/scans/get_nb_chap_et_img.php`, {
      params: { oeuvre: oeuvreName },
      headers: { Referer: `${baseUrl}/` },
      timeout: 6000,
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
 * Extrait les labels personnalisés (creerListe, newSP, newSPF, finirListe) dans leur ordre exact
 * depuis le script inline de la page /scan.../vf/ d'Anime-Sama.
 * Chaque entrée correspond au dossier 1..totalFolders dans get_nb_chap_et_img.php.
 */
function parseCustomEntries(html, totalFolders = 0) {
  const cleaned = html
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  const entries = [];
  let hasCustomList = false;
  let lastNumericChapter = 0;

  const tokenRegex =
    /(creerListe)\(\s*(\d+)\s*,\s*(\d+)\s*\)|(newSPF?)\(\s*["']([^"']+)["']\s*\)|(finirListe)\(\s*(\d+)\s*\)/g;

  for (const m of cleaned.matchAll(tokenRegex)) {
    if (m[1] === 'creerListe') {
      hasCustomList = true;
      const start = Number.parseInt(m[2], 10);
      const end = Number.parseInt(m[3], 10);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start < 5000) {
        for (let i = start; i <= end; i++) {
          entries.push({ title: `Chapitre ${i}`, number: i, isSpecial: false });
          lastNumericChapter = i;
        }
      }
    } else if (m[4]) {
      hasCustomList = true;
      const label = m[5].trim();
      if (label && label !== 'special') {
        const isSPF = m[4] === 'newSPF';
        const numMatch = label.match(/(\d+(?:\.\d+)?)/);
        const parsedNum = numMatch ? Number.parseFloat(numMatch[1]) : null;
        const displayNum =
          parsedNum !== null && Number.isFinite(parsedNum)
            ? parsedNum
            : lastNumericChapter + 0.5;
        entries.push({
          title: isSPF ? label : `Chapitre ${label}`,
          number: displayNum,
          isSpecial: parsedNum === null,
        });
        if (parsedNum !== null && Number.isFinite(parsedNum)) {
          lastNumericChapter = parsedNum;
        }
      }
    } else if (m[6] === 'finirListe') {
      hasCustomList = true;
      const startNum = Number.parseInt(m[7], 10);
      if (Number.isFinite(startNum) && totalFolders > entries.length) {
        const remaining = totalFolders - entries.length;
        for (let offset = 0; offset < remaining; offset++) {
          const chNum = startNum + offset;
          entries.push({
            title: `Chapitre ${chNum}`,
            number: chNum,
            isSpecial: false,
          });
          lastNumericChapter = chNum;
        }
      }
    }
  }

  const isVolumeFormat =
    hasCustomList &&
    entries.length > 0 &&
    entries.every((e) => /^(?:volume|tome)\b/i.test(e.title));

  return { customEntries: hasCustomList ? entries : [], isVolumeFormat };
}

async function resolvePanel(scanUrl, fallbackTitle = '') {
  const baseUrl = getBaseUrl();
  try {
    const { data: html } = await httpClient.get(scanUrl, {
      headers: { Referer: `${baseUrl}/catalogue/` },
      timeout: 6500,
    });
    const $ = cheerio.load(html);
    const rawOeuvreName = $('#titreOeuvre').text() || fallbackTitle;

    let oeuvreName = rawOeuvreName;
    let counts = await fetchChapterCountsByOeuvre(rawOeuvreName);

    if (!counts && rawOeuvreName.trim() !== rawOeuvreName) {
      counts = await fetchChapterCountsByOeuvre(rawOeuvreName.trim());
      if (counts) oeuvreName = rawOeuvreName.trim();
    }

    if (!counts && fallbackTitle && fallbackTitle !== rawOeuvreName) {
      counts = await fetchChapterCountsByOeuvre(fallbackTitle);
      if (counts) oeuvreName = fallbackTitle;
    }

    const validKeys = counts
      ? Object.entries(counts)
          .filter(([k, v]) => Number.isFinite(Number.parseFloat(k)) && (Number.parseInt(v, 10) || 0) > 0)
          .map(([k]) => Number.parseFloat(k))
      : [];
    const totalFolders = validKeys.length;
    const { customEntries, isVolumeFormat } = parseCustomEntries(html, totalFolders);

    return { oeuvreName, counts, scanUrl, customEntries, isVolumeFormat };
  } catch {
    return {
      oeuvreName: fallbackTitle,
      counts: null,
      scanUrl,
      customEntries: [],
      isVolumeFormat: false,
    };
  }
}

function summarizeResolved({ counts, customEntries, isVolumeFormat }) {
  if (!counts) return { latestChapterNumber: 0, latestTomeNumber: 0, totalChapters: 0, unitKind: 'chapter' };

  const sortedEntries = Object.entries(counts)
    .map(([k, v]) => ({ key: k, folderNum: Number.parseFloat(k), pages: Number.parseInt(v, 10) || 0 }))
    .filter((e) => Number.isFinite(e.folderNum) && e.pages > 0)
    .sort((a, b) => a.folderNum - b.folderNum);

  let maxNum = 0;
  for (let i = 0; i < sortedEntries.length; i++) {
    const mapped = customEntries[i];
    const displayNum = mapped && !mapped.isSpecial ? mapped.number : sortedEntries[i].folderNum;
    if (Number.isFinite(displayNum) && displayNum > maxNum) {
      maxNum = displayNum;
    }
  }

  return {
    latestChapterNumber: isVolumeFormat ? 0 : maxNum,
    latestTomeNumber: isVolumeFormat ? maxNum : 0,
    totalChapters: sortedEntries.length,
    unitKind: isVolumeFormat ? 'tome' : 'chapter',
  };
}

async function resolveOeuvreAndCounts(mangaUrl, fallbackTitle = '') {
  const resolved = rewriteUrlToCurrentDomain('Anime-Sama', mangaUrl);

  // Si l'URL pointe déjà vers une variante précise (/scan/vf/ ou /scan_noir-et-blanc/vf/), on la lit directement
  if (hasExplicitScanPath(resolved)) {
    return resolvePanel(toScanVfUrl(resolved), fallbackTitle);
  }

  // Ancienne URL générique (/catalogue/one-piece/) : vérifie s'il existe plusieurs panneaux et prend le plus complet
  const panels = await fetchScanPanels(resolved);
  if (panels.length > 1) {
    const resolvedPanels = await Promise.all(
      panels.map((p) => resolvePanel(p.url, fallbackTitle))
    );
    resolvedPanels.sort((a, b) => {
      const sa = summarizeResolved(a);
      const sb = summarizeResolved(b);
      return (sb.latestChapterNumber || sb.latestTomeNumber) - (sa.latestChapterNumber || sa.latestTomeNumber);
    });
    if (resolvedPanels[0]?.counts) {
      return resolvedPanels[0];
    }
  } else if (panels.length === 1) {
    return resolvePanel(panels[0].url, fallbackTitle);
  }

  return resolvePanel(toScanVfUrl(resolved), fallbackTitle);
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

    const topCandidates = candidates.slice(0, 4);
    const enriched = [];

    await runWithConcurrency(topCandidates, 3, async (item) => {
      const panels = await fetchScanPanels(item.url);

      if (panels.length > 0) {
        const panelResults = await Promise.all(
          panels.slice(0, 4).map(async (panel) => {
            const resolved = await resolvePanel(panel.url, item.title);
            const summary = summarizeResolved(resolved);
            return {
              title: item.title,
              url: panel.url,
              cover: item.cover,
              sourceName: 'Anime-Sama',
              variantLabel: panels.length > 1 ? panel.variantLabel || panel.rawLabel : panel.variantLabel,
              ...summary,
            };
          })
        );

        for (const res of panelResults) {
          if (res.totalChapters > 0 || panels.length === 1) {
            enriched.push(res);
          }
        }
        return;
      }

      // Fallback si panneauScan n'a pas été trouvé sur la page catalogue
      const resolved = await resolvePanel(toScanVfUrl(item.url), item.title);
      const summary = summarizeResolved(resolved);
      enriched.push({
        title: item.title,
        url: toScanVfUrl(item.url),
        cover: item.cover,
        sourceName: 'Anime-Sama',
        variantLabel: null,
        ...summary,
      });
    });

    return enriched;
  },

  async getChapters(mangaUrl) {
    const { oeuvreName, counts, scanUrl, customEntries, isVolumeFormat } =
      await resolveOeuvreAndCounts(mangaUrl);
    if (!counts) return [];

    const sortedFolders = Object.entries(counts)
      .map(([chapKey, pageCountRaw]) => ({
        chapKey,
        folderNum: Number.parseFloat(chapKey),
        pageCount: Number.parseInt(pageCountRaw, 10) || 0,
      }))
      .filter((f) => Number.isFinite(f.folderNum) && f.pageCount > 0)
      .sort((a, b) => a.folderNum - b.folderNum);

    const chapters = sortedFolders.map((folder, index) => {
      const mapped = customEntries[index] || null;
      const number = mapped ? mapped.number : folder.folderNum;
      const title = mapped
        ? mapped.title
        : isVolumeFormat
          ? `Volume ${folder.chapKey}`
          : `Chapitre ${folder.chapKey}`;

      const params = new URLSearchParams({
        oeuvre: oeuvreName,
        chap: folder.chapKey,
        count: String(folder.pageCount),
      });

      return {
        number,
        chapKey: folder.chapKey,
        kind: isVolumeFormat ? 'tome' : 'chapter',
        title,
        url: `${scanUrl}?${params.toString()}`,
        date: null,
      };
    });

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

  async browse({ category = 'catalogue', genre = '', page = 1 } = {}) {
    const baseUrl = getBaseUrl();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const GENRE_MAP = {
      Action: 'Action',
      Adventure: 'Aventure',
      Comedy: 'Comédie',
      Drama: 'Drame',
      Fantasy: 'Fantastique',
      Horror: 'Horreur',
      Mystery: 'Mystère',
      Psychological: 'Psychologique',
      Romance: 'Romance',
      'Sci-Fi': 'Sci-Fi',
      Supernatural: 'Surnaturel',
    };

    const params = { 'type[]': 'Scans', page: safePage };
    if (genre && GENRE_MAP[genre]) {
      params['genre[]'] = GENRE_MAP[genre];
    }

    const { data: html } = await httpClient.get(`${baseUrl}/catalogue/`, {
      params,
      headers: { Referer: `${baseUrl}/catalogue/` },
      timeout: 10_000,
    });

    const $ = cheerio.load(html);
    const seen = new Set();
    const items = [];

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

      const title =
        $(el).find('.as-carte-titre, h3, h2, h1, .card-title').first().text().trim() ||
        $(el).find('p').first().text().trim() ||
        $(el).attr('title')?.trim() ||
        '';
      if (!title) return;

      const cover = $(el).find('img').attr('src') || $(el).find('img').attr('data-src') || null;
      seen.add(cleanUrl);
      items.push({
        id: `animesama::${pathname}`,
        title,
        url: cleanUrl,
        sourceName: 'Anime-Sama',
        referer: baseUrl,
        cover,
        bannerImage: null,
        description: null,
        countryOfOrigin: null,
        status: null,
        averageScore: null,
        year: null,
        chapters: null,
        genres: genre ? [GENRE_MAP[genre] || genre] : [],
      });
    });

    const hasNextPage = $(`a[href*="page=${safePage + 1}"]`).length > 0;

    return {
      source: 'Anime-Sama',
      category,
      genre: genre || null,
      page: safePage,
      hasNextPage,
      items,
    };
  },
};

export default animesamaSource;
