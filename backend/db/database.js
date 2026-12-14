import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TURSO_URL = process.env.TURSO_DATABASE_URL?.trim() || '';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN?.trim() || '';
const LOCAL_DB_PATH = process.env.DB_PATH || path.join(__dirname, 'database.sqlite');

const isTurso = Boolean(TURSO_URL);
const isMemory = !isTurso && LOCAL_DB_PATH === ':memory:';

function buildClientUrl() {
  if (isTurso) return TURSO_URL;
  if (isMemory) return ':memory:';
  // pathToFileURL gère proprement Windows (lettre de lecteur + espaces dans le chemin)
  return pathToFileURL(path.resolve(LOCAL_DB_PATH)).href;
}

// Pour Turso (Cloud / Android Termux), on utilise @libsql/client/web (100 % pur JS, zéro binaire natif)
const { createClient } = isTurso
  ? await import('@libsql/client/web')
  : await import('@libsql/client');

const db = createClient(
  isTurso
    ? { url: buildClientUrl(), authToken: TURSO_TOKEN || undefined }
    : { url: buildClientUrl() }
);

const VALID_STATUSES = new Set(['READING', 'PLAN_TO_READ', 'COMPLETED']);

let initPromise = null;

function toPlainRow(row) {
  if (!row) return null;
  const obj = {};
  for (const [key, value] of Object.entries(row)) {
    // Ignore les clés numériques d'index de @libsql/client
    if (/^\d+$/.test(key)) continue;
    obj[key] = typeof value === 'bigint' ? Number(value) : value;
  }
  return obj;
}

function toPlainRows(result) {
  return (result?.rows || []).map(toPlainRow);
}

export function getDbMode() {
  if (isTurso) return 'turso';
  if (isMemory) return 'memory';
  return 'local-sqlite';
}

export async function initDatabase() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!isTurso && !isMemory) {
      await db.execute('PRAGMA journal_mode = WAL');
      await db.execute('PRAGMA synchronous = NORMAL');
    }

    await db.execute(`
      CREATE TABLE IF NOT EXISTS library (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        cover_url TEXT,
        preferred_source TEXT NOT NULL,
        manga_url TEXT NOT NULL UNIQUE,
        last_read_chapter REAL NOT NULL DEFAULT 0,
        last_read_chapter_url TEXT,
        last_read_page INTEGER NOT NULL DEFAULT 0,
        last_scroll_percent REAL NOT NULL DEFAULT 0,
        latest_available_chapter REAL NOT NULL DEFAULT 0,
        latest_chapter_date TEXT,
        publication_status TEXT,
        official_chapters INTEGER,
        external_url TEXT,
        status TEXT NOT NULL DEFAULT 'READING' CHECK(status IN ('READING', 'PLAN_TO_READ', 'COMPLETED')),
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.execute('CREATE INDEX IF NOT EXISTS idx_library_updated_at ON library(updated_at DESC)');
    await db.execute('CREATE INDEX IF NOT EXISTS idx_library_status ON library(status)');

    await db.execute(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Migration douce pour les bases existantes
    const pragmaRes = await db.execute('PRAGMA table_info(library)');
    const existingColumns = new Set(toPlainRows(pragmaRes).map((col) => col.name));

    const migrations = [
      ['latest_chapter_date', 'ALTER TABLE library ADD COLUMN latest_chapter_date TEXT'],
      ['publication_status', 'ALTER TABLE library ADD COLUMN publication_status TEXT'],
      ['official_chapters', 'ALTER TABLE library ADD COLUMN official_chapters INTEGER'],
      ['external_url', 'ALTER TABLE library ADD COLUMN external_url TEXT'],
    ];

    for (const [col, sql] of migrations) {
      if (!existingColumns.has(col)) {
        await db.execute(sql);
      }
    }
  })();

  return initPromise;
}

export async function getSetting(key) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT value FROM settings WHERE key = ?',
    args: [key],
  });
  const row = toPlainRow(res.rows[0]);
  return row ? row.value : null;
}

export async function setSetting(key, value) {
  await initDatabase();
  await db.execute({
    sql: `
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = CURRENT_TIMESTAMP
    `,
    args: [key, String(value)],
  });
}

export async function getAllLibrary() {
  await initDatabase();
  const res = await db.execute('SELECT * FROM library ORDER BY updated_at DESC, id DESC');
  return toPlainRows(res);
}

export async function getLibraryById(id) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT * FROM library WHERE id = ?',
    args: [id],
  });
  return toPlainRow(res.rows[0]);
}

export async function getLibraryByUrl(mangaUrl) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT * FROM library WHERE manga_url = ?',
    args: [mangaUrl],
  });
  return toPlainRow(res.rows[0]);
}

export async function getReadingItems() {
  await initDatabase();
  const res = await db.execute(
    "SELECT * FROM library WHERE status = 'READING' ORDER BY updated_at DESC"
  );
  return toPlainRows(res);
}

export async function upsertLibraryItem({
  title,
  cover_url = null,
  preferred_source,
  manga_url,
  last_read_chapter = 0,
  last_read_chapter_url = null,
  last_read_page = 0,
  last_scroll_percent = 0,
  latest_available_chapter = 0,
  status = 'READING',
}) {
  await initDatabase();
  const safeStatus = VALID_STATUSES.has(status) ? status : 'READING';

  await db.execute({
    sql: `
      INSERT INTO library (
        title,
        cover_url,
        preferred_source,
        manga_url,
        last_read_chapter,
        last_read_chapter_url,
        last_read_page,
        last_scroll_percent,
        latest_available_chapter,
        status,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(manga_url) DO UPDATE SET
        title = COALESCE(excluded.title, library.title),
        cover_url = COALESCE(excluded.cover_url, library.cover_url),
        preferred_source = COALESCE(excluded.preferred_source, library.preferred_source),
        latest_available_chapter = MAX(library.latest_available_chapter, excluded.latest_available_chapter),
        updated_at = CURRENT_TIMESTAMP
    `,
    args: [
      title,
      cover_url,
      preferred_source,
      manga_url,
      Number(last_read_chapter) || 0,
      last_read_chapter_url,
      Math.max(0, Number.parseInt(last_read_page, 10) || 0),
      Math.min(100, Math.max(0, Number(last_scroll_percent) || 0)),
      Number(latest_available_chapter) || 0,
      safeStatus,
    ],
  });

  return getLibraryByUrl(manga_url);
}

export async function updateProgress(
  id,
  { last_read_chapter, last_read_chapter_url, last_read_page, last_scroll_percent, status }
) {
  await initDatabase();
  const existing = await getLibraryById(id);
  if (!existing) return null;

  const safeStatus = status && VALID_STATUSES.has(status) ? status : null;
  const clearChapterUrl = last_read_chapter_url === null || last_read_chapter_url === '';

  await db.execute({
    sql: `
      UPDATE library
      SET
        last_read_chapter = COALESCE(?, last_read_chapter),
        last_read_chapter_url = CASE
          WHEN ? = 1 THEN NULL
          ELSE COALESCE(?, last_read_chapter_url)
        END,
        last_read_page = COALESCE(?, last_read_page),
        last_scroll_percent = COALESCE(?, last_scroll_percent),
        status = COALESCE(?, status),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    args: [
      last_read_chapter !== undefined && last_read_chapter !== null
        ? Number(last_read_chapter)
        : null,
      clearChapterUrl ? 1 : 0,
      clearChapterUrl ? null : last_read_chapter_url ?? null,
      last_read_page !== undefined && last_read_page !== null
        ? Math.max(0, Number.parseInt(last_read_page, 10) || 0)
        : null,
      last_scroll_percent !== undefined && last_scroll_percent !== null
        ? Math.min(100, Math.max(0, Number(last_scroll_percent) || 0))
        : null,
      safeStatus,
      id,
    ],
  });

  return getLibraryById(id);
}

export async function updateLatestChapter(id, latestAvailableChapter, latestChapterDate = null) {
  await initDatabase();
  const numericChapter = Number(latestAvailableChapter);
  if (!Number.isFinite(numericChapter)) return getLibraryById(id);

  await db.execute({
    sql: `
      UPDATE library
      SET
        latest_available_chapter = MAX(latest_available_chapter, ?),
        latest_chapter_date = COALESCE(?, latest_chapter_date)
      WHERE id = ?
    `,
    args: [numericChapter, latestChapterDate || null, id],
  });

  return getLibraryById(id);
}

export async function updateStatus(id, status) {
  await initDatabase();
  if (!VALID_STATUSES.has(status)) {
    throw new Error(`Statut invalide : ${status}`);
  }
  await db.execute({
    sql: 'UPDATE library SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    args: [status, id],
  });
  return getLibraryById(id);
}

export async function updateLibraryMeta(
  id,
  {
    title,
    cover_url,
    preferred_source,
    manga_url,
    clear_chapter_url = false,
    latest_available_chapter,
    latest_chapter_date,
    publication_status,
    official_chapters,
    external_url,
    status,
  }
) {
  await initDatabase();
  const existing = await getLibraryById(id);
  if (!existing) return null;

  if (status !== undefined && status !== null && !VALID_STATUSES.has(status)) {
    throw new Error(`Statut invalide : ${status}`);
  }

  const shouldClearChapterUrl =
    Boolean(clear_chapter_url) ||
    (manga_url && manga_url !== existing.manga_url) ||
    (preferred_source && preferred_source !== existing.preferred_source);

  await db.execute({
    sql: `
      UPDATE library
      SET
        title = COALESCE(?, title),
        cover_url = COALESCE(?, cover_url),
        preferred_source = COALESCE(?, preferred_source),
        manga_url = COALESCE(?, manga_url),
        last_read_chapter_url = CASE
          WHEN ? = 1 THEN NULL
          ELSE last_read_chapter_url
        END,
        latest_available_chapter = COALESCE(?, latest_available_chapter),
        latest_chapter_date = COALESCE(?, latest_chapter_date),
        publication_status = COALESCE(?, publication_status),
        official_chapters = COALESCE(?, official_chapters),
        external_url = COALESCE(?, external_url),
        status = COALESCE(?, status),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    args: [
      title ?? null,
      cover_url ?? null,
      preferred_source ?? null,
      manga_url ?? null,
      shouldClearChapterUrl ? 1 : 0,
      latest_available_chapter !== undefined && latest_available_chapter !== null
        ? Number(latest_available_chapter)
        : null,
      latest_chapter_date ?? null,
      publication_status ?? null,
      official_chapters !== undefined && official_chapters !== null
        ? Number.parseInt(official_chapters, 10) || null
        : null,
      external_url ?? null,
      status ?? null,
      id,
    ],
  });

  return getLibraryById(id);
}

export async function importLibraryItems(items) {
  await initDatabase();
  if (!Array.isArray(items)) {
    throw new Error('Le format d’import doit contenir un tableau "items".');
  }

  const statements = [];
  let skipped = 0;

  for (const raw of items) {
    if (
      !raw ||
      typeof raw.title !== 'string' ||
      typeof raw.manga_url !== 'string' ||
      typeof raw.preferred_source !== 'string'
    ) {
      skipped++;
      continue;
    }

    const safeStatus = VALID_STATUSES.has(raw.status) ? raw.status : 'READING';
    statements.push({
      sql: `
        INSERT INTO library (
          title,
          cover_url,
          preferred_source,
          manga_url,
          last_read_chapter,
          last_read_chapter_url,
          last_read_page,
          last_scroll_percent,
          latest_available_chapter,
          latest_chapter_date,
          publication_status,
          official_chapters,
          external_url,
          status,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
        ON CONFLICT(manga_url) DO UPDATE SET
          title = COALESCE(excluded.title, library.title),
          cover_url = COALESCE(excluded.cover_url, library.cover_url),
          preferred_source = COALESCE(excluded.preferred_source, library.preferred_source),
          last_read_chapter = MAX(library.last_read_chapter, excluded.last_read_chapter),
          latest_available_chapter = MAX(library.latest_available_chapter, excluded.latest_available_chapter),
          latest_chapter_date = COALESCE(excluded.latest_chapter_date, library.latest_chapter_date),
          publication_status = COALESCE(excluded.publication_status, library.publication_status),
          official_chapters = COALESCE(excluded.official_chapters, library.official_chapters),
          external_url = COALESCE(excluded.external_url, library.external_url),
          status = excluded.status
      `,
      args: [
        raw.title.trim(),
        raw.cover_url || null,
        raw.preferred_source.trim(),
        raw.manga_url.trim(),
        Number(raw.last_read_chapter) || 0,
        raw.last_read_chapter_url || null,
        Math.max(0, Number.parseInt(raw.last_read_page, 10) || 0),
        Math.min(100, Math.max(0, Number(raw.last_scroll_percent) || 0)),
        Number(raw.latest_available_chapter) || 0,
        raw.latest_chapter_date || null,
        raw.publication_status || null,
        raw.official_chapters !== undefined && raw.official_chapters !== null
          ? Number.parseInt(raw.official_chapters, 10) || null
          : null,
        raw.external_url || null,
        safeStatus,
        typeof raw.updated_at === 'string' ? raw.updated_at : null,
      ],
    });
  }

  if (statements.length > 0) {
    await db.batch(statements, 'write');
  }

  return { imported: statements.length, skipped };
}

function replaceOriginIfMatching(rawUrl, targetOrigin, onlyIfMatchesHost = null) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (onlyIfMatchesHost && parsed.host.toLowerCase() !== onlyIfMatchesHost.toLowerCase()) {
      return rawUrl;
    }
    const target = new URL(targetOrigin);
    parsed.protocol = target.protocol;
    parsed.host = target.host;
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

export async function migrateSourceUrls(sourceName, newBaseUrl) {
  await initDatabase();
  const res = await db.execute({
    sql: `
      SELECT id, manga_url, last_read_chapter_url, cover_url
      FROM library
      WHERE LOWER(preferred_source) = LOWER(?)
    `,
    args: [sourceName],
  });

  const rows = toPlainRows(res);
  const statements = [];

  for (const row of rows) {
    let oldHost = null;
    try {
      oldHost = new URL(row.manga_url).host;
    } catch {
      oldHost = null;
    }

    const nextMangaUrl = replaceOriginIfMatching(row.manga_url, newBaseUrl);
    const nextChapterUrl = replaceOriginIfMatching(row.last_read_chapter_url, newBaseUrl);
    const nextCoverUrl = oldHost
      ? replaceOriginIfMatching(row.cover_url, newBaseUrl, oldHost)
      : row.cover_url;

    if (
      nextMangaUrl !== row.manga_url ||
      nextChapterUrl !== row.last_read_chapter_url ||
      nextCoverUrl !== row.cover_url
    ) {
      statements.push({
        sql: `
          UPDATE library
          SET manga_url = ?, last_read_chapter_url = ?, cover_url = ?
          WHERE id = ?
        `,
        args: [nextMangaUrl, nextChapterUrl, nextCoverUrl, row.id],
      });
    }
  }

  if (statements.length > 0) {
    await db.batch(statements, 'write');
  }

  return statements.length;
}

export async function deleteLibraryItem(id) {
  await initDatabase();
  const res = await db.execute({
    sql: 'DELETE FROM library WHERE id = ?',
    args: [id],
  });
  return (res.rowsAffected || 0) > 0;
}

export function closeDatabase() {
  try {
    db.close();
  } catch {
    // Ignore si déjà fermée
  }
}

export default db;
