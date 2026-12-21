import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ListOrdered,
  Loader2,
  RotateCcw,
  Check,
  AlertCircle,
  X,
  SlidersHorizontal,
  Sun,
  Moon,
  ScrollText,
  FileImage,
  Columns2,
  Play,
  Pause,
  WifiOff,
  Trash2,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  Download,
} from 'lucide-react';
import { api } from '../api/client.js';
import {
  getOfflineChapter,
  deleteOfflineChapter,
  listOfflineChaptersForManga,
  queueOfflineProgress,
} from '../utils/offlineCache.js';

const WIDTH_PRESETS = [
  { key: 'sm', label: 'S', maxWidth: '620px' },
  { key: 'md', label: 'M', maxWidth: '800px' },
  { key: 'lg', label: 'L', maxWidth: '980px' },
  { key: 'full', label: '100%', maxWidth: '100%' },
];

const READING_MODES = [
  { key: 'webtoon', label: 'Webtoon', icon: ScrollText },
  { key: 'single', label: '1 Page', icon: FileImage },
  { key: 'double', label: '2 Pages', icon: Columns2 },
];

function readPref(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore si stockage indisponible
  }
}

function ReaderImage({
  url,
  referer,
  pageIndex,
  priorityCenterIndex = 0,
  imgFilter,
  paged = false,
  zoomScale = 1,
  onRegisterRef,
}) {
  const [retryCount, setRetryCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef(null);
  const autoRetryTimerRef = useRef(null);

  const isFocalPage = pageIndex === priorityCenterIndex;
  const isPriorityWindow =
    paged ||
    Math.abs(pageIndex - priorityCenterIndex) <= 3 ||
    (priorityCenterIndex === 0 && pageIndex < 5);
  const isBlobUrl = typeof url === 'string' && url.startsWith('blob:');
  const targetUrl =
    isBlobUrl || retryCount === 0
      ? url
      : `${url}${url.includes('?') ? '&' : '?'}r=${retryCount}`;
  const proxiedSrc = isBlobUrl ? targetUrl : api.getProxyUrl(targetUrl, referer);

  // Vérifie si l'image est déjà en cache navigateur (évite un état "non chargé" bloqué)
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setLoaded(true);
      setFailed(false);
    }
    return () => {
      if (autoRetryTimerRef.current) clearTimeout(autoRetryTimerRef.current);
    };
  }, [proxiedSrc]);

  const handleImageError = () => {
    // 2 tentatives automatiques silencieuses (micro-coupure CDN / 429) avant d'afficher l'erreur
    if (!isBlobUrl && retryCount < 2) {
      const delay = retryCount === 0 ? 700 : 1800;
      if (autoRetryTimerRef.current) clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = setTimeout(() => {
        setRetryCount((c) => c + 1);
      }, delay);
      return;
    }
    setFailed(true);
  };

  if (paged) {
    const isZoomed = Math.abs(zoomScale - 1) > 0.01;
    const pagedStyle = {
      filter: imgFilter,
      ...(isZoomed
        ? {
            height: `calc((100vh - 118px) * ${zoomScale})`,
            maxHeight: 'none',
            maxWidth: 'none',
            width: 'auto',
          }
        : {}),
    };

    return failed ? (
      <div className="flex h-[70vh] w-full max-w-md flex-col items-center justify-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/70 px-6 text-center">
        <AlertCircle className="h-6 w-6 text-amber-400" />
        <p className="text-sm text-zinc-300">Impossible de charger la planche {pageIndex + 1}.</p>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFailed(false);
            setLoaded(false);
            setRetryCount((c) => c + 1);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Réessayer
        </button>
      </div>
    ) : (
      <img
        ref={imgRef}
        src={proxiedSrc}
        alt={`Planche ${pageIndex + 1}`}
        data-page-index={pageIndex}
        draggable={false}
        fetchPriority="high"
        decoding="sync"
        onLoad={() => {
          setLoaded(true);
          setFailed(false);
        }}
        onError={handleImageError}
        style={pagedStyle}
        className={`block select-none object-contain ${
          isZoomed ? '' : 'max-h-[calc(100vh-118px)] w-auto max-w-full'
        }`}
      />
    );
  }

  return (
    <div
      ref={(el) => onRegisterRef?.(pageIndex, el)}
      data-page-index={pageIndex}
      className="relative w-full bg-zinc-950"
    >
      {failed ? (
        <div className="flex flex-col items-center justify-center gap-3 border-y border-zinc-800 bg-zinc-900/70 px-4 py-14 text-center">
          <AlertCircle className="h-6 w-6 text-amber-400" />
          <p className="text-sm text-zinc-300">
            Impossible de charger la planche {pageIndex + 1}.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setFailed(false);
              setLoaded(false);
              setRetryCount((c) => c + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Réessayer
          </button>
        </div>
      ) : (
        <>
          {!loaded && (
            <div className="flex h-48 w-full items-center justify-center bg-zinc-950 text-[11px] text-zinc-600">
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-zinc-600" />
              Planche {pageIndex + 1}...
            </div>
          )}
          <img
            ref={imgRef}
            src={proxiedSrc}
            alt={`Planche ${pageIndex + 1}`}
            fetchPriority={isFocalPage ? 'high' : undefined}
            loading={isPriorityWindow ? 'eager' : 'lazy'}
            decoding={isPriorityWindow ? 'sync' : 'async'}
            onLoad={() => {
              setLoaded(true);
              setFailed(false);
            }}
            onError={handleImageError}
            style={{ filter: imgFilter }}
            className="block h-auto w-full select-none"
          />
        </>
      )}
    </div>
  );
}

export default function Reader({
  manga,
  initialMode = 'resume',
  initialChapterUrl = null,
  initialPage = null,
  onBack,
  onFinishToDetail,
  onProgressUpdated,
}) {
  const [chapters, setChapters] = useState([]);
  const [referer, setReferer] = useState(manga.manga_url);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pages, setPages] = useState([]);
  const [loadingChapters, setLoadingChapters] = useState(true);
  const [loadingPages, setLoadingPages] = useState(false);
  const [error, setError] = useState(null);

  const [currentPage, setCurrentPage] = useState(1);
  const [scrollPercent, setScrollPercent] = useState(0);
  const [saveState, setSaveState] = useState('idle'); // idle | saving | saved
  const [showHud, setShowHud] = useState(true);
  const [showDrawer, setShowDrawer] = useState(initialMode === 'chapters');
  const [showSettings, setShowSettings] = useState(false);
  const [chapterQuery, setChapterQuery] = useState('');
  const [resumeToast, setResumeToast] = useState(null);

  // Profil de lecture partagé par catégorie : "manga" (JP) vs "webtoon" (KR/CN) vs "comics" (US)
  const isComicsSource = String(manga.preferred_source || '').toLowerCase() === 'comics tracker';
  const [originCountry, setOriginCountry] = useState(
    () => manga.origin_country || (isComicsSource ? 'US' : null)
  );
  const categoryProfile =
    originCountry === 'US' || (!originCountry && isComicsSource)
      ? 'comics'
      : originCountry === 'JP'
        ? 'manga'
        : 'webtoon';

  const readCategoryMode = useCallback((cat) => {
    const defaultMode = cat === 'comics' ? 'single' : 'webtoon';
    return readPref(`scan-reader-profile-${cat}-mode`, defaultMode);
  }, []);

  const readCategoryRtl = useCallback((cat) => {
    const defaultRtl = cat === 'comics' ? 'false' : 'true';
    return readPref(`scan-reader-profile-${cat}-rtl`, defaultRtl) === 'true';
  }, []);

  const [readingMode, setReadingMode] = useState(() => {
    const initCat =
      manga.origin_country === 'US' || (!manga.origin_country && isComicsSource)
        ? 'comics'
        : manga.origin_country === 'JP'
          ? 'manga'
          : 'webtoon';
    return readPref(
      `scan-reader-profile-${initCat}-mode`,
      initCat === 'comics' ? 'single' : 'webtoon'
    );
  });
  const [mangaRtl, setMangaRtl] = useState(() => {
    const initCat =
      manga.origin_country === 'US' || (!manga.origin_country && isComicsSource)
        ? 'comics'
        : manga.origin_country === 'JP'
          ? 'manga'
          : 'webtoon';
    return (
      readPref(`scan-reader-profile-${initCat}-rtl`, initCat === 'comics' ? 'false' : 'true') ===
      'true'
    );
  });

  // Auto-détecte Manga (JP) / Webtoon (KR/CN) / Comics (US) si non encore enregistré en base
  useEffect(() => {
    setOriginCountry(manga.origin_country || (isComicsSource ? 'US' : null));
    if (manga.origin_country) return;
    if (isComicsSource) {
      if (manga.id) {
        api
          .updateLibraryItem(manga.id, { origin_country: 'US' })
          .then((u) => onProgressUpdated?.(u))
          .catch(() => {});
      }
      return;
    }

    let cancelled = false;
    api
      .getMetadata(manga.title, {
        source: manga.preferred_source,
        mangaUrl: manga.manga_url,
      })
      .then((meta) => {
        if (cancelled || !meta?.countryOfOrigin) return;
        setOriginCountry(meta.countryOfOrigin);
        if (manga.id) {
          api
            .updateLibraryItem(manga.id, { origin_country: meta.countryOfOrigin })
            .then((u) => onProgressUpdated?.(u))
            .catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [manga.id, manga.title, manga.preferred_source, manga.manga_url, manga.origin_country, onProgressUpdated]);

  // Applique automatiquement le profil de la catégorie active (Manga vs Webtoon/Manhwa)
  useEffect(() => {
    setReadingMode(readCategoryMode(categoryProfile));
    setMangaRtl(readCategoryRtl(categoryProfile));
  }, [categoryProfile, readCategoryMode, readCategoryRtl]);
  const [widthKey, setWidthKey] = useState(() => readPref('scan-reader-width', 'md'));
  const [brightness, setBrightness] = useState(() =>
    Math.min(100, Math.max(45, Number(readPref('scan-reader-brightness', '100')) || 100))
  );
  const [warmFilter, setWarmFilter] = useState(
    () => readPref('scan-reader-warm', 'false') === 'true'
  );
  const [autoScroll, setAutoScroll] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState(() =>
    Math.min(10, Math.max(1, Number(readPref('scan-reader-autoscroll-speed', '4')) || 4))
  );
  const [autoDeleteOffline, setAutoDeleteOffline] = useState(
    () => readPref('scan-offline-autodelete', 'true') !== 'false'
  );
  const [isOfflineChapter, setIsOfflineChapter] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1); // 0.5 (50%) à 2.5 (250%)
  const [downloadingPage, setDownloadingPage] = useState(false);
  const pagedViewportRef = useRef(null);
  const pagedDragRef = useRef(null);
  const suppressPagedClickRef = useRef(false);
  const pendingScrollRatioRef = useRef(null);

  const pageNodesRef = useRef(new Map());
  const preloadedChapterUrlsRef = useRef(new Set());
  const objectUrlsRef = useRef([]);
  const loggedHistoryRef = useRef(new Set());
  const finishedOfflineUrlsRef = useRef(new Set());
  const mangaRef = useRef(manga);
  mangaRef.current = manga;
  const onProgressUpdatedRef = useRef(onProgressUpdated);
  onProgressUpdatedRef.current = onProgressUpdated;
  const progressRef = useRef({
    chapterNumber: Number(manga.last_read_chapter) || 0,
    chapterUrl: manga.last_read_chapter_url || null,
    page: Number(manga.last_read_page) || 1,
    scrollPercent: Number(manga.last_scroll_percent) || 0,
  });
  const lastSavedKeyRef = useRef('');
  const isRestoringRef = useRef(false);
  const [priorityCenterIndex, setPriorityCenterIndex] = useState(0);
  const pendingResumeRef = useRef(
    Number(initialPage) > 1
      ? {
          chapterNumber: null,
          chapterUrl: initialChapterUrl || null,
          page: Math.max(1, Number(initialPage)),
          scrollPercent: 0,
        }
      : initialMode === 'resume' &&
          (Number(manga.last_read_page) > 1 || Number(manga.last_scroll_percent) > 2)
        ? {
            chapterNumber: Number(manga.last_read_chapter) || 0,
            chapterUrl: null,
            page: Math.max(1, Number(manga.last_read_page) || 1),
            scrollPercent: Number(manga.last_scroll_percent) || 0,
          }
        : null
  );

  const activeChapter = activeIndex >= 0 ? chapters[activeIndex] : null;
  const activeWidth = WIDTH_PRESETS.find((p) => p.key === widthKey) || WIDTH_PRESETS[1];
  const isPagedMode = readingMode === 'single' || readingMode === 'double';
  const pageStep = readingMode === 'double' ? 2 : 1;

  // Filtre CSS léger (GPU, zéro surcharge CPU)
  const imgFilter = useMemo(() => {
    const parts = [];
    if (brightness < 100) parts.push(`brightness(${brightness}%)`);
    if (warmFilter) parts.push('sepia(22%) contrast(96%)');
    return parts.length > 0 ? parts.join(' ') : undefined;
  }, [brightness, warmFilter]);

  const registerPageNode = useCallback((index, node) => {
    if (node) {
      pageNodesRef.current.set(index, node);
    } else {
      pageNodesRef.current.delete(index);
    }
  }, []);

  const persistProgress = useCallback(
    async ({ chapterNumber, chapterUrl, page, scrollPct, status = undefined, useBeacon = false }) => {
      const currentManga = mangaRef.current;
      if (!currentManga?.id || !chapterNumber) return null;

      const roundedPct = Math.round(scrollPct * 10) / 10;
      const saveKey = `${chapterNumber}|${page}|${Math.round(roundedPct)}|${status || ''}`;
      if (saveKey === lastSavedKeyRef.current) return currentManga;

      const payload = {
        last_read_chapter: chapterNumber,
        last_read_chapter_url: chapterUrl,
        last_read_page: page,
        last_scroll_percent: roundedPct,
        ...(status ? { status } : {}),
      };

      if (useBeacon) {
        lastSavedKeyRef.current = saveKey;
        api.sendProgressBeacon(currentManga.id, payload);
        return { ...currentManga, ...payload };
      }

      try {
        setSaveState('saving');
        const updated = await api.updateProgress(currentManga.id, payload);
        lastSavedKeyRef.current = saveKey;
        setSaveState('saved');
        onProgressUpdatedRef.current?.(updated);
        return updated;
      } catch {
        // Hors-ligne : met la progression en file d'attente locale + met à jour la bibliothèque locale
        queueOfflineProgress(currentManga.id, payload);
        lastSavedKeyRef.current = saveKey;
        setSaveState('saved');
        const optimistic = { ...currentManga, ...payload };
        onProgressUpdatedRef.current?.(optimistic);
        return optimistic;
      }
    },
    []
  );

  // 1. Chargement de la liste des chapitres
  useEffect(() => {
    let cancelled = false;

    async function loadChapters() {
      const currentManga = mangaRef.current;
      setLoadingChapters(true);
      setError(null);
      try {
        const data = await api.getChapters(manga.preferred_source, manga.manga_url);
        if (cancelled) return;

        const list = data.chapters || [];
        setChapters(list);
        if (data.referer) setReferer(data.referer);

        if (list.length === 0) {
          setError('Aucun chapitre disponible sur cette source.');
          return;
        }

        const maxCh = list[list.length - 1].number;
        const latestDate =
          list[list.length - 1]?.date ||
          [...list].reverse().find((c) => c.date)?.date ||
          null;
        const needsChapterUpdate = maxCh > (Number(currentManga.latest_available_chapter) || 0);
        const needsDateUpdate = Boolean(latestDate && latestDate !== currentManga.latest_chapter_date);
        if (currentManga.id && (needsChapterUpdate || needsDateUpdate)) {
          api
            .updateLibraryItem(currentManga.id, {
              latest_available_chapter: needsChapterUpdate ? maxCh : undefined,
              latest_chapter_date: needsDateUpdate ? latestDate : undefined,
            })
            .then((u) => onProgressUpdatedRef.current?.(u))
            .catch(() => {});
        }

        const lastNum = Number(currentManga.last_read_chapter) || 0;
        let idx = 0;

        if (initialChapterUrl) {
          const clickedIdx = list.findIndex((c) => c.url === initialChapterUrl);
          idx = clickedIdx !== -1 ? clickedIdx : 0;
        } else if (initialMode === 'next' && lastNum > 0) {
          const nextIdx = list.findIndex((c) => c.number > lastNum);
          idx = nextIdx !== -1 ? nextIdx : list.length - 1;
        } else if (lastNum > 0) {
          const exactUrlIdx = currentManga.last_read_chapter_url
            ? list.findIndex((c) => c.url === currentManga.last_read_chapter_url)
            : -1;
          const exactNumIdx = list.findIndex((c) => c.number === lastNum);
          idx = exactUrlIdx !== -1 ? exactUrlIdx : exactNumIdx !== -1 ? exactNumIdx : 0;
        }

        setActiveIndex(idx);
      } catch (err) {
        if (!cancelled) {
          // Secours hors-ligne complet : charge TOUS les chapitres téléchargés de cette œuvre !
          const offlineData = await listOfflineChaptersForManga(manga.manga_url);
          if (!cancelled && offlineData.chapters.length > 0) {
            const list = offlineData.chapters;
            setChapters(list);

            let idx = 0;
            if (initialChapterUrl) {
              const clickedIdx = list.findIndex((c) => c.url === initialChapterUrl);
              idx = clickedIdx !== -1 ? clickedIdx : 0;
            } else {
              const lastNum = Number(currentManga.last_read_chapter) || 0;
              const matchIdx = list.findIndex((c) => c.number >= lastNum);
              idx = matchIdx !== -1 ? matchIdx : 0;
            }
            setActiveIndex(idx);
          } else {
            const fallbackUrl = initialChapterUrl || currentManga.last_read_chapter_url;
            const offlineRec = fallbackUrl ? await getOfflineChapter(fallbackUrl) : null;
            if (!cancelled && offlineRec) {
              setChapters([
                {
                  number: offlineRec.chapterNumber,
                  title: offlineRec.chapterTitle,
                  url: offlineRec.chapterUrl,
                },
              ]);
              setActiveIndex(0);
            } else {
              setError(err.message || 'Impossible de récupérer la liste des chapitres.');
            }
          }
        }
      } finally {
        if (!cancelled) setLoadingChapters(false);
      }
    }

    loadChapters();
    return () => {
      cancelled = true;
    };
  }, [
    manga.id,
    manga.preferred_source,
    manga.manga_url,
    initialMode,
    initialChapterUrl,
  ]);

  // 2. Chargement des planches du chapitre actif
  useEffect(() => {
    if (!activeChapter) return;
    let cancelled = false;

    async function loadPages() {
      setLoadingPages(true);
      setError(null);
      setPages([]);
      pageNodesRef.current.clear();

      const isResumingThisChapter =
        pendingResumeRef.current &&
        ((pendingResumeRef.current.chapterUrl &&
          pendingResumeRef.current.chapterUrl === activeChapter.url) ||
          (pendingResumeRef.current.chapterNumber !== null &&
            pendingResumeRef.current.chapterNumber === activeChapter.number));

      const initialPage = isResumingThisChapter ? pendingResumeRef.current.page : 1;
      const initialPct = isResumingThisChapter ? pendingResumeRef.current.scrollPercent : 0;

      isRestoringRef.current = Boolean(isResumingThisChapter);
      setPriorityCenterIndex(isResumingThisChapter ? Math.max(0, initialPage - 1) : 0);

      setCurrentPage(initialPage);
      setScrollPercent(initialPct);
      progressRef.current = {
        chapterNumber: activeChapter.number,
        chapterUrl: activeChapter.url,
        page: initialPage,
        scrollPercent: initialPct,
      };

      if (!isResumingThisChapter) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }

      try {
        // Libère les anciens Blob URLs avant de charger le nouveau chapitre
        for (const u of objectUrlsRef.current) {
          URL.revokeObjectURL(u);
        }
        objectUrlsRef.current = [];
        setIsOfflineChapter(false);
        setAutoScroll(false);

        let loadedPages = [];
        const offlineRecord = await getOfflineChapter(activeChapter.url);
        if (cancelled) return;

        if (offlineRecord && offlineRecord.blobs.length > 0) {
          const urls = offlineRecord.blobs.map((b) => URL.createObjectURL(b));
          objectUrlsRef.current = urls;
          loadedPages = urls;
          setIsOfflineChapter(true);
        } else {
          const data = await api.getPages(manga.preferred_source, activeChapter.url);
          if (cancelled) return;
          loadedPages = data.pages || [];
          if (data.referer) setReferer(data.referer);
        }

        setPages(loadedPages);

        const clampedPage = Math.min(Math.max(1, initialPage), Math.max(1, loadedPages.length));
        setCurrentPage(clampedPage);
        progressRef.current.page = clampedPage;

        persistProgress({
          chapterNumber: activeChapter.number,
          chapterUrl: activeChapter.url,
          page: clampedPage,
          scrollPct: initialPct,
        });

        // Enregistre dans l'historique de lecture (1 fois par chapitre ouvert)
        const currentManga = mangaRef.current;
        if (currentManga?.id && !loggedHistoryRef.current.has(activeChapter.url)) {
          loggedHistoryRef.current.add(activeChapter.url);
          api
            .addHistory({
              library_id: currentManga.id,
              manga_title: currentManga.title,
              cover_url: currentManga.cover_url || null,
              preferred_source: currentManga.preferred_source,
              chapter_number: activeChapter.number,
              chapter_title: activeChapter.title || null,
              chapter_url: activeChapter.url,
            })
            .catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Impossible de charger les planches de ce chapitre.');
        }
      } finally {
        if (!cancelled) setLoadingPages(false);
      }
    }

    loadPages();
    return () => {
      cancelled = true;
      for (const u of objectUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      objectUrlsRef.current = [];
    };
  }, [activeChapter?.url, activeChapter?.number, manga.preferred_source, persistProgress]);

  // 3. Reprise exacte de la position (page/scroll) en mode Webtoon (et toast en mode Page)
  useEffect(() => {
    if (!activeChapter || pages.length === 0 || !pendingResumeRef.current) return;
    const matchesPending =
      (pendingResumeRef.current.chapterUrl &&
        pendingResumeRef.current.chapterUrl === activeChapter.url) ||
      (pendingResumeRef.current.chapterNumber !== null &&
        pendingResumeRef.current.chapterNumber === activeChapter.number);
    if (!matchesPending) {
      pendingResumeRef.current = null;
      isRestoringRef.current = false;
      return;
    }

    const { page, scrollPercent: targetPct } = pendingResumeRef.current;
    pendingResumeRef.current = null;
    const targetIndex = Math.min(Math.max(0, page - 1), pages.length - 1);

    if (isPagedMode) {
      setCurrentPage(targetIndex + 1);
      progressRef.current.page = targetIndex + 1;
      isRestoringRef.current = false;
      setResumeToast(`Reprise · ${activeChapter.title} — Page ${targetIndex + 1}/${pages.length}`);
      return;
    }

    let userInteracted = false;
    const stopReanchor = () => {
      userInteracted = true;
      isRestoringRef.current = false;
    };

    const anchorToSavedPosition = () => {
      if (userInteracted) return;
      const node = pageNodesRef.current.get(targetIndex);
      if (node) {
        node.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else if (targetPct > 0) {
        const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: (maxScroll * targetPct) / 100, behavior: 'instant' });
      }
    };

    window.addEventListener('wheel', stopReanchor, { passive: true, once: true });
    window.addEventListener('touchstart', stopReanchor, { passive: true, once: true });

    const rafId = requestAnimationFrame(anchorToSavedPosition);
    const t1 = setTimeout(anchorToSavedPosition, 300);
    const tDone = setTimeout(() => {
      anchorToSavedPosition();
      isRestoringRef.current = false;
      setResumeToast(`Reprise · ${activeChapter.title} — Page ${targetIndex + 1}/${pages.length}`);
    }, 600);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(t1);
      clearTimeout(tDone);
      window.removeEventListener('wheel', stopReanchor);
      window.removeEventListener('touchstart', stopReanchor);
      isRestoringRef.current = false;
    };
  }, [activeChapter, pages, isPagedMode]);

  useEffect(() => {
    if (!resumeToast) return;
    const t = setTimeout(() => setResumeToast(null), 3200);
    return () => clearTimeout(t);
  }, [resumeToast]);

  // 4. Suivi temps réel de la page visible (Webtoon)
  useEffect(() => {
    if (isPagedMode || pages.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (isRestoringRef.current) return;
        let bestEntry = null;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!bestEntry || entry.intersectionRatio > bestEntry.intersectionRatio) {
              bestEntry = entry;
            }
          }
        }
        if (bestEntry) {
          const idx = Number.parseInt(bestEntry.target.dataset.pageIndex || '0', 10);
          const pageNum = idx + 1;
          setCurrentPage(pageNum);
          progressRef.current.page = pageNum;
        }
      },
      { rootMargin: '-25% 0px -25% 0px', threshold: [0.05, 0.25, 0.5] }
    );

    for (const node of pageNodesRef.current.values()) {
      observer.observe(node);
    }

    return () => observer.disconnect();
  }, [pages, isPagedMode]);

  // 5. Suivi fluide du pourcentage de scroll (Webtoon)
  useEffect(() => {
    if (isPagedMode || pages.length === 0) return;
    let rafId = null;

    const onScroll = () => {
      if (isRestoringRef.current) return;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const doc = document.documentElement;
        const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
        const pct = Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100));
        setScrollPercent(pct);
        progressRef.current.scrollPercent = pct;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [pages, isPagedMode]);

  // 5b. Préchargement proactif des 3 planches suivantes (Webtoon ET mode Page) pour zéro écran noir
  useEffect(() => {
    if (pages.length === 0) return;

    if (isPagedMode) {
      const pct = Math.min(100, Math.round((currentPage / pages.length) * 1000) / 10);
      setScrollPercent(pct);
      progressRef.current.page = currentPage;
      progressRef.current.scrollPercent = pct;
    }

    const startIdx = isPagedMode ? currentPage - 1 + pageStep : currentPage;
    const aheadCount = isPagedMode ? 2 : 3;
    for (let i = startIdx; i < Math.min(pages.length, startIdx + aheadCount); i++) {
      if (typeof pages[i] === 'string' && !pages[i].startsWith('blob:')) {
        const img = new Image();
        img.src = api.getProxyUrl(pages[i], referer);
      }
    }
  }, [isPagedMode, currentPage, pages, pageStep, referer]);

  // 5b-bis. Marque un chapitre hors-ligne comme terminé (pour nettoyage auto au départ)
  useEffect(() => {
    if (!isOfflineChapter || !activeChapter?.url || !autoDeleteOffline) return;
    const reachedEnd =
      scrollPercent >= 95 || (isPagedMode && pages.length > 0 && currentPage >= pages.length);
    if (reachedEnd) {
      finishedOfflineUrlsRef.current.add(activeChapter.url);
    }
  }, [isOfflineChapter, activeChapter?.url, autoDeleteOffline, scrollPercent, isPagedMode, pages.length, currentPage]);

  // Nettoyage effectif des chapitres hors-ligne terminés quand on quitte le lecteur
  useEffect(() => {
    return () => {
      for (const url of finishedOfflineUrlsRef.current) {
        deleteOfflineChapter(url);
      }
      finishedOfflineUrlsRef.current.clear();
    };
  }, []);

  // 5b-ter. Défilement automatique fluide (mode Webtoon uniquement)
  useEffect(() => {
    if (!autoScroll || isPagedMode || pages.length === 0) return;

    let rafId = null;
    let lastTime = performance.now();
    const pxPerSec = 28 + autoScrollSpeed * 24; // 52 px/s (1) à 268 px/s (10)

    const tick = (now) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const doc = document.documentElement;
      const maxScroll = doc.scrollHeight - window.innerHeight;

      if (window.scrollY >= maxScroll - 2) {
        setAutoScroll(false);
        return;
      }

      window.scrollBy(0, pxPerSec * dt);
      rafId = requestAnimationFrame(tick);
    };

    const pauseOnUserInput = () => setAutoScroll(false);

    window.addEventListener('wheel', pauseOnUserInput, { passive: true, once: true });
    window.addEventListener('touchstart', pauseOnUserInput, { passive: true, once: true });
    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('wheel', pauseOnUserInput);
      window.removeEventListener('touchstart', pauseOnUserInput);
    };
  }, [autoScroll, autoScrollSpeed, isPagedMode, pages.length]);

  // 5c. Préchargement discret du chapitre suivant à partir de 75 % (ou 3 dernières planches)
  useEffect(() => {
    const nextChapter = activeIndex >= 0 ? chapters[activeIndex + 1] : null;
    if (!nextChapter || pages.length === 0) return;

    const nearEnd = scrollPercent >= 75 || currentPage >= Math.max(1, pages.length - 3);
    if (!nearEnd) return;
    if (preloadedChapterUrlsRef.current.has(nextChapter.url)) return;

    preloadedChapterUrlsRef.current.add(nextChapter.url);
    api
      .getPages(manga.preferred_source, nextChapter.url)
      .then((data) => {
        const nextPages = data?.pages || [];
        const nextReferer = data?.referer || referer;
        // Précharge les 3 premières planches du chapitre suivant
        for (const url of nextPages.slice(0, 3)) {
          const img = new Image();
          img.src = api.getProxyUrl(url, nextReferer);
        }
      })
      .catch(() => {
        preloadedChapterUrlsRef.current.delete(nextChapter.url);
      });
  }, [activeIndex, chapters, currentPage, pages.length, scrollPercent, manga.preferred_source, referer]);

  // 6. Auto-sauvegarde périodique + garantie à la fermeture
  useEffect(() => {
    if (!activeChapter) return;

    const interval = setInterval(() => {
      const p = progressRef.current;
      persistProgress({
        chapterNumber: p.chapterNumber,
        chapterUrl: p.chapterUrl,
        page: p.page,
        scrollPct: p.scrollPercent,
      });
    }, 2500);

    const flushBeacon = () => {
      const p = progressRef.current;
      persistProgress({
        chapterNumber: p.chapterNumber,
        chapterUrl: p.chapterUrl,
        page: p.page,
        scrollPct: p.scrollPercent,
        useBeacon: true,
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushBeacon();
    };

    window.addEventListener('pagehide', flushBeacon);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(interval);
      window.removeEventListener('pagehide', flushBeacon);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushBeacon();
    };
  }, [activeChapter?.url, persistProgress]);

  const goToChapterIndex = useCallback(
    (newIdx) => {
      if (newIdx < 0 || newIdx >= chapters.length) return;
      const p = progressRef.current;
      if (p.chapterNumber) {
        persistProgress({
          chapterNumber: p.chapterNumber,
          chapterUrl: p.chapterUrl,
          page: p.page,
          scrollPct: p.scrollPercent,
        });
      }
      if (p.chapterUrl && finishedOfflineUrlsRef.current.has(p.chapterUrl)) {
        deleteOfflineChapter(p.chapterUrl);
        finishedOfflineUrlsRef.current.delete(p.chapterUrl);
      }
      setAutoScroll(false);
      pendingResumeRef.current = null;
      setActiveIndex(newIdx);
      setShowDrawer(false);
    },
    [chapters.length, persistProgress]
  );

  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex >= 0 && activeIndex < chapters.length - 1;

  // Détermine si atteindre la fin du dernier chapitre/tome doit passer automatiquement le statut en "Terminé"
  const shouldAutoComplete = useMemo(() => {
    if (hasNext || chapters.length === 0) return false;
    if (manga.publication_status === 'FINISHED') return true;
    if (isComicsSource) {
      const urlStr = String(manga.manga_url || '');
      if (urlStr.includes('/scantrad')) return false;
      return (
        chapters.length === 1 ||
        /\/guide\/|\/avengers-doomsday|\/run\/|\/comics\//i.test(urlStr)
      );
    }
    return false;
  }, [hasNext, chapters.length, manga.publication_status, manga.manga_url, isComicsSource]);

  const handleFinishReading = useCallback(async () => {
    const p = progressRef.current;
    const targetChapter = activeChapter?.number || p.chapterNumber;
    const targetUrl = activeChapter?.url || p.chapterUrl;
    const finalPage = Math.max(p.page || 1, pages.length || 1);
    const nextStatus = shouldAutoComplete ? 'COMPLETED' : undefined;

    if (targetUrl && finishedOfflineUrlsRef.current.has(targetUrl)) {
      deleteOfflineChapter(targetUrl);
      finishedOfflineUrlsRef.current.delete(targetUrl);
    }

    let updated = mangaRef.current;
    if (targetChapter) {
      const saved = await persistProgress({
        chapterNumber: targetChapter,
        chapterUrl: targetUrl,
        page: finalPage,
        scrollPct: 100,
        status: nextStatus,
      });
      if (saved) updated = saved;
    }

    if (onFinishToDetail) {
      onFinishToDetail(updated);
    } else {
      onBack?.();
    }
  }, [activeChapter, pages.length, shouldAutoComplete, persistProgress, onFinishToDetail, onBack]);

  // Auto-passe en "Terminé" dès qu'on atteint la toute fin d'une œuvre finie (ex. album comic, guide ou manga terminé)
  useEffect(() => {
    if (!shouldAutoComplete || !activeChapter || pages.length === 0) return;
    const atEnd = isPagedMode ? currentPage >= pages.length : scrollPercent >= 96;
    if (!atEnd || mangaRef.current?.status === 'COMPLETED') return;

    persistProgress({
      chapterNumber: activeChapter.number,
      chapterUrl: activeChapter.url,
      page: pages.length,
      scrollPct: 100,
      status: 'COMPLETED',
    });
  }, [shouldAutoComplete, activeChapter, pages.length, isPagedMode, currentPage, scrollPercent, persistProgress]);

  const goNextPage = useCallback(() => {
    if (!isPagedMode || pages.length === 0) return;
    const next = currentPage + pageStep;
    if (next <= pages.length) {
      setCurrentPage(next);
    } else if (hasNext) {
      goToChapterIndex(activeIndex + 1);
    } else {
      handleFinishReading();
    }
  }, [
    isPagedMode,
    pages.length,
    currentPage,
    pageStep,
    hasNext,
    goToChapterIndex,
    activeIndex,
    handleFinishReading,
  ]);

  const goPrevPage = useCallback(() => {
    if (!isPagedMode || pages.length === 0) return;
    const prev = currentPage - pageStep;
    if (prev >= 1) {
      setCurrentPage(prev);
    } else if (currentPage > 1) {
      setCurrentPage(1);
    } else if (hasPrev) {
      goToChapterIndex(activeIndex - 1);
    }
  }, [isPagedMode, pages.length, currentPage, pageStep, hasPrev, goToChapterIndex, activeIndex]);

  // Remonte systématiquement en haut de la planche à chaque changement de page en mode 1 Page / 2 Pages
  useEffect(() => {
    if (!isPagedMode) return;
    if (pagedViewportRef.current) {
      pagedViewportRef.current.scrollTop = 0;
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [currentPage, isPagedMode]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  // Ajuste le zoom précisément (50% → 250%) en gardant exactement la case affichée sous les yeux
  const updateZoom = useCallback(
    (updater) => {
      if (!isPagedMode) {
        const doc = document.documentElement;
        const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
        pendingScrollRatioRef.current = window.scrollY / maxScroll;
      }
      setZoomScale((prev) => {
        const raw = typeof updater === 'function' ? updater(prev) : updater;
        const clamped = Math.min(2.5, Math.max(0.5, Math.round(raw * 10) / 10));
        return clamped;
      });
    },
    [isPagedMode]
  );

  // Restaure la position exacte en Webtoon après un zoom in/out (zéro téléportation)
  useEffect(() => {
    if (isPagedMode || pendingScrollRatioRef.current === null) return;
    const ratio = pendingScrollRatioRef.current;
    pendingScrollRatioRef.current = null;
    const id = requestAnimationFrame(() => {
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      window.scrollTo({ top: ratio * maxScroll, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(id);
  }, [zoomScale, isPagedMode]);

  // En mode Page/Double-page, centre le scroll horizontal quand on zoom > 100%
  useEffect(() => {
    if (!isPagedMode || zoomScale <= 1) return;
    const id = requestAnimationFrame(() => {
      const box = pagedViewportRef.current;
      if (!box) return;
      box.scrollLeft = Math.max(0, (box.scrollWidth - box.clientWidth) / 2);
    });
    return () => cancelAnimationFrame(id);
  }, [zoomScale, isPagedMode, currentPage]);

  // Zoom précis à la molette : Ctrl + Molette sur PC (zoome les planches sans déformer l'UI)
  useEffect(() => {
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.1 : -0.1;
      updateZoom((z) => z + step);
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [updateZoom]);

  const handleDownloadCurrentPage = useCallback(async () => {
    if (downloadingPage || pages.length === 0) return;
    const rawUrl = pages[Math.min(Math.max(0, currentPage - 1), pages.length - 1)];
    if (!rawUrl) return;

    setDownloadingPage(true);
    try {
      const src = rawUrl.startsWith('blob:') ? rawUrl : api.getProxyUrl(rawUrl, referer);
      const res = await fetch(src, { credentials: 'same-origin' });
      const blob = await res.blob();
      const ext = blob.type?.includes('png') ? 'png' : blob.type?.includes('webp') ? 'webp' : 'jpg';
      const slug = String(manga.title || 'scan')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        .slice(0, 40);
      const chNum = activeChapter?.number ?? 0;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${slug}-ch${chNum}-p${currentPage}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
      setResumeToast(`Planche ${currentPage} téléchargée`);
    } catch {
      setResumeToast('Impossible de télécharger cette planche');
    } finally {
      setDownloadingPage(false);
    }
  }, [downloadingPage, pages, currentPage, referer, manga.title, activeChapter]);

  // 7. Raccourcis clavier (Flèches, Espace, Plein écran F, Zoom précis Ctrl + / - / 0)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      // Zoom précis : Ctrl + / Ctrl - / Ctrl 0 (fonctionne aussi sur pavé numérique et clavier AZERTY)
      if (e.ctrlKey || e.metaKey) {
        if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'Equal') {
          e.preventDefault();
          updateZoom((z) => z + 0.1);
          return;
        }
        if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus') {
          e.preventDefault();
          updateZoom((z) => z - 0.1);
          return;
        }
        if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
          e.preventDefault();
          updateZoom(1);
          return;
        }
      }

      if (e.key === 'Escape') {
        if (Math.abs(zoomScale - 1) > 0.01) updateZoom(1);
        else if (showSettings) setShowSettings(false);
        else if (showDrawer) setShowDrawer(false);
        else onBack();
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (isPagedMode) {
          if (mangaRtl) goNextPage();
          else goPrevPage();
        } else if (hasPrev) {
          goToChapterIndex(activeIndex - 1);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isPagedMode) {
          if (mangaRtl) goPrevPage();
          else goNextPage();
        } else if (hasNext) {
          goToChapterIndex(activeIndex + 1);
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        if (isPagedMode) {
          if (e.shiftKey) goPrevPage();
          else goNextPage();
        } else if (!e.shiftKey && scrollPercent >= 98 && hasNext) {
          goToChapterIndex(activeIndex + 1);
        } else {
          const delta = Math.round(window.innerHeight * 0.82) * (e.shiftKey ? -1 : 1);
          window.scrollBy({ top: delta, behavior: 'smooth' });
        }
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isPagedMode,
    mangaRtl,
    goNextPage,
    goPrevPage,
    hasPrev,
    hasNext,
    activeIndex,
    scrollPercent,
    goToChapterIndex,
    toggleFullscreen,
    zoomScale,
    updateZoom,
    showDrawer,
    showSettings,
    onBack,
  ]);

  function handleChangeReadingMode(nextMode) {
    const keepPage = progressRef.current.page || currentPage || 1;
    setReadingMode(nextMode);
    setAutoScroll(false);
    writePref(`scan-reader-profile-${categoryProfile}-mode`, nextMode);

    if (nextMode === 'webtoon' && pages.length > 0) {
      // Garde exactement la planche en cours quand on repasse en mode Webtoon
      setPriorityCenterIndex(Math.max(0, keepPage - 1));
      requestAnimationFrame(() => {
        const node = pageNodesRef.current.get(Math.min(pages.length - 1, Math.max(0, keepPage - 1)));
        node?.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
    }
  }

  function handleChangeDirection(nextRtl) {
    setMangaRtl(nextRtl);
    writePref(`scan-reader-profile-${categoryProfile}-rtl`, String(nextRtl));
  }

  function handleToggleCategoryProfile() {
    const nextOrigin =
      categoryProfile === 'manga' ? 'KR' : categoryProfile === 'webtoon' ? 'US' : 'JP';
    setOriginCountry(nextOrigin);
    if (manga?.id) {
      api
        .updateLibraryItem(manga.id, { origin_country: nextOrigin })
        .then((u) => onProgressUpdated?.(u))
        .catch(() => {});
    }
  }

  function handlePagedCanvasClick(e) {
    if (suppressPagedClickRef.current) {
      suppressPagedClickRef.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);

    if (relX < 0.32) {
      if (mangaRtl) goNextPage();
      else goPrevPage();
    } else if (relX > 0.68) {
      if (mangaRtl) goPrevPage();
      else goNextPage();
    } else {
      setShowHud((v) => !v);
    }
  }

  const filteredChapters = useMemo(() => {
    const q = chapterQuery.trim().toLowerCase();
    const reversed = [...chapters].map((ch, idx) => ({ ch, idx })).reverse();
    if (!q) return reversed;
    return reversed.filter(
      ({ ch }) => String(ch.number).includes(q) || ch.title.toLowerCase().includes(q)
    );
  }, [chapters, chapterQuery]);

  // Planches visibles en mode 1 Page ou 2 Pages
  const visiblePagedIndices = useMemo(() => {
    if (!isPagedMode || pages.length === 0) return [];
    const idx = Math.min(Math.max(0, currentPage - 1), pages.length - 1);
    if (readingMode === 'single' || idx + 1 >= pages.length) return [idx];
    return mangaRtl ? [idx + 1, idx] : [idx, idx + 1];
  }, [isPagedMode, pages.length, currentPage, readingMode, mangaRtl]);

  return (
    <div className="keep-dark min-h-screen bg-black text-zinc-100">
      {/* Fil de progression 2px permanent tout en haut (visible même barres masquées) */}
      {pages.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] bg-white/5"
        >
          <div
            className="h-full bg-indigo-500 shadow-[0_0_8px_var(--color-indigo-500)] transition-[width] duration-150 ease-out"
            style={{ width: `${Math.min(100, Math.max(0, scrollPercent))}%` }}
          />
        </div>
      )}

      {/* Barre supérieure flottante */}
      <header
        className={`fixed inset-x-0 top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/92 backdrop-blur transition-transform duration-200 ${
          showHud ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden sm:gap-2.5">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden md:inline">Retour</span>
            </button>

            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex min-w-0 items-center gap-1.5">
                <h1 className="min-w-0 truncate text-sm font-bold text-zinc-100">{manga.title}</h1>
                {isOfflineChapter && (
                  <span
                    title="Chapitre lu depuis le stockage local hors-ligne"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300"
                  >
                    <WifiOff className="h-2.5 w-2.5" />
                    <span className="hidden md:inline">Hors-ligne</span>
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {manga.preferred_source}
                {activeChapter ? ` · ${activeChapter.title}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {chapters.length > 0 && (
              <select
                aria-label="Sélectionner un chapitre"
                value={activeIndex}
                onChange={(e) => goToChapterIndex(Number(e.target.value))}
                className="hidden max-w-[140px] rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none sm:block md:max-w-[175px]"
              >
                {chapters.map((ch, idx) => (
                  <option key={ch.url} value={idx}>
                    {ch.title || `Ch. ${ch.number}`}
                  </option>
                ))}
              </select>
            )}

            {!isPagedMode && pages.length > 0 && (
              <button
                type="button"
                onClick={() => setAutoScroll((v) => !v)}
                title={autoScroll ? 'Mettre en pause le défilement auto' : 'Défilement automatique'}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                  autoScroll
                    ? 'border-emerald-500/60 bg-emerald-600 text-white'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
                }`}
              >
                {autoScroll ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span className="hidden lg:inline">{autoScroll ? 'Pause' : 'Auto'}</span>
              </button>
            )}

            {pages.length > 0 && (
              <>
                <div
                  title="Zoom précis : Ctrl + / Ctrl - / Ctrl 0 ou Ctrl + Molette"
                  className="hidden items-center rounded-lg border border-zinc-800 bg-zinc-900 sm:inline-flex"
                >
                  <button
                    type="button"
                    disabled={zoomScale <= 0.5}
                    onClick={() => updateZoom((z) => z - 0.1)}
                    aria-label="Dézoomer (Ctrl -)"
                    className="px-1.5 py-1.5 text-zinc-300 transition hover:text-white disabled:opacity-35"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateZoom(1)}
                    title="Réinitialiser à 100% (Ctrl 0)"
                    className={`min-w-[40px] px-1 py-1 text-[11px] font-semibold transition ${
                      Math.abs(zoomScale - 1) > 0.01
                        ? 'text-indigo-300 hover:text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {Math.round(zoomScale * 100)}%
                  </button>
                  <button
                    type="button"
                    disabled={zoomScale >= 2.5}
                    onClick={() => updateZoom((z) => z + 0.1)}
                    aria-label="Zoomer (Ctrl +)"
                    className="px-1.5 py-1.5 text-zinc-300 transition hover:text-white disabled:opacity-35"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={downloadingPage}
                  onClick={handleDownloadCurrentPage}
                  title={`Télécharger la planche ${currentPage}`}
                  aria-label="Télécharger cette planche"
                  className="hidden rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-40 sm:inline-flex"
                >
                  {downloadingPage ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Quitter le plein écran (F)' : 'Plein écran (F)'}
              aria-label={isFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
              className={`rounded-lg border p-1.5 transition ${
                isFullscreen
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSettings(false);
                setShowDrawer((v) => !v);
              }}
              title="Liste complète des chapitres"
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showDrawer
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
              }`}
            >
              <ListOrdered className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowDrawer(false);
                setShowSettings((v) => !v);
              }}
              title="Réglages du lecteur (mode, luminosité, nuit)"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showSettings || brightness < 100 || warmFilter
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Réglages</span>
            </button>
          </div>
        </div>

        {/* Panneau déroulant des réglages lecteur */}
        {showSettings && (
          <div className="border-t border-zinc-800/80 bg-zinc-950/98 px-4 py-3.5">
            <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Mode de lecture (partagé par catégorie Manga vs Webtoon/Manhwa) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Mode (
                    {categoryProfile === 'comics'
                      ? 'tous les Comics'
                      : categoryProfile === 'manga'
                        ? 'tous les Mangas'
                        : 'Webtoons / Manhwas'}
                    )
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleCategoryProfile}
                    title="Basculer cette œuvre entre Manga, Webtoon/Manhwa et Comics"
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      categoryProfile === 'comics'
                        ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                        : categoryProfile === 'manga'
                          ? 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/30'
                          : 'bg-violet-500/20 text-violet-300 hover:bg-violet-500/30'
                    }`}
                  >
                    {categoryProfile === 'comics'
                      ? 'Comics ⇄'
                      : categoryProfile === 'manga'
                        ? 'Manga ⇄'
                        : 'Webtoon ⇄'}
                  </button>
                </div>
                <div className="flex gap-1">
                  {READING_MODES.map(({ key, label, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleChangeReadingMode(key)}
                      className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                        readingMode === key
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Largeur (Webtoon) OU Sens de lecture (Page/Double) */}
              {isPagedMode ? (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Sens de lecture
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => handleChangeDirection(true)}
                      className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        mangaRtl
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      Manga (D → G)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeDirection(false)}
                      className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        !mangaRtl
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      Classique (G → D)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Largeur des planches
                  </span>
                  <div className="flex gap-1">
                    {WIDTH_PRESETS.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => {
                          setWidthKey(preset.key);
                          writePref('scan-reader-width', preset.key);
                        }}
                        className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                          widthKey === preset.key
                            ? 'border-indigo-500 bg-indigo-600 text-white'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Luminosité */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-zinc-400">
                    <Sun className="h-3.5 w-3.5" />
                    Luminosité
                  </span>
                  <span className="font-semibold text-zinc-200">{brightness}%</span>
                </div>
                <input
                  type="range"
                  min="45"
                  max="100"
                  step="5"
                  value={brightness}
                  aria-label="Luminosité des planches"
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setBrightness(val);
                    writePref('scan-reader-brightness', val);
                  }}
                  className="h-2 w-full cursor-pointer accent-indigo-500"
                />
              </div>

              {/* Filtre nuit chaud + Reset */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  Confort nocturne
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !warmFilter;
                      setWarmFilter(next);
                      writePref('scan-reader-warm', next);
                    }}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      warmFilter
                        ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    Filtre nuit {warmFilter ? 'actif' : 'inactif'}
                  </button>

                  {(brightness < 100 || warmFilter) && (
                    <button
                      type="button"
                      onClick={() => {
                        setBrightness(100);
                        setWarmFilter(false);
                        writePref('scan-reader-brightness', 100);
                        writePref('scan-reader-warm', false);
                      }}
                      title="Réinitialiser les filtres"
                      className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Ligne secondaire : Vitesse Auto-scroll + Nettoyage auto hors-ligne */}
            <div className="mx-auto mt-3.5 flex max-w-5xl flex-wrap items-center justify-between gap-4 border-t border-zinc-800/70 pt-3">
              {!isPagedMode && (
                <div className="flex flex-1 items-center gap-3 min-w-[220px]">
                  <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Vitesse auto-scroll
                  </span>
                  <input
                    type="range"
                    min="1"
                    max="10"
                    step="1"
                    value={autoScrollSpeed}
                    aria-label="Vitesse du défilement automatique"
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setAutoScrollSpeed(val);
                      writePref('scan-reader-autoscroll-speed', val);
                    }}
                    className="h-2 flex-1 cursor-pointer accent-indigo-500"
                  />
                  <span className="w-8 text-right text-xs font-semibold text-zinc-200">
                    {autoScrollSpeed}/10
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {pages.length > 0 && (
                  <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900 sm:hidden">
                    <button
                      type="button"
                      disabled={zoomScale <= 0.5}
                      onClick={() => updateZoom((z) => z - 0.1)}
                      aria-label="Dézoomer"
                      className="px-2 py-1 text-zinc-300 disabled:opacity-35"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateZoom(1)}
                      className="px-1.5 py-1 text-[11px] font-semibold text-indigo-300"
                    >
                      {Math.round(zoomScale * 100)}%
                    </button>
                    <button
                      type="button"
                      disabled={zoomScale >= 2.5}
                      onClick={() => updateZoom((z) => z + 0.1)}
                      aria-label="Zoomer"
                      className="px-2 py-1 text-zinc-300 disabled:opacity-35"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {pages.length > 0 && (
                  <button
                    type="button"
                    disabled={downloadingPage}
                    onClick={handleDownloadCurrentPage}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:border-indigo-500/60 hover:text-white sm:hidden"
                  >
                    <Download className="h-3 w-3" />
                    Sauver planche {currentPage}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const next = !autoDeleteOffline;
                    setAutoDeleteOffline(next);
                    writePref('scan-offline-autodelete', next);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                    autoDeleteOffline
                      ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Trash2 className="h-3 w-3" />
                  Auto-suppression hors-ligne une fois lu : {autoDeleteOffline ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Pill flottante de contrôle rapide quand l'auto-scroll tourne */}
      {autoScroll && !isPagedMode && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-16 right-4 z-40 flex items-center gap-2 rounded-full border border-indigo-500/40 bg-zinc-950/92 px-3 py-1.5 text-xs shadow-xl backdrop-blur"
        >
          <button
            type="button"
            onClick={() => setAutoScroll(false)}
            className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-500"
          >
            <Pause className="h-3 w-3" />
            Stop
          </button>
          <input
            type="range"
            min="1"
            max="10"
            step="1"
            value={autoScrollSpeed}
            aria-label="Vitesse auto-scroll"
            onChange={(e) => {
              const val = Number(e.target.value);
              setAutoScrollSpeed(val);
              writePref('scan-reader-autoscroll-speed', val);
            }}
            className="h-1.5 w-20 cursor-pointer accent-indigo-500"
          />
          <span className="text-[11px] font-semibold text-zinc-300">{autoScrollSpeed}x</span>
        </div>
      )}

      {/* Toast de reprise exacte */}
      {resumeToast && (
        <div className="fixed left-1/2 top-16 z-40 -translate-x-1/2 rounded-full border border-indigo-500/40 bg-zinc-900/95 px-4 py-1.5 text-xs font-medium text-indigo-200 shadow-lg backdrop-blur">
          {resumeToast}
        </div>
      )}

      {/* Tiroir latéral de sélection de chapitres */}
      {showDrawer && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/65 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Fermer la liste des chapitres"
            className="flex-1 cursor-default"
            onClick={() => setShowDrawer(false)}
          />
          <aside className="flex h-full w-full max-w-xs flex-col border-l border-zinc-800 bg-zinc-950 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2 className="text-sm font-bold text-zinc-100">
                Chapitres ({chapters.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowDrawer(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-zinc-800 p-3">
              <input
                type="search"
                value={chapterQuery}
                onChange={(e) => setChapterQuery(e.target.value)}
                placeholder="Filtrer par numéro..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {filteredChapters.map(({ ch, idx }) => {
                const isActive = idx === activeIndex;
                const isRead = ch.number <= (Number(manga.last_read_chapter) || 0);
                return (
                  <button
                    key={ch.url}
                    type="button"
                    onClick={() => goToChapterIndex(idx)}
                    className={`mb-1 flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition ${
                      isActive
                        ? 'bg-indigo-600 font-semibold text-white'
                        : isRead
                          ? 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
                          : 'text-zinc-100 hover:bg-zinc-900'
                    }`}
                  >
                    <span className="truncate">{ch.title}</span>
                    {isRead && !isActive && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Zone de lecture principale */}
      {loadingChapters || loadingPages ? (
        <main className="flex min-h-screen flex-col items-center justify-center gap-3 pt-14 text-zinc-400">
          <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
          <p className="text-sm">
            {loadingChapters ? 'Chargement des chapitres...' : 'Chargement des planches...'}
          </p>
        </main>
      ) : error ? (
        <main className="mx-auto max-w-xl px-4 pt-28">
          <div className="flex flex-col items-center rounded-2xl border border-red-500/30 bg-red-950/25 p-8 text-center">
            <AlertCircle className="h-8 w-8 text-red-400" />
            <p className="mt-3 text-sm font-medium text-red-200">{error}</p>
            <button
              type="button"
              onClick={onBack}
              className="mt-4 rounded-lg bg-zinc-800 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-700"
            >
              Retour
            </button>
          </div>
        </main>
      ) : pages.length === 0 ? (
        <main className="pt-28 text-center text-sm text-zinc-400">
          Aucune planche détectée pour ce chapitre.
        </main>
      ) : isPagedMode ? (
        /* Mode 1 Page ou 2 Pages (Manga classique avec zoom précis in-place + drag si zoomé) */
        <main
          ref={pagedViewportRef}
          onClick={handlePagedCanvasClick}
          onMouseDown={(e) => {
            if (zoomScale <= 1) return;
            const box = pagedViewportRef.current;
            if (!box) return;
            pagedDragRef.current = {
              x: e.clientX,
              y: e.clientY,
              scrollLeft: box.scrollLeft,
              scrollTop: box.scrollTop,
              moved: false,
            };
          }}
          onMouseMove={(e) => {
            const drag = pagedDragRef.current;
            const box = pagedViewportRef.current;
            if (!drag || !box) return;
            const dx = e.clientX - drag.x;
            const dy = e.clientY - drag.y;
            if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
              drag.moved = true;
            }
            box.scrollLeft = drag.scrollLeft - dx;
            box.scrollTop = drag.scrollTop - dy;
          }}
          onMouseUp={() => {
            if (pagedDragRef.current?.moved) {
              suppressPagedClickRef.current = true;
            }
            pagedDragRef.current = null;
          }}
          onMouseLeave={() => {
            pagedDragRef.current = null;
          }}
          className={`flex min-h-screen flex-col px-2 pb-16 pt-14 ${
            zoomScale > 1
              ? 'h-screen cursor-grab items-start justify-start overflow-auto active:cursor-grabbing'
              : 'cursor-pointer items-center justify-center'
          }`}
        >
          <div className="mx-auto flex items-center justify-center gap-1">
            {visiblePagedIndices.map((idx) => (
              <ReaderImage
                key={`${activeChapter?.url}-${idx}`}
                url={pages[idx]}
                referer={referer}
                pageIndex={idx}
                imgFilter={imgFilter}
                zoomScale={zoomScale}
                paged
              />
            ))}
          </div>
          <p className="mx-auto mt-2 text-[11px] text-zinc-600">
            Clic {mangaRtl ? 'gauche = suivante · droite = précédente' : 'droite = suivante · gauche = précédente'} · Ctrl +/-/0 ou Ctrl+Molette = zoom · F = plein écran
          </p>
        </main>
      ) : (
        /* Mode Webtoon (Vertical continu avec zoom largeur précis sans saut de scroll) */
        <div className={zoomScale > 1 ? 'w-full overflow-x-auto' : 'w-full'}>
          <main
            onClick={() => {
              if (autoScroll) {
                setAutoScroll(false);
                return;
              }
              if (showSettings) setShowSettings(false);
              else setShowHud((v) => !v);
            }}
            className="mx-auto min-h-screen cursor-pointer pb-24 pt-14"
            style={{
              width:
                activeWidth.key === 'full'
                  ? `${Math.round(zoomScale * 100)}%`
                  : `calc(${activeWidth.maxWidth} * ${zoomScale})`,
              maxWidth: zoomScale <= 1 ? '100%' : 'none',
            }}
          >
            <div className="flex flex-col gap-0">
            {pages.map((url, idx) => (
              <ReaderImage
                key={`${activeChapter?.url}-${idx}`}
                url={url}
                referer={referer}
                pageIndex={idx}
                priorityCenterIndex={priorityCenterIndex}
                imgFilter={imgFilter}
                onRegisterRef={registerPageNode}
              />
            ))}
          </div>

          {/* Fin de chapitre : navigation directe */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-4 my-10 flex flex-col items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-6 text-center"
          >
            <p className="text-sm font-medium text-zinc-300">
              Fin du {activeChapter?.title}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              {hasPrev && (
                <button
                  type="button"
                  onClick={() => goToChapterIndex(activeIndex - 1)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-200 hover:bg-zinc-700"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Précédent
                </button>
              )}

              {hasNext ? (
                <button
                  type="button"
                  onClick={() => goToChapterIndex(activeIndex + 1)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
                >
                  Suivant ({chapters[activeIndex + 1].title})
                  <ChevronRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFinishReading}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500"
                >
                  <Check className="h-4 w-4" />
                  {shouldAutoComplete
                    ? 'Œuvre terminée · Retour à la fiche'
                    : 'À jour · Retour à la fiche'}
                </button>
              )}
            </div>
          </div>
        </main>
        </div>
      )}

      {/* Barre inférieure flottante */}
      <footer
        className={`fixed inset-x-0 bottom-0 z-30 border-t border-zinc-800/80 bg-zinc-950/92 backdrop-blur transition-transform duration-200 ${
          showHud ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => goToChapterIndex(activeIndex - 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Ch. préc.</span>
            </button>

            {isPagedMode && pages.length > 0 && (
              <button
                type="button"
                onClick={mangaRtl ? goNextPage : goPrevPage}
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
              >
                {mangaRtl ? 'P. suiv.' : 'P. préc.'}
              </button>
            )}
          </div>

          <div className="flex flex-col items-center text-center">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <span>{activeChapter ? activeChapter.title : '—'}</span>
              {pages.length > 0 && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="text-zinc-300">
                    Page {currentPage}/{pages.length}
                  </span>
                  <span className="hidden text-zinc-600 sm:inline">·</span>
                  <span className="hidden text-indigo-400 sm:inline">
                    {Math.round(scrollPercent)}%
                  </span>
                </>
              )}
            </div>
            <span className="text-[10px] text-zinc-500">
              {saveState === 'saving'
                ? 'Sauvegarde...'
                : saveState === 'saved'
                  ? 'Progression enregistrée'
                  : isPagedMode
                    ? `Flèches ← / → pour tourner les pages (${mangaRtl ? 'sens Manga' : 'sens G→D'})`
                    : 'Flèches ← / → pour changer de chapitre'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {isPagedMode && pages.length > 0 && (
              <button
                type="button"
                onClick={mangaRtl ? goPrevPage : goNextPage}
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
              >
                {mangaRtl ? 'P. préc.' : 'P. suiv.'}
              </button>
            )}

            {hasNext ? (
              <button
                type="button"
                onClick={() => goToChapterIndex(activeIndex + 1)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                <span className="hidden sm:inline">Ch. suiv.</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinishReading}
                title={shouldAutoComplete ? 'Marquer terminé et revenir à la fiche' : 'Revenir à la fiche de l’œuvre'}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
              >
                <Check className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {shouldAutoComplete ? 'Terminer' : 'Fiche'}
                </span>
              </button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
