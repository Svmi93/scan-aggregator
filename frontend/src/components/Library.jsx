import { useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import { api } from '../api/client.js';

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

export default function Library({
  items,
  sourceDomains,
  loading,
  refreshing,
  refreshSummary,
  autoRefreshEnabled,
  onToggleAutoRefresh,
  onRefresh,
  onImportLibrary,
  onOpenDetail,
  onOpenReader,
  onStatusChange,
  onSetManualChapter,
  onDelete,
  onGoToSearch,
}) {
  const [filter, setFilter] = useState('ALL');
  const [pubFilter, setPubFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('recent'); // recent | unread | alpha | progress
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editingValue, setEditingValue] = useState('');
  const [backupNotice, setBackupNotice] = useState(null);
  const [importing, setImporting] = useState(false);

  const fileInputRef = useRef(null);

  const counts = useMemo(
    () => ({
      ALL: items.length,
      READING: items.filter((i) => i.status === 'READING').length,
      PLAN_TO_READ: items.filter((i) => i.status === 'PLAN_TO_READ').length,
      COMPLETED: items.filter((i) => i.status === 'COMPLETED').length,
    }),
    [items]
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = items.filter((item) => {
      if (filter !== 'ALL' && item.status !== filter) return false;
      if (pubFilter !== 'ALL' && item.publication_status !== pubFilter) return false;
      if (q) {
        const matchTitle = item.title.toLowerCase().includes(q);
        const matchSource = item.preferred_source.toLowerCase().includes(q);
        if (!matchTitle && !matchSource) return false;
      }
      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'latest_release') {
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
        const pa = Number(a.latest_available_chapter) > 0
          ? Number(a.last_read_chapter) / Number(a.latest_available_chapter)
          : 0;
        const pb = Number(b.latest_available_chapter) > 0
          ? Number(b.last_read_chapter) / Number(b.latest_available_chapter)
          : 0;
        if (pb !== pa) return pb - pa;
      }
      // Défaut / tie-breaker : dernière lecture la plus récente
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

    return sorted;
  }, [items, filter, pubFilter, searchQuery, sortBy]);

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

  return (
    <div className="space-y-5">
      {/* En-tête + actions (Refresh, Auto-refresh, Export/Import) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-zinc-100">Ma Bibliothèque</h2>
          <p className="mt-0.5 text-sm text-zinc-400">
            Suivi automatique par chapitre, tome et position exacte de lecture.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-2 text-xs text-zinc-300 hover:border-zinc-700">
            <input
              type="checkbox"
              checked={Boolean(autoRefreshEnabled)}
              onChange={(e) => onToggleAutoRefresh?.(e.target.checked)}
              className="h-3.5 w-3.5 accent-indigo-500"
            />
            <span>Vérif. auto / jour</span>
          </label>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || counts.READING === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-indigo-500/60 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-indigo-400' : ''}`} />
            {refreshing ? 'Vérification...' : 'Vérifier les sorties'}
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            disabled={items.length === 0}
            title="Exporter ma bibliothèque en JSON"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            title="Importer une sauvegarde JSON"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-40"
          >
            <Upload className="h-3.5 w-3.5" />
            {importing ? 'Import...' : 'Importer'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>

      {/* Notices (Refresh / Backup) */}
      {refreshSummary && (
        <div className="flex items-center justify-between rounded-xl border border-indigo-500/30 bg-indigo-950/30 px-4 py-2.5 text-sm text-indigo-200">
          <span>
            {refreshSummary.updatedCount > 0
              ? `${refreshSummary.updatedCount} série(s) mise(s) à jour avec de nouveaux chapitres !`
              : `Vérification terminée (${refreshSummary.checked} série(s) en cours) : tout est à jour.`}
          </span>
          {refreshSummary.errors?.length > 0 && (
            <span className="text-xs text-amber-300">
              {refreshSummary.errors.length} avertissement(s)
            </span>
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

      {/* Onglets de statut lecture + barre de recherche locale / tri / statut VO */}
      <div className="flex flex-col gap-3 border-b border-zinc-800/80 pb-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {[
            { key: 'ALL', label: 'Toutes' },
            { key: 'READING', label: 'En cours' },
            { key: 'PLAN_TO_READ', label: 'À lire' },
            { key: 'COMPLETED', label: 'Terminées' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                filter === tab.key
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-zinc-900/70 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100'
              }`}
            >
              {tab.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                  filter === tab.key ? 'bg-indigo-500/60 text-white' : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {counts[tab.key]}
              </span>
            </button>
          ))}
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[170px] flex-1 sm:flex-initial">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filtrer par titre..."
                aria-label="Filtrer ma bibliothèque par titre"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <select
              aria-label="Filtrer par statut officiel"
              value={pubFilter}
              onChange={(e) => setPubFilter(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">Statut VO : Tous</option>
              <option value="FINISHED">Terminées (VO)</option>
              <option value="RELEASING">En cours (VO)</option>
              <option value="HIATUS">En pause (VO)</option>
            </select>

            <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-400">
              <ArrowUpDown className="h-3.5 w-3.5 shrink-0" />
              <select
                aria-label="Trier la bibliothèque"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="bg-transparent text-xs text-zinc-200 focus:outline-none"
              >
                <option value="recent" className="bg-zinc-900">
                  Dernière lecture
                </option>
                <option value="latest_release" className="bg-zinc-900">
                  Dernières sorties
                </option>
                <option value="unread" className="bg-zinc-900">
                  Plus de ch. non lus
                </option>
                <option value="alpha" className="bg-zinc-900">
                  Titre (A → Z)
                </option>
                <option value="progress" className="bg-zinc-900">
                  Progression (%)
                </option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Liste des séries */}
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
              ? 'Recherchez un manga ou webtoon pour comparer les sources (Aniverse, Anime-Sama, MangasKaï, SushiScan) et commencer votre lecture sans publicité.'
              : 'Modifiez votre recherche ou vos filtres pour afficher vos autres séries.'}
          </p>
          {items.length === 0 ? (
            <button
              type="button"
              onClick={onGoToSearch}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
            >
              <Search className="h-4 w-4" />
              Rechercher un scan
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setFilter('ALL');
                setPubFilter('ALL');
                setSearchQuery('');
              }}
              className="mt-4 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              Réinitialiser les filtres
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((item) => {
            const lastRead = Number(item.last_read_chapter) || 0;
            const latest = Number(item.latest_available_chapter) || 0;
            const unreadCount = Math.max(0, Math.floor(latest - lastRead));
            const progressPct =
              latest > 0 ? Math.min(100, Math.round((lastRead / latest) * 100)) : 0;
            const isMidChapter =
              lastRead > 0 &&
              item.last_scroll_percent < 95 &&
              (Number(item.last_read_page) > 1 || item.last_scroll_percent > 2);
            const isChapterFinished = lastRead > 0 && item.last_scroll_percent >= 95;
            const coverSrc = getCoverSrc(item, sourceDomains);
            const releaseInfo = formatReleaseAge(item.latest_chapter_date);
            const isEditing = editingId === item.id;
            const isExternal = String(item.preferred_source).toLowerCase() === 'japscan';

            let actionLabel = 'Commencer';
            let resumeMode = 'resume';
            if (lastRead > 0) {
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

            return (
              <article
                key={item.id}
                className="group flex flex-col justify-between gap-3 overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-3.5 transition hover:border-zinc-700 hover:bg-zinc-900"
              >
                {/* Partie haute : Couverture + Infos */}
                <div className="flex min-w-0 gap-3.5">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item)}
                    className="relative h-32 w-24 shrink-0 overflow-hidden rounded-lg bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    title={`Voir les chapitres de ${item.title}`}
                  >
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={`Couverture de ${item.title}`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <BookOpen className="h-7 w-7" />
                      </div>
                    )}

                    {unreadCount > 0 && (
                      <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-emerald-500/95 px-1.5 py-0.5 text-[11px] font-bold text-zinc-950 shadow">
                        <Sparkles className="h-3 w-3" />+{unreadCount}
                      </span>
                    )}
                  </button>

                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenDetail(item)}
                        className="line-clamp-2 text-left text-sm font-semibold leading-snug text-zinc-100 transition hover:text-indigo-300"
                        title={`Voir les chapitres de ${item.title}`}
                      >
                        {item.title}
                      </button>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-medium text-indigo-300">
                          {item.preferred_source}
                        </span>
                        {item.publication_status && PUB_STATUS_PILLS[item.publication_status] && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                              PUB_STATUS_PILLS[item.publication_status].className
                            }`}
                          >
                            {PUB_STATUS_PILLS[item.publication_status].label}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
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
                    <div className="mt-2 space-y-1">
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
                            className="w-16 rounded border border-indigo-500 bg-zinc-950 px-1.5 py-0.5 text-xs text-zinc-100 focus:outline-none"
                          />
                          <button
                            type="submit"
                            title="Valider le chapitre"
                            className="rounded bg-indigo-600 p-1 text-white hover:bg-indigo-500"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            title="Annuler"
                            className="rounded bg-zinc-800 p-1 text-zinc-400 hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-1 text-xs">
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate font-medium text-zinc-300">
                              {lastRead > 0 ? `Ch. ${lastRead}` : 'Pas commencé'}
                              {latest > 0 ? ` / ${latest}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => startEditingChapter(item)}
                              title="Modifier manuellement le chapitre lu"
                              aria-label={`Modifier le chapitre lu pour ${item.title}`}
                              className="shrink-0 rounded p-0.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-indigo-300"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>

                          {isMidChapter ? (
                            <span className="shrink-0 text-indigo-400">
                              {item.last_read_page > 1 ? `P.${item.last_read_page} · ` : ''}
                              {Math.round(item.last_scroll_percent)}%
                            </span>
                          ) : latest > 0 && lastRead >= latest ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" />
                              À jour
                            </span>
                          ) : (
                            <span className="shrink-0 text-zinc-500">{progressPct}%</span>
                          )}
                        </div>
                      )}

                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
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

                {/* Partie basse : 2 lignes bien cadrées */}
                <div className="flex flex-col gap-2 border-t border-zinc-800/70 pt-2.5">
                  <div className="flex items-center gap-2">
                    {isExternal ? (
                      <a
                        href={item.last_read_chapter_url || item.manga_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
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
                        className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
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
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-800/80 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-white"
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
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-300 focus:border-indigo-500 focus:outline-none"
                    >
                      {Object.entries(STATUS_LABELS).map(([val, label]) => (
                        <option key={val} value={val}>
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
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500"
                      >
                        Confirmer
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        title="Retirer de la bibliothèque"
                        aria-label={`Retirer ${item.title}`}
                        className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-red-400"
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
