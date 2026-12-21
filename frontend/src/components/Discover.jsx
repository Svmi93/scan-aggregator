import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Flame,
  Sparkles,
  Trophy,
  CheckCircle2,
  Heart,
  Search,
  Star,
  Loader2,
  AlertCircle,
  BookOpen,
  Check,
  RefreshCw,
  Clock,
  Globe,
  ArrowDownAZ,
  Compass,
} from 'lucide-react';
import { api } from '../api/client.js';

const SOURCE_OPTIONS = [
  { key: 'ALL', label: 'Toutes (AniList)', subtitle: 'Catalogue global AniList + comparaison 5 sources VF' },
  { key: 'Aniverse', label: 'Aniverse', subtitle: 'Catalogue direct Aniverse (VF · Mangas & Manhwas)' },
  { key: 'Anime-Sama', label: 'Anime-Sama', subtitle: 'Catalogue Scans direct Anime-Sama (filtrable par genre)' },
  { key: 'MangasKaï', label: 'MangasKaï', subtitle: 'Dernières sorties & catalogue direct MangasKaï' },
  { key: 'SushiScan', label: 'SushiScan', subtitle: 'Catalogue direct SushiScan (Tomes & Chapitres)' },
  { key: 'MangaDex (VF)', label: 'MangaDex (VF)', subtitle: 'Catalogue officiel MangaDex filtré en français' },
  { key: 'Comics Tracker', label: 'Comics Tracker', subtitle: 'Comics VF (Marvel, DC, Indépendants & Scantrad exclusif)' },
];

const SOURCE_CATEGORIES = {
  ALL: [
    { key: 'for_you', label: 'Pour toi', icon: Heart },
    { key: 'trending', label: 'Tendances', icon: Flame },
    { key: 'popular_manga', label: 'Mangas', icon: BookOpen },
    { key: 'popular_manhwa', label: 'Manhwas', icon: Sparkles },
    { key: 'top', label: 'Mieux notés', icon: Trophy },
    { key: 'finished', label: 'Terminés', icon: CheckCircle2 },
  ],
  Aniverse: [
    { key: 'popular', label: 'Populaires', icon: Flame },
    { key: 'popular_manga', label: 'Mangas', icon: BookOpen },
    { key: 'popular_manhwa', label: 'Manhwas', icon: Sparkles },
    { key: 'finished', label: 'Terminés', icon: CheckCircle2 },
  ],
  'Anime-Sama': [{ key: 'catalogue', label: 'Catalogue Scans', icon: BookOpen }],
  MangasKaï: [{ key: 'latest', label: 'Catalogue & Sorties', icon: Clock }],
  SushiScan: [
    { key: 'popular', label: 'Populaires', icon: Flame },
    { key: 'latest', label: 'Mises à jour', icon: Clock },
    { key: 'new', label: 'Ajouts récents', icon: Sparkles },
    { key: 'alpha', label: 'A → Z', icon: ArrowDownAZ },
  ],
  'MangaDex (VF)': [
    { key: 'popular', label: 'Populaires VF', icon: Flame },
    { key: 'latest', label: 'Dernières sorties', icon: Clock },
    { key: 'popular_manga', label: 'Mangas', icon: BookOpen },
    { key: 'popular_manhwa', label: 'Manhwas', icon: Sparkles },
    { key: 'top', label: 'Mieux notés', icon: Trophy },
    { key: 'finished', label: 'Terminés', icon: CheckCircle2 },
  ],
  'Comics Tracker': [
    { key: 'scantrad', label: 'Scantrad VF', icon: Flame },
    { key: 'guides', label: 'Guides & Events', icon: Compass },
    { key: 'dc', label: 'DC All-In & Absolute', icon: Sparkles },
    { key: 'marvel', label: 'Marvel & Ultimate', icon: Trophy },
    { key: 'independant', label: 'Indépendants', icon: BookOpen },
    { key: 'popular', label: 'Séries populaires', icon: Heart },
  ],
};

const GENRES = [
  { key: '', label: 'Tous' },
  { key: 'Action', label: 'Action' },
  { key: 'Fantasy', label: 'Fantaisie' },
  { key: 'Adventure', label: 'Aventure' },
  { key: 'Drama', label: 'Drame' },
  { key: 'Romance', label: 'Romance' },
  { key: 'Comedy', label: 'Comédie' },
  { key: 'Horror', label: 'Horreur' },
  { key: 'Psychological', label: 'Psychologique' },
  { key: 'Sci-Fi', label: 'Sci-Fi' },
  { key: 'Supernatural', label: 'Surnaturel' },
  { key: 'Mystery', label: 'Mystère' },
];

function normalizeTitle(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getOriginLabel(country) {
  if (country === 'US') return 'Comics';
  if (country === 'KR') return 'Manhwa';
  if (country === 'CN') return 'Manhua';
  if (country === 'JP') return 'Manga';
  return null;
}

function getStatusBadge(status) {
  if (status === 'FINISHED') {
    return { label: 'Terminé', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
  if (status === 'RELEASING') {
    return { label: 'En cours', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
  }
  if (status === 'HIATUS') {
    return { label: 'Pause', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  }
  return null;
}

function getDefaultCategory(src) {
  if (src === 'ALL') return 'trending';
  const cats = SOURCE_CATEGORIES[src];
  return cats?.[0]?.key || 'popular';
}

function resolveImgSrc(rawUrl, item, isSpecificSource, sourceDomains) {
  if (!rawUrl) return null;
  if (!isSpecificSource) return rawUrl;
  const referer = item?.referer || sourceDomains?.[item?.sourceName] || '';
  return api.getProxyUrl(rawUrl, referer);
}

export default function Discover({
  libraryItems = [],
  sourceDomains = {},
  onCompareTitle,
  onOpenSourceDetail,
}) {
  const [selectedSource, setSelectedSource] = useState(() => {
    try {
      const saved = sessionStorage.getItem('scan-discover-source');
      if (saved && SOURCE_OPTIONS.some((s) => s.key === saved)) return saved;
    } catch {
      // Ignore
    }
    return 'ALL';
  });
  const [category, setCategory] = useState(() => getDefaultCategory(selectedSource));
  const [genre, setGenre] = useState('');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);

  const isSpecificSource = selectedSource !== 'ALL';
  const activeSourceMeta =
    SOURCE_OPTIONS.find((s) => s.key === selectedSource) || SOURCE_OPTIONS[0];
  const activeCategories = SOURCE_CATEGORIES[selectedSource] || SOURCE_CATEGORIES.ALL;
  const supportsGenres = selectedSource === 'ALL' || selectedSource === 'Anime-Sama';

  const trackedTitles = useMemo(() => {
    const set = new Set();
    for (const item of libraryItems) {
      const norm = normalizeTitle(item.title);
      if (norm) set.add(norm);
    }
    return set;
  }, [libraryItems]);

  const trackedUrls = useMemo(() => {
    const set = new Set();
    for (const item of libraryItems) {
      if (item.manga_url) set.add(item.manga_url);
    }
    return set;
  }, [libraryItems]);

  // Graines pour "Pour toi" : favoris + mieux notés (4-5★) en priorité, sinon séries en cours
  const seedTitles = useMemo(() => {
    const ranked = [...libraryItems].sort((a, b) => {
      const scoreA =
        (a.is_favorite ? 100 : 0) +
        (Number(a.rating) || 0) * 15 +
        (a.status === 'READING' ? 5 : 0);
      const scoreB =
        (b.is_favorite ? 100 : 0) +
        (Number(b.rating) || 0) * 15 +
        (b.status === 'READING' ? 5 : 0);
      return scoreB - scoreA;
    });
    return ranked.slice(0, 4).map((i) => i.title);
  }, [libraryItems]);

  function handleSelectSource(nextSource) {
    if (nextSource === selectedSource) return;
    setSelectedSource(nextSource);
    setCategory(getDefaultCategory(nextSource));
    setGenre('');
    setItems([]);
    try {
      sessionStorage.setItem('scan-discover-source', nextSource);
    } catch {
      // Ignore
    }
  }

  const fetchPage = useCallback(
    async ({ src, cat, g, targetPage, append = false }) => {
      const reqId = ++requestIdRef.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        if (src === 'ALL' && cat === 'for_you') {
          if (seedTitles.length === 0) {
            if (reqId === requestIdRef.current) {
              setItems([]);
              setHasNextPage(false);
              setError(null);
            }
            return;
          }
          const data = await api.getRecommendations(seedTitles);
          if (reqId !== requestIdRef.current) return;
          const raw = Array.isArray(data?.items) ? data.items : [];
          const filtered = raw.filter(
            (it) =>
              !trackedTitles.has(normalizeTitle(it.title)) &&
              (!it.romajiTitle || !trackedTitles.has(normalizeTitle(it.romajiTitle)))
          );
          setItems(filtered);
          setPage(1);
          setHasNextPage(false);
          setError(null);
          return;
        }

        const data = await api.getDiscover({
          source: src === 'ALL' ? '' : src,
          category: cat,
          genre: g,
          page: targetPage,
        });
        if (reqId !== requestIdRef.current) return;

        const nextItems = Array.isArray(data?.items) ? data.items : [];
        setItems((prev) => {
          if (!append) return nextItems;
          const seen = new Set(prev.map((i) => i.id));
          const merged = [...prev];
          for (const it of nextItems) {
            if (!seen.has(it.id)) {
              seen.add(it.id);
              merged.push(it);
            }
          }
          return merged;
        });
        setPage(data?.page || targetPage);
        setHasNextPage(Boolean(data?.hasNextPage));
        setError(null);
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        setError(
          err.message ||
            `Impossible de charger le catalogue ${src === 'ALL' ? 'AniList' : src}.`
        );
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [seedTitles, trackedTitles]
  );

  useEffect(() => {
    fetchPage({ src: selectedSource, cat: category, g: genre, targetPage: 1, append: false });
  }, [selectedSource, category, genre, fetchPage]);

  function handleLoadMore() {
    if (loadingMore || !hasNextPage) return;
    fetchPage({ src: selectedSource, cat: category, g: genre, targetPage: page + 1, append: true });
  }

  function handlePrimaryAction(item) {
    if (isSpecificSource && item.url && onOpenSourceDetail) {
      onOpenSourceDetail(item);
    } else {
      onCompareTitle(item.title);
    }
  }

  const spotlightCover = items[0]
    ? resolveImgSrc(items[0].cover, items[0], isSpecificSource, sourceDomains)
    : null;
  const spotlightBanner = items[0]
    ? resolveImgSrc(
        items[0].bannerImage || items[0].cover,
        items[0],
        isSpecificSource,
        sourceDomains
      )
    : null;

  return (
    <div className="space-y-5">
      {/* En-tête */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-extrabold tracking-tight text-zinc-100 sm:text-2xl">
            Découvrir & Tendances
          </h2>
          <p className="mt-0.5 text-sm text-zinc-400">{activeSourceMeta.subtitle}</p>
        </div>

        <button
          type="button"
          onClick={() =>
            fetchPage({ src: selectedSource, cat: category, g: genre, targetPage: 1, append: false })
          }
          disabled={loading}
          className="inline-flex w-fit items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/80 px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {/* Sélecteur de source précise */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          <Globe className="h-3.5 w-3.5 text-indigo-400" />
          <span>Source à explorer</span>
        </div>
        <div className="scrollbar-none -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 sm:flex-wrap sm:overflow-visible">
          {SOURCE_OPTIONS.map((src) => {
            const active = selectedSource === src.key;
            return (
              <button
                key={src.key}
                type="button"
                onClick={() => handleSelectSource(src.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'cinema-glow-btn bg-indigo-600 text-white'
                    : 'border border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 hover:text-white'
                }`}
              >
                {src.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Catégories / tris propres à la source sélectionnée */}
      {activeCategories.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {activeCategories.map((cat) => {
            const Icon = cat.icon;
            const active = category === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCategory(cat.key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? 'bg-indigo-600/90 text-white shadow-sm'
                    : 'border border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {cat.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Bandeau explicatif "Pour toi" OU Filtres par genre (AniList & Anime-Sama) */}
      {selectedSource === 'ALL' && category === 'for_you' ? (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/25 px-3.5 py-2.5 text-xs text-indigo-200">
          {seedTitles.length > 0 ? (
            <>
              Recommandations générées à partir de tes séries favorites / mieux notées :{' '}
              <strong>{seedTitles.join(' · ')}</strong> (œuvres déjà suivies masquées).
            </>
          ) : (
            <>
              Ajoute quelques séries en favoris ⭐ ou note-les pour débloquer tes recommandations
              personnalisées !
            </>
          )}
        </div>
      ) : supportsGenres ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {GENRES.map((g) => {
            const active = genre === g.key;
            return (
              <button
                key={g.key || 'all'}
                type="button"
                onClick={() => setGenre(g.key)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                }`}
              >
                {g.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Erreur */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-200"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            {error}
          </span>
          <button
            type="button"
            onClick={() =>
              fetchPage({
                src: selectedSource,
                cat: category,
                g: genre,
                targetPage: 1,
                append: false,
              })
            }
            className="rounded-lg border border-red-400/40 px-2.5 py-1 text-xs font-medium hover:bg-red-900/40"
          >
            Réessayer
          </button>
        </div>
      )}

      {/* Grille de posters */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-900/50"
            >
              <div className="aspect-[2/3] animate-pulse bg-zinc-800/70" />
              <div className="space-y-2 p-3">
                <div className="h-3.5 w-4/5 animate-pulse rounded bg-zinc-800" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-zinc-800/70" />
                <div className="h-8 w-full animate-pulse rounded-lg bg-zinc-800/70" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-12 text-center">
          <p className="text-sm font-medium text-zinc-300">
            Aucune œuvre trouvée pour ce filtre.
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Essaie une autre catégorie, une autre source ou réinitialise le genre sur « Tous ».
          </p>
        </div>
      ) : (
        <>
          {/* Bannière Cinéma "À la une" sur la 1ère œuvre */}
          {items[0] && (
            <section className="keep-dark relative overflow-hidden rounded-3xl border border-white/10 bg-zinc-950 shadow-2xl">
              {spotlightBanner ? (
                <img
                  src={spotlightBanner}
                  alt=""
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${
                    items[0].bannerImage ? 'opacity-45' : 'scale-125 opacity-35 blur-2xl'
                  }`}
                />
              ) : null}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/95 via-black/75 to-black/30" />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-transparent to-black/20" />

              <div className="relative flex flex-col justify-between gap-5 p-5 sm:flex-row sm:items-center sm:p-7">
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-500/20 px-2.5 py-0.5 font-bold uppercase tracking-wider text-indigo-200 backdrop-blur">
                      <Sparkles className="h-3 w-3 text-indigo-300" />
                      {isSpecificSource ? `À la une · ${selectedSource}` : 'À la une'}
                    </span>
                    {getOriginLabel(items[0].countryOfOrigin) && (
                      <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 font-semibold text-zinc-200">
                        {getOriginLabel(items[0].countryOfOrigin)}
                      </span>
                    )}
                    {items[0].badgeLabel && (
                      <span className="rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-0.5 font-semibold text-emerald-200">
                        {items[0].badgeLabel}
                      </span>
                    )}
                    {items[0].averageScore != null && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 font-bold text-amber-300">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                        {items[0].averageScore}%
                      </span>
                    )}
                    {items[0].year && <span className="text-zinc-300">{items[0].year}</span>}
                  </div>

                  <h3 className="font-display line-clamp-2 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                    {items[0].title}
                  </h3>

                  {items[0].description && (
                    <p className="line-clamp-2 max-w-2xl text-xs leading-relaxed text-zinc-300 sm:text-sm">
                      {items[0].description}
                    </p>
                  )}

                  {Array.isArray(items[0].genres) && items[0].genres.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {items[0].genres.slice(0, 4).map((g) => (
                        <span
                          key={g}
                          className="rounded-full border border-white/10 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-200 backdrop-blur"
                        >
                          {g}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handlePrimaryAction(items[0])}
                      className="cinema-glow-btn inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white transition hover:scale-[1.02] hover:bg-indigo-500"
                    >
                      {isSpecificSource ? (
                        <>
                          <BookOpen className="h-4 w-4" />
                          Ouvrir sur {selectedSource}
                        </>
                      ) : (
                        <>
                          <Search className="h-4 w-4" />
                          Comparer les 5 sources VF
                        </>
                      )}
                    </button>

                    {isSpecificSource && (
                      <button
                        type="button"
                        onClick={() => onCompareTitle(items[0].title)}
                        className="inline-flex items-center gap-1.5 rounded-2xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/20"
                      >
                        <Search className="h-3.5 w-3.5" />
                        Comparer les 5 sources
                      </button>
                    )}
                  </div>
                </div>

                {spotlightCover && (
                  <button
                    type="button"
                    onClick={() => handlePrimaryAction(items[0])}
                    className="hidden h-48 w-32 shrink-0 overflow-hidden rounded-2xl border border-white/20 shadow-2xl transition duration-300 hover:-translate-y-1 sm:block"
                  >
                    <img
                      src={spotlightCover}
                      alt={`Couverture de ${items[0].title}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                )}
              </div>
            </section>
          )}

          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
            {items.map((item, idx) => {
              const origin = getOriginLabel(item.countryOfOrigin);
              const statusBadge = getStatusBadge(item.status);
              const coverSrc = resolveImgSrc(item.cover, item, isSpecificSource, sourceDomains);
              const isTracked =
                (item.url && trackedUrls.has(item.url)) ||
                trackedTitles.has(normalizeTitle(item.title)) ||
                (item.romajiTitle && trackedTitles.has(normalizeTitle(item.romajiTitle)));

              return (
                <article
                  key={item.id}
                  className="cinema-card group flex flex-col overflow-hidden rounded-2xl hover:-translate-y-1"
                >
                  {/* Couverture cliquable */}
                  <button
                    type="button"
                    onClick={() => handlePrimaryAction(item)}
                    className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-800 text-left focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    title={
                      isSpecificSource
                        ? `Ouvrir ${item.title} sur ${selectedSource}`
                        : `Comparer les sources pour ${item.title}`
                    }
                  >
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={`Couverture de ${item.title}`}
                        loading={idx < 4 ? 'eager' : 'lazy'}
                        decoding="async"
                        className="img-fade-in h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <BookOpen className="h-8 w-8" />
                      </div>
                    )}

                    {/* Dégradé bas discret */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

                    {/* Origine ou badge chapitre/tome (haut gauche) */}
                    {origin ? (
                      <span className="absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-200 backdrop-blur-xs">
                        {origin}
                      </span>
                    ) : item.badgeLabel ? (
                      <span className="absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 backdrop-blur-xs">
                        {item.badgeLabel}
                      </span>
                    ) : null}

                    {/* Note (haut droite) */}
                    {item.averageScore != null && (
                      <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-md bg-black/75 px-1.5 py-0.5 text-[11px] font-bold text-amber-300 backdrop-blur-xs">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                        {item.averageScore}%
                      </span>
                    )}

                    {/* Badge Suivi (bas gauche) */}
                    {isTracked && (
                      <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">
                        <Check className="h-3 w-3" />
                        Suivi
                      </span>
                    )}
                  </button>

                  {/* Infos + boutons d'action */}
                  <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => handlePrimaryAction(item)}
                        className="line-clamp-2 text-left text-xs font-bold leading-snug text-zinc-100 transition hover:text-indigo-300 sm:text-sm"
                        title={item.title}
                      >
                        {item.title}
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                        {statusBadge && (
                          <span
                            className={`rounded-md border px-1.5 py-0.2 font-medium ${statusBadge.cls}`}
                          >
                            {statusBadge.label}
                          </span>
                        )}
                        {item.year && <span>{item.year}</span>}
                        {item.chapters && <span>· {item.chapters} ch.</span>}
                        {!statusBadge && !item.year && !item.chapters && isSpecificSource && (
                          <span className="text-indigo-300/90">{selectedSource}</span>
                        )}
                      </div>

                      {Array.isArray(item.recommendedBecause) &&
                        item.recommendedBecause.length > 0 && (
                          <p className="truncate text-[10px] font-medium text-indigo-300">
                            Similaire à {item.recommendedBecause[0]}
                          </p>
                        )}

                      {Array.isArray(item.genres) && item.genres.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {item.genres.slice(0, 2).map((g) => (
                            <span
                              key={g}
                              className="rounded bg-zinc-800/90 px-1.5 py-0.5 text-[10px] text-zinc-400"
                            >
                              {g}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {isSpecificSource ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handlePrimaryAction(item)}
                          className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600/90 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                        >
                          <BookOpen className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Ouvrir</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCompareTitle(item.title)}
                          title="Comparer les 5 sources pour ce titre"
                          aria-label={`Comparer les 5 sources pour ${item.title}`}
                          className="inline-flex shrink-0 items-center justify-center rounded-xl border border-zinc-700/80 bg-zinc-900 px-2 py-1.5 text-zinc-300 transition hover:border-indigo-500/60 hover:text-white"
                        >
                          <Search className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onCompareTitle(item.title)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600/90 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                      >
                        <Search className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Comparer les sources</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination */}
          {hasNextPage && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-indigo-500 hover:text-white disabled:opacity-50"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Chargement...
                  </>
                ) : (
                  'Charger plus'
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
