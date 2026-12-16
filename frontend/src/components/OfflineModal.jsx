import { useCallback, useEffect, useState } from 'react';
import { WifiOff, Play, Trash2, X, Loader2, HardDrive } from 'lucide-react';
import {
  listAllOfflineGroups,
  deleteOfflineChapter,
  deleteOfflineByManga,
  formatBytes,
} from '../utils/offlineCache.js';

export default function OfflineModal({
  open,
  onClose,
  onOpenOfflineChapter,
  onChanged,
}) {
  const [data, setData] = useState({ groups: [], totalChapters: 0, totalBytes: 0 });
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listAllOfflineGroups();
      setData(res);
      onChanged?.(res.totalChapters);
    } finally {
      setLoading(false);
    }
  }, [onChanged]);

  useEffect(() => {
    if (!open) return;
    reload();
  }, [open, reload]);

  if (!open) return null;

  async function handleDeleteOne(chapterUrl) {
    await deleteOfflineChapter(chapterUrl);
    await reload();
  }

  async function handleDeleteManga(mangaUrl) {
    await deleteOfflineByManga(mangaUrl);
    await reload();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="flex max-h-[86vh] w-full max-w-lg flex-col rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600/20 text-emerald-400">
              <WifiOff className="h-4 w-4" />
            </span>
            <div>
              <h2 id="offline-modal-title" className="text-sm font-bold text-zinc-100">
                Chapitres hors-ligne ({data.totalChapters})
              </h2>
              <p className="text-xs text-zinc-400">
                Stockés sur cet appareil · {formatBytes(data.totalBytes)} · Lisibles sans internet
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Liste */}
        <div className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              Lecture du stockage local...
            </div>
          ) : data.groups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 px-5 py-12 text-center">
              <HardDrive className="mx-auto h-8 w-8 text-zinc-600" />
              <p className="mt-2 text-xs font-semibold text-zinc-300">
                Aucun chapitre téléchargé sur cet appareil.
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Ouvre la fiche d’une œuvre et clique sur l’icône de téléchargement ou sur
                « Télécharger 5 prochains » avant de partir sans connexion.
              </p>
            </div>
          ) : (
            data.groups.map((group) => (
              <div
                key={group.mangaUrl}
                className="overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-900/50"
              >
                <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/80 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-zinc-100">{group.mangaTitle}</p>
                    <p className="text-[11px] text-zinc-400">
                      {group.source} · {group.chapters.length} chap. · {formatBytes(group.totalBytes)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteManga(group.mangaUrl)}
                    title="Supprimer tous les chapitres hors-ligne de cette œuvre"
                    className="shrink-0 rounded-lg p-1.5 text-zinc-400 transition hover:bg-red-950/50 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="divide-y divide-zinc-800/60">
                  {group.chapters.map((ch) => (
                    <div
                      key={ch.url}
                      className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs hover:bg-zinc-800/40"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-zinc-200">{ch.title}</p>
                        <p className="text-[10px] text-zinc-500">
                          {ch.pageCount} planches · {formatBytes(ch.sizeBytes)}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onOpenOfflineChapter(group, ch);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-500"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          Lire
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOne(ch.url)}
                          aria-label={`Supprimer ${ch.title}`}
                          className="rounded-lg p-1 text-zinc-500 transition hover:bg-red-950/40 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-zinc-800 px-4 py-3 sm:px-5">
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
