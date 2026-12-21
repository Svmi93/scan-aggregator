import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  Compass,
  Globe,
  History,
  Library as LibraryIcon,
  LogOut,
  Palette,
  Search,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import { api } from './api/client.js';
import Library from './components/Library.jsx';
import Discover from './components/Discover.jsx';
import SearchBar from './components/SearchBar.jsx';
import MangaDetail from './components/MangaDetail.jsx';
import Reader from './components/Reader.jsx';
import DomainsModal from './components/DomainsModal.jsx';
import MobileModal from './components/MobileModal.jsx';
import ThemeModal from './components/ThemeModal.jsx';
import HistoryModal from './components/HistoryModal.jsx';
import StatsModal from './components/StatsModal.jsx';
import OfflineModal from './components/OfflineModal.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import LoginScreen from './components/LoginScreen.jsx';
import {
  listAllOfflineGroups,
  saveLibrarySnapshot,
  loadLibrarySnapshot,
  flushOfflineProgressQueue,
} from './utils/offlineCache.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export default function App() {
  const [view, setView] = useState('library'); // library | discover | search | detail | reader
  const [detailOrigin, setDetailOrigin] = useState('library'); // library | search
  const [readerOrigin, setReaderOrigin] = useState('library'); // library | search | detail
  const [libraryItems, setLibraryItems] = useState([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshSummary, setRefreshSummary] = useState(null);
  const [lastSearch, setLastSearch] = useState(null);
  const [externalSearch, setExternalSearch] = useState(null);
  const [detailManga, setDetailManga] = useState(null);
  const [readerState, setReaderState] = useState(null); // { manga, mode, initialChapterUrl }
  const [bannerError, setBannerError] = useState(null);
  const [showDomainsModal, setShowDomainsModal] = useState(false);
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [showOfflineModal, setShowOfflineModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineCount, setOfflineCount] = useState(0);
  const [accentTheme, setAccentTheme] = useState(() => {
    try {
      return localStorage.getItem('scan-theme-accent') || 'indigo';
    } catch {
      return 'indigo';
    }
  });
  const [surfaceMode, setSurfaceMode] = useState(() => {
    try {
      const saved = localStorage.getItem('scan-theme-surface');
      if (saved === 'dark' || saved === 'oled' || saved === 'paper') return saved;
      return localStorage.getItem('scan-theme-oled') === 'true' ? 'oled' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [sourceDomains, setSourceDomains] = useState({});
  const [authState, setAuthState] = useState({
    checked: false,
    authEnabled: false,
    authenticated: true,
  });
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(() => {
    try {
      return localStorage.getItem('scan-auto-refresh') !== 'false';
    } catch {
      return true;
    }
  });
  const autoRefreshCheckedRef = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    if (accentTheme && accentTheme !== 'indigo') {
      root.dataset.accent = accentTheme;
    } else {
      delete root.dataset.accent;
    }

    if (surfaceMode && surfaceMode !== 'dark') {
      root.dataset.surface = surfaceMode;
    } else {
      delete root.dataset.surface;
    }
    if (surfaceMode === 'oled') {
      root.dataset.oled = 'true';
    } else {
      delete root.dataset.oled;
    }

    // Met à jour la couleur de la barre d'état Android / navigateur
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        surfaceMode === 'oled' ? '#000000' : surfaceMode === 'paper' ? '#f6f3ec' : '#09090b'
      );
    }

    try {
      localStorage.setItem('scan-theme-accent', accentTheme || 'indigo');
      localStorage.setItem('scan-theme-surface', surfaceMode || 'dark');
      localStorage.setItem('scan-theme-oled', String(surfaceMode === 'oled'));
    } catch {
      // Ignore
    }
  }, [accentTheme, surfaceMode]);

  // Raccourci clavier global Ctrl+K / Cmd+K pour la palette rapide
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (view === 'reader') return;
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view]);

  const refreshOfflineCount = useCallback(() => {
    listAllOfflineGroups()
      .then((res) => setOfflineCount(res.totalChapters || 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshOfflineCount();
  }, [refreshOfflineCount]);

  const loadLibrary = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoadingLibrary(true);
    try {
      // Tente d'abord de synchroniser toute progression enregistrée hors-ligne
      await flushOfflineProgressQueue().catch(() => 0);

      const data = await api.getLibrary();
      const freshItems = data.items || [];
      setLibraryItems(freshItems);
      setDetailManga((prev) => {
        if (!prev) return prev;
        const match = freshItems.find(
          (i) => (prev.id && i.id === prev.id) || (prev.manga_url && i.manga_url === prev.manga_url)
        );
        return match ? { ...prev, ...match } : prev;
      });
      saveLibrarySnapshot(freshItems);
      setOfflineMode(false);
      setBannerError(null);
    } catch (err) {
      if (err.authRequired || err.status === 401) {
        setAuthState({ checked: true, authEnabled: true, authenticated: false });
        return;
      }

      // Bascule transparente en mode hors-ligne : charge la sauvegarde locale + les chapitres IndexedDB
      const snapshot = loadLibrarySnapshot();
      const offlineData = await listAllOfflineGroups().catch(() => ({
        groups: [],
        totalChapters: 0,
      }));
      setOfflineCount(offlineData.totalChapters || 0);

      const merged = [...snapshot];
      const byUrl = new Set(merged.map((m) => m.manga_url));
      for (const g of offlineData.groups || []) {
        if (!byUrl.has(g.mangaUrl)) {
          merged.unshift({
            id: null,
            title: g.mangaTitle,
            cover_url: null,
            preferred_source: g.source,
            manga_url: g.mangaUrl,
            last_read_chapter: 0,
            last_read_chapter_url: g.chapters[0]?.url || null,
            last_read_page: 1,
            last_scroll_percent: 0,
            latest_available_chapter: g.chapters[g.chapters.length - 1]?.number || 0,
            status: 'READING',
            is_favorite: 0,
            tags: [],
          });
        }
      }

      if (merged.length > 0 || offlineData.totalChapters > 0) {
        setLibraryItems(merged);
        setOfflineMode(true);
        setBannerError(null);
      } else {
        setOfflineMode(true);
        setBannerError(err.message || 'Impossible de charger la bibliothèque.');
      }
    } finally {
      if (!silent) setLoadingLibrary(false);
    }
  }, []);

  // Dès que la connexion revient, resynchronise automatiquement la progression hors-ligne + Turso
  useEffect(() => {
    const onBackOnline = () => {
      loadLibrary({ silent: true });
    };
    window.addEventListener('online', onBackOnline);
    return () => window.removeEventListener('online', onBackOnline);
  }, [loadLibrary]);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((st) => {
        setAuthState({
          checked: true,
          authEnabled: Boolean(st.authEnabled),
          authenticated: Boolean(st.authenticated),
        });
        if (st.authenticated) {
          loadLibrary();
          api
            .getDomains()
            .then((data) => setSourceDomains(data.domains || {}))
            .catch(() => {});
        }
      })
      .catch(() => {
        setAuthState({ checked: true, authEnabled: false, authenticated: true });
        loadLibrary();
      });
  }, [loadLibrary]);

  const handleAuthenticated = useCallback(() => {
    setAuthState({ checked: true, authEnabled: true, authenticated: true });
    loadLibrary();
    api
      .getDomains()
      .then((data) => setSourceDomains(data.domains || {}))
      .catch(() => {});
  }, [loadLibrary]);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setLibraryItems([]);
      setView('library');
      setAuthState({ checked: true, authEnabled: true, authenticated: false });
    }
  }, []);

  // Synchro temps réel PC ↔ Mobile : recharge silencieusement la bibliothèque au retour sur l'onglet
  useEffect(() => {
    if (view === 'reader' || !authState.authenticated) return;

    const syncOnFocus = () => {
      if (document.visibilityState === 'visible') {
        loadLibrary({ silent: true });
      }
    };

    window.addEventListener('focus', syncOnFocus);
    document.addEventListener('visibilitychange', syncOnFocus);
    return () => {
      window.removeEventListener('focus', syncOnFocus);
      document.removeEventListener('visibilitychange', syncOnFocus);
    };
  }, [view, authState.authenticated, loadLibrary]);

  const handleDomainsChanged = useCallback(
    (newDomains) => {
      setSourceDomains(newDomains || {});
      setLastSearch(null);
      loadLibrary({ silent: true });
    },
    [loadLibrary]
  );

  const totalUnreadSeries = useMemo(
    () =>
      libraryItems.filter(
        (i) =>
          i.status === 'READING' &&
          Number(i.latest_available_chapter) > Number(i.last_read_chapter)
      ).length,
    [libraryItems]
  );

  const allLibraryTags = useMemo(() => {
    const seen = new Map();
    for (const item of libraryItems) {
      if (!Array.isArray(item.tags)) continue;
      for (const t of item.tags) {
        const key = String(t).toLowerCase();
        if (!seen.has(key)) seen.set(key, t);
      }
    }
    return Array.from(seen.values());
  }, [libraryItems]);

  const upsertLocalLibraryItem = useCallback((saved) => {
    if (!saved) return;
    setLibraryItems((prev) => {
      const exists = prev.some(
        (i) => (saved.id && i.id === saved.id) || (saved.manga_url && i.manga_url === saved.manga_url)
      );
      const next = !exists
        ? [saved, ...prev]
        : prev.map((i) =>
            (saved.id && i.id === saved.id) || (saved.manga_url && i.manga_url === saved.manga_url)
              ? { ...i, ...saved }
              : i
          );
      saveLibrarySnapshot(next);
      return next;
    });
    setDetailManga((prev) =>
      prev && ((saved.id && prev.id === saved.id) || prev.manga_url === saved.manga_url)
        ? { ...prev, ...saved }
        : prev
    );
    setReaderState((prev) =>
      prev && ((saved.id && prev.manga.id === saved.id) || prev.manga.manga_url === saved.manga_url)
        ? { ...prev, manga: { ...prev.manga, ...saved } }
        : prev
    );
  }, []);

  const ensureInLibrary = useCallback(
    async (mangaLike, defaultStatus = 'READING') => {
      if (mangaLike?.id) return mangaLike;
      try {
        const preferredSource = mangaLike.preferred_source || mangaLike.sourceName;
        const isComics = String(preferredSource || '').toLowerCase() === 'comics tracker';
        let saved = await api.addToLibrary({
          title: mangaLike.title,
          cover_url: mangaLike.cover_url || mangaLike.cover || null,
          preferred_source: preferredSource,
          manga_url: mangaLike.manga_url || mangaLike.url,
          latest_available_chapter:
            mangaLike.latest_available_chapter ||
            mangaLike.latestChapterNumber ||
            mangaLike.latestTomeNumber ||
            0,
          status: defaultStatus,
        });
        if (isComics && saved?.id && !saved.origin_country) {
          saved = await api.updateLibraryItem(saved.id, { origin_country: 'US' }).catch(() => saved);
        }
        upsertLocalLibraryItem(saved);
        return saved;
      } catch {
        // En mode hors-ligne, autorise quand même la lecture directe depuis IndexedDB
        return mangaLike;
      }
    },
    [upsertLocalLibraryItem]
  );

  const handleRefreshLibrary = useCallback(async () => {
    setRefreshing(true);
    setRefreshSummary(null);
    try {
      const summary = await api.refreshLibrary();
      setRefreshSummary(summary);
      try {
        localStorage.setItem('scan-last-auto-refresh', String(Date.now()));
      } catch {
        // Ignore
      }
      await loadLibrary({ silent: true });
    } catch (err) {
      setBannerError(err.message || 'Erreur lors de la vérification des sorties.');
    } finally {
      setRefreshing(false);
    }
  }, [loadLibrary]);

  const handleToggleAutoRefresh = useCallback((enabled) => {
    setAutoRefreshEnabled(enabled);
    try {
      localStorage.setItem('scan-auto-refresh', String(enabled));
    } catch {
      // Ignore
    }
  }, []);

  // Vérification silencieuse des sorties 1 fois par jour au démarrage (si activée)
  useEffect(() => {
    if (loadingLibrary || autoRefreshCheckedRef.current || !autoRefreshEnabled) return;
    const hasReading = libraryItems.some((i) => i.status === 'READING');
    if (!hasReading) return;

    autoRefreshCheckedRef.current = true;
    let lastCheck = 0;
    try {
      lastCheck = Number(localStorage.getItem('scan-last-auto-refresh') || '0');
    } catch {
      lastCheck = 0;
    }

    if (Date.now() - lastCheck < ONE_DAY_MS) return;

    try {
      localStorage.setItem('scan-last-auto-refresh', String(Date.now()));
    } catch {
      // Ignore
    }

    api
      .refreshLibrary()
      .then((summary) => {
        if (summary?.updatedCount > 0) {
          setRefreshSummary(summary);
        }
        loadLibrary({ silent: true });
      })
      .catch(() => {});
  }, [loadingLibrary, autoRefreshEnabled, libraryItems, loadLibrary]);

  const handleImportLibrary = useCallback(async (payload) => {
    const result = await api.importLibrary(payload);
    if (Array.isArray(result?.items)) {
      setLibraryItems(result.items);
    }
    return result;
  }, []);

  const handleSwitchSource = useCallback(
    async (manga, targetSource) => {
      const newLatest =
        targetSource.latestChapterNumber || targetSource.latestTomeNumber || 0;

      if (!manga.id) {
        setDetailManga({
          ...manga,
          preferred_source: targetSource.sourceName,
          manga_url: targetSource.url,
          cover_url: targetSource.cover || manga.cover_url,
          latest_available_chapter: newLatest,
        });
        return;
      }

      try {
        const updated = await api.updateLibraryItem(manga.id, {
          preferred_source: targetSource.sourceName,
          manga_url: targetSource.url,
          cover_url: targetSource.cover || manga.cover_url,
          latest_available_chapter: newLatest,
        });
        upsertLocalLibraryItem(updated);
      } catch (err) {
        setBannerError(err.message || 'Impossible de changer de source.');
      }
    },
    [upsertLocalLibraryItem]
  );

  const handleAddToLibrary = useCallback(
    async (sourceItem) => ensureInLibrary(sourceItem, 'PLAN_TO_READ'),
    [ensureInLibrary]
  );

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [view, detailManga?.manga_url]);

  const handleOpenDetailFromLibrary = useCallback((manga) => {
    setDetailOrigin('library');
    setDetailManga(manga);
    setView('detail');
  }, []);

  const handleOpenDetailFromSearch = useCallback(
    (sourceItem) => {
      const existing = libraryItems.find((i) => i.manga_url === sourceItem.url);
      setDetailOrigin('search');
      setDetailManga(
        existing || {
          id: null,
          title: sourceItem.title,
          cover_url: sourceItem.cover || null,
          preferred_source: sourceItem.sourceName,
          manga_url: sourceItem.url,
          last_read_chapter: 0,
          last_read_chapter_url: null,
          last_read_page: 0,
          last_scroll_percent: 0,
          latest_available_chapter:
            sourceItem.latestChapterNumber || sourceItem.latestTomeNumber || 0,
          status: 'PLAN_TO_READ',
        }
      );
      setView('detail');
    },
    [libraryItems]
  );

  const handleOpenDetailFromDiscover = useCallback(
    (sourceItem) => {
      const existing = libraryItems.find((i) => i.manga_url === sourceItem.url);
      setDetailOrigin('discover');
      setDetailManga(
        existing || {
          id: null,
          title: sourceItem.title,
          cover_url: sourceItem.cover || null,
          preferred_source: sourceItem.sourceName,
          manga_url: sourceItem.url,
          last_read_chapter: 0,
          last_read_chapter_url: null,
          last_read_page: 0,
          last_scroll_percent: 0,
          latest_available_chapter: Number(sourceItem.chapters) || 0,
          status: 'PLAN_TO_READ',
        }
      );
      setView('detail');
    },
    [libraryItems]
  );

  const handleReadFromSearch = useCallback(
    async (sourceItem) => {
      try {
        const saved = await ensureInLibrary(sourceItem, 'READING');
        setReaderOrigin('search');
        setReaderState({ manga: saved, mode: 'resume', initialChapterUrl: null });
        setView('reader');
      } catch (err) {
        setBannerError(err.message || 'Impossible d’ouvrir cette œuvre.');
      }
    },
    [ensureInLibrary]
  );

  const handleOpenReaderFromLibrary = useCallback((manga, mode = 'resume') => {
    setReaderOrigin('library');
    setReaderState({ manga, mode, initialChapterUrl: null });
    setView('reader');
  }, []);

  const handleResumeFromDetail = useCallback(
    async (manga, mode = 'resume') => {
      try {
        const saved = await ensureInLibrary(manga, 'READING');
        setReaderOrigin('detail');
        setReaderState({ manga: saved, mode, initialChapterUrl: null });
        setView('reader');
      } catch (err) {
        setBannerError(err.message || 'Impossible d’ouvrir le lecteur.');
      }
    },
    [ensureInLibrary]
  );

  const handleOpenChapterFromDetail = useCallback(
    async (manga, chapter, startPage = null) => {
      try {
        const saved = await ensureInLibrary(manga, 'READING');
        const hasExplicitPage = Number(startPage) > 1;
        const isResumingSame =
          !hasExplicitPage &&
          Number(saved.last_read_chapter) === Number(chapter.number) &&
          saved.last_scroll_percent < 95 &&
          (Number(saved.last_read_page) > 1 || saved.last_scroll_percent > 2);

        setReaderOrigin('detail');
        setReaderState({
          manga: saved,
          mode: isResumingSame ? 'resume' : 'chapter',
          initialChapterUrl: chapter.url,
          initialPage: hasExplicitPage ? Number(startPage) : null,
        });
        setView('reader');
      } catch (err) {
        setBannerError(err.message || 'Impossible d’ouvrir ce chapitre.');
      }
    },
    [ensureInLibrary]
  );

  const handleBackFromReader = useCallback(() => {
    setView(readerOrigin);
    setReaderState(null);
    refreshOfflineCount();
    loadLibrary({ silent: true });
  }, [readerOrigin, loadLibrary, refreshOfflineCount]);

  const handleFinishToDetail = useCallback(
    (finishedManga) => {
      if (finishedManga) {
        setDetailManga(finishedManga);
        setDetailOrigin('library');
        setView('detail');
      } else {
        setView(readerOrigin);
      }
      setReaderState(null);
      refreshOfflineCount();
      loadLibrary({ silent: true });
    },
    [readerOrigin, loadLibrary, refreshOfflineCount]
  );

  const handleOpenOfflineChapter = useCallback(
    (group, chapter) => {
      const existing = libraryItems.find((i) => i.manga_url === group.mangaUrl);
      const mangaObj = existing || {
        id: null,
        title: group.mangaTitle,
        cover_url: null,
        preferred_source: group.source,
        manga_url: group.mangaUrl,
        last_read_chapter: chapter.number,
        last_read_chapter_url: chapter.url,
        last_read_page: 1,
        last_scroll_percent: 0,
        latest_available_chapter: group.chapters[group.chapters.length - 1]?.number || chapter.number,
        status: 'READING',
      };
      setReaderOrigin('library');
      setReaderState({
        manga: mangaObj,
        mode: 'chapter',
        initialChapterUrl: chapter.url,
      });
      setView('reader');
    },
    [libraryItems]
  );

  const handleStatusChange = useCallback(
    async (id, status) => {
      try {
        const updated = await api.updateLibraryItem(id, { status });
        upsertLocalLibraryItem(updated);
      } catch (err) {
        setBannerError(err.message || 'Impossible de mettre à jour le statut.');
      }
    },
    [upsertLocalLibraryItem]
  );

  const handleSetManualChapter = useCallback(
    async (manga, chapterNumber, chapterUrl = null) => {
      try {
        const saved = await ensureInLibrary(
          manga,
          chapterNumber > 0 ? 'READING' : 'PLAN_TO_READ'
        );
        const updated = await api.updateProgress(saved.id, {
          last_read_chapter: chapterNumber,
          last_read_chapter_url: chapterUrl ?? null,
          last_read_page: 0,
          last_scroll_percent: 0,
        });
        upsertLocalLibraryItem(updated);
      } catch (err) {
        setBannerError(err.message || 'Impossible de modifier le chapitre lu.');
      }
    },
    [ensureInLibrary, upsertLocalLibraryItem]
  );

  const handleUpdateMeta = useCallback(
    async (id, patch) => {
      try {
        const updated = await api.updateLibraryItem(id, patch);
        upsertLocalLibraryItem(updated);
      } catch (err) {
        setBannerError(err.message || 'Impossible de mettre à jour cette fiche.');
      }
    },
    [upsertLocalLibraryItem]
  );

  const handleOpenHistoryEntry = useCallback(
    (entry) => {
      const existing = libraryItems.find((i) => i.id === entry.library_id);
      if (!existing) {
        setBannerError('Cette œuvre n’est plus dans votre bibliothèque.');
        return;
      }
      setReaderOrigin('library');
      setReaderState({
        manga: existing,
        mode: 'chapter',
        initialChapterUrl: entry.chapter_url,
      });
      setView('reader');
    },
    [libraryItems]
  );

  const handleToggleFavorite = useCallback(
    async (manga) => {
      if (!manga?.id) return;
      try {
        const updated = await api.updateLibraryItem(manga.id, {
          is_favorite: !manga.is_favorite,
        });
        upsertLocalLibraryItem(updated);
      } catch (err) {
        setBannerError(err.message || 'Impossible de modifier les favoris.');
      }
    },
    [upsertLocalLibraryItem]
  );

  const handleCompareFromDiscover = useCallback((title) => {
    const clean = String(title || '').trim();
    if (!clean) return;
    setExternalSearch({ query: clean, nonce: Date.now() });
    setView('search');
  }, []);

  const handleDelete = useCallback(async (id) => {
    try {
      await api.deleteLibraryItem(id);
      setLibraryItems((prev) => {
        const next = prev.filter((i) => i.id !== id);
        saveLibrarySnapshot(next);
        return next;
      });
      setDetailManga((prev) => {
        if (prev?.id === id) {
          setView('library');
          return null;
        }
        return prev;
      });
    } catch (err) {
      setBannerError(err.message || 'Impossible de supprimer cette œuvre.');
    }
  }, []);

  // Écran de connexion si APP_PASSWORD est configuré sur le serveur cloud
  if (!authState.checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-xs text-zinc-500">
        Chargement...
      </div>
    );
  }

  if (authState.authEnabled && !authState.authenticated) {
    return <LoginScreen onAuthenticated={handleAuthenticated} />;
  }

  // Vue Lecteur plein écran sans header global
  if (view === 'reader' && readerState?.manga) {
    return (
      <Reader
        manga={readerState.manga}
        initialMode={readerState.mode}
        initialChapterUrl={readerState.initialChapterUrl}
        initialPage={readerState.initialPage || null}
        onBack={handleBackFromReader}
        onFinishToDetail={handleFinishToDetail}
        onProgressUpdated={upsertLocalLibraryItem}
      />
    );
  }

  return (
    <div className="cinema-backdrop min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-zinc-950/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
          <button
            type="button"
            onClick={() => setView('library')}
            aria-label="Accueil Scan Aggregator"
            className="flex shrink-0 items-center gap-2 text-left"
          >
            <span className="cinema-glow-btn flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white">
              <BookMarked className="h-4 w-4" />
            </span>
            <span className="font-display truncate text-sm font-extrabold tracking-tight text-zinc-100 sm:text-base">
              <span className="md:hidden">Scans</span>
              <span className="hidden md:inline">Scan Aggregator</span>
            </span>
          </button>

          <nav
            aria-label="Navigation principale"
            className="flex min-w-0 items-center gap-1 text-xs sm:gap-1.5 sm:text-sm"
          >
            {/* Onglets principaux en pilule verre dépoli (desktop / tablette >= sm) */}
            <div className="hidden items-center gap-1 rounded-full border border-white/[0.07] bg-zinc-900/70 p-1 backdrop-blur sm:flex">
              <button
                type="button"
                onClick={() => setView('library')}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                  view === 'library' || (view === 'detail' && detailOrigin === 'library')
                    ? 'cinema-glow-btn bg-indigo-600 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100'
                }`}
              >
                <LibraryIcon className="h-4 w-4 shrink-0" />
                <span>Bibliothèque</span>
                {totalUnreadSeries > 0 && (
                  <span className="rounded-full bg-emerald-500 px-1.5 py-0.2 text-[11px] font-bold text-zinc-950">
                    {totalUnreadSeries}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setView('discover')}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                  view === 'discover'
                    ? 'cinema-glow-btn bg-indigo-600 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100'
                }`}
              >
                <Compass className="h-4 w-4 shrink-0" />
                <span>Découvrir</span>
              </button>

              <button
                type="button"
                onClick={() => setView('search')}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                  view === 'search' || (view === 'detail' && detailOrigin === 'search')
                    ? 'cinema-glow-btn bg-indigo-600 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100'
                }`}
              >
                <Search className="h-4 w-4 shrink-0" />
                <span>Recherche</span>
              </button>
            </div>

            {/* Boutons utilitaires (toujours compacts sur mobile) */}
            <button
              type="button"
              onClick={() => setShowCommandPalette(true)}
              title="Palette rapide (Ctrl+K)"
              aria-label="Ouvrir la palette rapide"
              className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:border-indigo-500/50 hover:text-zinc-100 md:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              <kbd className="rounded bg-zinc-800 px-1 py-0.2 font-sans text-[10px] text-zinc-300">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setShowOfflineModal(true)}
              title="Chapitres téléchargés (Hors-ligne)"
              aria-label="Chapitres hors-ligne"
              className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border p-1.5 text-xs font-medium transition sm:p-2 xl:px-2.5 xl:py-1.5 ${
                offlineMode || offlineCount > 0
                  ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300 hover:border-emerald-400'
                  : 'border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
              }`}
            >
              <WifiOff className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden xl:inline">Hors-ligne</span>
              {offlineCount > 0 && (
                <span className="rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold leading-tight text-zinc-950">
                  {offlineCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowStatsModal(true)}
              title="Statistiques de lecture"
              aria-label="Statistiques de lecture"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/50 hover:text-zinc-100 sm:p-2 xl:px-2.5 xl:py-1.5"
            >
              <BarChart3 className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden xl:inline">Stats</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              title="Historique de lecture"
              aria-label="Historique de lecture"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/50 hover:text-zinc-100 sm:p-2 xl:px-2.5 xl:py-1.5"
            >
              <History className="h-3.5 w-3.5 text-zinc-300" />
              <span className="hidden xl:inline">Historique</span>
            </button>

            <button
              type="button"
              onClick={() => setShowThemeModal(true)}
              title="Thème & Mode OLED / Papier"
              aria-label="Apparence et thème"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/50 hover:text-zinc-100 sm:p-2 xl:px-2.5 xl:py-1.5"
            >
              <Palette className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden xl:inline">Thème</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMobileModal(true)}
              title="Synchro PC ↔ Mobile (Turso & Termux)"
              aria-label="Synchro PC et Mobile"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-xs font-medium text-zinc-300 transition hover:border-emerald-500/50 hover:text-zinc-100 sm:p-2 xl:px-2.5 xl:py-1.5"
            >
              <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden xl:inline">Mobile</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDomainsModal(true)}
              title="Configurer les domaines des sources (ex. .tv → .org)"
              aria-label="Configurer les domaines des sources"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100 sm:p-2 xl:px-2.5 xl:py-1.5"
            >
              <Globe className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Domaines</span>
            </button>

            {authState.authEnabled && (
              <button
                type="button"
                onClick={handleLogout}
                title="Se déconnecter"
                aria-label="Se déconnecter"
                className="inline-flex shrink-0 items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-zinc-400 transition hover:border-red-500/50 hover:text-red-300 sm:p-2"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-24 pt-5 sm:py-6">
        {offlineMode && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200">
            <div className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                <strong>Mode hors-ligne actif</strong> — Tu peux lire tes chapitres téléchargés sans internet ; ta progression se resynchronisera au retour du réseau.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowOfflineModal(true)}
              className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
            >
              Mes téléchargements ({offlineCount})
            </button>
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-2.5 text-sm text-red-200"
          >
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="text-xs underline hover:text-white"
            >
              Fermer
            </button>
          </div>
        )}

        {view === 'library' && (
          <Library
            items={libraryItems}
            sourceDomains={sourceDomains}
            loading={loadingLibrary}
            refreshing={refreshing}
            refreshSummary={refreshSummary}
            onDismissRefreshSummary={() => setRefreshSummary(null)}
            autoRefreshEnabled={autoRefreshEnabled}
            onToggleAutoRefresh={handleToggleAutoRefresh}
            onRefresh={handleRefreshLibrary}
            onImportLibrary={handleImportLibrary}
            onOpenDetail={handleOpenDetailFromLibrary}
            onOpenReader={handleOpenReaderFromLibrary}
            onStatusChange={handleStatusChange}
            onSetManualChapter={handleSetManualChapter}
            onToggleFavorite={handleToggleFavorite}
            onDelete={handleDelete}
            onGoToSearch={() => setView('search')}
            onGoToDiscover={() => setView('discover')}
            onOpenStats={() => setShowStatsModal(true)}
          />
        )}

        {view === 'discover' && (
          <Discover
            libraryItems={libraryItems}
            sourceDomains={sourceDomains}
            onCompareTitle={handleCompareFromDiscover}
            onOpenSourceDetail={handleOpenDetailFromDiscover}
          />
        )}

        {view === 'search' && (
          <SearchBar
            libraryItems={libraryItems}
            sourceDomains={sourceDomains}
            lastSearch={lastSearch}
            externalSearch={externalSearch}
            onSearchComplete={setLastSearch}
            onAddToLibrary={handleAddToLibrary}
            onOpenDetailFromSearch={handleOpenDetailFromSearch}
            onReadFromSearch={handleReadFromSearch}
          />
        )}

        {view === 'detail' && detailManga && (
          <MangaDetail
            manga={detailManga}
            sourceDomains={sourceDomains}
            allLibraryTags={allLibraryTags}
            onBack={() => setView(detailOrigin)}
            onOpenChapter={handleOpenChapterFromDetail}
            onResumeReading={handleResumeFromDetail}
            onAddToLibrary={handleAddToLibrary}
            onStatusChange={handleStatusChange}
            onSetManualChapter={handleSetManualChapter}
            onToggleFavorite={handleToggleFavorite}
            onUpdateMeta={handleUpdateMeta}
            onSwitchSource={handleSwitchSource}
            onCompareTitle={handleCompareFromDiscover}
            onOfflineChanged={refreshOfflineCount}
            onMangaUpdated={upsertLocalLibraryItem}
            onDelete={handleDelete}
          />
        )}
      </main>

      {/* Barre de navigation mobile en bas en verre dépoli (façon appli native) */}
      <nav
        aria-label="Navigation mobile"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-white/[0.08] bg-zinc-950/85 px-2 pb-[calc(0.45rem+env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl sm:hidden"
      >
        <button
          type="button"
          onClick={() => setView('library')}
          className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
            view === 'library' || (view === 'detail' && detailOrigin === 'library')
              ? 'text-indigo-400'
              : 'text-zinc-500 hover:text-zinc-200'
          }`}
        >
          <span className="relative">
            <LibraryIcon className="h-5 w-5" />
            {totalUnreadSeries > 0 && (
              <span className="absolute -right-2.5 -top-1 rounded-full bg-emerald-500 px-1 text-[9px] font-bold leading-tight text-zinc-950">
                {totalUnreadSeries}
              </span>
            )}
          </span>
          <span>Biblio</span>
        </button>

        <button
          type="button"
          onClick={() => setView('discover')}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
            view === 'discover' ? 'text-indigo-400' : 'text-zinc-500 hover:text-zinc-200'
          }`}
        >
          <Compass className="h-5 w-5" />
          <span>Découvrir</span>
        </button>

        <button
          type="button"
          onClick={() => setView('search')}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
            view === 'search' || (view === 'detail' && detailOrigin === 'search')
              ? 'text-indigo-400'
              : 'text-zinc-500 hover:text-zinc-200'
          }`}
        >
          <Search className="h-5 w-5" />
          <span>Recherche</span>
        </button>
      </nav>

      <DomainsModal
        open={showDomainsModal}
        onClose={() => setShowDomainsModal(false)}
        onDomainsChanged={handleDomainsChanged}
      />

      <MobileModal
        open={showMobileModal}
        onClose={() => setShowMobileModal(false)}
      />

      <ThemeModal
        open={showThemeModal}
        accent={accentTheme}
        surface={surfaceMode}
        onChangeAccent={setAccentTheme}
        onChangeSurface={setSurfaceMode}
        onClose={() => setShowThemeModal(false)}
      />

      <HistoryModal
        open={showHistoryModal}
        sourceDomains={sourceDomains}
        onClose={() => setShowHistoryModal(false)}
        onOpenEntry={handleOpenHistoryEntry}
      />

      <StatsModal
        open={showStatsModal}
        items={libraryItems}
        onClose={() => setShowStatsModal(false)}
        onOpenManga={handleOpenDetailFromLibrary}
      />

      <OfflineModal
        open={showOfflineModal}
        onClose={() => setShowOfflineModal(false)}
        onOpenOfflineChapter={handleOpenOfflineChapter}
        onChanged={setOfflineCount}
      />

      <CommandPalette
        open={showCommandPalette}
        libraryItems={libraryItems}
        surface={surfaceMode}
        onClose={() => setShowCommandPalette(false)}
        onNavigate={setView}
        onOpenManga={handleOpenDetailFromLibrary}
        onReadManga={(m) => handleOpenReaderFromLibrary(m, 'resume')}
        onSearchSources={handleCompareFromDiscover}
        onChangeSurface={setSurfaceMode}
        onOpenModal={(modal) => {
          if (modal === 'stats') setShowStatsModal(true);
          else if (modal === 'history') setShowHistoryModal(true);
          else if (modal === 'theme') setShowThemeModal(true);
          else if (modal === 'mobile') setShowMobileModal(true);
          else if (modal === 'domains') setShowDomainsModal(true);
        }}
      />
    </div>
  );
}
