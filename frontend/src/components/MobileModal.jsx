import { useEffect, useState } from 'react';
import {
  Smartphone,
  Cloud,
  HardDrive,
  Terminal,
  Wifi,
  Copy,
  Check,
  X,
  ChevronDown,
} from 'lucide-react';
import { api } from '../api/client.js';

export default function MobileModal({ open, onClose }) {
  const [info, setInfo] = useState(null);
  const [health, setHealth] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    if (!open) return;
    api
      .getNetworkInfo()
      .then((data) => setInfo(data))
      .catch(() => setInfo(null));
    api
      .health()
      .then((data) => setHealth(data))
      .catch(() => setHealth(null));
  }, [open]);

  if (!open) return null;

  function copyText(text, key = text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    });
  }

  const isTurso = health?.dbMode === 'turso-http' || health?.dbMode === 'turso';
  const termuxUpdateCmd = 'cd ~/scan-aggregator && git pull && npm run android:setup';
  const firewallCmd = `New-NetFirewallRule -DisplayName "Scan Aggregator" -Direction Inbound -Protocol TCP -LocalPort ${
    info?.port || 3001
  } -Profile Private -Action Allow`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600/20 text-emerald-400">
              <Smartphone className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 id="mobile-modal-title" className="truncate text-sm font-bold text-zinc-100">
                Synchro & Mobile
              </h2>
              <p className="truncate text-xs text-zinc-400">
                PC ↔ Android synchronisés via Turso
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

        <div className="space-y-4 p-4 text-xs sm:p-5">
          {/* Statut de la base de données en direct */}
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 ${
              isTurso
                ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-300'
            }`}
          >
            {isTurso ? (
              <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold">
                {isTurso
                  ? 'Synchronisation Turso active (PC ↔ Téléphone)'
                  : 'Mode base locale uniquement (non synchronisé)'}
              </p>
              <p className="text-[11px] opacity-80">
                {isTurso
                  ? 'Ta progression est sauvegardée dans le cloud 24h/24 : tu peux lire sur ton téléphone même quand le PC est éteint.'
                  : 'Ajoute tes 2 clés Turso dans le fichier .env pour synchroniser ton PC et ton téléphone.'}
              </p>
            </div>
          </div>

          {/* Mémo rapide Android (Termux) */}
          <div className="space-y-2 rounded-xl border border-zinc-800/90 bg-zinc-900/40 p-3.5">
            <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
              <Terminal className="h-3.5 w-3.5 text-indigo-400" />
              <span>Mémo Android (Termux autonome)</span>
            </div>
            <ul className="space-y-1.5 text-zinc-400">
              <li>
                <strong className="text-zinc-200">Lancer :</strong> ouvre Termux et tape{' '}
                <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-indigo-300">scans</code>{' '}
                (ou <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-200">npm start</code>), puis ouvre{' '}
                <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-emerald-300">http://127.0.0.1:3001</code>.
              </li>
              <li>
                <strong className="text-zinc-200">Mode appli plein écran :</strong> dans Chrome mobile, fais{' '}
                <em>⋮ → Ajouter à l’écran d’accueil</em>.
              </li>
            </ul>

            <div className="pt-1">
              <p className="mb-1 text-[11px] text-zinc-500">
                Mettre à jour Termux après un <code className="text-zinc-300">git push</code> sur PC :
              </p>
              <div className="flex items-center gap-2 rounded-lg bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">
                  {termuxUpdateCmd}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(termuxUpdateCmd, 'termux-update')}
                  title="Copier la commande de mise à jour Termux"
                  className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  {copiedKey === 'termux-update' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Option secondaire repliable : accès Wi-Fi local (quand lancé sur PC) */}
          <details className="group rounded-xl border border-zinc-800/80 bg-zinc-900/30">
            <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-2.5 font-medium text-zinc-300 hover:text-white">
              <span className="inline-flex items-center gap-1.5">
                <Wifi className="h-3.5 w-3.5 text-zinc-400" />
                Adresses Wi-Fi local / Tailscale (optionnel)
              </span>
              <ChevronDown className="h-4 w-4 text-zinc-500 transition group-open:rotate-180" />
            </summary>

            <div className="space-y-3 border-t border-zinc-800/80 px-3.5 py-3">
              {info?.lan?.length > 0 ? (
                <div className="space-y-1.5">
                  {info.lan.map((entry) => (
                    <div
                      key={entry.url}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-semibold text-indigo-300">
                          {entry.url}
                        </p>
                        <p className="text-[10px] text-zinc-500">{entry.interface}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(entry.url)}
                        className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      >
                        {copiedKey === entry.url ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-zinc-500">Aucune adresse LAN détectée.</p>
              )}

              <div className="space-y-1">
                <p className="text-[11px] text-zinc-500">
                  Pare-feu Windows (si accès Wi-Fi vers PC bloqué) :
                </p>
                <div className="flex items-center gap-2 rounded-lg bg-zinc-950 px-2.5 py-1.5 font-mono text-[10px] text-zinc-400">
                  <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">
                    {firewallCmd}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText(firewallCmd, 'fw')}
                    className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  >
                    {copiedKey === 'fw' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </details>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
