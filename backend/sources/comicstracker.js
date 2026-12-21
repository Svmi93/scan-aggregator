import { httpClient, runWithConcurrency } from '../utils/http.js';
import { TTLCache } from '../utils/cache.js';
import { summarizeEntries } from '../utils/chapters.js';
import { getSourceBaseUrl, rewriteUrlToCurrentDomain } from '../config/domains.js';

const getBaseUrl = () => getSourceBaseUrl('Comics Tracker') || 'https://comics-tracker.net';

const ctPageCache = new TTLCache({
  maxEntries: 60,
  defaultTtlMs: 10 * 60 * 1000, // 10 minutes
});

function extractNextData(html) {
  const match = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function normalizeStr(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractEditionNumber(title, fallbackIndex = 1) {
  const str = String(title || '');
  const m =
    str.match(/(?:tome|vol\.?|volume|intégrale|integrale|n°|#|livre|chapitre)\s*(\d+(?:[.,]\d+)?)/i) ||
    str.match(/\bT(\d+(?:[.,]\d+)?)\b/i);
  if (m) {
    const n = Number.parseFloat(m[1].replace(',', '.'));
    if (Number.isFinite(n)) return n;
  }
  return fallbackIndex;
}

function isIssueTitle(title) {
  return /(?:#\d+|n°\s*\d+|scantrad)/i.test(String(title || ''));
}

function stripVolumeSuffix(title) {
  return String(title || '')
    .replace(/\s*\(scantrad[^)]*\)\s*/gi, '')
    .replace(/\s*(?:tome|vol\.?|volume|intégrale|integrale|n°|#)\s*\d+[\s\S]*$/i, '')
    .replace(/\s*[-–—:]\s*$/, '')
    .trim();
}

function editionCoverUrl(baseUrl, editionId) {
  if (!editionId) return null;
  return `${baseUrl}/api/image-proxy/french-editions/${encodeURIComponent(editionId)}?w=400`;
}

function issueCoverUrl(baseUrl, issueId) {
  if (!issueId) return null;
  return `${baseUrl}/api/image-proxy/issues/${encodeURIComponent(issueId)}?w=400`;
}

async function fetchNextPageProps(path) {
  const baseUrl = getBaseUrl();
  const cacheKey = `pp::${baseUrl}${path}`;
  const cached = ctPageCache.get(cacheKey);
  if (cached) return cached;

  const { data: html } = await httpClient.get(`${baseUrl}${path}`, {
    headers: { Referer: `${baseUrl}/` },
    timeout: 10_000,
  });
  const parsed = extractNextData(html);
  const pp = parsed?.props?.pageProps || {};
  ctPageCache.set(cacheKey, pp);
  return pp;
}

async function fetchScantradSeries() {
  const pp = await fetchNextPageProps('/scantrad');
  return Array.isArray(pp?.series) ? pp.series : [];
}

function naturalSortKeys(keys) {
  return [...keys].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

function buildSommaireList(pp) {
  const rawSommaire = Array.isArray(pp?.sommaire) ? pp.sommaire : [];
  const tableContent = Array.isArray(pp?.edition?.table_content) ? pp.edition.table_content : [];
  if (rawSommaire.length === 0) return [];

  return rawSommaire
    .map((item, idx) => {
      const rawPage = Number(tableContent[idx]);
      return {
        index: idx + 1,
        title: String(item?.title || `Numéro ${idx + 1}`).trim(),
        page: Number.isFinite(rawPage) && rawPage > 0 ? rawPage : null,
      };
    })
    .filter((s) => s.title);
}

/**
 * Enrichit les éditions Comics Tracker (sommaire + pages) et déduplique automatiquement
 * les revues/fascicules (ex. n°1, n°2, n°3, n°4) déjà intégralement inclus dans un album complet.
 */
async function buildCleanEditionChapters(rawEditions, baseUrl) {
  const unique = [];
  const seen = new Set();
  for (const ed of rawEditions) {
    if (!ed?.id || !ed?.french_title || seen.has(ed.id)) continue;
    seen.add(ed.id);
    unique.push(ed);
  }

  // Enrichit via /comics/<id> (sommaire + issue_ids + page_count) pour les groupes raisonnables (<= 16)
  const enriched = unique.map((ed) => ({
    ed,
    issueIds: Array.isArray(ed.issue_ids) ? ed.issue_ids.filter(Boolean) : [],
    hasLink: ed.link === undefined ? true : Boolean(ed.link),
    pageCount: Number(ed.page_count) || null,
    releaseDate: ed.release_date || ed.created_at || null,
    sommaire: [],
  }));

  if (enriched.length <= 16) {
    await runWithConcurrency(enriched, 5, async (entry) => {
      try {
        const pp = await fetchNextPageProps(`/comics/${encodeURIComponent(entry.ed.id)}`);
        const detailEd = pp?.edition;
        if (detailEd) {
          if (Array.isArray(detailEd.issue_ids) && detailEd.issue_ids.length > 0) {
            entry.issueIds = detailEd.issue_ids.filter(Boolean);
          }
          entry.hasLink = Boolean(detailEd.link);
          entry.pageCount = Number(detailEd.page_count) || entry.pageCount;
          entry.releaseDate = detailEd.release_date || detailEd.created_at || entry.releaseDate;
        }
        entry.sommaire = buildSommaireList(pp);
      } catch {
        // Garde les infos de base si la fiche échoue
      }
    });
  }

  // Garde les éditions lisibles en ligne si au moins une dispose d'un lien lecteur
  const hasAnyReadable = enriched.some((e) => e.hasLink);
  const candidates = hasAnyReadable ? enriched.filter((e) => e.hasLink) : enriched;

  // Supprime toute édition dont 100 % des issue_ids sont déjà contenus dans une édition plus complète
  const issueSets = candidates.map((c) => new Set(c.issueIds));
  const kept = candidates.filter((cand, idx) => {
    const myIssues = cand.issueIds;
    if (myIssues.length === 0) return true;

    for (let j = 0; j < candidates.length; j++) {
      if (j === idx) continue;
      const other = candidates[j];
      const otherSet = issueSets[j];
      if (otherSet.size <= myIssues.length) continue;

      let allIncluded = true;
      for (const id of myIssues) {
        if (!otherSet.has(id)) {
          allIncluded = false;
          break;
        }
      }
      if (allIncluded) {
        return false;
      }
    }
    return true;
  });

  return kept
    .map((entry, idx) => {
      const ed = entry.ed;
      const num = extractEditionNumber(ed.french_title, idx + 1);
      const kind =
        entry.sommaire.length > 1 || !isIssueTitle(ed.french_title) ? 'tome' : 'chapter';
      return {
        number: num,
        kind,
        title: entry.pageCount ? `${ed.french_title} (${entry.pageCount} p.)` : ed.french_title,
        url: `${baseUrl}/comics/${encodeURIComponent(ed.id)}`,
        date: entry.releaseDate,
        pageCount: entry.pageCount,
        sommaire: entry.sommaire.length > 0 ? entry.sommaire : undefined,
      };
    })
    .sort((a, b) => a.number - b.number);
}

export const comicsTrackerSource = {
  name: 'Comics Tracker',
  mediaType: 'comics',
  get baseUrl() {
    return getBaseUrl();
  },

  async search(query) {
    const baseUrl = getBaseUrl();
    const cleanQ = String(query || '').trim();
    if (cleanQ.length < 2) return [];
    const normQ = normalizeStr(cleanQ);

    const results = [];
    const seenUrls = new Set();

    // 1. Recherche dans les séries Scantrad VF en cours (issues #1, #2...)
    try {
      const scantradList = await fetchScantradSeries();
      for (const s of scantradList) {
        if (!s?.id || !s?.title) continue;
        const normTitle = normalizeStr(s.title);
        if (!normTitle.includes(normQ) && !normQ.includes(normTitle)) continue;

        const onlineIssues = (Array.isArray(s.issues) ? s.issues : []).filter((i) => i?.online && i?.id);
        if (onlineIssues.length === 0) continue;

        const latestIssue = onlineIssues[onlineIssues.length - 1];
        const url = `${baseUrl}/scantrad#${encodeURIComponent(s.id)}`;
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);

        const maxNum = Math.max(...onlineIssues.map((i) => Number(i.number) || 0));
        results.push({
          title: `${s.title} (Scantrad VF)`,
          url,
          cover: editionCoverUrl(baseUrl, latestIssue.id),
          sourceName: 'Comics Tracker',
          variantLabel: 'Scantrad VF',
          latestChapterNumber: maxNum,
          latestTomeNumber: 0,
          totalChapters: onlineIssues.length,
          unitKind: 'chapter',
        });
      }
    } catch {
      // Continue avec l'API de recherche principale
    }

    // 2. Recherche officielle /api/search?q=... (Albums, Tomes, Intégrales, Runs VF)
    const { data } = await httpClient.get(`${baseUrl}/api/search`, {
      params: { q: cleanQ },
      headers: { Referer: `${baseUrl}/search` },
      timeout: 10_000,
    });

    const rawItems = Array.isArray(data?.items) ? data.items : [];
    const groups = new Map();

    for (const item of rawItems) {
      if (!item?.id || !item?.french_title) continue;
      const baseTitle = stripVolumeSuffix(item.french_title) || item.french_title;
      const periodKey = item.period_id || 'general';
      const groupKey = `${normalizeStr(baseTitle)}::${periodKey}`;

      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          baseTitle,
          periodId: item.period_id || '',
          periodName: item.period_name || null,
          sourceType: item.source_type || 'edition',
          editions: [],
        });
      }
      groups.get(groupKey).editions.push(item);
    }

    for (const group of groups.values()) {
      const editions = group.editions;
      const first = editions[0];
      const isRun = group.sourceType === 'run' && editions.length === 1;
      const isMulti = editions.length > 1;

      const url = isRun
        ? `${baseUrl}/run/${encodeURIComponent(first.id)}`
        : isMulti
          ? `${baseUrl}/ct-group?q=${encodeURIComponent(group.baseTitle)}&period=${encodeURIComponent(group.periodId)}`
          : `${baseUrl}/comics/${encodeURIComponent(first.id)}`;

      if (seenUrls.has(url)) continue;
      seenUrls.add(url);

      const entries = editions.map((ed, idx) => ({
        number: extractEditionNumber(ed.french_title, idx + 1),
        kind: isIssueTitle(ed.french_title) ? 'chapter' : 'tome',
      }));
      const summary = summarizeEntries(entries);

      results.push({
        title: isMulti ? group.baseTitle : first.french_title,
        url,
        cover: editionCoverUrl(baseUrl, first.id),
        sourceName: 'Comics Tracker',
        variantLabel: group.periodName || null,
        ...summary,
      });

      if (results.length >= 10) break;
    }

    return results;
  },

  async browse({ category = 'scantrad', page = 1 } = {}) {
    const baseUrl = getBaseUrl();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const pageSize = 24;

    if (category === 'scantrad') {
      const series = await fetchScantradSeries();
      const normalized = series
        .map((s) => {
          const online = (Array.isArray(s.issues) ? s.issues : []).filter((i) => i?.online && i?.id);
          if (online.length === 0) return null;
          const latest = online[online.length - 1];
          const maxNum = Math.max(...online.map((i) => Number(i.number) || 0));
          const lastDate = latest?.online_at || latest?.planned_date || null;
          return {
            id: `ct-scantrad::${s.id}`,
            title: s.title,
            url: `${baseUrl}/scantrad#${encodeURIComponent(s.id)}`,
            sourceName: 'Comics Tracker',
            referer: baseUrl,
            cover: editionCoverUrl(baseUrl, latest.id),
            bannerImage: null,
            description: `Série traduite en scantrad VF sur Comics Tracker (${online.length} numéro${online.length > 1 ? 's' : ''} en ligne).`,
            countryOfOrigin: 'US',
            status: s.status === 'termine' ? 'FINISHED' : 'RELEASING',
            averageScore: null,
            year: null,
            chapters: maxNum || online.length,
            badgeLabel: `#${maxNum} · Scantrad VF`,
            genres: ['Comics', 'Scantrad VF'],
            _sortTs: lastDate ? Date.parse(lastDate) || 0 : 0,
          };
        })
        .filter(Boolean)
        .sort((a, b) => b._sortTs - a._sortTs);

      const start = (safePage - 1) * pageSize;
      const slice = normalized.slice(start, start + pageSize).map(({ _sortTs, ...rest }) => rest);
      return {
        source: 'Comics Tracker',
        category,
        page: safePage,
        hasNextPage: start + pageSize < normalized.length,
        items: slice,
      };
    }

    if (category === 'popular') {
      const pp = await fetchNextPageProps('/series');
      const vitrine = Array.isArray(pp?.vitrine) ? pp.vitrine : [];
      const items = vitrine.map((s) => ({
        id: `ct-serie::${s.id}`,
        title: s.title,
        url: `${baseUrl}/serie/${encodeURIComponent(s.id)}`,
        sourceName: 'Comics Tracker',
        referer: baseUrl,
        cover: s.first_issue_id ? issueCoverUrl(baseUrl, s.first_issue_id) : null,
        bannerImage: null,
        description: `${s.albums || 0} albums VF · ${s.numeros || 0} numéros indexés.`,
        countryOfOrigin: 'US',
        status: null,
        averageScore: null,
        year: s.year || null,
        chapters: Number(s.albums) || Number(s.numeros) || null,
        badgeLabel: s.albums ? `${s.albums} albums VF` : null,
        genres: ['Comics'],
      }));

      const start = (safePage - 1) * pageSize;
      return {
        source: 'Comics Tracker',
        category,
        page: safePage,
        hasNextPage: start + pageSize < items.length,
        items: items.slice(start, start + pageSize),
      };
    }

    if (category === 'independant') {
      const [imgPp, dhPp, vertPp] = await Promise.all([
        fetchNextPageProps('/editeur/image-comics').catch(() => ({})),
        fetchNextPageProps('/editeur/dark-horse').catch(() => ({})),
        fetchNextPageProps('/period/vertigo').catch(() => ({})),
      ]);

      const collected = [];
      const seen = new Set();

      for (const [pp, label] of [
        [imgPp, 'Image Comics'],
        [dhPp, 'Dark Horse'],
      ]) {
        const univers = Array.isArray(pp?.univers) ? pp.univers : [];
        for (const u of univers) {
          if (!u?.id || !u?.name || seen.has(`u::${u.id}`)) continue;
          seen.add(`u::${u.id}`);
          collected.push({
            id: `ct-period::${u.id}`,
            title: u.name,
            url: `${baseUrl}/period/${encodeURIComponent(u.id)}`,
            sourceName: 'Comics Tracker',
            referer: baseUrl,
            cover: u.image ? `${baseUrl}/api/image-proxy/image/${encodeURIComponent(u.image)}?w=400` : null,
            bannerImage: null,
            description: pp?.tagline || null,
            countryOfOrigin: 'US',
            status: u.end_year && u.end_year < new Date().getFullYear() ? 'FINISHED' : 'RELEASING',
            averageScore: null,
            year: u.start_year || null,
            chapters: null,
            badgeLabel: label,
            genres: ['Comics', label],
          });
        }
        const seriesList = Array.isArray(pp?.series) ? pp.series : [];
        for (const s of seriesList) {
          if (!s?.id || !s?.title || seen.has(`r::${s.id}`)) continue;
          seen.add(`r::${s.id}`);
          collected.push({
            id: `ct-run::${s.id}`,
            title: s.title,
            url: `${baseUrl}/run/${encodeURIComponent(s.id)}`,
            sourceName: 'Comics Tracker',
            referer: baseUrl,
            cover: s.first_edition_id ? editionCoverUrl(baseUrl, s.first_edition_id) : null,
            bannerImage: null,
            description: null,
            countryOfOrigin: 'US',
            status: null,
            averageScore: null,
            year: s.start_year || null,
            chapters: null,
            badgeLabel: label,
            genres: ['Comics', label],
          });
        }
      }

      const vertEds = Array.isArray(vertPp?.editions) ? vertPp.editions : [];
      for (const ed of vertEds) {
        if (!ed?.id || !ed?.french_title || seen.has(`e::${ed.id}`)) continue;
        seen.add(`e::${ed.id}`);
        collected.push({
          id: `ct-ed::${ed.id}`,
          title: ed.french_title,
          url: `${baseUrl}/comics/${encodeURIComponent(ed.id)}`,
          sourceName: 'Comics Tracker',
          referer: baseUrl,
          cover: editionCoverUrl(baseUrl, ed.id),
          bannerImage: null,
          description: null,
          countryOfOrigin: 'US',
          status: null,
          averageScore: null,
          year: null,
          chapters: null,
          badgeLabel: 'Vertigo',
          genres: ['Comics', 'Vertigo'],
        });
      }

      const start = (safePage - 1) * pageSize;
      return {
        source: 'Comics Tracker',
        category,
        page: safePage,
        hasNextPage: start + pageSize < collected.length,
        items: collected.slice(start, start + pageSize),
      };
    }

    // DC (dc_all_in + dc_absolute) ou Marvel (ultimate_universe + fresh_start)
    const periodPaths =
      category === 'marvel'
        ? [
            { path: '/period/ultimate_universe', tag: 'Marvel · Ultimate' },
            { path: '/period/fresh_start', tag: 'Marvel · Fresh Start' },
          ]
        : [
            { path: '/period/dc_absolute', tag: 'DC Absolute' },
            { path: '/period/dc_all_in', tag: 'DC All-In' },
          ];

    const periodResults = await Promise.all(
      periodPaths.map(async (p) => ({
        tag: p.tag,
        pp: await fetchNextPageProps(p.path).catch(() => ({})),
      }))
    );

    const grouped = new Map();
    for (const { tag, pp } of periodResults) {
      const editions = Array.isArray(pp?.editions) ? pp.editions : [];
      for (const ed of editions) {
        if (!ed?.id || !ed?.french_title) continue;
        const baseTitle = stripVolumeSuffix(ed.french_title) || ed.french_title;
        const key = `${normalizeStr(baseTitle)}::${pp?.periodId || tag}`;
        if (!grouped.has(key)) {
          grouped.set(key, {
            baseTitle,
            periodId: pp?.periodId || '',
            tag,
            editions: [],
          });
        }
        grouped.get(key).editions.push(ed);
      }
    }

    const items = Array.from(grouped.values()).map((g) => {
      const first = g.editions[0];
      const isMulti = g.editions.length > 1;
      return {
        id: `ct-grp::${g.periodId}::${first.id}`,
        title: isMulti ? g.baseTitle : first.french_title,
        url: isMulti
          ? `${baseUrl}/ct-group?q=${encodeURIComponent(g.baseTitle)}&period=${encodeURIComponent(g.periodId)}`
          : `${baseUrl}/comics/${encodeURIComponent(first.id)}`,
        sourceName: 'Comics Tracker',
        referer: baseUrl,
        cover: editionCoverUrl(baseUrl, first.id),
        bannerImage: null,
        description: isMulti
          ? `${g.editions.length} éditions VF disponibles dans ${g.tag}.`
          : `Album VF disponible dans ${g.tag}.`,
        countryOfOrigin: 'US',
        status: 'RELEASING',
        averageScore: null,
        year: null,
        chapters: g.editions.length,
        badgeLabel: isMulti ? `${g.editions.length} albums · ${g.tag}` : g.tag,
        genres: ['Comics', g.tag],
      };
    });

    const start = (safePage - 1) * pageSize;
    return {
      source: 'Comics Tracker',
      category,
      page: safePage,
      hasNextPage: start + pageSize < items.length,
      items: items.slice(start, start + pageSize),
    };
  },

  async getChapters(mangaUrl) {
    const baseUrl = getBaseUrl();
    const resolved = rewriteUrlToCurrentDomain('Comics Tracker', mangaUrl);
    const parsedUrl = new URL(resolved);
    const pathname = parsedUrl.pathname.replace(/\/+$/, '');

    // 1. Série Scantrad (/scantrad#<seriesId>)
    if (pathname === '/scantrad' && parsedUrl.hash) {
      const seriesId = decodeURIComponent(parsedUrl.hash.slice(1));
      const allSeries = await fetchScantradSeries();
      const found = allSeries.find((s) => s.id === seriesId);
      if (!found) {
        throw new Error(`Série Scantrad introuvable sur Comics Tracker (${seriesId}).`);
      }

      return (Array.isArray(found.issues) ? found.issues : [])
        .filter((i) => i?.online && i?.id)
        .map((i, idx) => ({
          number: Number(i.number) || idx + 1,
          kind: 'chapter',
          title: `Numéro #${i.number ?? idx + 1}`,
          url: `${baseUrl}/comics/${encodeURIComponent(i.id)}`,
          date: i.online_at || i.planned_date || null,
        }))
        .sort((a, b) => a.number - b.number);
    }

    // 2. Groupe multi-éditions (/ct-group?q=...&period=...)
    if (pathname === '/ct-group') {
      const q = parsedUrl.searchParams.get('q') || '';
      const period = parsedUrl.searchParams.get('period') || '';
      const normBase = normalizeStr(q);

      const { data } = await httpClient.get(`${baseUrl}/api/search`, {
        params: { q },
        headers: { Referer: `${baseUrl}/search` },
        timeout: 10_000,
      });

      const rawItems = Array.isArray(data?.items) ? data.items : [];
      const matching = rawItems.filter((item) => {
        if (!item?.id || !item?.french_title) return false;
        if (period && item.period_id && item.period_id !== period) return false;
        const itemBase = normalizeStr(stripVolumeSuffix(item.french_title) || item.french_title);
        return itemBase === normBase || itemBase.startsWith(normBase) || normBase.startsWith(itemBase);
      });

      const list = matching.length > 0 ? matching : rawItems.slice(0, 20);
      return buildCleanEditionChapters(list, baseUrl);
    }

    // 3. Série (/serie/<id>)
    if (pathname.startsWith('/serie/')) {
      const pp = await fetchNextPageProps(pathname);
      const editions = Array.isArray(pp?.frenchEditions) ? pp.frenchEditions : [];
      return buildCleanEditionChapters(editions, baseUrl);
    }

    // 4. Run (/run/<id>)
    if (pathname.startsWith('/run/')) {
      const pp = await fetchNextPageProps(pathname);
      const sections = Array.isArray(pp?.run?.sections) ? pp.run.sections : [];
      const editions = sections.flatMap((sec) =>
        Array.isArray(sec?.frenchEditions) ? sec.frenchEditions : []
      );
      return buildCleanEditionChapters(editions, baseUrl);
    }

    // 5. Univers / Période (/period/<id>)
    if (pathname.startsWith('/period/')) {
      const pp = await fetchNextPageProps(pathname);
      const editions = Array.isArray(pp?.editions) ? pp.editions : [];
      return buildCleanEditionChapters(editions, baseUrl);
    }

    // 6. Édition unique (/comics/<editionId>)
    if (pathname.startsWith('/comics/')) {
      const pp = await fetchNextPageProps(pathname);
      const ed = pp?.edition;
      if (!ed?.id) {
        throw new Error('Édition introuvable sur Comics Tracker.');
      }
      const sommaire = buildSommaireList(pp);
      return [
        {
          number: extractEditionNumber(ed.french_title, 1),
          kind: sommaire.length > 1 || !isIssueTitle(ed.french_title) ? 'tome' : 'chapter',
          title: ed.page_count ? `${ed.french_title} (${ed.page_count} p.)` : ed.french_title,
          url: `${baseUrl}/comics/${encodeURIComponent(ed.id)}`,
          date: ed.release_date || ed.created_at || null,
          pageCount: Number(ed.page_count) || null,
          sommaire: sommaire.length > 0 ? sommaire : undefined,
        },
      ];
    }

    throw new Error(`Format d'URL Comics Tracker non reconnu : ${mangaUrl}`);
  },

  async getPages(chapterUrl) {
    const baseUrl = getBaseUrl();
    const resolved = rewriteUrlToCurrentDomain('Comics Tracker', chapterUrl);
    const parsedUrl = new URL(resolved);
    const pathname = parsedUrl.pathname.replace(/\/+$/, '');

    const pp = await fetchNextPageProps(pathname);
    const link = pp?.edition?.link;
    if (!link) {
      throw new Error('Cet album ne dispose pas encore de lecture en ligne sur Comics Tracker.');
    }

    const prefix = link.endsWith('/') ? link : `${link}/`;
    const listResp = await httpClient.get(`${baseUrl}/api/r2-proxy/list`, {
      params: { prefix },
      headers: { Referer: resolved },
      timeout: 12_000,
    });

    const rawKeys = Array.isArray(listResp.data) ? listResp.data : [];
    const imageKeys = naturalSortKeys(
      rawKeys.filter((k) => typeof k === 'string' && /\.(jpe?g|png|webp|avif)$/i.test(k))
    );

    if (imageKeys.length === 0) {
      return [];
    }

    const pagesQuery = String(listResp.headers?.['x-pages-query'] || '').trim();
    return imageKeys.map((key) => {
      const key64 = Buffer.from(key, 'utf8').toString('base64url');
      return `${baseUrl}/api/r2-proxy/image?key64=${encodeURIComponent(key64)}${
        pagesQuery ? `&${pagesQuery}` : ''
      }`;
    });
  },
};

export default comicsTrackerSource;
