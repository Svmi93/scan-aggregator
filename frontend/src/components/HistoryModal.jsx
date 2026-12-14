import { useEffect, useState } from 'react';
import { History, Play, Trash2, X, Loader2, BookOpen, Clock } from 'lucide-react';
import { api } from '../api/client.js';

const SOURCE_REFERERS = {
  Aniverse: 'https://aniverse.fr/',
  'Anime-Sama': 'https://anime-sama.tv/',
  MangasKaï: 'https://mangaskai.com/',
  SushiScan: 'https://sushiscan.net/',
  'MangaDex (VF)': 'https://mangadex.org/',
};

function formatTimeAgo(isoString) {
  if (!isoString) return '';
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';

  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return 'À l’instant';
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `Il y a ${diffH} h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD === 1) return 'Hier';
  if (diffD < 7) return `Il y a ${diffD} j`;
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
}

export default function HistoryModal({
  open,
  sourceDomains = {},
  onClose,
  onOpenEntry,
}) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setConfirmClear(false);

    api
      .getHistory(30)
      .then((data) => {
        if (!cancelled) setItems(Array.isArray(data?.items) ? data.items : []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  async function handleClearAll() {
    await api.clearHistory().catch(() => {});
    setItems([]);
    setConfirmClear(false);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
              <History className="h-4 w-4" />
            </span>
            <div>
              <h2 id="history-modal-title" className="text-sm font-bold text-zinc-100">
                Historique de lecture
              </h2>
              <p className="text-xs text-zinc-400">
                Tes 30 derniers chapitres ouverts (synchronisé PC ↔ Mobile).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Liste */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
              Chargement de l’historique...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 py-12 text-center">
              <Clock className="mx-auto h-7 w-7 text-zinc-600" />
              <p className="mt-2 text-xs font-medium text-zinc-300">
                Aucun chapitre dans l’historique pour l’instant.
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Chaque chapitre ouvert dans le lecteur apparaîtra automatiquement ici.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((entry) => {
                const referer =
                  sourceDomains[entry.preferred_source] ||
                  SOURCE_REFERERS[entry.preferred_source] ||
                  '';
                const coverSrc = entry.cover_url
                  ? api.getProxyUrl(entry.cover_url, referer)
                  : null;

                return (
                  <div
                    key={entry.id}
                    className="flex items-center gap-3 rounded-xl border border-zinc-800/80 bg-zinc-900/55 p-2.5 transition hover:border-zinc-700"
                  >
                    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-zinc-600">
                          <BookOpen className="h-4 w-4" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-zinc-100">
                        {entry.manga_title}
                      </p>
                      <p className="truncate text-[11px] font-medium text-indigo-300">
                        {entry.chapter_title || `Chapitre ${entry.chapter_number}`}
                      </p>
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] text-zinc-500">
                        <span>{entry.preferred_source}</span>
                        <span>·</span>
                        <span>{formatTimeAgo(entry.read_at)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenEntry(entry);
                        onClose();
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Lire
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-3 sm:px-5">
          {items.length > 0 ? (
            confirmClear ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-red-300">Tout effacer ?</span>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="rounded-lg bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-500"
                >
                  Oui
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-300 hover:text-white"
                >
                  Non
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-zinc-400 transition hover:bg-red-950/40 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Vider l’historique
              </button>
            )
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-zinc-800 px-4 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-700"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
