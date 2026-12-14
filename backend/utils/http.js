import http from 'node:http';
import https from 'node:https';
import axios from 'axios';

// Agents persistants pour réutiliser les connexions TCP/TLS entre les planches d'un chapitre
export const httpAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 16,
  keepAliveMsecs: 30_000,
});

export const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 16,
  keepAliveMsecs: 30_000,
});

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export const httpClient = axios.create({
  httpAgent,
  httpsAgent,
  timeout: 12_000,
  maxRedirects: 5,
  headers: {
    'User-Agent': DEFAULT_USER_AGENT,
    'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  },
});

/**
 * Vérifie qu'une URL est bien HTTP(S) et ne pointe pas vers le réseau local / loopback.
 */
export function parseSafeHttpUrl(rawUrl, { allowLocalhost = false } = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (!allowLocalhost) {
    const host = parsed.hostname.toLowerCase();
    const isPrivate =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local');

    if (isPrivate) return null;
  }

  return parsed;
}

/**
 * Exécute des tâches asynchrones avec une limite de concurrence (évite les pics CPU/réseau et rate-limits).
 */
export async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      try {
        const value = await worker(items[current], current);
        results[current] = { status: 'fulfilled', value };
      } catch (reason) {
        results[current] = { status: 'rejected', reason };
      }
    }
  }

  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}
