import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  Sparkles,
  BookOpen,
  Plus,
  Check,
  Loader2,
  AlertCircle,
  Zap,
  X,
  ListOrdered,
  ExternalLink,
} from 'lucide-react';
import { api } from '../api/client.js';

export default function SearchBar({
  libraryItems,
  sourceDomains = {},
  lastSearch,
  externalSearch = null,
  onSearchComplete,
  onAddToLibrary,
  onOpenDetailFromSearch,
  onReadFromSearch,
}) {
  const [query, setQuery] = useState(lastSearch?.query || '');
  const [mediaFilter, setMediaFilter] = useState(lastSearch?.media || 'all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [addingUrl, setAddingUrl] = useState(null);
  const lastExternalNonceRef = useRef(null);

  const trackedByUrl = new Map(libraryItems.map((item) => [item.manga_url, item]));

  const runSearch = useCallback(
    async (rawQuery, targetMedia = mediaFilter) => {
      const trimmed = String(rawQuery || '').trim();
      if (trimmed.length < 2) {
        setError('Saisissez au moins 2 caractères pour lancer la comparaison.');
        return;
      }

      setError(null);
      setLoading(true);
      try {
        const data = await api.search(trimmed, { media: targetMedia });
        onSearchComplete(data);
      } catch (err) {
        setError(err.message || 'Impossible d’effectuer la recherche.');
      } finally {
        setLoading(false);
      }
    },
    [mediaFilter, onSearchComplete]
  );

  useEffect(() => {
    if (!externalSearch?.query || !externalSearch?.nonce) return;
    if (lastExternalNonceRef.current === externalSearch.nonce) return;
    lastExternalNonceRef.current = externalSearch.nonce;
    setQuery(externalSearch.query);
    runSearch(externalSearch.query, mediaFilter);
  }, [externalSearch, mediaFilter, runSearch]);

  async function handleSubmit(e) {
    e.preventDefault();
    runSearch(query, mediaFilter);
  }

  function handleSelectMedia(nextMedia) {
    setMediaFilter(nextMedia);
    if (query.trim().length >= 2) {
      runSearch(query, nextMedia);
    }
  }

  async function handleAdd(sourceItem) {
    setAddingUrl(sourceItem.url);
    try {
      await onAddToLibrary(sourceItem);
    } finally {
      setAddingUrl(null);
    }
  }

  const results = lastSearch?.results || [];
  const sourceStatus = lastSearch?.sourceStatus || [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-zinc-100">
          Recherche & Comparateur de sources
        </h2>
        <p className="mt-0.5 text-sm text-zinc-400">
          Interroge Aniverse, Anime-Sama, MangasKaï, SushiScan, MangaDex (VF) et Comics Tracker en parallèle.
        </p>
      </div>

      {/* Filtre média rapide : Tout / Mangas & Webtoons / Comics */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { key: 'all', label: 'Tout (Mangas + Comics)' },
          { key: 'manga', label: 'Mangas & Webtoons' },
          { key: 'comics', label: 'Comics (VF)' },
        ].map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => handleSelectMedia(opt.key)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              mediaFilter === opt.key
                ? opt.key === 'comics'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'bg-indigo-600 text-white shadow-sm'
                : 'border border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Barre de recherche */}
      <form onSubmit={handleSubmit} role="search" className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              mediaFilter === 'comics'
                ? 'Ex : Absolute Batman, Invincible, Spider-Man, Green Lantern...'
                : 'Ex : Solo Leveling, One Piece, Absolute Batman, Invincible...'
            }
            aria-label="Rechercher un manga, webtoon ou comic"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 py-2.5 pl-10 pr-10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Effacer la recherche"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:text-zinc-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Comparaison...
            </>
          ) : (
            <>
              <Search className="h-4 w-4" />
              Comparer
            </>
          )}
        </button>
      </form>

      {/* Erreur */}
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Statut des sources interrogées */}
      {sourceStatus.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-500">Sources :</span>
          {sourceStatus.map((st) => (
            <span
              key={st.source}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
                st.ok
                  ? 'border-zinc-800 bg-zinc-900 text-zinc-300'
                  : 'border-amber-500/30 bg-amber-950/30 text-amber-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${st.ok ? 'bg-emerald-400' : 'bg-amber-400'}`}
              />
              {st.source}
              {st.ok ? (
                <span className="text-zinc-500">
                  ({st.count} · {st.durationMs} ms)
                </span>
              ) : (
                <span className="text-amber-400" title={st.error || 'Indisponible'}>
                  {st.error || 'indisponible'}
                </span>
              )}
            </span>
          ))}
          {lastSearch?.cached && (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-950/60 px-2.5 py-1 text-indigo-300">
              <Zap className="h-3 w-3" />
              Cache rapide
            </span>
          )}

          <a
            href={`${sourceDomains.Japscan || 'https://www.japscan.foo'}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/60 hover:text-white sm:ml-auto"
            title="Ouvrir Japscan (synchronisé automatiquement via Tampermonkey)"
          >
            Catalogue Japscan
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {/* Résultats comparatifs */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-32 animate-pulse rounded-xl border border-zinc-800/80 bg-zinc-900/50"
            />
          ))}
        </div>
      ) : lastSearch && results.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-12 text-center">
          <p className="text-sm font-medium text-zinc-300">
            Aucun résultat trouvé pour « {lastSearch.query} ».
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Essayez un titre plus court ou le titre anglais/romaji de l’œuvre.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {results.map((group) => {
            const rec = group.recommendedSource;
            const coverSrc = group.cover
              ? api.getProxyUrl(group.cover, rec?.referer || rec?.url)
              : null;

            return (
              <article
                key={`${group.title}-${rec?.url}`}
                className="flex flex-col gap-4 rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-4 transition hover:border-zinc-700 sm:flex-row"
              >
                {/* Couverture (clic = fiche chapitres de la source recommandée) */}
                <button
                  type="button"
                  onClick={() => rec && onOpenDetailFromSearch(rec)}
                  className="h-40 w-28 shrink-0 self-center overflow-hidden rounded-xl bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 sm:self-start"
                  title={`Voir les chapitres de ${group.title}`}
                >
                  {coverSrc ? (
                    <img
                      src={coverSrc}
                      alt={`Couverture de ${group.title}`}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition duration-300 hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <BookOpen className="h-8 w-8" />
                    </div>
                  )}
                </button>

                {/* Titre + comparatif des sources */}
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => rec && onOpenDetailFromSearch(rec)}
                      className="text-left text-base font-bold text-zinc-100 transition hover:text-indigo-300"
                    >
                      {group.title}
                    </button>
                    {group.sources.length > 1 && (
                      <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
                        {group.sources.length} sources comparées
                      </span>
                    )}
                  </div>

                  {/* Liste des sources triées par nombre de chapitres */}
                  <div className="space-y-2">
                    {group.sources.map((src) => {
                      const tracked = trackedByUrl.get(src.url);
                      const isAdding = addingUrl === src.url;
                      const chLabel =
                        src.coverageLabel ||
                        (src.unitKind === 'mixed' && src.latestTomeNumber > 0 && src.latestChapterNumber > 0
                          ? `${src.latestTomeNumber} tomes + Ch. ${src.latestChapterNumber}`
                          : src.unitKind === 'tome' && src.latestTomeNumber > 0
                            ? `${src.latestTomeNumber} tome${src.latestTomeNumber > 1 ? 's' : ''}`
                            : src.latestChapterNumber > 0
                              ? `Ch. ${src.latestChapterNumber}`
                              : 'Chapitres à vérifier');

                      return (
                        <div
                          key={`${src.sourceName}-${src.url}`}
                          className={`flex flex-col justify-between gap-2 rounded-xl border px-3 py-2.5 sm:flex-row sm:items-center ${
                            src.isRecommended
                              ? 'border-indigo-500/40 bg-indigo-950/25'
                              : 'border-zinc-800 bg-zinc-950/50'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-semibold text-zinc-100">{src.sourceName}</span>
                            {src.variantLabel && (
                              <span className="rounded-md border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300">
                                {src.variantLabel}
                              </span>
                            )}
                            <span className="text-zinc-500">·</span>
                            <span
                              className={
                                src.isRecommended
                                  ? 'font-semibold text-emerald-400'
                                  : 'text-zinc-300'
                              }
                            >
                              {chLabel}
                            </span>

                            {src.isRecommended && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                                <Sparkles className="h-3 w-3" />
                                Recommandé
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenDetailFromSearch(src)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-indigo-500 hover:text-white"
                            >
                              <ListOrdered className="h-3.5 w-3.5" />
                              Chapitres
                            </button>

                            <button
                              type="button"
                              onClick={() => onReadFromSearch(src)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                            >
                              <BookOpen className="h-3.5 w-3.5" />
                              Lire
                            </button>

                            {tracked ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-950/40 px-2.5 py-1.5 text-xs font-medium text-emerald-300">
                                <Check className="h-3.5 w-3.5" />
                                Suivi
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={isAdding}
                                onClick={() => handleAdd(src)}
                                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-indigo-500 hover:text-white disabled:opacity-50"
                              >
                                {isAdding ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" />
                                )}
                                Bibliothèque
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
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
