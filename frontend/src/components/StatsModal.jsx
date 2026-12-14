import { useEffect, useMemo, useState } from 'react';
import { Award, BarChart3, BookOpen, Clock, Flame, Star, Tag, Trophy, X } from 'lucide-react';
import { api } from '../api/client.js';

const READER_RANKS = [
  { min: 0, title: 'Chasseur Rang E', color: 'text-zinc-300' },
  { min: 50, title: 'Chasseur Rang D', color: 'text-sky-400' },
  { min: 150, title: 'Chasseur Rang C', color: 'text-emerald-400' },
  { min: 400, title: 'Chasseur Rang B', color: 'text-indigo-400' },
  { min: 1000, title: 'Chasseur Rang A', color: 'text-violet-400' },
  { min: 2500, title: 'Chasseur Rang S', color: 'text-amber-400' },
  { min: 5000, title: 'Monarque des Scans', color: 'text-rose-400' },
];

function getReaderRank(chaptersRead) {
  let currentIdx = 0;
  for (let i = 0; i < READER_RANKS.length; i++) {
    if (chaptersRead >= READER_RANKS[i].min) currentIdx = i;
  }
  const current = READER_RANKS[currentIdx];
  const next = READER_RANKS[currentIdx + 1] || null;
  const pct = next
    ? Math.min(100, Math.round(((chaptersRead - current.min) / (next.min - current.min)) * 100))
    : 100;
  return { current, next, pct };
}

function buildEmptyDaily(days = 84) {
  const today = new Date();
  const out = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - offset));
    out.push({ day: d.toISOString().slice(0, 10), count: 0 });
  }
  return out;
}

function formatCatchupDuration(unreadChapters) {
  const mins = Math.max(0, Math.round(unreadChapters * 3));
  if (mins === 0) return 'À jour !';
  if (mins < 60) return `~${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `~${h} h ${rem} min` : `~${h} h`;
}

function getHeatColor(count) {
  if (!count || count <= 0) return 'bg-zinc-800/80';
  if (count === 1) return 'bg-emerald-500/35';
  if (count <= 3) return 'bg-emerald-500/60';
  if (count <= 6) return 'bg-emerald-500/85';
  return 'bg-emerald-400';
}

export default function StatsModal({ open, items = [], onClose, onOpenManga }) {
  const [activity, setActivity] = useState(() => ({
    days: 84,
    currentStreak: 0,
    longestStreak: 0,
    activeDays: 0,
    daily: buildEmptyDaily(84),
  }));

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api
      .getActivity(84)
      .then((data) => {
        if (!cancelled && Array.isArray(data?.daily)) setActivity(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  const analytics = useMemo(() => {
    const total = items.length;
    let reading = 0;
    let completed = 0;
    let plan = 0;
    let favorites = 0;
    let chaptersRead = 0;
    let totalUnreadChapters = 0;
    let ratedCount = 0;
    let ratingSum = 0;

    const sourcesMap = new Map();
    const tagsMap = new Map();

    for (const item of items) {
      if (item.status === 'READING') reading++;
      else if (item.status === 'COMPLETED') completed++;
      else plan++;

      if (item.is_favorite) favorites++;
      const lastRead = Math.floor(Number(item.last_read_chapter) || 0);
      const latest = Math.floor(Number(item.latest_available_chapter) || 0);
      chaptersRead += lastRead;
      if (item.status !== 'COMPLETED' && latest > lastRead) {
        totalUnreadChapters += latest - lastRead;
      }

      const r = Number(item.rating) || 0;
      if (r > 0) {
        ratedCount++;
        ratingSum += r;
      }

      const src = item.preferred_source || 'Autre';
      sourcesMap.set(src, (sourcesMap.get(src) || 0) + 1);

      if (Array.isArray(item.tags)) {
        for (const t of item.tags) {
          const clean = String(t).trim();
          if (!clean) continue;
          tagsMap.set(clean, (tagsMap.get(clean) || 0) + 1);
        }
      }
    }

    const sources = Array.from(sourcesMap.entries())
      .map(([name, count]) => ({
        name,
        count,
        pct: total > 0 ? Math.round((count / total) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const topTags = Array.from(tagsMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const topRated = items
      .filter((i) => Number(i.rating) > 0)
      .sort((a, b) => Number(b.rating) - Number(a.rating) || (b.last_read_chapter || 0) - (a.last_read_chapter || 0))
      .slice(0, 5);

    const avgRating = ratedCount > 0 ? (ratingSum / ratedCount).toFixed(1) : null;

    return {
      total,
      reading,
      completed,
      plan,
      favorites,
      chaptersRead,
      totalUnreadChapters,
      avgRating,
      ratedCount,
      sources,
      topTags,
      topRated,
      readingPct: total > 0 ? (reading / total) * 100 : 0,
      completedPct: total > 0 ? (completed / total) * 100 : 0,
      planPct: total > 0 ? (plan / total) * 100 : 0,
    };
  }, [items]);

  const rank = useMemo(() => getReaderRank(analytics.chaptersRead), [analytics.chaptersRead]);

  const badges = useMemo(() => {
    const list = [];
    if (analytics.chaptersRead >= 100) list.push('Centurion (100+ ch.)');
    if (analytics.chaptersRead >= 500) list.push('Dévoreur (500+ ch.)');
    if (analytics.chaptersRead >= 1000) list.push('Légende (1 000+ ch.)');
    if (analytics.completed >= 1) list.push('Finisseur');
    if (analytics.favorites >= 3) list.push('Coups de cœur');
    if (analytics.total >= 10) list.push('Collectionneur (10+)');
    if ((activity?.longestStreak || 0) >= 3) list.push(`Assidu (${activity.longestStreak}j)`);
    return list;
  }, [analytics, activity]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="stats-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
              <BarChart3 className="h-4 w-4" />
            </span>
            <div>
              <h2 id="stats-modal-title" className="text-sm font-bold text-zinc-100">
                Profil & Statistiques de lecture
              </h2>
              <p className="text-xs text-zinc-400">
                Vue d’ensemble instantanée de ta bibliothèque.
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

        {/* Contenu */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Rang de lecteur & Succès (Gamification) */}
          <div className="space-y-2.5 rounded-xl border border-indigo-500/35 bg-indigo-950/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className={`h-5 w-5 ${rank.current.color}`} />
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                    Ton rang lecteur
                  </p>
                  <p className={`text-sm font-bold ${rank.current.color}`}>{rank.current.title}</p>
                </div>
              </div>
              {rank.next ? (
                <span className="text-[11px] text-zinc-400">
                  Prochain rang ({rank.next.title}) :{' '}
                  <strong className="text-zinc-200">
                    {Math.max(0, rank.next.min - analytics.chaptersRead).toLocaleString('fr-FR')} ch.
                  </strong>
                </span>
              ) : (
                <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-bold text-rose-300">
                  Rang maximum atteint !
                </span>
              )}
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800/90">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all"
                style={{ width: `${rank.pct}%` }}
              />
            </div>

            {badges.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {badges.map((b) => (
                  <span
                    key={b}
                    className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-200"
                  >
                    🏅 {b}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 4 KPI */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                Séries
              </div>
              <p className="mt-1 text-xl font-bold text-zinc-100">{analytics.total}</p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Flame className="h-3.5 w-3.5 text-emerald-400" />
                Chapitres lus
              </div>
              <p className="mt-1 text-xl font-bold text-zinc-100">
                {analytics.chaptersRead.toLocaleString('fr-FR')}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Star className="h-3.5 w-3.5 text-amber-400" />
                Favoris
              </div>
              <p className="mt-1 text-xl font-bold text-zinc-100">{analytics.favorites}</p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Trophy className="h-3.5 w-3.5 text-amber-400" />
                Note moy.
              </div>
              <p className="mt-1 text-xl font-bold text-zinc-100">
                {analytics.avgRating ? `${analytics.avgRating}/5` : '—'}
              </p>
            </div>
          </div>

          {/* Série de lecture (Streak 🔥) + Temps estimé de rattrapage + Heatmap GitHub 12 semaines */}
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5">
                <div>
                  <p className="text-[11px] font-medium text-zinc-400">Série en cours</p>
                  <p className="mt-0.5 text-lg font-bold text-zinc-100">
                    {activity ? `${activity.currentStreak} j` : '—'}
                    {activity?.longestStreak > 0 && (
                      <span className="ml-1.5 text-[11px] font-normal text-zinc-500">
                        (record : {activity.longestStreak} j)
                      </span>
                    )}
                  </p>
                </div>
                <Flame
                  className={`h-6 w-6 ${
                    activity?.currentStreak > 0 ? 'text-amber-400' : 'text-zinc-600'
                  }`}
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5">
                <div>
                  <p className="text-[11px] font-medium text-zinc-400">
                    Temps estimé à rattraper ({analytics.totalUnreadChapters} ch.)
                  </p>
                  <p className="mt-0.5 text-lg font-bold text-indigo-300">
                    {formatCatchupDuration(analytics.totalUnreadChapters)}
                  </p>
                </div>
                <Clock className="h-5 w-5 text-indigo-400" />
              </div>
            </div>

            {Array.isArray(activity?.daily) && activity.daily.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-zinc-200">
                    Activité des 12 dernières semaines ({activity.activeDays} jour
                    {activity.activeDays > 1 ? 's' : ''} actif{activity.activeDays > 1 ? 's' : ''})
                  </span>
                  <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                    <span>Moins</span>
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-zinc-800/80" />
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500/35" />
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500/70" />
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-400" />
                    <span>Plus</span>
                  </div>
                </div>

                <div className="grid grid-flow-col grid-rows-7 gap-1 overflow-x-auto pb-1">
                  {activity.daily.map((d) => (
                    <span
                      key={d.day}
                      title={`${d.day} : ${d.count} chapitre${d.count > 1 ? 's' : ''} lu${d.count > 1 ? 's' : ''}`}
                      className={`h-3 w-3 rounded-[3px] transition-transform hover:scale-125 ${getHeatColor(
                        d.count
                      )}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Barre segmentée par statut */}
          {analytics.total > 0 && (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-zinc-200">
                <span>Répartition par statut</span>
                <span className="text-zinc-400">{analytics.total} œuvres</span>
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-zinc-800">
                {analytics.readingPct > 0 && (
                  <div
                    className="h-full bg-indigo-500 transition-all"
                    style={{ width: `${analytics.readingPct}%` }}
                    title={`En cours : ${analytics.reading}`}
                  />
                )}
                {analytics.completedPct > 0 && (
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${analytics.completedPct}%` }}
                    title={`Terminées : ${analytics.completed}`}
                  />
                )}
                {analytics.planPct > 0 && (
                  <div
                    className="h-full bg-amber-500 transition-all"
                    style={{ width: `${analytics.planPct}%` }}
                    title={`À lire : ${analytics.plan}`}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-indigo-500" />
                  En cours : <strong className="text-zinc-200">{analytics.reading}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  Terminées : <strong className="text-zinc-200">{analytics.completed}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  À lire : <strong className="text-zinc-200">{analytics.plan}</strong>
                </span>
              </div>
            </div>
          )}

          {/* Sources préférées */}
          {analytics.sources.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
              <p className="text-xs font-semibold text-zinc-200">Sources les plus utilisées</p>
              <div className="space-y-2">
                {analytics.sources.map((src) => (
                  <div key={src.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-200">{src.name}</span>
                      <span className="text-zinc-400">
                        {src.count} ({src.pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{ width: `${src.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top collections & Mieux notées */}
          {(analytics.topTags.length > 0 || analytics.topRated.length > 0) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {analytics.topTags.length > 0 && (
                <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Tag className="h-3.5 w-3.5 text-indigo-400" />
                    Mes collections
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {analytics.topTags.map((t) => (
                      <span
                        key={t.name}
                        className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200"
                      >
                        {t.name} · {t.count}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {analytics.topRated.length > 0 && (
                <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                    Tes mieux notées
                  </p>
                  <div className="space-y-1.5">
                    {analytics.topRated.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onOpenManga?.(m);
                          onClose();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs transition hover:bg-zinc-800"
                      >
                        <span className="truncate font-medium text-zinc-200">{m.title}</span>
                        <span className="shrink-0 font-semibold text-amber-300">
                          ★ {m.rating}/5
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-zinc-800 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
