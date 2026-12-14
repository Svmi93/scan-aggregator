import { useEffect, useState } from 'react';
import { Smartphone, Wifi, Shield, Copy, Check, X } from 'lucide-react';
import { api } from '../api/client.js';

export default function MobileModal({ open, onClose }) {
  const [info, setInfo] = useState(null);
  const [copiedUrl, setCopiedUrl] = useState(null);

  useEffect(() => {
    if (!open) return;
    api
      .getNetworkInfo()
      .then((data) => setInfo(data))
      .catch(() => setInfo(null));
  }, [open]);

  if (!open) return null;

  function copyText(text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedUrl(text);
      setTimeout(() => setCopiedUrl(null), 2000);
    });
  }

  const firewallCmd = `New-NetFirewallRule -DisplayName "Scan Aggregator" -Direction Inbound -Protocol TCP -LocalPort ${
    info?.port || 3001
  } -Profile Private -Action Allow`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600/20 text-emerald-400">
              <Smartphone className="h-4 w-4" />
            </span>
            <div>
              <h2 id="mobile-modal-title" className="text-sm font-bold text-zinc-100">
                Accès Téléphone & Synchro PC ↔ Mobile
              </h2>
              <p className="text-xs text-zinc-400">
                Même base SQLite partagée : ta progression reste synchronisée sur les 2 appareils.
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

        <div className="space-y-4 p-5 text-xs">
          {/* Adresses Wi-Fi local */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
              <Wifi className="h-3.5 w-3.5 text-indigo-400" />
              <span>À la maison (même Wi-Fi que ton PC)</span>
            </div>

            {info?.lan?.length > 0 ? (
              <div className="space-y-1.5">
                {info.lan.map((entry) => (
                  <div
                    key={entry.url}
                    className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-semibold text-indigo-300">
                        {entry.url}
                      </p>
                      <p className="text-[11px] text-zinc-500">{entry.interface}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(entry.url)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-indigo-500 hover:text-white"
                    >
                      {copiedUrl === entry.url ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          Copié
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copier
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-zinc-400">
                Aucune interface Wi-Fi / LAN détectée pour le moment.
              </p>
            )}
          </div>

          {/* Adresses Tailscale (4G / 5G) */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
              <Shield className="h-3.5 w-3.5 text-emerald-400" />
              <span>En dehors de chez toi (4G / 5G via Tailscale)</span>
            </div>

            {info?.tailscale?.length > 0 ? (
              <div className="space-y-1.5">
                {info.tailscale.map((entry) => (
                  <div
                    key={entry.url}
                    className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3 py-2"
                  >
                    <p className="truncate font-mono text-sm font-semibold text-emerald-300">
                      {entry.url}
                    </p>
                    <button
                      type="button"
                      onClick={() => copyText(entry.url)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-900/40 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-800/50"
                    >
                      {copiedUrl === entry.url ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          Copié
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copier
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-zinc-400">
                Installe <strong>Tailscale</strong> (gratuit) sur ton PC et ton téléphone avec le
                même compte : ton adresse privée <code className="text-zinc-300">100.x.x.x</code>{' '}
                apparaîtra automatiquement ici pour lire en 4G/5G tant que le PC est allumé.
              </p>
            )}
          </div>

          {/* Astuce PWA + Pare-feu Windows */}
          <div className="space-y-2 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3 text-zinc-400">
            <p>
              <strong className="text-zinc-200">Mode appli plein écran :</strong> une fois ouvert
              sur Chrome (Android) ou Safari (iPhone), fais{' '}
              <em>« Ajouter à l’écran d’accueil »</em>.
            </p>
            <div className="space-y-1 pt-1">
              <p>
                <strong className="text-zinc-200">Si le téléphone n’arrive pas à charger en Wi-Fi :</strong>{' '}
                autorise le port {info?.port || 3001} dans le Pare-feu Windows (PowerShell en
                administrateur) :
              </p>
              <div className="flex items-center gap-2 rounded-lg bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
                <code className="flex-1 overflow-x-auto whitespace-nowrap">{firewallCmd}</code>
                <button
                  type="button"
                  onClick={() => copyText(firewallCmd)}
                  title="Copier la commande Pare-feu"
                  className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  {copiedUrl === firewallCmd ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Compris
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
