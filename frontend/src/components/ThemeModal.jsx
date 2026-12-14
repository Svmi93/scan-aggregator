import { Palette, Moon, Check, X } from 'lucide-react';

export const ACCENT_THEMES = [
  { key: 'indigo', label: 'Indigo', swatch: '#4f46e5' },
  { key: 'emerald', label: 'Émeraude', swatch: '#059669' },
  { key: 'crimson', label: 'Crimson', swatch: '#e11d48' },
  { key: 'amber', label: 'Ambre', swatch: '#d97706' },
  { key: 'violet', label: 'Violet', swatch: '#7c3aed' },
];

export default function ThemeModal({
  open,
  accent,
  oled,
  onChangeAccent,
  onToggleOled,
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
              <p className="text-xs text-zinc-400">Personnalise les couleurs et le fond OLED.</p>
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

        <div className="space-y-5 p-5">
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
                        ? 'border-indigo-500 bg-indigo-950/40 text-white'
                        : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 rounded-full ring-2 ring-white/15"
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

          {/* Mode Noir pur OLED */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              <Moon className="h-4 w-4 shrink-0 text-indigo-400" />
              <div>
                <p className="text-xs font-semibold text-zinc-100">Mode Noir pur OLED</p>
                <p className="text-[11px] text-zinc-400">
                  Fond #000000 ultra contrasté (top sur Android AMOLED).
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={oled}
              onClick={() => onToggleOled(!oled)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                oled ? 'bg-indigo-600' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                  oled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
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
