import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  RefreshCw,
  Trash2,
  Play,
  Sparkles,
  CheckCircle2,
  Clock,
  Search,
  ListOrdered,
  Pencil,
  Check,
  X,
  Download,
  Upload,
  ArrowUpDown,
  ExternalLink,
  Star,
  LayoutGrid,
  LayoutList,
  Compass,
  BookMarked,
  Flame,
  Trophy,
  Dices,
  Tag,
  StickyNote,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../api/client.js';
import { extractDominantColor } from '../utils/dominantColor.js';

const STATUS_LABELS = {
  READING: 'En cours',
  PLAN_TO_READ: 'À lire',
  COMPLETED: 'Terminé',
};

const PUB_STATUS_PILLS = {
  FINISHED: { label: 'Terminé', className: 'bg-cyan-500/15 text-cyan-300' },
  RELEASING: { label: 'En cours', className: 'bg-zinc-800 text-zinc-300' },
  HIATUS: { label: 'En pause', className: 'bg-amber-500/15 text-amber-300' },
  CANCELLED: { label: 'Annulé', className: 'bg-red-500/15 text-red-300' },
};

const SOURCE_REFERERS = {
  Aniverse: 'https://aniverse.fr/',
  'Anime-Sama': 'https://anime-sama.tv/',
  MangasKaï: 'https://mangaskai.com/',
  SushiScan: 'https://sushiscan.net/',
  'MangaDex (VF)': 'https://mangadex.org/',
  'Comics Tracker': 'https://comics-tracker.net/',
};

function formatRelativeDate(isoString) {
  if (!isoString) return '';
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';

  const diffMin = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (diffMin < 1) return 'À l’instant';
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Il y a ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `Il y a ${diffDays} j`;
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
}

function formatReleaseAge(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;

  const diffDays = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return { label: 'Sortie aujourd’hui', fresh: true };
  if (diffDays === 1) return { label: 'Sortie hier', fresh: true };
  if (diffDays < 7) return { label: `Sortie il y a ${diffDays} j`, fresh: true };
  if (diffDays < 30) return { label: `Sortie il y a ${Math.floor(diffDays / 7)} sem.`, fresh: false };
  if (diffDays < 365) return { label: `Sortie il y a ${Math.floor(diffDays / 30)} mois`, fresh: false };
  const years = Math.floor(diffDays / 365);
  return { label: `Sortie il y a ${years} an${years > 1 ? 's' : ''}`, fresh: false };
}

function getCoverSrc(item, sourceDomains = {}) {
  if (!item.cover_url) return null;
  const referer =
    sourceDomains[item.preferred_source] ||
    SOURCE_REFERERS[item.preferred_source] ||
    item.manga_url;
  return api.getProxyUrl(item.cover_url, referer);
}

function getResumeMeta(item) {
  const isCompleted = item.status === 'COMPLETED';
  const lastRead = Number(item.last_read_chapter) || 0;
  const latest = Number(item.latest_available_chapter) || 0;
  const unreadCount = isCompleted ? 0 : Math.max(0, Math.floor(latest - lastRead));
  const progressPct = isCompleted
    ? 100
    : latest > 0
      ? Math.min(100, Math.round((lastRead / latest) * 100))
      : 0;
  const isMidChapter =
    !isCompleted &&
    lastRead > 0 &&
    item.last_scroll_percent < 95 &&
    (Number(item.last_read_page) > 1 || item.last_scroll_percent > 2);
  const isChapterFinished = isCompleted || (lastRead > 0 && item.last_scroll_percent >= 95);

  let actionLabel = isCompleted ? 'Relire' : 'Commencer';
  let resumeMode = 'resume';
  if (!isCompleted && lastRead > 0) {
    if (isChapterFinished && latest > lastRead) {
      actionLabel = 'Chapitre suivant';
      resumeMode = 'next';
    } else if (isMidChapter) {
      actionLabel = `Reprendre Ch. ${lastRead}`;
      resumeMode = 'resume';
    } else {
      actionLabel = `Continuer (Ch. ${lastRead})`;
      resumeMode = 'resume';
    }
  }

  return { lastRead, latest, unreadCount, progressPct, isMidChapter, isCompleted, actionLabel, resumeMode };
}

export default function Library({
  items,
  sourceDomains,
  loading,
  refreshing,
  refreshSummary,
  onDismissRefreshSummary,
  autoRefreshEnabled,
  onToggleAutoRefresh,
  onRefresh,
  onImportLibrary,
  onOpenDetail,
  onOpenReader,
  onStatusChange,
  onToggleFavorite,
  onSetManualChapter,
  onDelete,
  onGoToSearch,
  onGoToDiscover,
  onOpenStats,
}) {
  const [filter, setFilter] = useState('ALL'); // ALL | FAVORITES | RECENT_RELEASES | READING | PLAN_TO_READ | COMPLETED
  const [releaseWindowDays, setReleaseWindowDays] = useState(7); // 1 | 7 | 30 | 0 (toutes)
  const [releaseUnreadOnly, setReleaseUnreadOnly] = useState(false);
  const [pubFilter, setPubFilter] = useState('ALL');
  const [mediaFilter, setMediaFilter] = useState('ALL'); // ALL | MANGA | WEBTOON | COMICS
  const [selectedTag, setSelectedTag] = useState('');
  const [randomPick, setRandomPick] = useState(null);
  const [sortBy, setSortBy] = useState('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem('scan-library-view') || 'posters';
    } catch {
      return 'posters';
    }
  });
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editingValue, setEditingValue] = useState('');
  const [backupNotice, setBackupNotice] = useState(null);
  const [importing, setImporting] = useState(false);

  const fileInputRef = useRef(null);
  const catchupScrollRef = useRef(null);
  const toolsMenuRef = useRef(null);
  const [heroAccent, setHeroAccent] = useState(null);

  useEffect(() => {
    if (!showToolsMenu) return undefined;
    function handleOutsideClick(e) {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target)) {
        setShowToolsMenu(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showToolsMenu]);

  function changeViewMode(mode) {
    setViewMode(mode);
    try {
      localStorage.setItem('scan-library-view', mode);
    } catch {
      // Ignore
    }
  }

  const stats = useMemo(() => {
    let totalChaptersRead = 0;
    let seriesWithUnread = 0;
    let readingCount = 0;
    let completedCount = 0;
    let favoritesCount = 0;
    let planCount = 0;
    let recentReleases7d = 0;
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    for (const item of items) {
      const lastRead = Number(item.last_read_chapter) || 0;
      const latest = Number(item.latest_available_chapter) || 0;
      totalChaptersRead += Math.floor(lastRead);
      if (item.status === 'READING') {
        readingCount++;
        if (latest > lastRead) seriesWithUnread++;
      } else if (item.status === 'COMPLETED') {
        completedCount++;
      } else if (item.status === 'PLAN_TO_READ') {
        planCount++;
      }
      if (item.is_favorite) favoritesCount++;
      if (item.latest_chapter_date) {
        const ts = Date.parse(item.latest_chapter_date);
        if (Number.isFinite(ts) && Date.now() - ts <= sevenDaysMs) {
          recentReleases7d++;
        }
      }
    }

    return {
      ALL: items.length,
      FAVORITES: favoritesCount,
      RECENT_RELEASES: recentReleases7d,
      READING: readingCount,
      PLAN_TO_READ: planCount,
      COMPLETED: completedCount,
      totalChaptersRead,
      seriesWithUnread,
    };
  }, [items]);

  // Séries avec chapitres non lus pour le carrousel horizontal "À rattraper"
  const unreadCarouselItems = useMemo(() => {
    return items
      .filter((i) => {
        if (i.status === 'COMPLETED') return false;
        const latest = Number(i.latest_available_chapter) || 0;
        const lastRead = Number(i.last_read_chapter) || 0;
        return latest > lastRead;
      })
      .sort((a, b) => {
        const ta = a.latest_chapter_date ? Date.parse(a.latest_chapter_date) : 0;
        const tb = b.latest_chapter_date ? Date.parse(b.latest_chapter_date) : 0;
        if (tb !== ta) return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
        const ua = (Number(a.latest_available_chapter) || 0) - (Number(a.last_read_chapter) || 0);
        const ub = (Number(b.latest_available_chapter) || 0) - (Number(b.last_read_chapter) || 0);
        return ub - ua;
      })
      .slice(0, 12);
  }, [items]);

  // Dernière série active pour le bandeau Hero "Reprendre ta lecture"
  const heroItem = useMemo(() => {
    if (items.length === 0) return null;
    const activeReading = items.find(
      (i) => i.status === 'READING' && Number(i.last_read_chapter) > 0
    );
    return activeReading || items.find((i) => i.status === 'READING') || items[0];
  }, [items]);

  // Collections / Tags uniques présents dans la bibliothèque
  const allTags = useMemo(() => {
    const map = new Map();
    for (const item of items) {
      if (!Array.isArray(item.tags)) continue;
      for (const t of item.tags) {
        const key = String(t).toLowerCase();
        if (!map.has(key)) map.set(key, { label: t, count: 0 });
        map.get(key).count++;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr'));
  }, [items]);

  const hasComics = useMemo(
    () =>
      items.some(
        (i) =>
          i.origin_country === 'US' ||
          String(i.preferred_source || '').toLowerCase() === 'comics tracker'
      ),
    [items]
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = items.filter((item) => {
      if (filter === 'FAVORITES' && !item.is_favorite) return false;
      if (filter === 'RECENT_RELEASES') {
        if (!item.latest_chapter_date) return false;
        const ts = Date.parse(item.latest_chapter_date);
        if (!Number.isFinite(ts)) return false;
        if (releaseWindowDays > 0 && Date.now() - ts > releaseWindowDays * 24 * 60 * 60 * 1000) {
          return false;
        }
        if (
          releaseUnreadOnly &&
          (Number(item.latest_available_chapter) || 0) <= (Number(item.last_read_chapter) || 0)
        ) {
          return false;
        }
      } else if (filter !== 'ALL' && filter !== 'FAVORITES' && item.status !== filter) {
        return false;
      }
      if (pubFilter !== 'ALL' && item.publication_status !== pubFilter) return false;
      if (mediaFilter !== 'ALL') {
        const isComic =
          item.origin_country === 'US' ||
          String(item.preferred_source || '').toLowerCase() === 'comics tracker';
        const isManga = !isComic && item.origin_country === 'JP';
        const isWebtoon = !isComic && !isManga;
        if (mediaFilter === 'COMICS' && !isComic) return false;
        if (mediaFilter === 'MANGA' && !isManga) return false;
        if (mediaFilter === 'WEBTOON' && !isWebtoon) return false;
      }
      if (selectedTag) {
        const hasTag =
          Array.isArray(item.tags) &&
          item.tags.some((t) => String(t).toLowerCase() === selectedTag.toLowerCase());
        if (!hasTag) return false;
      }
      if (q) {
        const matchTitle = item.title.toLowerCase().includes(q);
        const matchSource = item.preferred_source.toLowerCase().includes(q);
        const matchNote = String(item.personal_note || '').toLowerCase().includes(q);
        const matchTag =
          Array.isArray(item.tags) && item.tags.some((t) => t.toLowerCase().includes(q));
        if (!matchTitle && !matchSource && !matchNote && !matchTag) return false;
      }
      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      // Épingle les favoris en premier en mode de tri par défaut
      if (sortBy === 'recent') {
        const favDiff = (b.is_favorite ? 1 : 0) - (a.is_favorite ? 1 : 0);
        if (favDiff !== 0) return favDiff;
      } else if (sortBy === 'rating') {
        const ra = Number(a.rating) || 0;
        const rb = Number(b.rating) || 0;
        if (rb !== ra) return rb - ra;
      } else if (sortBy === 'latest_release') {
        const ta = a.latest_chapter_date ? Date.parse(a.latest_chapter_date) : 0;
        const tb = b.latest_chapter_date ? Date.parse(b.latest_chapter_date) : 0;
        const validA = Number.isFinite(ta) ? ta : 0;
        const validB = Number.isFinite(tb) ? tb : 0;
        if (validB !== validA) return validB - validA;
      } else if (sortBy === 'unread') {
        const ua = Math.max(0, (Number(a.latest_available_chapter) || 0) - (Number(a.last_read_chapter) || 0));
        const ub = Math.max(0, (Number(b.latest_available_chapter) || 0) - (Number(b.last_read_chapter) || 0));
        if (ub !== ua) return ub - ua;
      } else if (sortBy === 'alpha') {
        return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
      } else if (sortBy === 'progress') {
        const pa =
          Number(a.latest_available_chapter) > 0
            ? Number(a.last_read_chapter) / Number(a.latest_available_chapter)
            : 0;
        const pb =
          Number(b.latest_available_chapter) > 0
            ? Number(b.last_read_chapter) / Number(b.latest_available_chapter)
            : 0;
        if (pb !== pa) return pb - pa;
      }
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

    return sorted;
  }, [items, filter, releaseWindowDays, releaseUnreadOnly, pubFilter, mediaFilter, selectedTag, searchQuery, sortBy]);

  // Groupement chronologique pour la vue "Fil des sorties"
  const releaseFeedGroups = useMemo(() => {
    const buckets = [
      { key: 'today', label: 'Aujourd’hui', items: [] },
      { key: 'yesterday', label: 'Hier', items: [] },
      { key: 'week', label: 'Cette semaine', items: [] },
      { key: 'month', label: 'Ce mois-ci', items: [] },
      { key: 'older', label: 'Plus ancien', items: [] },
    ];
    let withoutDateCount = 0;

    const dated = visibleItems
      .filter((item) => {
        if (!item.latest_chapter_date) {
          withoutDateCount++;
          return false;
        }
        const ts = Date.parse(item.latest_chapter_date);
        if (Number.isNaN(ts)) {
          withoutDateCount++;
          return false;
        }
        return true;
      })
      .sort((a, b) => Date.parse(b.latest_chapter_date) - Date.parse(a.latest_chapter_date));

    for (const item of dated) {
      const diffDays = Math.floor((Date.now() - Date.parse(item.latest_chapter_date)) / 86400000);
      if (diffDays <= 0) buckets[0].items.push(item);
      else if (diffDays === 1) buckets[1].items.push(item);
      else if (diffDays < 7) buckets[2].items.push(item);
      else if (diffDays < 31) buckets[3].items.push(item);
      else buckets[4].items.push(item);
    }

    return {
      groups: buckets.filter((b) => b.items.length > 0),
      withoutDateCount,
    };
  }, [visibleItems]);

  function handleRandomPick() {
    if (items.length === 0) return;
    // Priorité à "À lire", sinon séries non terminées, sinon toute la bibliothèque
    const planPool = items.filter((i) => i.status === 'PLAN_TO_READ');
    const activePool = items.filter((i) => i.status !== 'COMPLETED');
    const pool = planPool.length > 0 ? planPool : activePool.length > 0 ? activePool : items;
    if (pool.length === 1) {
      setRandomPick(pool[0]);
      return;
    }
    const candidates = randomPick ? pool.filter((i) => i.id !== randomPick.id) : pool;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
    setRandomPick(chosen);
  }

  function startEditingChapter(item) {
    setEditingId(item.id);
    setEditingValue(String(Number(item.last_read_chapter) || 0));
  }

  async function submitEditingChapter(e, item) {
    e.preventDefault();
    const parsed = Number.parseFloat(String(editingValue).replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0) return;
    await onSetManualChapter?.(item, parsed, null);
    setEditingId(null);
  }

  async function handleExportJson() {
    try {
      const data = await api.exportLibrary();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `scan-aggregator-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupNotice(`Sauvegarde exportée (${data.total} série(s)).`);
    } catch (err) {
      setBackupNotice(`Erreur export : ${err.message}`);
    }
  }

  async function handleImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await onImportLibrary?.(parsed);
      if (res) {
        setBackupNotice(
          `Import réussi : ${res.imported} série(s) importée(s)${
            res.skipped > 0 ? ` (${res.skipped} ignorée(s))` : ''
          }.`
        );
      }
    } catch (err) {
      setBackupNotice(`Fichier d’import invalide : ${err.message}`);
    } finally {
      setImporting(false);
    }
  }

  const heroMeta = heroItem ? getResumeMeta(heroItem) : null;
  const heroCover = heroItem ? getCoverSrc(heroItem, sourceDomains) : null;
  const heroExternal = heroItem && String(heroItem.preferred_source).toLowerCase() === 'japscan';

  useEffect(() => {
    let cancelled = false;
    setHeroAccent(null);
    if (!heroCover) return;
    extractDominantColor(heroCover).then((col) => {
      if (!cancelled && col) setHeroAccent(col);
    });
    return () => {
      cancelled = true;
    };
  }, [heroCover]);

  return (
    <div className="space-y-8">
      {/* 1. Grand Hero plein cadre façon Netflix / Apple TV+ + barre de stats en verre dépoli */}
      {!loading && heroItem && !searchQuery && (
        <section
          className="keep-dark relative overflow-hidden rounded-3xl border border-white/10 bg-zinc-950 shadow-[0_28px_70px_-24px_rgba(0,0,0,0.9)]"
          style={
            heroAccent
              ? {
                  borderColor: `rgba(${heroAccent.rgb}, 0.32)`,
                  boxShadow: `0 28px 80px -24px rgba(${heroAccent.rgb}, 0.35), 0 18px 45px -20px rgba(0,0,0,0.85)`,
                }
              : undefined
          }
        >
          {/* Fond panoramique cinématique */}
          {heroCover ? (
            <img
              src={heroCover}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover object-center opacity-40 blur-2xl saturate-125"
            />
          ) : (
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-indigo-950/70 via-zinc-950 to-black" />
          )}

          {/* Halos & vignettes cinéma */}
          {heroAccent && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 transition-opacity duration-500"
              style={{
                background: `radial-gradient(ellipse 65% 80% at 80% 20%, rgba(${heroAccent.rgb}, 0.38), transparent 70%)`,
              }}
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/95 via-black/75 to-black/35" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-transparent to-black/25" />

          {/* Contenu principal Hero */}
          <div className="relative flex flex-col justify-between gap-6 p-5 sm:min-h-[320px] sm:p-7 lg:p-9">
            <div className="flex items-center justify-between gap-6">
              {/* Colonne gauche : badges, titre géant, progression & CTA */}
              <div className="min-w-0 flex-1 space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-500/20 px-3 py-1 font-semibold uppercase tracking-wider text-indigo-200 backdrop-blur-md">
                    <Flame className="h-3.5 w-3.5 text-indigo-400" />
                    Reprendre ta lecture
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/10 px-2.5 py-1 font-medium text-zinc-200 backdrop-blur-md">
                    {heroItem.preferred_source}
                  </span>
                  {heroMeta.unreadCount > 0 && (
                    <span className="rounded-full bg-emerald-500/90 px-2.5 py-1 font-bold text-zinc-950 shadow">
                      +{heroMeta.unreadCount} nouveau{heroMeta.unreadCount > 1 ? 'x' : ''}
                    </span>
                  )}
                  {Number(heroItem.rating) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-300 backdrop-blur-md">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      {heroItem.rating}/5
                    </span>
                  )}
                </div>

                {/* Sur mobile : mini cover à côté du titre pour garder un impact visuel fort */}
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(heroItem)}
                    className="relative h-28 w-20 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-zinc-900 shadow-2xl sm:hidden"
                  >
                    {heroCover ? (
                      <img
                        src={heroCover}
                        alt={`Couverture de ${heroItem.title}`}
                        fetchPriority="high"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <BookOpen className="h-7 w-7" />
                      </div>
                    )}
                  </button>

                  <div className="min-w-0 space-y-2">
                    <h2 className="font-display line-clamp-2 text-2xl font-extrabold tracking-tight text-white drop-shadow-sm sm:text-4xl">
                      {heroItem.title}
                    </h2>
                    {heroItem.personal_note && (
                      <p className="line-clamp-1 text-xs italic text-zinc-300/90">
                        « {heroItem.personal_note} »
                      </p>
                    )}
                  </div>
                </div>

                {/* Barre de progression cinéma */}
                <div className="max-w-lg space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-300">
                    <span className="font-medium">
                      {heroMeta.lastRead > 0 ? `Chapitre ${heroMeta.lastRead}` : 'Pas encore commencé'}
                      {heroMeta.latest > 0 ? ` sur ${heroMeta.latest}` : ''}
                      {heroMeta.isMidChapter && heroItem.last_read_page > 1
                        ? ` · Page ${heroItem.last_read_page}`
                        : ''}
                    </span>
                    <span className="font-bold text-indigo-300">{heroMeta.progressPct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/10 backdrop-blur-xs">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-indigo-400 shadow-[0_0_12px_var(--color-indigo-500)] transition-all"
                      style={{ width: `${heroMeta.progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Boutons CTA principaux */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {heroExternal ? (
                    <a
                      href={heroItem.last_read_chapter_url || heroItem.manga_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cinema-glow-btn inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white transition hover:scale-[1.02] hover:bg-indigo-500"
                    >
                      <ExternalLink className="h-4 w-4" />
                      Ouvrir sur Japscan
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenReader(heroItem, heroMeta.resumeMode)}
                      className="cinema-glow-btn inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white transition hover:scale-[1.02] hover:bg-indigo-500"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      {heroMeta.actionLabel}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenDetail(heroItem)}
                    className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white backdrop-blur-md transition hover:bg-white/20"
                  >
                    <ListOrdered className="h-4 w-4" />
                    Voir la fiche
                  </button>
                </div>
              </div>

              {/* Poster cinéma flottant à droite (tablette / PC) */}
              <button
                type="button"
                onClick={() => onOpenDetail(heroItem)}
                className="group relative hidden h-56 w-40 shrink-0 overflow-hidden rounded-2xl border border-white/20 bg-zinc-900 shadow-2xl transition duration-300 hover:-translate-y-1 hover:scale-[1.02] sm:block lg:h-64 lg:w-44"
                style={
                  heroAccent
                    ? { boxShadow: `0 22px 50px -12px rgba(${heroAccent.rgb}, 0.65)` }
                    : undefined
                }
              >
                {heroCover ? (
                  <img
                    src={heroCover}
                    alt={`Couverture de ${heroItem.title}`}
                    fetchPriority="high"
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-zinc-600">
                    <BookOpen className="h-10 w-10" />
                  </div>
                )}
              </button>
            </div>

            {/* Barre de stats intégrée en verre dépoli (remplace les 4 boîtes grises) */}
            <div
              onClick={() => onOpenStats?.()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenStats?.();
                }
              }}
              title="Cliquer pour ouvrir tes statistiques, ton rang et ta heatmap"
              className="grid cursor-pointer grid-cols-2 gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 backdrop-blur-xl transition hover:border-white/20 hover:bg-white/[0.1] sm:grid-cols-4"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
                  <BookMarked className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                    En cours
                  </p>
                  <p className="text-base font-bold leading-tight text-white">{stats.READING}</p>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
                  <BookOpen className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                    Chapitres lus
                  </p>
                  <p className="text-base font-bold leading-tight text-white">
                    {stats.totalChaptersRead.toLocaleString('fr-FR')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                    À rattraper
                  </p>
                  <p className="text-base font-bold leading-tight text-white">
                    {stats.seriesWithUnread}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-300">
                  <Trophy className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                    Terminées
                  </p>
                  <p className="text-base font-bold leading-tight text-white">{stats.COMPLETED}</p>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 1b. Carrousel horizontal "À rattraper" (posters cinéma façon Netflix) */}
      {!loading && unreadCarouselItems.length > 0 && !searchQuery && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display inline-flex items-center gap-2 text-base font-bold tracking-tight text-zinc-100 sm:text-lg">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              À rattraper
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                {unreadCarouselItems.length}
              </span>
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  catchupScrollRef.current?.scrollBy({ left: -340, behavior: 'smooth' })
                }
                aria-label="Défiler à gauche"
                className="rounded-full border border-white/10 bg-zinc-900/80 p-1.5 text-zinc-300 backdrop-blur transition hover:border-indigo-500/60 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  catchupScrollRef.current?.scrollBy({ left: 340, behavior: 'smooth' })
                }
                aria-label="Défiler à droite"
                className="rounded-full border border-white/10 bg-zinc-900/80 p-1.5 text-zinc-300 backdrop-blur transition hover:border-indigo-500/60 hover:text-white"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            ref={catchupScrollRef}
            className="flex gap-3.5 overflow-x-auto pb-2 pt-1 scroll-smooth"
          >
            {unreadCarouselItems.map((item) => {
              const coverSrc = getCoverSrc(item, sourceDomains);
              const meta = getResumeMeta(item);
              const isExternal = String(item.preferred_source).toLowerCase() === 'japscan';

              return (
                <article
                  key={`catchup-${item.id}`}
                  className="keep-dark group relative w-36 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 shadow-xl transition duration-300 hover:-translate-y-1 hover:border-emerald-400/60 hover:shadow-2xl sm:w-40"
                >
                  <button
                    type="button"
                    onClick={() =>
                      isExternal
                        ? onOpenDetail(item)
                        : onOpenReader(item, meta.resumeMode)
                    }
                    className="relative block aspect-[2/3] w-full overflow-hidden bg-zinc-800 text-left"
                    title={`${item.title} · +${meta.unreadCount} non lu(s)`}
                  >
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={`Couverture de ${item.title}`}
                        loading="lazy"
                        decoding="async"
                        className="img-fade-in h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <BookOpen className="h-7 w-7" />
                      </div>
                    )}

                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black via-black/75 to-transparent" />

                    <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-emerald-500/95 px-1.5 py-0.5 text-[10px] font-bold text-zinc-950 shadow">
                      +{meta.unreadCount}
                    </span>

                    <div className="absolute inset-x-0 bottom-0 p-2">
                      <p className="line-clamp-2 text-[11px] font-bold leading-snug text-white">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-[10px] text-zinc-300">
                        Ch. {meta.lastRead} / {meta.latest}
                      </p>
                    </div>

                    <div className="absolute inset-x-0 bottom-0 h-1 bg-zinc-800/90">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${meta.progressPct}%` }}
                      />
                    </div>
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. En-tête épuré de la Bibliothèque */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-baseline gap-2.5">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-zinc-100 sm:text-2xl">
            Ma Bibliothèque
          </h2>
          <span className="rounded-full bg-zinc-800/80 px-2.5 py-0.5 text-xs font-semibold text-zinc-400">
            {items.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRandomPick}
            disabled={items.length === 0}
            title="Tirer une œuvre au hasard (priorité à ta liste À lire)"
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-3.5 py-1.5 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-600 hover:text-white disabled:opacity-40"
          >
            <Dices className="h-3.5 w-3.5" />
            <span>Quoi lire ?</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || stats.READING === 0}
            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/80 px-3.5 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur transition hover:border-indigo-500/50 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-indigo-400' : ''}`} />
            <span>{refreshing ? 'Vérification...' : 'Vérifier les sorties'}</span>
          </button>

          {/* Menu Options (Vérif auto, Filtre VO, Import/Export JSON) */}
          <div ref={toolsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setShowToolsMenu((v) => !v)}
              aria-expanded={showToolsMenu}
              title="Options de bibliothèque (vérif. auto, filtre VO, sauvegarde JSON)"
              className={`relative inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                showToolsMenu || pubFilter !== 'ALL'
                  ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Options</span>
              {pubFilter !== 'ALL' && (
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
              )}
            </button>

            {showToolsMenu && (
              <div className="absolute right-0 top-full z-30 mt-2 w-64 space-y-3 rounded-2xl border border-zinc-800/90 bg-zinc-950/95 p-3.5 shadow-2xl backdrop-blur-xl">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-zinc-200">
                  <span>Vérif. auto / jour</span>
                  <input
                    type="checkbox"
                    checked={Boolean(autoRefreshEnabled)}
                    onChange={(e) => onToggleAutoRefresh?.(e.target.checked)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>

                <div className="space-y-1.5 border-t border-zinc-800/80 pt-3">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Statut officiel (VO)
                  </span>
                  <select
                    aria-label="Filtrer par statut officiel"
                    value={pubFilter}
                    onChange={(e) => setPubFilter(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="ALL">Tous les statuts</option>
                    <option value="FINISHED">Terminées (VO)</option>
                    <option value="RELEASING">En cours (VO)</option>
                    <option value="HIATUS">En pause (VO)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-zinc-800/80 pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowToolsMenu(false);
                      handleExportJson();
                    }}
                    disabled={items.length === 0}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exporter
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowToolsMenu(false);
                      fileInputRef.current?.click();
                    }}
                    disabled={importing}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-40"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {importing ? 'Import...' : 'Importer'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>

      {/* Carte tirage au sort "Quoi lire ?" */}
      {randomPick && (
        <div className="flex flex-col gap-3 rounded-2xl border border-indigo-500/40 bg-indigo-950/30 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600/25 text-indigo-300">
              <Dices className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-300">
                Suggestion aléatoire {randomPick.status === 'PLAN_TO_READ' ? '· Liste À lire' : ''}
              </p>
              <p className="truncate text-sm font-bold text-white">{randomPick.title}</p>
              <p className="text-xs text-zinc-400">
                {randomPick.preferred_source}
                {Number(randomPick.latest_available_chapter) > 0
                  ? ` · ${randomPick.latest_available_chapter} ch. dispo`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenReader(randomPick, getResumeMeta(randomPick).resumeMode)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Lire
            </button>
            <button
              type="button"
              onClick={() => onOpenDetail(randomPick)}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-indigo-500"
            >
              Fiche
            </button>
            <button
              type="button"
              onClick={handleRandomPick}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:text-white"
            >
              <Dices className="h-3.5 w-3.5" />
              Autre
            </button>
            <button
              type="button"
              onClick={() => setRandomPick(null)}
              aria-label="Fermer la suggestion"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Notices de vérification des sorties (avec détail exact des œuvres & chapitres) */}
      {refreshSummary && (
        <div className="space-y-2.5 rounded-2xl border border-indigo-500/35 bg-indigo-950/30 px-4 py-3 text-sm text-indigo-100">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
              <span className="font-semibold">
                {refreshSummary.updatedCount > 0
                  ? `${refreshSummary.updatedCount} série${refreshSummary.updatedCount > 1 ? 's' : ''} mise${refreshSummary.updatedCount > 1 ? 's' : ''} à jour !`
                  : `Vérification terminée (${refreshSummary.checked} série${refreshSummary.checked > 1 ? 's' : ''} en cours) : tout est à jour.`}
              </span>
              {refreshSummary.errors?.length > 0 && (
                <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300">
                  {refreshSummary.errors.length} avertissement{refreshSummary.errors.length > 1 ? 's' : ''}
                </span>
              )}
            </div>

            {onDismissRefreshSummary && (
              <button
                type="button"
                onClick={onDismissRefreshSummary}
                aria-label="Fermer la notification"
                className="rounded-lg p-1 text-indigo-300/80 transition hover:bg-indigo-500/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {Array.isArray(refreshSummary.updated) && refreshSummary.updated.length > 0 && (
            <div className="space-y-1.5">
              {refreshSummary.updated.map((upd) => {
                const fullItem = items.find((i) => i.id === upd.id);
                const prevCh = Number(upd.previousLatest) || 0;
                const nextCh = Number(upd.newLatest) || 0;
                const diff = Math.max(0, Math.floor(nextCh - prevCh));
                const isExternal =
                  fullItem && String(fullItem.preferred_source).toLowerCase() === 'japscan';

                return (
                  <div
                    key={upd.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-zinc-950/60 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fullItem && onOpenDetail(fullItem)}
                        className="truncate font-bold text-zinc-100 hover:text-indigo-300"
                      >
                        {upd.title}
                      </button>
                      <span className="text-zinc-400">
                        {prevCh > 0 ? `Ch. ${prevCh} → ` : ''}
                        <strong className="text-emerald-400">Ch. {nextCh}</strong>
                      </span>
                      {diff > 0 && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[11px] font-bold text-emerald-300">
                          +{diff} nouveau{diff > 1 ? 'x' : ''}
                        </span>
                      )}
                    </div>

                    {fullItem && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDetail(fullItem)}
                          className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-indigo-500"
                        >
                          Fiche
                        </button>
                        {!isExternal && (
                          <button
                            type="button"
                            onClick={() => onOpenReader(fullItem, getResumeMeta(fullItem).resumeMode)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            Lire
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {Array.isArray(refreshSummary.errors) && refreshSummary.errors.length > 0 && (
            <div className="space-y-1 border-t border-indigo-500/20 pt-2 text-[11px] text-amber-300/90">
              {refreshSummary.errors.map((err, idx) => (
                <p key={`${err.id || idx}-${err.title}`}>
                  • <strong>{err.title}</strong> : {err.reason}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {backupNotice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2 text-xs text-emerald-200">
          <span>{backupNotice}</span>
          <button
            type="button"
            onClick={() => setBackupNotice(null)}
            className="text-emerald-300 hover:text-white"
          >
            Fermer
          </button>
        </div>
      )}

      {/* 3. Pilules de filtres + Recherche & Tri verre dépoli */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="scrollbar-none -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 lg:flex-wrap lg:overflow-visible">
          {[
            { key: 'ALL', label: 'Toutes' },
            { key: 'FAVORITES', label: 'Favoris', star: true },
            { key: 'RECENT_RELEASES', label: 'Derniers chapitres', calendar: true },
            { key: 'READING', label: 'En cours' },
            { key: 'PLAN_TO_READ', label: 'À lire' },
            { key: 'COMPLETED', label: 'Terminées' },
          ].map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'cinema-glow-btn bg-indigo-600 text-white'
                    : 'bg-zinc-900/65 text-zinc-400 hover:bg-zinc-800/90 hover:text-zinc-100'
                }`}
              >
                {tab.star && (
                  <Star
                    className={`h-3.5 w-3.5 ${
                      active ? 'fill-white text-white' : 'fill-amber-400 text-amber-400'
                    }`}
                  />
                )}
                {tab.calendar && (
                  <CalendarDays
                    className={`h-3.5 w-3.5 ${active ? 'text-white' : 'text-emerald-400'}`}
                  />
                )}
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    active
                      ? 'bg-white/20 text-white'
                      : tab.calendar && stats[tab.key] > 0
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-zinc-800/90 text-zinc-400'
                  }`}
                >
                  {stats[tab.key]}
                </span>
              </button>
            );
          })}
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[160px] flex-1 sm:flex-initial">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un titre..."
                aria-label="Filtrer ma bibliothèque par titre"
                className="w-full rounded-full border border-zinc-800/90 bg-zinc-900/75 py-1.5 pl-8 pr-7 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Effacer la recherche"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800/90 bg-zinc-900/75 px-3 py-1.5 text-xs text-zinc-400">
              <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <select
                aria-label="Trier la bibliothèque"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="bg-transparent text-xs font-medium text-zinc-200 focus:outline-none"
              >
                <option value="recent" className="bg-zinc-900">
                  Dernière lecture
                </option>
                <option value="latest_release" className="bg-zinc-900">
                  Dernières sorties
                </option>
                <option value="unread" className="bg-zinc-900">
                  Plus de non lus
                </option>
                <option value="alpha" className="bg-zinc-900">
                  Titre (A → Z)
                </option>
                <option value="rating" className="bg-zinc-900">
                  Mieux notés (★)
                </option>
                <option value="progress" className="bg-zinc-900">
                  Progression (%)
                </option>
              </select>
            </div>

            {/* Switcher Vue Posters / Cartes / Fil des sorties */}
            <div className="inline-flex rounded-full border border-zinc-800/90 bg-zinc-900/75 p-0.5">
              <button
                type="button"
                onClick={() => changeViewMode('posters')}
                title="Vue Galerie Posters"
                aria-label="Vue Posters"
                className={`rounded-full p-1.5 transition ${
                  viewMode === 'posters'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => changeViewMode('cards')}
                title="Vue Cartes détaillées"
                aria-label="Vue Cartes détaillées"
                className={`rounded-full p-1.5 transition ${
                  viewMode === 'cards'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <LayoutList className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => changeViewMode('feed')}
                title="Fil des sorties (par date)"
                aria-label="Fil des sorties"
                className={`rounded-full p-1.5 transition ${
                  viewMode === 'feed'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Sélecteur de période quand l'onglet "Derniers chapitres" est actif */}
      {filter === 'RECENT_RELEASES' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/20 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-300">
              <Clock className="h-3.5 w-3.5" />
              Sortis depuis :
            </span>
            {[
              { days: 1, label: '24 h' },
              { days: 7, label: '7 jours' },
              { days: 30, label: '30 jours' },
              { days: 0, label: 'Toutes dates' },
            ].map((opt) => (
              <button
                key={opt.days}
                type="button"
                onClick={() => setReleaseWindowDays(opt.days)}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                  releaseWindowDays === opt.days
                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={releaseUnreadOnly}
              onChange={(e) => setReleaseUnreadOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-500"
            />
            <span>Non lus uniquement</span>
          </label>
        </div>
      )}

      {/* Filtre rapide de type (Mangas / Webtoons / Comics) dès qu'un comic est suivi */}
      {hasComics && (
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'ALL', label: 'Tous formats' },
            { key: 'MANGA', label: 'Mangas' },
            { key: 'WEBTOON', label: 'Webtoons / Manhwas' },
            { key: 'COMICS', label: 'Comics' },
          ].map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setMediaFilter(opt.key)}
              className={`rounded-full border px-3 py-0.5 text-xs font-medium transition ${
                mediaFilter === opt.key
                  ? opt.key === 'COMICS'
                    ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                    : 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Filtre par collections / tags perso */}
      {allTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500">
            <Tag className="h-3 w-3" />
            Collections :
          </span>
          <button
            type="button"
            onClick={() => setSelectedTag('')}
            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
              !selectedTag
                ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Toutes
          </button>
          {allTags.map((t) => {
            const active = selectedTag.toLowerCase() === t.label.toLowerCase();
            return (
              <button
                key={t.label}
                type="button"
                onClick={() => setSelectedTag(active ? '' : t.label)}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                  active
                    ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                }`}
              >
                {t.label}{' '}
                <span className="text-[10px] opacity-70">{t.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 4. Grille des œuvres */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-52 animate-pulse rounded-xl border border-zinc-800/80 bg-zinc-900/60"
            />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-16 text-center">
          <BookOpen className="h-10 w-10 text-zinc-600" />
          <h3 className="mt-3 text-base font-semibold text-zinc-200">
            {items.length === 0
              ? 'Votre bibliothèque est vide'
              : 'Aucune série ne correspond à ces filtres'}
          </h3>
          <p className="mt-1 max-w-md text-sm text-zinc-400">
            {items.length === 0
              ? 'Explorez les tendances dans Découvrir ou recherchez un titre pour comparer vos 5 sources.'
              : 'Modifiez votre recherche ou vos filtres pour afficher vos autres séries.'}
          </p>
          {items.length === 0 ? (
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={onGoToDiscover}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
              >
                <Compass className="h-4 w-4" />
                Découvrir des tendances
              </button>
              <button
                type="button"
                onClick={onGoToSearch}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800"
              >
                <Search className="h-4 w-4" />
                Rechercher un scan
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setFilter('ALL');
                setPubFilter('ALL');
                setMediaFilter('ALL');
                setSelectedTag('');
                setSearchQuery('');
              }}
              className="mt-4 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              Réinitialiser les filtres
            </button>
          )}
        </div>
      ) : viewMode === 'feed' || filter === 'RECENT_RELEASES' ? (
        /* VUE FIL DES SORTIES CHRONOLOGIQUE */
        <div className="space-y-5">
          {releaseFeedGroups.groups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-12 text-center">
              <CalendarDays className="mx-auto h-8 w-8 text-zinc-600" />
              <p className="mt-2 text-sm font-semibold text-zinc-200">
                Aucune date de sortie enregistrée pour l’instant
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Clique sur « Vérifier les sorties » pour récupérer les dates des derniers chapitres de tes séries.
              </p>
            </div>
          ) : (
            releaseFeedGroups.groups.map((group) => (
              <div key={group.key} className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-indigo-400">
                    {group.label}
                  </span>
                  <span className="h-px flex-1 bg-zinc-800" />
                  <span className="text-[11px] text-zinc-500">
                    {group.items.length} série{group.items.length > 1 ? 's' : ''}
                  </span>
                </div>

                <div className="cinema-card divide-y divide-zinc-800/60 overflow-hidden rounded-2xl">
                  {group.items.map((item) => {
                    const meta = getResumeMeta(item);
                    const coverSrc = getCoverSrc(item, sourceDomains);
                    const isExternal = String(item.preferred_source).toLowerCase() === 'japscan';
                    const exactDate = new Date(item.latest_chapter_date).toLocaleDateString('fr-FR', {
                      day: '2-digit',
                      month: 'short',
                    });

                    return (
                      <div
                        key={`feed-${item.id}`}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition hover:bg-zinc-800/50"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onOpenDetail(item)}
                            className="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800"
                          >
                            {coverSrc ? (
                              <img
                                src={coverSrc}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="img-fade-in h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-zinc-600">
                                <BookOpen className="h-4 w-4" />
                              </div>
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => onOpenDetail(item)}
                              className="block truncate text-left text-sm font-semibold text-zinc-100 hover:text-indigo-300"
                            >
                              {item.title}
                            </button>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                              <span className="font-medium text-indigo-300">
                                {item.preferred_source}
                              </span>
                              <span>·</span>
                              <span>
                                Ch. {meta.latest || '?'} ({exactDate})
                              </span>
                              {meta.unreadCount > 0 && (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 font-bold text-emerald-400">
                                  +{meta.unreadCount} à lire
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {isExternal ? (
                            <a
                              href={item.last_read_chapter_url || item.manga_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Japscan
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenReader(item, meta.resumeMode)}
                              className="cinema-glow-btn inline-flex items-center gap-1 rounded-full bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              Lire
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}

          {releaseFeedGroups.withoutDateCount > 0 && (
            <p className="text-center text-[11px] text-zinc-500">
              {releaseFeedGroups.withoutDateCount} autre(s) série(s) sans date communiquée par leur source.
            </p>
          )}
        </div>
      ) : viewMode === 'posters' ? (
        /* VUE GALERIE POSTERS (façon Apple TV+ / Crunchyroll : couverture libre + infos propres en dessous) */
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-7 md:grid-cols-4 lg:grid-cols-5">
          {visibleItems.map((item) => {
            const meta = getResumeMeta(item);
            const coverSrc = getCoverSrc(item, sourceDomains);
            const isExternal = String(item.preferred_source).toLowerCase() === 'japscan';

            return (
              <article key={item.id} className="group flex flex-col">
                {/* Poster plein cadre 2:3 */}
                <div
                  className={`keep-dark relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-zinc-900 shadow-xl ring-1 transition duration-300 group-hover:-translate-y-1.5 group-hover:shadow-2xl ${
                    item.is_favorite
                      ? 'ring-amber-400/60'
                      : 'ring-white/10 group-hover:ring-indigo-400/55'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item)}
                    className="block h-full w-full text-left focus:outline-none"
                    title={`Voir ${item.title}`}
                  >
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={`Couverture de ${item.title}`}
                        loading="lazy"
                        decoding="async"
                        className="img-fade-in h-full w-full object-cover transition duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-zinc-800/80 text-zinc-600">
                        <BookOpen className="h-10 w-10" />
                      </div>
                    )}
                  </button>

                  {/* Léger vignettage bas pour faire ressortir la barre de progression et le bouton Play */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />

                  {/* Badge minimal en haut à gauche (+N non lus OU note ★) */}
                  {meta.unreadCount > 0 ? (
                    <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-zinc-950 shadow-md">
                      <Sparkles className="h-3 w-3" />+{meta.unreadCount}
                    </span>
                  ) : Number(item.rating) > 0 ? (
                    <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-0.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold text-amber-300 backdrop-blur-md">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      {item.rating}
                    </span>
                  ) : null}

                  {/* Bouton Favori ⭐ discret en haut à droite */}
                  <button
                    type="button"
                    onClick={() => onToggleFavorite?.(item)}
                    title={item.is_favorite ? 'Retirer des favoris' : 'Épingler en favori'}
                    aria-label={item.is_favorite ? 'Retirer des favoris' : 'Épingler en favori'}
                    className={`absolute right-2.5 top-2.5 rounded-full p-1.5 backdrop-blur-md transition ${
                      item.is_favorite
                        ? 'bg-amber-500/25 text-amber-300'
                        : 'bg-black/45 text-white/80 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-black/70 hover:text-amber-300'
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${item.is_favorite ? 'fill-current' : ''}`} />
                  </button>

                  {/* Bouton lecture flottant circulaire en bas à droite */}
                  {isExternal ? (
                    <a
                      href={item.last_read_chapter_url || item.manga_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Ouvrir ${item.title} sur Japscan`}
                      aria-label={`Ouvrir ${item.title} sur Japscan`}
                      className="cinema-glow-btn absolute bottom-3 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg transition duration-200 hover:scale-110 hover:bg-indigo-500 sm:translate-y-1 sm:opacity-90 sm:group-hover:translate-y-0 sm:group-hover:opacity-100"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenReader(item, meta.resumeMode)}
                      title={`${meta.actionLabel} — ${item.title}`}
                      aria-label={`${meta.actionLabel} — ${item.title}`}
                      className="cinema-glow-btn absolute bottom-3 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg transition duration-200 hover:scale-110 hover:bg-indigo-500 sm:translate-y-1 sm:opacity-90 sm:group-hover:translate-y-0 sm:group-hover:opacity-100"
                    >
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </button>
                  )}

                  {/* Barre de progression ultra-fine collée au bord inférieur */}
                  {meta.progressPct > 0 && (
                    <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15">
                      <div
                        className={`h-full transition-all ${
                          meta.unreadCount > 0 ? 'bg-indigo-400' : 'bg-emerald-400'
                        }`}
                        style={{ width: `${meta.progressPct}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* Métadonnées propres SOUS le poster */}
                <div className="mt-2.5 px-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item)}
                    className="line-clamp-2 text-left text-[13px] font-bold leading-snug text-zinc-100 transition group-hover:text-indigo-400 sm:text-sm"
                    title={item.title}
                  >
                    {item.title}
                  </button>

                  <div className="mt-1 flex items-center justify-between gap-1.5 text-[11px] text-zinc-400">
                    <span className="min-w-0 truncate">
                      <span className={`font-medium ${meta.isCompleted ? 'text-emerald-400' : 'text-zinc-300'}`}>
                        {meta.isCompleted
                          ? 'Terminé'
                          : meta.lastRead > 0
                            ? `Ch. ${meta.lastRead}${meta.latest > 0 ? ` / ${meta.latest}` : ''}`
                            : `À lire${meta.latest > 0 ? ` · ${meta.latest}` : ''}`}
                      </span>
                      <span className="mx-1 opacity-50">·</span>
                      <span>{item.preferred_source}</span>
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      {meta.unreadCount > 0 && Number(item.rating) > 0 ? (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-amber-400">
                          <Star className="h-2.5 w-2.5 fill-current" />
                          {item.rating}
                        </span>
                      ) : meta.isCompleted || (meta.latest > 0 && meta.lastRead >= meta.latest) ? (
                        <CheckCircle2
                          title={meta.isCompleted ? 'Terminé' : 'À jour'}
                          className="h-3.5 w-3.5 text-emerald-400"
                        />
                      ) : null}

                      {confirmDeleteId === item.id ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDelete?.(item.id);
                          }}
                          onBlur={() => setConfirmDeleteId(null)}
                          className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-500"
                        >
                          Suppr. ?
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          title={`Retirer ${item.title} de la bibliothèque`}
                          aria-label={`Retirer ${item.title}`}
                          className="rounded-full p-1 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-400 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* VUE CARTES CINÉMA DÉTAILLÉES */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((item) => {
            const { lastRead, latest, unreadCount, progressPct, isMidChapter, actionLabel, resumeMode } =
              getResumeMeta(item);
            const coverSrc = getCoverSrc(item, sourceDomains);
            const releaseInfo = formatReleaseAge(item.latest_chapter_date);
            const isEditing = editingId === item.id;
            const isExternal = String(item.preferred_source).toLowerCase() === 'japscan';

            return (
              <article
                key={item.id}
                className={`cinema-card group flex flex-col justify-between gap-3.5 overflow-hidden rounded-2xl p-4 hover:-translate-y-0.5 ${
                  item.is_favorite ? 'ring-1 ring-amber-500/40' : ''
                }`}
              >
                {/* Partie haute : Couverture + Infos */}
                <div className="flex min-w-0 gap-3.5">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item)}
                    className="keep-dark relative h-36 w-[6.25rem] shrink-0 overflow-hidden rounded-xl bg-zinc-800 shadow-lg ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    title={`Voir les chapitres de ${item.title}`}
                  >
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={`Couverture de ${item.title}`}
                        loading="lazy"
                        decoding="async"
                        className="img-fade-in h-full w-full object-cover transition duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <BookOpen className="h-7 w-7" />
                      </div>
                    )}

                    {unreadCount > 0 && (
                      <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-zinc-950 shadow">
                        <Sparkles className="h-2.5 w-2.5" />+{unreadCount}
                      </span>
                    )}
                  </button>

                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDetail(item)}
                          className="line-clamp-2 text-left text-sm font-bold leading-snug text-zinc-100 transition hover:text-indigo-400"
                          title={`Voir les chapitres de ${item.title}`}
                        >
                          {item.title}
                        </button>

                        <button
                          type="button"
                          onClick={() => onToggleFavorite?.(item)}
                          title={item.is_favorite ? 'Retirer des favoris' : 'Épingler en favori'}
                          aria-label={item.is_favorite ? 'Retirer des favoris' : 'Épingler en favori'}
                          className={`shrink-0 rounded-full p-1 transition ${
                            item.is_favorite
                              ? 'text-amber-400 hover:bg-amber-500/15'
                              : 'text-zinc-600 hover:bg-zinc-800 hover:text-amber-300'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${item.is_favorite ? 'fill-current' : ''}`} />
                        </button>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 font-semibold text-indigo-300">
                          {item.preferred_source}
                        </span>
                        {item.publication_status && PUB_STATUS_PILLS[item.publication_status] && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              PUB_STATUS_PILLS[item.publication_status].className
                            }`}
                          >
                            {PUB_STATUS_PILLS[item.publication_status].label}
                          </span>
                        )}
                        {Number(item.rating) > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                            {item.rating}/5
                          </span>
                        )}
                      </div>

                      {Array.isArray(item.tags) && item.tags.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {item.tags.slice(0, 3).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setSelectedTag(tag)}
                              className="rounded-full bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition hover:bg-indigo-500/20 hover:text-indigo-200"
                            >
                              {tag}
                            </button>
                          ))}
                        </div>
                      )}

                      {item.personal_note && (
                        <p
                          title={item.personal_note}
                          className="mt-1 flex items-center gap-1 truncate text-[11px] italic text-zinc-400"
                        >
                          <StickyNote className="h-3 w-3 shrink-0 text-zinc-500" />
                          <span className="truncate">{item.personal_note}</span>
                        </p>
                      )}

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                        {releaseInfo ? (
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              releaseInfo.fresh ? 'text-emerald-400' : 'text-zinc-500'
                            }`}
                          >
                            <Clock className="h-3 w-3 shrink-0" />
                            {releaseInfo.label}
                          </span>
                        ) : (
                          item.updated_at && (
                            <span className="inline-flex items-center gap-1 text-zinc-500">
                              <Clock className="h-3 w-3 shrink-0" />
                              {formatRelativeDate(item.updated_at)}
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    {/* Progression + édition rapide du chapitre */}
                    <div className="mt-2.5 space-y-1.5">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => submitEditingChapter(e, item)}
                          className="flex items-center gap-1"
                        >
                          <span className="text-[11px] text-zinc-400">Ch.</span>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            autoFocus
                            value={editingValue}
                            onChange={(e) => setEditingValue(e.target.value)}
                            aria-label={`Définir le chapitre lu pour ${item.title}`}
                            className="w-16 rounded-lg border border-indigo-500 bg-zinc-950 px-1.5 py-0.5 text-xs text-zinc-100 focus:outline-none"
                          />
                          <button
                            type="submit"
                            title="Valider le chapitre"
                            className="rounded-lg bg-indigo-600 p-1 text-white hover:bg-indigo-500"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            title="Annuler"
                            className="rounded-lg bg-zinc-800 p-1 text-zinc-400 hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-1 text-xs">
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate font-semibold text-zinc-200">
                              {lastRead > 0 ? `Ch. ${lastRead}` : 'Pas commencé'}
                              {latest > 0 ? ` / ${latest}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => startEditingChapter(item)}
                              title="Modifier manuellement le chapitre lu"
                              aria-label={`Modifier le chapitre lu pour ${item.title}`}
                              className="shrink-0 rounded-full p-0.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-indigo-300"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>

                          {isMidChapter ? (
                            <span className="shrink-0 text-[11px] font-medium text-indigo-400">
                              {item.last_read_page > 1 ? `P.${item.last_read_page} · ` : ''}
                              {Math.round(item.last_scroll_percent)}%
                            </span>
                          ) : latest > 0 && lastRead >= latest ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" />
                              À jour
                            </span>
                          ) : (
                            <span className="shrink-0 text-[11px] text-zinc-500">{progressPct}%</span>
                          )}
                        </div>
                      )}

                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800/90">
                        <div
                          className={`h-full rounded-full transition-all ${
                            unreadCount > 0 ? 'bg-indigo-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Actions principales + gestion discrète */}
                <div className="flex flex-col gap-2.5 border-t border-zinc-800/50 pt-3">
                  <div className="flex items-center gap-2">
                    {isExternal ? (
                      <a
                        href={item.last_read_chapter_url || item.manga_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cinema-glow-btn inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {lastRead > 0 ? `Japscan (Ch. ${lastRead})` : 'Ouvrir Japscan'}
                        </span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenReader(item, resumeMode)}
                        className="cinema-glow-btn inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
                      >
                        <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                        <span className="truncate">{actionLabel}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenDetail(item)}
                      title={isExternal ? 'Voir la fiche ou changer de source' : 'Voir la liste des chapitres et leurs dates'}
                      aria-label={isExternal ? 'Voir la fiche ou changer de source' : 'Voir la liste des chapitres et leurs dates'}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-700/70 bg-zinc-900/70 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white"
                    >
                      <ListOrdered className="h-3.5 w-3.5" />
                      <span>{isExternal ? 'Fiche' : 'Chapitres'}</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <select
                      aria-label={`Statut de ${item.title}`}
                      value={item.status}
                      onChange={(e) => onStatusChange(item.id, e.target.value)}
                      className="rounded-full border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition hover:text-zinc-200 focus:border-indigo-500 focus:outline-none"
                    >
                      {Object.entries(STATUS_LABELS).map(([val, label]) => (
                        <option key={val} value={val} className="bg-zinc-900 text-zinc-200">
                          {label}
                        </option>
                      ))}
                    </select>

                    {confirmDeleteId === item.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDelete(item.id);
                        }}
                        onBlur={() => setConfirmDeleteId(null)}
                        className="rounded-full bg-red-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                      >
                        Confirmer
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        title="Retirer de la bibliothèque"
                        aria-label={`Retirer ${item.title}`}
                        className="rounded-full p-1.5 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
