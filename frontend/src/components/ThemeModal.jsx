import { Palette, Moon, Sun, Sparkles, Check, X } from 'lucide-react';

export const ACCENT_THEMES = [
  { key: 'indigo', label: 'Indigo', swatch: '#4f46e5' },
  { key: 'emerald', label: 'Émeraude', swatch: '#059669' },
  { key: 'crimson', label: 'Crimson', swatch: '#e11d48' },
  { key: 'amber', label: 'Ambre', swatch: '#d97706' },
  { key: 'violet', label: 'Violet', swatch: '#7c3aed' },
];

export const SURFACE_MODES = [
  {
    key: 'dark',
    label: 'Sombre',
    desc: 'Confort classique',
    icon: Moon,
    previewBg: '#09090b',
    previewBorder: '#27272a',
  },
  {
    key: 'oled',
    label: 'Noir OLED',
    desc: '#000000 AMOLED',
    icon: Sparkles,
    previewBg: '#000000',
    previewBorder: '#18181b',
  },
  {
    key: 'paper',
    label: 'Papier',
    desc: 'Clair / plein soleil',
    icon: Sun,
    previewBg: '#f6f3ec',
    previewBorder: '#d1c9ba',
  },
];

export default function ThemeModal({
  open,
  accent,
  surface = 'dark',
  onChangeAccent,
  onChangeSurface,
  onClose,
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
              <Palette className="h-4 w-4" />
            </span>
            <div>
              <h2 id="theme-modal-title" className="text-sm font-bold text-zinc-100">
                Apparence & Thème
              </h2>
              <p className="text-xs text-zinc-400">
                Personnalise la couleur principale et le mode d’affichage.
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

        <div className="space-y-5 p-5">
          {/* Surface (Sombre / Noir OLED / Papier) */}
          <div className="space-y-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Mode d’affichage
            </span>
            <div className="grid grid-cols-3 gap-2">
              {SURFACE_MODES.map((m) => {
                const Icon = m.icon;
                const active = surface === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => onChangeSurface(m.key)}
                    className={`flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-indigo-500 bg-indigo-950/40 ring-1 ring-indigo-500/40'
                        : 'border-zinc-800 bg-zinc-900/70 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className="h-5 w-5 rounded-full border"
                        style={{ backgroundColor: m.previewBg, borderColor: m.previewBorder }}
                      />
                      <Icon
                        className={`h-3.5 w-3.5 ${active ? 'text-indigo-400' : 'text-zinc-500'}`}
                      />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-zinc-100">{m.label}</p>
                      <p className="text-[10px] text-zinc-400">{m.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Couleur d'accentuation */}
          <div className="space-y-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Couleur principale
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ACCENT_THEMES.map((t) => {
                const active = accent === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => onChangeAccent(t.key)}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                      active
                        ? 'border-indigo-500 bg-indigo-950/40 text-zinc-100'
                        : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 rounded-full ring-2 ring-black/15"
                        style={{ backgroundColor: t.swatch }}
                      />
                      {t.label}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Terminé
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
