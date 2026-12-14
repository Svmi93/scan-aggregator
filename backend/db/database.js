import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TURSO_URL = process.env.TURSO_DATABASE_URL?.trim() || '';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN?.trim() || '';
const LOCAL_DB_PATH = process.env.DB_PATH || path.join(__dirname, 'database.sqlite');

const isTurso = Boolean(TURSO_URL);
const isMemory = !isTurso && LOCAL_DB_PATH === ':memory:';

/**
 * Driver HTTP pur JS pour Turso (Hrana v2 /v2/pipeline) :
 * Zéro dépendance native — fonctionne sur Android Termux ARM64, Windows, Linux, Render.
 */
function createTursoHttpDriver(rawUrl, authToken) {
  const httpOrigin = rawUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '');
  const pipelineUrl = `${httpOrigin}/v2/pipeline`;

  function encodeArg(val) {
    if (val === null || val === undefined) return { type: 'null' };
    if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return { type: 'null' };
      return Number.isInteger(val)
        ? { type: 'integer', value: String(val) }
        : { type: 'float', value: val };
    }
    return { type: 'text', value: String(val) };
  }

  function decodeCell(cell) {
    if (!cell || cell.type === 'null') return null;
    if (cell.type === 'integer' || cell.type === 'float') return Number(cell.value);
    if (cell.type === 'text') return String(cell.value);
    return cell.value ?? null;
  }

  async function runPipeline(statements) {
    const requests = [
      ...statements.map((stmt) => ({
        type: 'execute',
        stmt: {
          sql: stmt.sql,
          args: (stmt.args || []).map(encodeArg),
        },
      })),
      { type: 'close' },
    ];

    const res = await fetch(pipelineUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({ requests }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Erreur Turso HTTP ${res.status} : ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];

    return statements.map((_stmt, idx) => {
      const entry = results[idx];
      if (!entry) return { rows: [], rowsAffected: 0 };
      if (entry.type === 'error') {
        throw new Error(entry.error?.message || 'Erreur SQL Turso');
      }
      const execRes = entry.response?.result || {};
      const cols = (execRes.cols || []).map((c) => c.name);
      const rows = (execRes.rows || []).map((rawRow) => {
        const obj = {};
        cols.forEach((colName, cIdx) => {
          obj[colName] = decodeCell(rawRow[cIdx]);
        });
        return obj;
      });
      return {
        rows,
        rowsAffected: Number(execRes.affected_row_count) || 0,
      };
    });
  }

  return {
    async execute(input) {
      const stmt = typeof input === 'string' ? { sql: input, args: [] } : input;
      const [res] = await runPipeline([stmt]);
      return res;
    },
    async batch(statements) {
      if (statements.length === 0) return [];
      return runPipeline(statements);
    },
    close() {},
  };
}

/**
 * Driver SQLite local basé sur node:sqlite (natif dans Node.js 22+, zéro paquet npm).
 */
async function createLocalSqliteDriver(dbPath) {
  const { DatabaseSync } = await import('node:sqlite');
  const nativeDb = new DatabaseSync(dbPath);

  function executeSync(input) {
    const stmtObj = typeof input === 'string' ? { sql: input, args: [] } : input;
    const sql = stmtObj.sql.trim();
    const args = (stmtObj.args || []).map((v) => (v === undefined ? null : v));

    const upper = sql.toUpperCase();
    const returnsRows = upper.startsWith('SELECT') || upper.startsWith('PRAGMA');
    const prepared = nativeDb.prepare(sql);

    if (returnsRows) {
      const rows = prepared.all(...args).map((row) => {
        const plain = {};
        for (const [k, v] of Object.entries(row)) {
          plain[k] = typeof v === 'bigint' ? Number(v) : v;
        }
        return plain;
      });
      return { rows, rowsAffected: 0 };
    }

    const info = prepared.run(...args);
    return { rows: [], rowsAffected: Number(info?.changes) || 0 };
  }

  return {
    async execute(input) {
      return executeSync(input);
    },
    async batch(statements) {
      if (statements.length === 0) return [];
      nativeDb.exec('BEGIN');
      try {
        const results = statements.map((s) => executeSync(s));
        nativeDb.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          nativeDb.exec('ROLLBACK');
        } catch {
          // Ignore
        }
        throw err;
      }
    },
    close() {
      try {
        nativeDb.close();
      } catch {
        // Ignore
      }
    },
  };
}

const db = isTurso
  ? createTursoHttpDriver(TURSO_URL, TURSO_TOKEN)
  : await createLocalSqliteDriver(isMemory ? ':memory:' : path.resolve(LOCAL_DB_PATH));

const VALID_STATUSES = new Set(['READING', 'PLAN_TO_READ', 'COMPLETED']);

let initPromise = null;

export function getDbMode() {
  if (isTurso) return 'turso-http';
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
        is_favorite INTEGER NOT NULL DEFAULT 0,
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
    const existingColumns = new Set((pragmaRes.rows || []).map((col) => col.name));

    const migrations = [
      ['latest_chapter_date', 'ALTER TABLE library ADD COLUMN latest_chapter_date TEXT'],
      ['publication_status', 'ALTER TABLE library ADD COLUMN publication_status TEXT'],
      ['official_chapters', 'ALTER TABLE library ADD COLUMN official_chapters INTEGER'],
      ['external_url', 'ALTER TABLE library ADD COLUMN external_url TEXT'],
      ['is_favorite', 'ALTER TABLE library ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0'],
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
  return res.rows[0] ? res.rows[0].value : null;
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
  return res.rows;
}

export async function getLibraryById(id) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT * FROM library WHERE id = ?',
    args: [id],
  });
  return res.rows[0] || null;
}

export async function getLibraryByUrl(mangaUrl) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT * FROM library WHERE manga_url = ?',
    args: [mangaUrl],
  });
  return res.rows[0] || null;
}

export async function getReadingItems() {
  await initDatabase();
  const res = await db.execute(
    "SELECT * FROM library WHERE status = 'READING' ORDER BY updated_at DESC"
  );
  return res.rows;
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
    is_favorite,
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

  const favValue =
    is_favorite !== undefined && is_favorite !== null ? (is_favorite ? 1 : 0) : null;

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
        is_favorite = COALESCE(?, is_favorite),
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
      favValue,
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
          is_favorite,
          status,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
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
          is_favorite = MAX(library.is_favorite, excluded.is_favorite),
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
        raw.is_favorite ? 1 : 0,
        safeStatus,
        typeof raw.updated_at === 'string' ? raw.updated_at : null,
      ],
    });
  }

  if (statements.length > 0) {
    await db.batch(statements);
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

  const rows = res.rows;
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
    await db.batch(statements);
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
  db.close();
}

export default db;
