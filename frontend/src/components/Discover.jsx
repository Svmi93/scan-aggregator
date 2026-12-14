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
} from 'lucide-react';
import { api } from '../api/client.js';

const CATEGORIES = [
  { key: 'for_you', label: 'Pour toi', icon: Heart },
  { key: 'trending', label: 'Tendances', icon: Flame },
  { key: 'popular_manga', label: 'Mangas', icon: BookOpen },
  { key: 'popular_manhwa', label: 'Manhwas', icon: Sparkles },
  { key: 'top', label: 'Mieux notés', icon: Trophy },
  { key: 'finished', label: 'Terminés', icon: CheckCircle2 },
];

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

export default function Discover({ libraryItems = [], onCompareTitle }) {
  const [category, setCategory] = useState('trending');
  const [genre, setGenre] = useState('');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);

  const trackedTitles = useMemo(() => {
    const set = new Set();
    for (const item of libraryItems) {
      const norm = normalizeTitle(item.title);
      if (norm) set.add(norm);
    }
    return set;
  }, [libraryItems]);

  // Graines pour "Pour toi" : favoris + mieux notés (4-5★) en priorité, sinon séries en cours
  const seedTitles = useMemo(() => {
    const ranked = [...libraryItems].sort((a, b) => {
      const scoreA = (a.is_favorite ? 100 : 0) + (Number(a.rating) || 0) * 15 + (a.status === 'READING' ? 5 : 0);
      const scoreB = (b.is_favorite ? 100 : 0) + (Number(b.rating) || 0) * 15 + (b.status === 'READING' ? 5 : 0);
      return scoreB - scoreA;
    });
    return ranked.slice(0, 4).map((i) => i.title);
  }, [libraryItems]);

  const fetchPage = useCallback(async ({ cat, g, targetPage, append = false }) => {
    const reqId = ++requestIdRef.current;
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      setError(null);
    }

    try {
      if (cat === 'for_you') {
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
        // Exclut automatiquement ce qui est déjà dans la bibliothèque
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

      const data = await api.getDiscover({ category: cat, genre: g, page: targetPage });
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
      setError(err.message || 'Impossible de charger le catalogue AniList.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [seedTitles, trackedTitles]);

  useEffect(() => {
    fetchPage({ cat: category, g: genre, targetPage: 1, append: false });
  }, [category, genre, fetchPage]);

  function handleLoadMore() {
    if (loadingMore || !hasNextPage) return;
    fetchPage({ cat: category, g: genre, targetPage: page + 1, append: true });
  }

  return (
    <div className="space-y-5">
      {/* En-tête */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-zinc-100">
            Découvrir & Tendances
          </h2>
          <p className="mt-0.5 text-sm text-zinc-400">
            Parcours le catalogue AniList et clique sur une œuvre pour comparer instantanément tes 5 sources VF.
          </p>
        </div>

        <button
          type="button"
          onClick={() => fetchPage({ cat: category, g: genre, targetPage: 1, append: false })}
          disabled={loading}
          className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {/* Catégories */}
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const active = category === cat.key;
          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => setCategory(cat.key)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'border border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Bandeau explicatif "Pour toi" OU Filtres par genre */}
      {category === 'for_you' ? (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/25 px-3.5 py-2.5 text-xs text-indigo-200">
          {seedTitles.length > 0 ? (
            <>
              Recommandations générées à partir de tes séries favorites / mieux notées :{' '}
              <strong>{seedTitles.join(' · ')}</strong> (œuvres déjà suivies masquées).
            </>
          ) : (
            <>
              Ajoute quelques séries en favoris ⭐ ou note-les pour débloquer tes recommandations personnalisées !
            </>
          )}
        </div>
      ) : (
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
      )}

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
            onClick={() => fetchPage({ cat: category, g: genre, targetPage: 1, append: false })}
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
            Essaie une autre catégorie ou réinitialise le genre sur « Tous ».
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
            {items.map((item, idx) => {
              const origin = getOriginLabel(item.countryOfOrigin);
              const statusBadge = getStatusBadge(item.status);
              const isTracked =
                trackedTitles.has(normalizeTitle(item.title)) ||
                (item.romajiTitle && trackedTitles.has(normalizeTitle(item.romajiTitle)));

              return (
                <article
                  key={item.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 transition hover:border-indigo-500/50"
                >
                  {/* Couverture cliquable */}
                  <button
                    type="button"
                    onClick={() => onCompareTitle(item.title)}
                    className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-800 text-left focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    title={`Comparer les sources pour ${item.title}`}
                  >
                    {item.cover ? (
                      <img
                        src={item.cover}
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

                    {/* Origine (haut gauche) */}
                    {origin && (
                      <span className="absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-200 backdrop-blur-xs">
                        {origin}
                      </span>
                    )}

                    {/* Note AniList (haut droite) */}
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

                  {/* Infos + bouton Comparer */}
                  <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => onCompareTitle(item.title)}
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
                      </div>

                      {Array.isArray(item.recommendedBecause) && item.recommendedBecause.length > 0 && (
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

                    <button
                      type="button"
                      onClick={() => onCompareTitle(item.title)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600/90 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                    >
                      <Search className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Comparer les sources</span>
                    </button>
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
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-indigo-500 hover:text-white disabled:opacity-50"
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
