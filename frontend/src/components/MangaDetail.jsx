import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  AlertCircle,
  ExternalLink,
  Star,
  Bookmark,
  BookmarkCheck,
  ArrowLeftRight,
  Sparkles,
  Languages,
  AlertTriangle,
  Download,
  Trash2,
  WifiOff,
  Tag,
  StickyNote,
  X,
} from 'lucide-react';
import { api } from '../api/client.js';
import {
  downloadOfflineChapter,
  listOfflineChaptersForManga,
  deleteOfflineChapter,
  deleteOfflineByManga,
  formatBytes,
} from '../utils/offlineCache.js';
import { extractDominantColor } from '../utils/dominantColor.js';

const STATUS_LABELS = {
  READING: 'En cours',
  PLAN_TO_READ: 'À lire',
  COMPLETED: 'Terminé',
};

const PUBLICATION_BADGES = {
  FINISHED: {
    label: 'Œuvre terminée',
    className: 'border-cyan-500/35 bg-cyan-950/45 text-cyan-300',
  },
  RELEASING: {
    label: 'En cours de publication',
    className: 'border-indigo-500/35 bg-indigo-950/45 text-indigo-300',
  },
  HIATUS: {
    label: 'En pause (Hiatus)',
    className: 'border-amber-500/35 bg-amber-950/45 text-amber-300',
  },
  CANCELLED: {
    label: 'Œuvre annulée',
    className: 'border-red-500/35 bg-red-950/45 text-red-300',
  },
  NOT_YET_RELEASED: {
    label: 'À paraître',
    className: 'border-zinc-700 bg-zinc-900 text-zinc-300',
  },
};

const SOURCE_REFERERS = {
  Aniverse: 'https://aniverse.fr/',
  'Anime-Sama': 'https://anime-sama.tv/',
  MangasKaï: 'https://mangaskai.com/',
  SushiScan: 'https://sushiscan.net/',
  'MangaDex (VF)': 'https://mangadex.org/',
  'Comics Tracker': 'https://comics-tracker.net/',
};

function formatChapterDate(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;

  const diffMs = Date.now() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  let relative;
  let freshness = 'normal'; // fresh | normal | stale | old

  if (diffDays <= 0) {
    const diffHours = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60)));
    relative = diffHours < 1 ? 'À l’instant' : `Il y a ${diffHours} h`;
    freshness = 'fresh';
  } else if (diffDays === 1) {
    relative = 'Hier';
    freshness = 'fresh';
  } else if (diffDays < 7) {
    relative = `Il y a ${diffDays} jours`;
    freshness = 'fresh';
  } else if (diffDays < 30) {
    const weeks = Math.floor(diffDays / 7);
    relative = `Il y a ${weeks} sem.`;
    freshness = 'normal';
  } else if (diffDays < 365) {
    const months = Math.floor(diffDays / 30);
    relative = `Il y a ${months} mois`;
    freshness = months >= 3 ? 'old' : 'stale';
  } else {
    const years = Math.floor(diffDays / 365);
    const remMonths = Math.floor((diffDays % 365) / 30);
    relative =
      remMonths > 0
        ? `Il y a ${years} an${years > 1 ? 's' : ''} et ${remMonths} mois`
        : `Il y a ${years} an${years > 1 ? 's' : ''}`;
    freshness = 'old';
  }

  const exact = date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return { relative, exact, diffDays, freshness };
}

function getFreshnessStyle(freshness) {
  switch (freshness) {
    case 'fresh':
      return 'border-emerald-500/30 bg-emerald-950/40 text-emerald-300';
    case 'stale':
      return 'border-amber-500/30 bg-amber-950/35 text-amber-300';
    case 'old':
      return 'border-orange-500/30 bg-orange-950/35 text-orange-300';
    default:
      return 'border-indigo-500/30 bg-indigo-950/35 text-indigo-200';
  }
}

export default function MangaDetail({
  manga,
  sourceDomains = {},
  allLibraryTags = [],
  onBack,
  onOpenChapter,
  onResumeReading,
  onAddToLibrary,
  onStatusChange,
  onToggleFavorite,
  onUpdateMeta,
  onSetManualChapter,
  onSwitchSource,
  onCompareTitle,
  onOfflineChanged,
  onMangaUpdated,
  onDelete,
}) {
  const [chapters, setChapters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const isReadingGuide = /\/guide\/|\/avengers-doomsday/i.test(String(manga.manga_url || ''));
  const [sortDesc, setSortDesc] = useState(() => !isReadingGuide);
  const [filterText, setFilterText] = useState('');
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [manualInput, setManualInput] = useState(String(Number(manga.last_read_chapter) || 0));
  const [savingChapter, setSavingChapter] = useState(false);
  const [savedNotice, setSavedNotice] = useState(null);
  const [showSourceSwitcher, setShowSourceSwitcher] = useState(false);
  const [loadingAlternatives, setLoadingAlternatives] = useState(false);
  const [alternativeSources, setAlternativeSources] = useState([]);
  const [switchingUrl, setSwitchingUrl] = useState(null);
  const [expandSynopsis, setExpandSynopsis] = useState(false);
  const [translatedSynopsis, setTranslatedSynopsis] = useState(null);
  const [showTranslated, setShowTranslated] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState(null);
  const [noteDraft, setNoteDraft] = useState(manga.personal_note || '');
  const [savingNote, setSavingNote] = useState(false);
  const [noteSavedOk, setNoteSavedOk] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [offlineInfo, setOfflineInfo] = useState({ urls: new Set(), chapters: [], count: 0, totalBytes: 0 });
  const [offlineFallbackActive, setOfflineFallbackActive] = useState(false);
  const [downloadingUrl, setDownloadingUrl] = useState(null);
  const [downloadProgress, setDownloadProgress] = useState(null); // { label, done, total }
  const [offlineError, setOfflineError] = useState(null);
  const [showDownloadPanel, setShowDownloadPanel] = useState(false);
  const [expandedSommaires, setExpandedSommaires] = useState(() => new Set());
  const [loadedSommaires, setLoadedSommaires] = useState({});
  const [loadingSommaireUrl, setLoadingSommaireUrl] = useState(null);
  const [collapsedSections, setCollapsedSections] = useState(null);
  const [customBatchCount, setCustomBatchCount] = useState('15');
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const cancelDownloadRef = useRef(false);
  const [ambientColor, setAmbientColor] = useState(null);
  const relationsScrollRef = useRef(null);
  const [metadata, setMetadata] = useState(() =>
    manga.publication_status
      ? {
          found: true,
          status: manga.publication_status,
          officialChapters: manga.official_chapters || null,
          siteUrl: manga.external_url || null,
        }
      : null
  );
  const [loadingMeta, setLoadingMeta] = useState(false);

  const isExternalSource = String(manga.preferred_source).toLowerCase() === 'japscan';

  useEffect(() => {
    setNoteDraft(manga.personal_note || '');
  }, [manga.id, manga.personal_note]);

  useEffect(() => {
    setTranslatedSynopsis(null);
    setShowTranslated(false);
    setTranslateError(null);
  }, [manga.title, manga.manga_url]);

  const refreshOfflineList = useCallback(async () => {
    const info = await listOfflineChaptersForManga(manga.manga_url);
    setOfflineInfo(info);
    onOfflineChanged?.();
  }, [manga.manga_url, onOfflineChanged]);

  useEffect(() => {
    refreshOfflineList();
  }, [refreshOfflineList]);

  const fetchChapters = useCallback(
    async ({ refresh = false } = {}) => {
      if (isExternalSource) {
        setChapters([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (refresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const data = await api.getChapters(manga.preferred_source, manga.manga_url, { refresh });
        const list = data.chapters || [];
        setChapters(list);
        setOfflineFallbackActive(false);

        if (manga.id && list.length > 0) {
          const maxCh = list[list.length - 1].number;
          const latestDate =
            list[list.length - 1]?.date ||
            [...list].reverse().find((c) => c.date)?.date ||
            null;
          const needsChapterUpdate = maxCh > (Number(manga.latest_available_chapter) || 0);
          const needsDateUpdate = Boolean(latestDate && latestDate !== manga.latest_chapter_date);

          if (needsChapterUpdate || needsDateUpdate) {
            api
              .updateLibraryItem(manga.id, {
                latest_available_chapter: needsChapterUpdate ? maxCh : undefined,
                latest_chapter_date: needsDateUpdate ? latestDate : undefined,
              })
              .then((updated) => onMangaUpdated?.(updated))
              .catch(() => {});
          }
        }
      } catch (err) {
        // Mode hors-ligne : affiche automatiquement tous les chapitres téléchargés pour cette œuvre !
        const offlineData = await listOfflineChaptersForManga(manga.manga_url);
        if (offlineData.chapters.length > 0) {
          setChapters(offlineData.chapters);
          setOfflineInfo(offlineData);
          setOfflineFallbackActive(true);
          setError(null);
        } else {
          setError(err.message || 'Impossible de charger les chapitres.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      manga.id,
      manga.preferred_source,
      manga.manga_url,
      manga.latest_available_chapter,
      manga.latest_chapter_date,
      isExternalSource,
      onMangaUpdated,
    ]
  );

  useEffect(() => {
    fetchChapters();
  }, [fetchChapters]);

  // Récupération non bloquante des métadonnées (AniList → MAL → secours source)
  useEffect(() => {
    let cancelled = false;
    setLoadingMeta(true);

    api
      .getMetadata(manga.title, {
        source: manga.preferred_source,
        mangaUrl: manga.manga_url,
      })
      .then((meta) => {
        if (cancelled) return;
        setMetadata(meta);

        const hasOfficialFields = Boolean(
          meta?.status || meta?.officialChapters || meta?.siteUrl || meta?.countryOfOrigin
        );
        if (
          meta?.found &&
          hasOfficialFields &&
          manga.id &&
          ((meta.status && meta.status !== manga.publication_status) ||
            (meta.officialChapters && meta.officialChapters !== (manga.official_chapters || null)) ||
            (meta.siteUrl && meta.siteUrl !== (manga.external_url || null)) ||
            (meta.countryOfOrigin && !manga.origin_country))
        ) {
          api
            .updateLibraryItem(manga.id, {
              publication_status: meta.status || manga.publication_status,
              official_chapters: meta.officialChapters || manga.official_chapters,
              external_url: meta.siteUrl || manga.external_url,
              origin_country: manga.origin_country || meta.countryOfOrigin || undefined,
            })
            .then((updated) => onMangaUpdated?.(updated))
            .catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    manga.id,
    manga.title,
    manga.preferred_source,
    manga.manga_url,
    manga.publication_status,
    manga.official_chapters,
    manga.external_url,
    manga.origin_country,
    onMangaUpdated,
  ]);

  useEffect(() => {
    setManualInput(String(Number(manga.last_read_chapter) || 0));
  }, [manga.last_read_chapter]);

  useEffect(() => {
    if (!savedNotice) return;
    const t = setTimeout(() => setSavedNotice(null), 2600);
    return () => clearTimeout(t);
  }, [savedNotice]);

  async function applyManualChapter(chapterNum, explicitUrl = undefined) {
    if (!onSetManualChapter) return;
    const parsed = Number.parseFloat(String(chapterNum).replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0) return;

    const matched =
      explicitUrl !== undefined
        ? explicitUrl
        : chapters.find((c) => Number(c.number) === parsed)?.url ?? null;

    setSavingChapter(true);
    try {
      await onSetManualChapter(manga, parsed, matched);
      setSavedNotice(parsed > 0 ? `Lecture placée au Ch. ${parsed}` : 'Progression réinitialisée');
    } finally {
      setSavingChapter(false);
    }
  }

  async function handleManualSubmit(e) {
    e.preventDefault();
    await applyManualChapter(manualInput);
  }

  async function handleToggleSourceSwitcher() {
    if (showSourceSwitcher) {
      setShowSourceSwitcher(false);
      return;
    }

    setShowSourceSwitcher(true);
    setLoadingAlternatives(true);
    try {
      const data = await api.search(manga.title);
      const groups = data?.results || [];
      const normTitle = manga.title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

      // Prend le groupe le plus proche (ou rassemble les premiers résultats pertinents)
      const exactGroup = groups.find(
        (g) =>
          g.title
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim() === normTitle
      );

      const candidateSources = exactGroup
        ? exactGroup.sources
        : groups.slice(0, 3).flatMap((g) => g.sources);

      const deduped = [];
      const seen = new Set();
      for (const s of candidateSources) {
        if (!seen.has(s.url)) {
          seen.add(s.url);
          deduped.push(s);
        }
      }
      setAlternativeSources(deduped);
    } catch {
      setAlternativeSources([]);
    } finally {
      setLoadingAlternatives(false);
    }
  }

  async function handleSelectNewSource(src) {
    if (!onSwitchSource) return;
    setSwitchingUrl(src.url);
    try {
      await onSwitchSource(manga, src);
      setShowSourceSwitcher(false);
      setSavedNotice(`Basculé sur ${src.sourceName} (progression conservée)`);
    } finally {
      setSwitchingUrl(null);
    }
  }

  const latestChapter = chapters.length > 0 ? chapters[chapters.length - 1] : null;
  const isTomeFormat =
    chapters.length > 0 && chapters.every((ch) => ch.kind === 'tome');
  const unitSingular = isTomeFormat ? 'Tome' : 'Chapitre';
  const unitShort = isTomeFormat ? 'Tome' : 'Ch.';
  const unitPlural = isTomeFormat ? 'tomes' : 'chapitres';

  const latestDateInfo = useMemo(
    () => formatChapterDate(latestChapter?.date),
    [latestChapter?.date]
  );

  const visibleChapters = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = sortDesc ? [...chapters].reverse() : [...chapters];
    if (!q) return list;
    return list.filter(
      (ch) =>
        String(ch.number).includes(q) ||
        ch.title.toLowerCase().includes(q) ||
        String(ch.section || '').toLowerCase().includes(q)
    );
  }, [chapters, sortDesc, filterText]);

  const sectionGroups = useMemo(() => {
    const hasSections = visibleChapters.some((ch) => Boolean(ch.section));
    if (!hasSections) return null;
    const groups = [];
    for (const ch of visibleChapters) {
      const label = ch.section || 'Autres';
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.chapters.push(ch);
      } else {
        groups.push({
          key: `${groups.length}::${label}`,
          label,
          blurb: ch.sectionBlurb || null,
          chapters: [ch],
        });
      }
    }
    return groups;
  }, [visibleChapters]);

  const lastRead = Number(manga.last_read_chapter) || 0;

  // Réinitialise l'état déplié/replié des étapes quand on change de guide
  useEffect(() => {
    setCollapsedSections(null);
  }, [manga.manga_url]);

  // Pour les guides à >= 4 étapes, n'ouvre au départ que l'étape en cours (ou la 1re)
  useEffect(() => {
    if (!sectionGroups || collapsedSections !== null) return;
    if (sectionGroups.length < 4) {
      setCollapsedSections(new Set());
      return;
    }
    const activeGroup =
      (lastRead > 0 &&
        sectionGroups.find((g) => g.chapters.some((c) => c.number === lastRead))) ||
      sectionGroups[0];
    const initialCollapsed = new Set();
    for (const g of sectionGroups) {
      if (g.label !== activeGroup.label) initialCollapsed.add(g.label);
    }
    setCollapsedSections(initialCollapsed);
  }, [sectionGroups, collapsedSections, lastRead]);
  const isCompletedStatus = manga.status === 'COMPLETED';
  const latestNum = latestChapter?.number || Number(manga.latest_available_chapter) || 0;
  const isMidChapter =
    !isCompletedStatus &&
    lastRead > 0 &&
    manga.last_scroll_percent < 95 &&
    (Number(manga.last_read_page) > 1 || manga.last_scroll_percent > 2);
  const isChapterFinished = isCompletedStatus || (lastRead > 0 && manga.last_scroll_percent >= 95);
  const progressPct = isCompletedStatus
    ? 100
    : latestNum > 0
      ? Math.min(100, Math.round((lastRead / latestNum) * 100))
      : 0;

  let primaryLabel = isCompletedStatus
    ? `Relire (${unitShort} 1)`
    : `Commencer (${unitShort} 1)`;
  let primaryMode = 'resume';
  if (!isCompletedStatus && lastRead > 0) {
    if (isChapterFinished && latestNum > lastRead) {
      primaryLabel = `${unitSingular} suivant`;
      primaryMode = 'next';
    } else if (isMidChapter) {
      primaryLabel = `Reprendre ${unitShort} ${lastRead} (${Math.round(manga.last_scroll_percent)}%)`;
      primaryMode = 'resume';
    } else {
      primaryLabel = `Continuer ${unitShort} ${lastRead}`;
      primaryMode = 'resume';
    }
  }

  const referer =
    sourceDomains[manga.preferred_source] ||
    SOURCE_REFERERS[manga.preferred_source] ||
    manga.manga_url;
  const isComicsSource =
    String(manga.preferred_source || '').toLowerCase() === 'comics tracker';
  const tomeOneCover = isComicsSource
    ? chapters.find((ch) => ch.kind === 'tome' && ch.cover)?.cover ||
      chapters.find((ch) => ch.cover)?.cover ||
      null
    : null;
  const effectiveCoverUrl = tomeOneCover || manga.cover_url;
  const coverSrc = effectiveCoverUrl ? api.getProxyUrl(effectiveCoverUrl, referer) : null;

  async function handleFollow() {
    if (!onAddToLibrary) return;
    setAdding(true);
    try {
      await onAddToLibrary(manga);
    } finally {
      setAdding(false);
    }
  }

  const pubStatus = metadata?.found ? metadata.status : manga.publication_status || null;
  const officialCount = isTomeFormat
    ? metadata?.found
      ? metadata.volumes
      : null
    : metadata?.found
      ? metadata.officialChapters
      : manga.official_chapters || null;
  const pubBadge = pubStatus ? PUBLICATION_BADGES[pubStatus] : null;

  let pubDisplayLabel = pubBadge?.label || null;
  if (pubStatus === 'FINISHED' && officialCount && latestNum > 0) {
    if (latestNum >= officialCount) {
      pubDisplayLabel = `Terminé · Complet (${latestNum}/${officialCount} ${isTomeFormat ? 'tomes' : 'ch.'})`;
    } else {
      pubDisplayLabel = `Terminé (VO) · ${latestNum}/${officialCount} ${isTomeFormat ? 'tomes' : 'ch.'} en VF`;
    }
  } else if (pubStatus === 'FINISHED' && officialCount) {
    pubDisplayLabel = `Terminé · ${officialCount} ${isTomeFormat ? 'tomes' : 'ch.'} officiels`;
  }

  // Détecteur de trous dans les chapitres (uniquement pour les chapitres entiers, hors tomes)
  const missingGaps = useMemo(() => {
    const intNums = Array.from(
      new Set(
        chapters
          .filter((ch) => ch.kind !== 'tome' && Number.isInteger(ch.number) && ch.number >= 1)
          .map((ch) => ch.number)
      )
    ).sort((a, b) => a - b);

    if (intNums.length < 3) return { ranges: [], totalMissing: 0 };

    const ranges = [];
    let totalMissing = 0;
    for (let i = 1; i < intNums.length; i++) {
      const diff = intNums[i] - intNums[i - 1];
      if (diff > 1) {
        const start = intNums[i - 1] + 1;
        const end = intNums[i] - 1;
        const count = end - start + 1;
        // Ignore un énorme trou au début s'il s'agit d'une série mixte tomes + chapitres tardifs
        if (count > 80 && i === 1) continue;
        totalMissing += count;
        ranges.push(start === end ? `Ch. ${start}` : `Ch. ${start}–${end}`);
      }
    }
    return { ranges, totalMissing };
  }, [chapters]);

  async function handleTranslateSynopsis() {
    if (!metadata?.description) return;
    if (translatedSynopsis) {
      setShowTranslated((v) => !v);
      return;
    }
    setTranslating(true);
    setTranslateError(null);
    try {
      const res = await api.translate(metadata.description);
      setTranslatedSynopsis(res.translated);
      setShowTranslated(true);
      setExpandSynopsis(true);
    } catch (err) {
      setTranslateError(err.message || 'Traduction indisponible.');
    } finally {
      setTranslating(false);
    }
  }

  async function handleRate(nextStar) {
    if (!manga.id || !onUpdateMeta) return;
    const current = Number(manga.rating) || 0;
    const target = current === nextStar ? 0 : nextStar;
    await onUpdateMeta(manga.id, { rating: target });
  }

  async function handleSaveNote(e) {
    e?.preventDefault();
    if (!manga.id || !onUpdateMeta) return;
    setSavingNote(true);
    setNoteSavedOk(false);
    try {
      await onUpdateMeta(manga.id, { personal_note: noteDraft.trim() });
      setNoteSavedOk(true);
      setTimeout(() => setNoteSavedOk(false), 2000);
    } finally {
      setSavingNote(false);
    }
  }

  async function handleAddTag(rawTag) {
    if (!manga.id || !onUpdateMeta) return;
    const clean = String(rawTag || '').trim().slice(0, 32);
    if (!clean) return;
    const current = Array.isArray(manga.tags) ? manga.tags : [];
    if (current.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setNewTagInput('');
      return;
    }
    setNewTagInput('');
    await onUpdateMeta(manga.id, { tags: [...current, clean] });
  }

  async function handleRemoveTag(tagToRemove) {
    if (!manga.id || !onUpdateMeta) return;
    const current = Array.isArray(manga.tags) ? manga.tags : [];
    await onUpdateMeta(manga.id, {
      tags: current.filter((t) => t.toLowerCase() !== tagToRemove.toLowerCase()),
    });
  }

  async function handleDownloadSingle(ch) {
    if (downloadingUrl) return;
    setOfflineError(null);
    setDownloadingUrl(ch.url);
    setDownloadProgress({ label: ch.title || `Ch. ${ch.number}`, done: 0, total: 1 });
    try {
      await downloadOfflineChapter({
        mangaUrl: manga.manga_url,
        mangaTitle: manga.title,
        source: manga.preferred_source,
        chapter: ch,
        onProgress: (done, total) => {
          setDownloadProgress({ label: ch.title || `Ch. ${ch.number}`, done, total });
        },
      });
      await refreshOfflineList();
    } catch (err) {
      setOfflineError(`Échec téléchargement ${ch.title} : ${err.message}`);
    } finally {
      setDownloadingUrl(null);
      setDownloadProgress(null);
    }
  }

  async function handleDeleteSingleOffline(ch) {
    await deleteOfflineChapter(ch.url);
    await refreshOfflineList();
  }

  async function downloadChapterList(candidates) {
    if (downloadingUrl || candidates.length === 0) return;
    setOfflineError(null);
    cancelDownloadRef.current = false;

    for (let i = 0; i < candidates.length; i++) {
      if (cancelDownloadRef.current) {
        setOfflineError(`Téléchargement arrêté (${i}/${candidates.length} téléchargé${i > 1 ? 's' : ''}).`);
        break;
      }
      const ch = candidates[i];
      setDownloadingUrl(ch.url);
      setDownloadProgress({
        label: `[${i + 1}/${candidates.length}] ${ch.title || `Ch. ${ch.number}`}`,
        done: 0,
        total: 1,
      });
      try {
        await downloadOfflineChapter({
          mangaUrl: manga.manga_url,
          mangaTitle: manga.title,
          source: manga.preferred_source,
          chapter: ch,
          onProgress: (done, total) => {
            setDownloadProgress({
              label: `[${i + 1}/${candidates.length}] ${ch.title || `Ch. ${ch.number}`}`,
              done,
              total,
            });
          },
        });
        await refreshOfflineList();
      } catch (err) {
        setOfflineError(`Arrêté sur ${ch.title} : ${err.message}`);
        break;
      }
    }

    cancelDownloadRef.current = false;
    setDownloadingUrl(null);
    setDownloadProgress(null);
  }

  async function handleDownloadNextBatch(count) {
    if (downloadingUrl || chapters.length === 0) return;
    setOfflineError(null);
    const unread = chapters.filter(
      (ch) => ch.number > (Number(manga.last_read_chapter) || 0) && !offlineInfo.urls.has(ch.url)
    );
    const candidates = count === 'all' ? unread : unread.slice(0, Math.max(1, Number(count) || 5));

    if (candidates.length === 0) {
      setOfflineError('Tous les chapitres non lus demandés sont déjà téléchargés.');
      return;
    }

    await downloadChapterList(candidates);
  }

  async function handleDownloadCustomRange(e) {
    e.preventDefault();
    if (downloadingUrl || chapters.length === 0) return;
    setOfflineError(null);
    const fromNum = Number.parseFloat(String(rangeFrom).replace(',', '.'));
    const toNum = Number.parseFloat(String(rangeTo).replace(',', '.'));
    if (!Number.isFinite(fromNum) || !Number.isFinite(toNum)) {
      setOfflineError('Indique un numéro de début et de fin valides.');
      return;
    }
    const minN = Math.min(fromNum, toNum);
    const maxN = Math.max(fromNum, toNum);
    const candidates = chapters.filter(
      (ch) => ch.number >= minN && ch.number <= maxN && !offlineInfo.urls.has(ch.url)
    );
    if (candidates.length === 0) {
      setOfflineError(`Aucun nouveau chapitre à télécharger entre ${minN} et ${maxN}.`);
      return;
    }
    await downloadChapterList(candidates);
  }

  async function handleClearAllOfflineForManga() {
    await deleteOfflineByManga(manga.manga_url);
    await refreshOfflineList();
  }

  const displayedSynopsis =
    showTranslated && translatedSynopsis ? translatedSynopsis : metadata?.description;
  const looksEnglish =
    Boolean(metadata?.description) &&
    (metadata?.provider === 'AniList' ||
      metadata?.provider === 'MyAnimeList' ||
      /\b(the|and|with|his|her|world|after|when|from)\b/i.test(metadata.description));
  const currentTags = Array.isArray(manga.tags) ? manga.tags : [];
  const suggestedTags = allLibraryTags
    .filter((t) => !currentTags.some((ct) => ct.toLowerCase() === t.toLowerCase()))
    .slice(0, 6);

  // Couleur d'ambiance dynamique extraite de la couverture
  useEffect(() => {
    let cancelled = false;
    setAmbientColor(null);
    if (!coverSrc) return;
    extractDominantColor(coverSrc).then((col) => {
      if (!cancelled && col) setAmbientColor(col);
    });
    return () => {
      cancelled = true;
    };
  }, [coverSrc]);

  return (
    <div className="space-y-6">
      {/* Barre retour */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm font-medium text-zinc-200 transition hover:border-zinc-700 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Retour
        </button>

        <button
          type="button"
          onClick={() => fetchChapters({ refresh: true })}
          disabled={refreshing || loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/60 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-indigo-400' : ''}`} />
          Actualiser
        </button>
      </div>

      {/* Carte d'en-tête enrichie avec bannière panoramique cinéma + couleur d'ambiance dynamique */}
      <section
        className="cinema-card relative overflow-hidden rounded-3xl transition-colors duration-500"
        style={
          ambientColor
            ? {
                borderColor: `rgba(${ambientColor.rgb}, 0.38)`,
                boxShadow: `0 24px 65px -24px rgba(${ambientColor.rgb}, 0.45)`,
              }
            : undefined
        }
      >
        {/* Bannière AniList ou fond flouté de la couverture */}
        <div className="keep-dark relative h-44 w-full overflow-hidden bg-zinc-950 sm:h-60">
          {metadata?.bannerImage ? (
            <img
              src={metadata.bannerImage}
              alt=""
              aria-hidden="true"
              className="img-fade-in h-full w-full object-cover opacity-55"
            />
          ) : coverSrc ? (
            <img
              src={coverSrc}
              alt=""
              aria-hidden="true"
              className="img-fade-in h-full w-full scale-110 object-cover opacity-35 blur-2xl"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-indigo-950/60 via-zinc-900 to-zinc-950" />
          )}
          {ambientColor && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 transition-opacity duration-500"
              style={{
                background: `radial-gradient(ellipse at 22% 20%, rgba(${ambientColor.rgb}, 0.42), transparent 68%)`,
              }}
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/55 to-transparent" />
        </div>

        <div className="relative -mt-20 flex flex-col gap-5 px-4 pb-6 sm:-mt-24 sm:flex-row sm:px-7 sm:pb-7">
          <div
            className="h-56 w-40 shrink-0 self-center overflow-hidden rounded-2xl border border-white/20 bg-zinc-800 shadow-2xl sm:self-start"
            style={
              ambientColor
                ? { boxShadow: `0 16px 36px -10px rgba(${ambientColor.rgb}, 0.55)` }
                : undefined
            }
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={`Couverture de ${manga.title}`}
                fetchPriority="high"
                className="img-fade-in h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-zinc-600">
                <BookOpen className="h-10 w-10" />
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col justify-between gap-4 pt-1 sm:pt-12">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-xs font-semibold text-indigo-300">
                  {manga.preferred_source}
                </span>
                {manga.id && onUpdateMeta && (() => {
                  const effectiveOrigin =
                    manga.origin_country ||
                    metadata?.countryOfOrigin ||
                    (String(manga.preferred_source || '').toLowerCase() === 'comics tracker'
                      ? 'US'
                      : 'KR');
                  const nextOrigin =
                    effectiveOrigin === 'JP' ? 'KR' : effectiveOrigin === 'US' ? 'JP' : 'US';
                  const badgeCls =
                    effectiveOrigin === 'US'
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                      : effectiveOrigin === 'JP'
                        ? 'border-sky-500/35 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                        : 'border-violet-500/35 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25';
                  const badgeLabel =
                    effectiveOrigin === 'US'
                      ? 'Comics'
                      : effectiveOrigin === 'JP'
                        ? 'Manga'
                        : 'Webtoon / Manhwa';
                  return (
                    <button
                      type="button"
                      onClick={() => onUpdateMeta(manga.id, { origin_country: nextOrigin })}
                      title="Catégorie utilisée pour le profil lecteur (cliquer pour basculer Manga ↔ Webtoon ↔ Comics)"
                      className={`rounded-md border px-2 py-0.5 text-xs font-semibold transition ${badgeCls}`}
                    >
                      {badgeLabel}
                    </button>
                  );
                })()}
                {chapters.length > 0 && (
                  <span className="rounded-md bg-zinc-800/90 px-2 py-0.5 text-xs text-zinc-300">
                    {chapters.length} {unitPlural} disponibles
                  </span>
                )}
                {metadata?.year && (
                  <span className="rounded-md bg-zinc-800/80 px-2 py-0.5 text-xs text-zinc-400">
                    {metadata.year}
                  </span>
                )}
                {pubBadge && pubDisplayLabel ? (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${pubBadge.className}`}
                  >
                    {pubDisplayLabel}
                  </span>
                ) : (
                  loadingMeta && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-zinc-800/80 px-2 py-0.5 text-[11px] text-zinc-400">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Statut officiel...
                    </span>
                  )
                )}
                {metadata?.averageScore && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-zinc-800/90 px-2 py-0.5 text-xs font-medium text-amber-300">
                    <Star className="h-3 w-3 fill-current" />
                    {metadata.averageScore}%
                  </span>
                )}
                {metadata?.siteUrl && (
                  <a
                    href={metadata.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                    title={`Voir sur ${metadata.provider || 'AniList'}`}
                  >
                    {metadata.provider || 'AniList'}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {metadata?.malUrl && metadata.malUrl !== metadata.siteUrl && (
                  <a
                    href={metadata.malUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                    title="Voir sur MyAnimeList"
                  >
                    MAL
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <h1 className="text-2xl font-bold tracking-tight text-zinc-100">{manga.title}</h1>

              {/* Tags de genres AniList */}
              {metadata?.genres?.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {metadata.genres.map((genre) => (
                    <span
                      key={genre}
                      className="rounded-full border border-zinc-800 bg-zinc-950/70 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              )}

              {/* Auteurs / Artistes (Comics) */}
              {(metadata?.writers?.length > 0 || metadata?.pencillers?.length > 0) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
                  {metadata.writers?.length > 0 && (
                    <span>
                      <strong className="text-zinc-300">Scénario :</strong>{' '}
                      {metadata.writers.join(', ')}
                    </span>
                  )}
                  {metadata.pencillers?.length > 0 && (
                    <span>
                      <strong className="text-zinc-300">Dessin :</strong>{' '}
                      {metadata.pencillers.join(', ')}
                    </span>
                  )}
                </div>
              )}

              {/* Synopsis repliable + bouton Traduire en FR */}
              {displayedSynopsis && (
                <div className="max-w-2xl text-xs leading-relaxed text-zinc-400">
                  <p className={expandSynopsis ? 'whitespace-pre-line' : 'line-clamp-3'}>
                    {displayedSynopsis}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3">
                    {displayedSynopsis.length > 180 && (
                      <button
                        type="button"
                        onClick={() => setExpandSynopsis((v) => !v)}
                        className="font-medium text-indigo-400 hover:text-indigo-300"
                      >
                        {expandSynopsis ? 'Réduire le synopsis' : 'Lire la suite'}
                      </button>
                    )}

                    {((looksEnglish && metadata?.descriptionLang !== 'fr') || translatedSynopsis) && (
                      <button
                        type="button"
                        disabled={translating}
                        onClick={handleTranslateSynopsis}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900/80 px-2 py-0.5 text-[11px] font-medium text-zinc-300 transition hover:border-indigo-500/60 hover:text-white disabled:opacity-50"
                      >
                        {translating ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Languages className="h-3 w-3 text-indigo-400" />
                        )}
                        {translating
                          ? 'Traduction...'
                          : showTranslated && translatedSynopsis
                            ? 'Voir l’original'
                            : 'Traduire en FR'}
                      </button>
                    )}

                    {translateError && (
                      <span className="text-[11px] text-amber-400">{translateError}</span>
                    )}
                  </div>
                </div>
              )}

            {/* Indicateur clair de dernière sortie */}
            {latestDateInfo ? (
              <div
                className={`inline-flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium ${getFreshnessStyle(
                  latestDateInfo.freshness
                )}`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Dernière sortie : <strong>{latestDateInfo.relative}</strong> ({latestDateInfo.exact})
                </span>
                {latestDateInfo.diffDays >= 90 && !pubStatus && (
                  <span className="rounded bg-black/25 px-1.5 py-0.5 text-[11px]">
                    Pause ou terminé ?
                  </span>
                )}
              </div>
            ) : (
              !loading &&
              chapters.length > 0 && (
                <p className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
                  <Calendar className="h-3.5 w-3.5" />
                  Date de sortie non communiquée par cette source.
                </p>
              )
            )}

            {/* Progression + définition manuelle du chapitre */}
            <div className="max-w-lg space-y-2 pt-1">
              {manga.id && (
                <>
                  <div className="flex justify-between text-xs text-zinc-400">
                    <span>
                      Progression :{' '}
                      <strong className="text-zinc-200">
                        {lastRead > 0 ? `${unitShort} ${lastRead}` : 'Pas commencé'}
                        {latestNum > 0 ? ` / ${latestNum}` : ''}
                      </strong>
                    </span>
                    <span>{progressPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-indigo-500 transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </>
              )}

              <form onSubmit={handleManualSubmit} className="flex flex-wrap items-center gap-2 pt-1">
                <label htmlFor="manual-chapter-input" className="text-xs text-zinc-400">
                  Placer ma lecture au {isTomeFormat ? 'tome' : 'ch.'} :
                </label>
                <input
                  id="manual-chapter-input"
                  type="number"
                  step="any"
                  min="0"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  className="w-20 rounded-lg border border-zinc-700/80 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingChapter}
                  className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-indigo-500 hover:bg-indigo-600 hover:text-white disabled:opacity-50"
                >
                  {savingChapter ? '...' : 'Définir'}
                </button>
                {savedNotice && (
                  <span className="text-xs font-medium text-emerald-400">{savedNotice}</span>
                )}
              </form>
            </div>
          </div>

          {/* Boutons d'action */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isExternalSource ? (
              <a
                href={manga.last_read_chapter_url || manga.manga_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
              >
                <ExternalLink className="h-4 w-4" />
                {lastRead > 0 ? `Ouvrir sur Japscan (Ch. ${lastRead})` : 'Ouvrir sur Japscan'}
              </a>
            ) : (
              <button
                type="button"
                disabled={loading || chapters.length === 0}
                onClick={() => onResumeReading(manga, primaryMode)}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-4 w-4 fill-current" />
                {primaryLabel}
              </button>
            )}

            {manga.id ? (
              <select
                aria-label={`Statut de ${manga.title}`}
                value={manga.status || 'READING'}
                onChange={(e) => onStatusChange?.(manga.id, e.target.value)}
                className={`rounded-xl border px-3 py-2.5 text-xs font-semibold focus:border-indigo-500 focus:outline-none ${
                  manga.status === 'COMPLETED'
                    ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-300'
                    : 'border-zinc-700/80 bg-zinc-950 text-zinc-200'
                }`}
              >
                {Object.entries(STATUS_LABELS).map(([val, label]) => (
                  <option key={val} value={val} className="bg-zinc-900 text-zinc-100">
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                disabled={adding}
                onClick={handleFollow}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-indigo-500 hover:text-white disabled:opacity-50"
              >
                {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Ajouter à la bibliothèque
              </button>
            )}

            {manga.id && (
              <button
                type="button"
                onClick={() => onToggleFavorite?.(manga)}
                title={manga.is_favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                  manga.is_favorite
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-zinc-700/80 bg-zinc-900 text-zinc-300 hover:border-amber-500/40 hover:text-amber-200'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${manga.is_favorite ? 'fill-current' : ''}`} />
                {manga.is_favorite ? 'Favori' : 'Favoris'}
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleSourceSwitcher}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition ${
                showSourceSwitcher
                  ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                  : 'border-zinc-700/80 bg-zinc-900 text-zinc-300 hover:border-indigo-500/60 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Changer de source
            </button>

            {manga.id && onDelete && (
              confirmDelete ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={async () => {
                      setDeleting(true);
                      try {
                        await onDelete(manga.id);
                      } finally {
                        setDeleting(false);
                        setConfirmDelete(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
                  >
                    {deleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Confirmer la suppression
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-xl border border-zinc-700/80 bg-zinc-900 px-3 py-2.5 text-xs font-medium text-zinc-300 transition hover:text-white"
                  >
                    Annuler
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  title="Retirer cette œuvre de la bibliothèque"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-zinc-900 px-3 py-2.5 text-xs font-medium text-zinc-400 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Retirer
                </button>
              )
            )}
          </div>
          </div>
        </div>
      </section>

      {/* Bloc perso : Note 1-5★, Mémo libre & Collections/Tags (synchronisé Turso) */}
      {manga.id && (
        <section className="grid grid-cols-1 gap-4 rounded-2xl border border-zinc-800/90 bg-zinc-900/45 p-4 lg:grid-cols-3">
          {/* Note perso */}
          <div className="space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              Ma note
            </span>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= (Number(manga.rating) || 0);
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => handleRate(star)}
                    title={`Noter ${star}/5 (recliquer pour effacer)`}
                    aria-label={`Noter ${star} sur 5`}
                    className={`rounded-lg p-1 transition ${
                      active
                        ? 'text-amber-400 hover:scale-110'
                        : 'text-zinc-600 hover:text-amber-300'
                    }`}
                  >
                    <Star className={`h-5 w-5 ${active ? 'fill-amber-400' : ''}`} />
                  </button>
                );
              })}
              {Number(manga.rating) > 0 && (
                <span className="ml-1.5 text-xs font-semibold text-amber-300">
                  {manga.rating}/5
                </span>
              )}
            </div>
          </div>

          {/* Mémo personnel */}
          <form onSubmit={handleSaveNote} className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                <StickyNote className="h-3.5 w-3.5" />
                Mémo perso
              </span>
              {noteSavedOk && (
                <span className="text-[11px] font-medium text-emerald-400">Enregistré ✓</span>
              )}
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Ex : Reprendre à l'arc tournoi, super dessin..."
                maxLength={500}
                className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950/80 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingNote || noteDraft.trim() === (manga.personal_note || '').trim()}
                className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
              >
                {savingNote ? '...' : 'OK'}
              </button>
            </div>
          </form>

          {/* Collections / Tags perso */}
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              <Tag className="h-3.5 w-3.5" />
              Mes collections
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {currentTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200"
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Retirer le tag ${tag}`}
                    className="rounded-full hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddTag(newTagInput);
                }}
                className="inline-flex items-center gap-1"
              >
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  placeholder="+ Collection..."
                  maxLength={32}
                  className="w-28 rounded-full border border-zinc-800 bg-zinc-950/80 px-2.5 py-0.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                {newTagInput.trim() && (
                  <button
                    type="submit"
                    className="rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-indigo-500"
                  >
                    +
                  </button>
                )}
              </form>
            </div>

            {suggestedTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-[10px] text-zinc-500">Existantes :</span>
                {suggestedTags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleAddTag(t)}
                    className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400 transition hover:border-indigo-500/50 hover:text-zinc-200"
                  >
                    + {t}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Suites, Préquelles & Spin-offs automatiques (via relations AniList) */}
      {Array.isArray(metadata?.relations) && metadata.relations.length > 0 && (
        <section className="space-y-2.5 rounded-2xl border border-zinc-800/90 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-zinc-100">
              <Sparkles className="h-4 w-4 text-indigo-400" />
              Dans le même univers (Suites & Spin-offs)
            </h3>
            <div className="flex items-center gap-1.5">
              <span className="hidden text-[11px] text-zinc-500 sm:inline">
                {metadata.relations.length} œuvre{metadata.relations.length > 1 ? 's' : ''} liée
                {metadata.relations.length > 1 ? 's' : ''}
              </span>
              <button
                type="button"
                onClick={() =>
                  relationsScrollRef.current?.scrollBy({ left: -300, behavior: 'smooth' })
                }
                aria-label="Défiler à gauche"
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-300 transition hover:border-indigo-500/60 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  relationsScrollRef.current?.scrollBy({ left: 300, behavior: 'smooth' })
                }
                aria-label="Défiler à droite"
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-300 transition hover:border-indigo-500/60 hover:text-white"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            ref={relationsScrollRef}
            className="flex gap-3 overflow-x-auto pb-2 scroll-smooth"
          >
            {metadata.relations.map((rel) => (
              <div
                key={`${rel.relationType}-${rel.id}`}
                className="flex w-64 shrink-0 items-center gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5 transition hover:border-indigo-500/50"
              >
                <div className="h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                  {rel.cover ? (
                    <img
                      src={rel.cover}
                      alt={rel.title}
                      loading="lazy"
                      decoding="async"
                      className="img-fade-in h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <BookOpen className="h-5 w-5" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <span
                    className={`inline-block rounded px-1.5 py-0.2 text-[10px] font-bold uppercase tracking-wide ${
                      rel.relationType === 'SEQUEL'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-indigo-500/15 text-indigo-300'
                    }`}
                  >
                    {rel.relationLabel}
                  </span>
                  <p className="line-clamp-2 text-xs font-semibold leading-snug text-zinc-100">
                    {rel.title}
                  </p>
                  {onCompareTitle && (
                    <button
                      type="button"
                      onClick={() => onCompareTitle(rel.title)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300"
                    >
                      <Search className="h-3 w-3" />
                      Comparer les sources
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Panneau de changement de source sans perte de progression */}
      {showSourceSwitcher && (
        <section className="space-y-3 rounded-2xl border border-indigo-500/30 bg-indigo-950/20 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-100">
                Changer de source pour « {manga.title} »
              </h3>
              <p className="text-xs text-zinc-400">
                Votre progression (Ch. {lastRead}) et votre statut sont conservés automatiquement.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSourceSwitcher(false)}
              className="rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              Fermer
            </button>
          </div>

          {loadingAlternatives ? (
            <div className="flex items-center gap-2 py-4 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
              Recherche des autres sources disponibles...
            </div>
          ) : alternativeSources.length === 0 ? (
            <p className="py-2 text-xs text-zinc-400">
              Aucune autre source trouvée pour ce titre.
            </p>
          ) : (
            <div className="space-y-2">
              {alternativeSources.map((src) => {
                const normUrl = (u) => String(u || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
                const isCurrentSource = normUrl(src.url) === normUrl(manga.manga_url);
                const isSwitching = switchingUrl === src.url;

                return (
                  <div
                    key={`${src.sourceName}-${src.url}`}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${
                      isCurrentSource
                        ? 'border-indigo-500/50 bg-indigo-950/40'
                        : 'border-zinc-800 bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-zinc-100">{src.sourceName}</span>
                      {src.variantLabel && (
                        <span className="rounded border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.2 text-[10px] font-medium text-indigo-300">
                          {src.variantLabel}
                        </span>
                      )}
                      <span className="text-zinc-500">·</span>
                      <span className="font-medium text-emerald-400">
                        {src.coverageLabel || `Ch. ${src.latestChapterNumber || src.latestTomeNumber || '?'}`}
                      </span>
                      {src.title.toLowerCase() !== manga.title.toLowerCase() && (
                        <span className="text-zinc-500">({src.title})</span>
                      )}
                      {src.isRecommended && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <Sparkles className="h-3 w-3" />
                          Recommandé
                        </span>
                      )}
                    </div>

                    {isCurrentSource ? (
                      <span className="rounded-lg bg-indigo-500/20 px-2.5 py-1 text-xs font-medium text-indigo-300">
                        Source actuelle
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(switchingUrl)}
                        onClick={() => handleSelectNewSource(src)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                      >
                        {isSwitching ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                        )}
                        Basculer
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Liste des chapitres / tomes avec dates */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-zinc-100">
              Liste des {unitPlural} {chapters.length > 0 ? `(${chapters.length})` : ''}
            </h2>
            {offlineInfo.count > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                <WifiOff className="h-3 w-3" />
                {offlineInfo.count} hors-ligne ({formatBytes(offlineInfo.totalBytes)})
                <button
                  type="button"
                  onClick={handleClearAllOfflineForManga}
                  title="Supprimer les chapitres hors-ligne de cette œuvre"
                  className="ml-0.5 text-emerald-400/80 hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isExternalSource && chapters.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowDownloadPanel((v) => !v)}
                  title="Télécharger des chapitres en lot ou par plage pour lire hors-ligne"
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    showDownloadPanel || downloadingUrl
                      ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-emerald-500/60 hover:text-emerald-200'
                  }`}
                >
                  {downloadingUrl ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  {downloadProgress
                    ? `${downloadProgress.label} (${downloadProgress.done}/${downloadProgress.total})`
                    : 'Télécharger…'}
                </button>

                {downloadingUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      cancelDownloadRef.current = true;
                    }}
                    className="rounded-lg border border-red-500/40 bg-red-950/40 px-2.5 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-900/50"
                  >
                    Arrêter
                  </button>
                )}
              </div>
            )}

            <div className="relative flex-1 sm:w-48">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
              />
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={`Numéro de ${isTomeFormat ? 'tome' : 'chapitre'}...`}
                aria-label={`Filtrer les ${unitPlural}`}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setSortDesc((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {sortDesc ? 'Plus récents' : `Du ${unitShort} 1`}
            </button>
          </div>
        </div>

        {/* Panneau de téléchargement hors-ligne flexible (lots, nombre libre, plage De → À) */}
        {showDownloadPanel && !isExternalSource && chapters.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-200">
                <Download className="h-4 w-4 text-emerald-400" />
                Téléchargement hors-ligne
              </span>
              <button
                type="button"
                onClick={() => setShowDownloadPanel(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Raccourcis rapides : 5 / 10 / 25 / 50 / Tous non lus */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] text-zinc-400">Prochains non lus :</span>
              {[5, 10, 25, 50].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={Boolean(downloadingUrl)}
                  onClick={() => handleDownloadNextBatch(n)}
                  className="rounded-lg border border-emerald-500/35 bg-zinc-900 px-2.5 py-1 font-semibold text-emerald-200 transition hover:bg-emerald-600 hover:text-white disabled:opacity-40"
                >
                  +{n}
                </button>
              ))}
              <button
                type="button"
                disabled={Boolean(downloadingUrl)}
                onClick={() => handleDownloadNextBatch('all')}
                className="rounded-lg border border-emerald-500/50 bg-emerald-600/20 px-2.5 py-1 font-semibold text-emerald-200 transition hover:bg-emerald-600 hover:text-white disabled:opacity-40"
              >
                Tous les non lus
              </button>
            </div>

            {/* Nombre exact OU Plage personnalisée De → À */}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = Number.parseInt(customBatchCount, 10);
                  if (n > 0) handleDownloadNextBatch(n);
                }}
                className="flex items-center gap-1.5"
              >
                <span className="text-[11px] text-zinc-400">Nombre précis :</span>
                <input
                  type="number"
                  min="1"
                  max="500"
                  value={customBatchCount}
                  onChange={(e) => setCustomBatchCount(e.target.value)}
                  className="w-16 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={Boolean(downloadingUrl)}
                  className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  Télécharger
                </button>
              </form>

              <form onSubmit={handleDownloadCustomRange} className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-400">Plage :</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Du ch."
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  className="w-20 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                <span className="text-zinc-500">→</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Au ch."
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  className="w-20 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={Boolean(downloadingUrl)}
                  className="rounded-lg border border-emerald-500/50 bg-zinc-900 px-2.5 py-1 font-semibold text-emerald-200 hover:bg-emerald-600 hover:text-white disabled:opacity-40"
                >
                  Télécharger la plage
                </button>
              </form>
            </div>
          </div>
        )}

        {offlineFallbackActive && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-200">
            <WifiOff className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Mode hors-ligne : affichage de tes <strong>{chapters.length}</strong> chapitre
              {chapters.length > 1 ? 's' : ''} téléchargé{chapters.length > 1 ? 's' : ''} sur cet
              appareil.
            </span>
          </div>
        )}

        {/* Alerte de chapitres manquants détectés sur la source */}
        {missingGaps.totalMissing > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>
                <strong>
                  {missingGaps.totalMissing} chapitre{missingGaps.totalMissing > 1 ? 's' : ''} manquant
                  {missingGaps.totalMissing > 1 ? 's' : ''}
                </strong>{' '}
                détecté{missingGaps.totalMissing > 1 ? 's' : ''} sur {manga.preferred_source} :{' '}
                <span className="text-amber-300/90">
                  {missingGaps.ranges.slice(0, 6).join(', ')}
                  {missingGaps.ranges.length > 6
                    ? ` (+${missingGaps.ranges.length - 6} autres)`
                    : ''}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleSourceSwitcher}
              className="shrink-0 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              Comparer d’autres sources
            </button>
          </div>
        )}

        {offlineError && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-950/30 px-3.5 py-2 text-xs text-amber-200">
            <span>{offlineError}</span>
            <button
              type="button"
              onClick={() => setOfflineError(null)}
              className="text-amber-300 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {isExternalSource ? (
          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-6 text-sm text-zinc-300">
            <p className="font-medium text-zinc-100">
              Source externe synchronisée via Tampermonkey ({manga.preferred_source})
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              Lisez vos chapitres directement sur Japscan : le script{' '}
              <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-indigo-300">
                japscan-sync.user.js
              </code>{' '}
              met automatiquement votre progression à jour ici. Vous pouvez aussi cliquer sur{' '}
              <strong>« Changer de source »</strong> ci-dessus pour basculer cette série sur
              Aniverse, Anime-Sama, MangasKaï ou SushiScan et la lire dans le lecteur interne sans
              pub.
            </p>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 py-16 text-sm text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
            Chargement des chapitres et dates...
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
        ) : visibleChapters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 py-10 text-center text-sm text-zinc-500">
            Aucun chapitre ne correspond à « {filterText} ».
          </div>
        ) : (
          (() => {
            const renderChapterRow = (ch) => {
              const dateInfo = formatChapterDate(ch.date);
              const isCurrent = lastRead > 0 && ch.number === lastRead;
              const isRead = lastRead > 0 && ch.number < lastRead;
              const isNew = !isRead && !isCurrent && dateInfo && dateInfo.diffDays < 7;
              const isOffline = offlineInfo.urls.has(ch.url);
              const isDownloadingThis = downloadingUrl === ch.url;
              const loadedEntry = loadedSommaires[ch.url];
              const sommaireList = Array.isArray(ch.sommaire)
                ? ch.sommaire
                : Array.isArray(loadedEntry)
                  ? loadedEntry
                  : [];
              const hasPreloadedSommaire = Array.isArray(ch.sommaire);
              const canFetchSommaire =
                isComicsSource &&
                !hasPreloadedSommaire &&
                loadedEntry === undefined &&
                ch.url?.includes('/comics/');
              const hasSommaire = sommaireList.length > 1;
              const isLoadingSommaire = loadingSommaireUrl === ch.url;
              const isSommaireOpen =
                hasSommaire &&
                (visibleChapters.length === 1 || expandedSommaires.has(ch.url));

              const toggleSommaire = async () => {
                if (canFetchSommaire) {
                  setLoadingSommaireUrl(ch.url);
                  try {
                    const data = await api.getComicSommaire(ch.url);
                    const list = Array.isArray(data?.sommaire) ? data.sommaire : [];
                    setLoadedSommaires((prev) => ({ ...prev, [ch.url]: list }));
                    if (list.length > 1) {
                      setExpandedSommaires((prev) => {
                        const next = new Set(prev);
                        next.add(ch.url);
                        return next;
                      });
                    }
                  } catch {
                    setLoadedSommaires((prev) => ({ ...prev, [ch.url]: [] }));
                  } finally {
                    setLoadingSommaireUrl(null);
                  }
                  return;
                }

                setExpandedSommaires((prev) => {
                  const next = new Set(prev);
                  if (next.has(ch.url)) next.delete(ch.url);
                  else next.add(ch.url);
                  return next;
                });
              };

              const chCoverSrc = ch.cover ? api.getProxyUrl(ch.cover, referer) : null;

              return (
                <div key={ch.url} className={isCurrent ? 'bg-indigo-950/30' : ''}>
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-zinc-800/70">
                    <button
                      type="button"
                      onClick={() => onOpenChapter(manga, ch)}
                      className="flex min-w-0 flex-1 items-center gap-3 py-0.5 text-left"
                    >
                      {chCoverSrc && (
                        <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-zinc-800 shadow-md ring-1 ring-white/10 sm:h-24 sm:w-16">
                          <img
                            src={chCoverSrc}
                            alt={`Couverture de ${ch.title}`}
                            loading="lazy"
                            decoding="async"
                            className="img-fade-in h-full w-full object-cover"
                          />
                        </div>
                      )}

                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <span
                          className={`truncate text-sm font-medium ${
                            isCurrent
                              ? 'font-semibold text-indigo-300'
                              : isRead
                                ? 'text-zinc-500'
                                : 'text-zinc-100'
                          }`}
                        >
                          {ch.title}
                        </span>

                        {isCurrent && (
                          <span className="shrink-0 rounded-md bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                            {isMidChapter
                              ? `En cours · P.${manga.last_read_page || 1} (${Math.round(
                                  manga.last_scroll_percent
                                )}%)`
                              : 'Dernier lu'}
                          </span>
                        )}

                        {isRead && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-emerald-500/80">
                            <Check className="h-3.5 w-3.5" />
                            Lu
                          </span>
                        )}

                        {isNew && (
                          <span className="shrink-0 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                            Nouveau
                          </span>
                        )}
                      </div>
                    </button>

                    {/* Sommaire toggle + Date d'ajout + hors-ligne + bouton marque-page 1 clic */}
                    <div className="flex shrink-0 items-center gap-2">
                      {((hasSommaire && visibleChapters.length > 1) || canFetchSommaire) && (
                        <button
                          type="button"
                          disabled={isLoadingSommaire}
                          onClick={toggleSommaire}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition disabled:opacity-60 ${
                            isSommaireOpen
                              ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                              : 'border-zinc-700/80 bg-zinc-900 text-zinc-300 hover:border-indigo-500/50 hover:text-white'
                          }`}
                        >
                          {isLoadingSommaire ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : null}
                          {hasSommaire ? `Sommaire (${sommaireList.length})` : 'Sommaire'}
                        </button>
                      )}

                      <div className="flex flex-col items-end text-right">
                        {dateInfo ? (
                          <>
                            <span
                              className={`text-xs font-medium ${
                                dateInfo.freshness === 'fresh'
                                  ? 'text-emerald-400'
                                  : dateInfo.freshness === 'old'
                                    ? 'text-zinc-500'
                                    : 'text-zinc-300'
                              }`}
                            >
                              {dateInfo.relative}
                            </span>
                            <span className="text-[11px] text-zinc-500">{dateInfo.exact}</span>
                          </>
                        ) : (
                          <span className="text-xs text-zinc-600">—</span>
                        )}
                      </div>

                      {isOffline ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteSingleOffline(ch)}
                          title="Disponible hors-ligne (cliquer pour supprimer du stockage local)"
                          aria-label={`Supprimer ${ch.title} du stockage hors-ligne`}
                          className="rounded-lg bg-emerald-500/15 p-1.5 text-emerald-400 transition hover:bg-red-500/20 hover:text-red-300"
                        >
                          <WifiOff className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(downloadingUrl)}
                          onClick={() => handleDownloadSingle(ch)}
                          title={`Télécharger ${ch.title} pour lire hors-ligne`}
                          aria-label={`Télécharger ${ch.title} hors-ligne`}
                          className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-700/80 hover:text-emerald-300 disabled:opacity-40"
                        >
                          {isDownloadingThis ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => applyManualChapter(ch.number, ch.url)}
                        title={`Placer ma lecture au ${ch.title}`}
                        aria-label={`Placer ma lecture au ${ch.title}`}
                        className={`rounded-lg p-1.5 transition ${
                          isCurrent
                            ? 'bg-indigo-500/20 text-indigo-300'
                            : 'text-zinc-500 hover:bg-zinc-700/80 hover:text-indigo-300'
                        }`}
                      >
                        {isCurrent ? (
                          <BookmarkCheck className="h-4 w-4" />
                        ) : (
                          <Bookmark className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Sommaire cliquable (numéros inclus dans l'album avec saut direct à la page) */}
                  {isSommaireOpen && (
                    <div className="border-t border-zinc-800/60 bg-zinc-950/55 px-4 py-3">
                      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        <span>Sommaire · {sommaireList.length} numéros inclus</span>
                        <span className="font-normal normal-case text-zinc-500">
                          Clique sur un numéro pour ouvrir directement à sa page
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {sommaireList.map((entry) => {
                          const entryCoverSrc = entry.cover
                            ? api.getProxyUrl(entry.cover, referer)
                            : null;
                          return (
                            <button
                              key={`${ch.url}-som-${entry.index}`}
                              type="button"
                              onClick={() => onOpenChapter(manga, ch, entry.page)}
                              className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/70 px-2.5 py-2 text-left text-xs transition hover:border-indigo-500/60 hover:bg-zinc-800/80"
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                {entryCoverSrc ? (
                                  <div className="h-12 w-8 shrink-0 overflow-hidden rounded bg-zinc-800 shadow ring-1 ring-white/10">
                                    <img
                                      src={entryCoverSrc}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      className="h-full w-full object-cover"
                                    />
                                  </div>
                                ) : (
                                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-indigo-500/15 text-[10px] font-bold text-indigo-300">
                                    {entry.index}
                                  </span>
                                )}
                                <span className="truncate font-medium text-zinc-200">
                                  {entry.title}
                                </span>
                              </span>
                              {entry.page ? (
                                <span className="shrink-0 rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-400">
                                  p. {entry.page}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            if (sectionGroups) {
              const effectiveCollapsed = filterText.trim()
                ? new Set()
                : collapsedSections || new Set();
              const allCollapsed = sectionGroups.every((g) => effectiveCollapsed.has(g.label));

              const toggleSection = (label) => {
                setCollapsedSections((prev) => {
                  const next = new Set(prev || []);
                  if (next.has(label)) next.delete(label);
                  else next.add(label);
                  return next;
                });
              };

              const toggleAllSections = () => {
                if (allCollapsed) {
                  setCollapsedSections(new Set());
                } else {
                  setCollapsedSections(new Set(sectionGroups.map((g) => g.label)));
                }
              };

              return (
                <div className="space-y-2.5">
                  {sectionGroups.length > 1 && !filterText.trim() && (
                    <div className="flex items-center justify-between px-1 text-xs text-zinc-400">
                      <span>
                        {sectionGroups.length} étapes de lecture
                      </span>
                      <button
                        type="button"
                        onClick={toggleAllSections}
                        className="rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1 text-[11px] font-semibold text-zinc-300 transition hover:border-indigo-500/50 hover:text-white"
                      >
                        {allCollapsed ? 'Tout déplier' : 'Tout replier'}
                      </button>
                    </div>
                  )}

                  {sectionGroups.map((group) => {
                    const isOpen = !effectiveCollapsed.has(group.label);
                    const readInGroup =
                      lastRead > 0
                        ? group.chapters.filter((c) => c.number <= lastRead).length
                        : 0;
                    const groupDone = readInGroup > 0 && readInGroup === group.chapters.length;
                    const hasCurrentInGroup =
                      lastRead > 0 && group.chapters.some((c) => c.number === lastRead);

                    return (
                      <div
                        key={group.key}
                        className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/40"
                      >
                        <button
                          type="button"
                          onClick={() => toggleSection(group.label)}
                          aria-expanded={isOpen}
                          className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition ${
                            isOpen
                              ? 'border-b border-indigo-500/20 bg-indigo-950/35 hover:bg-indigo-950/50'
                              : 'bg-indigo-950/25 hover:bg-indigo-950/45'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                                {group.label}
                              </span>
                              {hasCurrentInGroup && (
                                <span className="rounded-full bg-indigo-500/25 px-2 py-0.2 text-[10px] font-semibold text-indigo-200">
                                  En cours
                                </span>
                              )}
                              {groupDone && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/20 px-2 py-0.2 text-[10px] font-semibold text-emerald-300">
                                  <Check className="h-3 w-3" />
                                  Terminé
                                </span>
                              )}
                            </div>
                            {group.blurb && isOpen && (
                              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                                {group.blurb}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-2 text-xs text-zinc-400">
                            <span className="rounded-full bg-black/30 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                              {readInGroup > 0
                                ? `${readInGroup}/${group.chapters.length}`
                                : `${group.chapters.length} ${group.chapters.length > 1 ? 'tomes' : 'tome'}`}
                            </span>
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4 text-indigo-300" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-zinc-400" />
                            )}
                          </div>
                        </button>

                        {isOpen && (
                          <div className="divide-y divide-zinc-800/70">
                            {group.chapters.map((ch) => renderChapterRow(ch))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            }

            return (
              <div className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/40 divide-y divide-zinc-800/70">
                {visibleChapters.map((ch) => renderChapterRow(ch))}
              </div>
            );
          })()
        )}
      </section>
    </div>
  );
}
