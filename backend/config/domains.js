import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSafeHttpUrl } from '../utils/http.js';
import { getSetting, setSetting } from '../db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DOMAINS_FILE = process.env.DOMAINS_PATH || path.join(__dirname, 'domains.json');
const SETTINGS_KEY = 'source_domains';

export const DEFAULT_DOMAINS = Object.freeze({
  Aniverse: 'https://aniverse.fr',
  'Anime-Sama': 'https://anime-sama.tv',
  MangasKaï: 'https://mangaskai.com',
  SushiScan: 'https://sushiscan.net',
  'Comics Tracker': 'https://comics-tracker.net',
  Japscan: 'https://www.japscan.foo',
});

function normalizeOrigin(rawUrl) {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;
  return parsed.origin;
}

function sanitizeOverrides(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const clean = {};
  for (const [sourceName, url] of Object.entries(raw)) {
    if (sourceName in DEFAULT_DOMAINS) {
      const origin = normalizeOrigin(url);
      if (origin) clean[sourceName] = origin;
    }
  }
  return clean;
}

function loadFileOverrides() {
  try {
    if (!fs.existsSync(DOMAINS_FILE)) return {};
    return sanitizeOverrides(JSON.parse(fs.readFileSync(DOMAINS_FILE, 'utf8')));
  } catch {
    return {};
  }
}

let activeDomains = { ...DEFAULT_DOMAINS, ...loadFileOverrides() };

export async function initDomainsFromDb() {
  try {
    const stored = await getSetting(SETTINGS_KEY);
    if (stored) {
      const parsed = sanitizeOverrides(JSON.parse(stored));
      activeDomains = { ...DEFAULT_DOMAINS, ...parsed };
    }
  } catch {
    // Garde les valeurs actuelles si la table n'a rien
  }
}

async function persistDomains() {
  // 1. Sauvegarde dans SQLite / Turso (persiste sur le cloud même après redémarrage)
  try {
    await setSetting(SETTINGS_KEY, JSON.stringify(activeDomains));
  } catch {
    // Ignore si lecture seule
  }

  // 2. Sauvegarde aussi dans le fichier local domains.json
  try {
    const dir = path.dirname(DOMAINS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(DOMAINS_FILE, `${JSON.stringify(activeDomains, null, 2)}\n`, 'utf8');
  } catch {
    // Ignore si disque éphémère/lecture seule
  }
}

export function getAllSourceDomains() {
  return { ...activeDomains };
}

export function getSourceBaseUrl(sourceName) {
  if (!sourceName) return null;
  if (activeDomains[sourceName]) return activeDomains[sourceName];

  const lower = String(sourceName).trim().toLowerCase();
  const matchKey = Object.keys(activeDomains).find((k) => k.toLowerCase() === lower);
  return matchKey ? activeDomains[matchKey] : null;
}

/**
 * Réécrit le protocole + domaine d'une URL stockée vers le domaine actuellement configuré pour la source.
 */
export function rewriteUrlToCurrentDomain(sourceName, rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  const currentBase = getSourceBaseUrl(sourceName);
  if (!currentBase) return rawUrl;

  try {
    const parsed = new URL(rawUrl);
    const target = new URL(currentBase);
    parsed.protocol = target.protocol;
    parsed.host = target.host;
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

export async function setSourceDomains(updates) {
  if (!updates || typeof updates !== 'object') {
    throw new Error('Objet de domaines invalide.');
  }

  const changed = [];
  const nextDomains = { ...activeDomains };

  for (const [key, rawVal] of Object.entries(updates)) {
    const canonicalKey = Object.keys(DEFAULT_DOMAINS).find(
      (k) => k.toLowerCase() === String(key).trim().toLowerCase()
    );
    if (!canonicalKey) continue;

    const trimmed = String(rawVal || '').trim();
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const origin = normalizeOrigin(withProtocol);
    if (!origin) {
      throw new Error(`URL invalide pour ${canonicalKey} : "${rawVal}"`);
    }

    if (nextDomains[canonicalKey] !== origin) {
      changed.push({
        sourceName: canonicalKey,
        previousBaseUrl: nextDomains[canonicalKey],
        newBaseUrl: origin,
      });
      nextDomains[canonicalKey] = origin;
    }
  }

  activeDomains = nextDomains;
  await persistDomains();
  return { domains: getAllSourceDomains(), changed };
}

export async function resetSourceDomains() {
  return setSourceDomains(DEFAULT_DOMAINS);
}
