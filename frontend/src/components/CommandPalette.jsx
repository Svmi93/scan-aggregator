import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  BookOpen,
  Compass,
  Library as LibraryIcon,
  History,
  BarChart3,
  Palette,
  Smartphone,
  Globe,
  Sun,
  Moon,
  Sparkles,
  Play,
  CornerDownLeft,
  X,
} from 'lucide-react';

export default function CommandPalette({
  open,
  libraryItems = [],
  surface = 'dark',
  onClose,
  onNavigate,
  onOpenManga,
  onReadManga,
  onSearchSources,
  onChangeSurface,
  onOpenModal,
}) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [];

    // 1. Œuvres de la bibliothèque correspondantes
    const matchingMangas = libraryItems
      .filter((m) => {
        if (!q) return true;
        const inTitle = m.title.toLowerCase().includes(q);
        const inSrc = m.preferred_source.toLowerCase().includes(q);
        const inNote = String(m.personal_note || '').toLowerCase().includes(q);
        const inTag = Array.isArray(m.tags) && m.tags.some((t) => t.toLowerCase().includes(q));
        return inTitle || inSrc || inNote || inTag;
      })
      .slice(0, q ? 8 : 5);

    for (const m of matchingMangas) {
      list.push({
        id: `manga-${m.id}`,
        group: 'Bibliothèque',
        label: m.title,
        subtitle: `${m.preferred_source} · Ch. ${Number(m.last_read_chapter) || 0}${
          Number(m.latest_available_chapter) > 0 ? `/${m.latest_available_chapter}` : ''
        }`,
        icon: BookOpen,
        manga: m,
        run: () => onOpenManga(m),
      });
    }

    // 2. Recherche directe sur les 5 sources si l'utilisateur a tapé un titre
    if (query.trim().length >= 2) {
      list.push({
        id: 'search-all-sources',
        group: 'Comparer les sources',
        label: `Rechercher « ${query.trim()} » sur les 5 sources VF`,
        subtitle: 'Aniverse · Anime-Sama · MangasKaï · SushiScan · MangaDex',
        icon: Search,
        run: () => onSearchSources(query.trim()),
      });
    }

    // 3. Actions rapides
    const quickActions = [
      {
        id: 'nav-library',
        group: 'Navigation',
        label: 'Aller à la Bibliothèque',
        subtitle: 'Mes séries suivies',
        icon: LibraryIcon,
        keywords: 'bibliotheque accueil home',
        run: () => onNavigate('library'),
      },
      {
        id: 'nav-discover',
        group: 'Navigation',
        label: 'Aller dans Découvrir & Tendances',
        subtitle: 'Catalogue AniList',
        icon: Compass,
        keywords: 'decouvrir tendances manhwa top',
        run: () => onNavigate('discover'),
      },
      {
        id: 'nav-search',
        group: 'Navigation',
        label: 'Aller au Comparateur de sources',
        subtitle: 'Recherche multi-sites',
        icon: Search,
        keywords: 'recherche comparer',
        run: () => onNavigate('search'),
      },
      {
        id: 'modal-stats',
        group: 'Outils',
        label: 'Voir mes Statistiques de lecture',
        subtitle: 'Chapitres lus, sources, notes',
        icon: BarChart3,
        keywords: 'stats statistiques profil',
        run: () => onOpenModal('stats'),
      },
      {
        id: 'modal-history',
        group: 'Outils',
        label: 'Ouvrir l’Historique de lecture',
        subtitle: '30 derniers chapitres ouverts',
        icon: History,
        keywords: 'historique recents',
        run: () => onOpenModal('history'),
      },
      {
        id: 'modal-theme',
        group: 'Apparence',
        label: 'Personnaliser le Thème & les Couleurs',
        subtitle: 'Indigo, Émeraude, Crimson, Ambre, Violet',
        icon: Palette,
        keywords: 'theme couleur apparence',
        run: () => onOpenModal('theme'),
      },
      {
        id: 'surface-cycle',
        group: 'Apparence',
        label:
          surface === 'dark'
            ? 'Passer en mode Noir pur OLED'
            : surface === 'oled'
              ? 'Passer en mode Clair Papier'
              : 'Revenir en mode Sombre classique',
        subtitle: `Actuel : ${surface === 'oled' ? 'Noir OLED' : surface === 'paper' ? 'Papier clair' : 'Sombre'}`,
        icon: surface === 'paper' ? Moon : surface === 'oled' ? Sun : Sparkles,
        keywords: 'oled noir clair papier sombre dark light',
        run: () =>
          onChangeSurface(surface === 'dark' ? 'oled' : surface === 'oled' ? 'paper' : 'dark'),
      },
      {
        id: 'modal-mobile',
        group: 'Outils',
        label: 'Synchro Mobile & Termux',
        subtitle: 'État Turso & installation PWA',
        icon: Smartphone,
        keywords: 'mobile android termux pwa turso',
        run: () => onOpenModal('mobile'),
      },
      {
        id: 'modal-domains',
        group: 'Outils',
        label: 'Configurer les Domaines des sources',
        subtitle: 'Mettre à jour un .tv → .org',
        icon: Globe,
        keywords: 'domaines urls sources',
        run: () => onOpenModal('domains'),
      },
    ];

    for (const act of quickActions) {
      if (
        !q ||
        act.label.toLowerCase().includes(q) ||
        act.subtitle.toLowerCase().includes(q) ||
        act.keywords.includes(q)
      ) {
        list.push(act);
      }
    }

    return list;
  }, [
    query,
    libraryItems,
    surface,
    onOpenManga,
    onSearchSources,
    onNavigate,
    onOpenModal,
    onChangeSurface,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (entries.length > 0 ? (i + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) =>
          entries.length > 0 ? (i - 1 + entries.length) % entries.length : 0
        );
      } else if (e.key === 'Enter' && entries[selectedIndex]) {
        e.preventDefault();
        entries[selectedIndex].run();
        onClose();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, entries, selectedIndex, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Palette de commande rapide"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[12vh] backdrop-blur-xs sm:px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        {/* Barre de saisie */}
        <div className="flex items-center gap-2.5 border-b border-zinc-800 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-indigo-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Aller à une série, lancer une recherche ou une action..."
            className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Résultats */}
        <div className="max-h-[55vh] overflow-y-auto p-2">
          {entries.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">Aucun résultat.</p>
          ) : (
            entries.map((entry, idx) => {
              const Icon = entry.icon;
              const active = idx === selectedIndex;

              return (
                <div
                  key={entry.id}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition ${
                    active ? 'bg-indigo-600/20 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      entry.run();
                      onClose();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        active ? 'bg-indigo-600 text-white' : 'bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-zinc-100">{entry.label}</p>
                      <p className="truncate text-[11px] text-zinc-400">{entry.subtitle}</p>
                    </div>
                  </button>

                  {entry.manga &&
                    String(entry.manga.preferred_source).toLowerCase() !== 'japscan' && (
                      <button
                        type="button"
                        onClick={() => {
                          onReadManga(entry.manga);
                          onClose();
                        }}
                        title="Ouvrir directement le lecteur"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        Lire
                      </button>
                    )}

                  {active && !entry.manga && (
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer raccourcis */}
        <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-2 text-[10px] text-zinc-500">
          <span>↑↓ naviguer · Entrée valider · Échap fermer</span>
          <span className="font-semibold text-indigo-400">Ctrl + K</span>
        </div>
      </div>
    </div>
  );
}
