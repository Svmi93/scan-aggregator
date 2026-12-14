/**
 * Cache mémoire léger avec TTL et taille maximale bornée
 * (évite de re-scraper à chaque navigation tout en gardant une RAM maîtrisée).
 */
export class TTLCache {
  constructor({ maxEntries = 200, defaultTtlMs = 5 * 60 * 1000 } = {}) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }

    // Rafraîchit l'ordre LRU
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      // Supprime l'entrée la plus ancienne
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  delete(key) {
    this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }
}

export const searchCache = new TTLCache({ maxEntries: 100, defaultTtlMs: 5 * 60 * 1000 });
export const chaptersCache = new TTLCache({ maxEntries: 150, defaultTtlMs: 5 * 60 * 1000 });
export const pagesCache = new TTLCache({ maxEntries: 150, defaultTtlMs: 10 * 60 * 1000 });
