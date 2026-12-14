import { useEffect, useState } from 'react';
import { Globe, RotateCcw, Save, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../api/client.js';

export default function DomainsModal({ open, onClose, onDomainsChanged }) {
  const [formDomains, setFormDomains] = useState({});
  const [defaults, setDefaults] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    api
      .getDomains()
      .then((data) => {
        setFormDomains(data.domains || {});
        setDefaults(data.defaults || {});
      })
      .catch((err) => setError(err.message || 'Impossible de charger les domaines.'))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const res = await api.updateDomains(formDomains);
      setFormDomains(res.domains);
      onDomainsChanged?.(res.domains, res.migratedCount || 0);
      setNotice(
        res.changed?.length > 0
          ? `Enregistré ! ${
              res.migratedCount > 0
                ? `${res.migratedCount} série(s) de votre bibliothèque migrée(s) automatiquement.`
                : 'Domaines actifs mis à jour.'
            }`
          : 'Aucun changement détecté.'
      );
    } catch (err) {
      setError(err.message || 'Erreur lors de la sauvegarde des domaines.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.resetDomains();
      setFormDomains(res.domains);
      onDomainsChanged?.(res.domains, res.migratedCount || 0);
      setNotice('Domaines par défaut restaurés.');
    } catch (err) {
      setError(err.message || 'Impossible de réinitialiser les domaines.');
    } finally {
      setSaving(false);
    }
  }

  const entries = Object.entries(formDomains);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="domains-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
              <Globe className="h-4 w-4" />
            </span>
            <div>
              <h2 id="domains-modal-title" className="text-sm font-bold text-zinc-100">
                Domaines des sources
              </h2>
              <p className="text-xs text-zinc-400">
                Si un site change d’extension (ex. .tv → .org), modifiez-la ici.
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

        <form onSubmit={handleSave} className="space-y-4 p-5">
          {loading ? (
            <p className="py-6 text-center text-xs text-zinc-400">Chargement...</p>
          ) : (
            <div className="space-y-3">
              {entries.map(([name, url]) => (
                <div key={name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor={`domain-${name}`} className="font-semibold text-zinc-200">
                      {name}
                    </label>
                    {defaults[name] && defaults[name] !== url && (
                      <button
                        type="button"
                        onClick={() =>
                          setFormDomains((prev) => ({ ...prev, [name]: defaults[name] }))
                        }
                        className="text-[11px] text-indigo-400 hover:underline"
                      >
                        Défaut ({defaults[name].replace(/^https?:\/\//, '')})
                      </button>
                    )}
                  </div>
                  <input
                    id={`domain-${name}`}
                    type="text"
                    value={url}
                    onChange={(e) =>
                      setFormDomains((prev) => ({ ...prev, [name]: e.target.value }))
                    }
                    placeholder={defaults[name] || 'https://...'}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              ))}
            </div>
          )}

          <p className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-400">
            Les séries déjà enregistrées dans votre bibliothèque sont automatiquement migrées vers le nouveau domaine sans perdre votre progression.
          </p>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{notice}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-zinc-800 pt-3">
            <button
              type="button"
              disabled={saving || loading}
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Réinitialiser
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-3 py-2 text-xs font-medium text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              >
                Fermer
              </button>
              <button
                type="submit"
                disabled={saving || loading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
