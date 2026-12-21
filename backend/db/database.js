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
        rating INTEGER NOT NULL DEFAULT 0,
        personal_note TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        reading_mode TEXT,
        reading_direction TEXT,
        origin_country TEXT,
        status TEXT NOT NULL DEFAULT 'READING' CHECK(status IN ('READING', 'PLAN_TO_READ', 'COMPLETED')),
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.execute('CREATE INDEX IF NOT EXISTS idx_library_updated_at ON library(updated_at DESC)');
    await db.execute('CREATE INDEX IF NOT EXISTS idx_library_status ON library(status)');

    await db.execute(`
      CREATE TABLE IF NOT EXISTS reading_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        library_id INTEGER NOT NULL,
        manga_title TEXT NOT NULL,
        cover_url TEXT,
        preferred_source TEXT NOT NULL,
        chapter_number REAL NOT NULL DEFAULT 0,
        chapter_title TEXT,
        chapter_url TEXT NOT NULL,
        read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute('CREATE INDEX IF NOT EXISTS idx_history_read_at ON reading_history(read_at DESC, id DESC)');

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
      ['rating', 'ALTER TABLE library ADD COLUMN rating INTEGER NOT NULL DEFAULT 0'],
      ['personal_note', "ALTER TABLE library ADD COLUMN personal_note TEXT NOT NULL DEFAULT ''"],
      ['tags', "ALTER TABLE library ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'"],
      ['reading_mode', 'ALTER TABLE library ADD COLUMN reading_mode TEXT'],
      ['reading_direction', 'ALTER TABLE library ADD COLUMN reading_direction TEXT'],
      ['origin_country', 'ALTER TABLE library ADD COLUMN origin_country TEXT'],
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

const VALID_READING_MODES = new Set(['webtoon', 'single', 'double']);
const VALID_READING_DIRECTIONS = new Set(['ltr', 'rtl']);

function sanitizeTags(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = raw.split(',');
    }
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item || '').trim().slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeLibraryRow(row) {
  if (!row) return null;
  return {
    ...row,
    rating: Math.min(5, Math.max(0, Number.parseInt(row.rating, 10) || 0)),
    personal_note: typeof row.personal_note === 'string' ? row.personal_note : '',
    tags: sanitizeTags(row.tags),
    reading_mode: VALID_READING_MODES.has(row.reading_mode) ? row.reading_mode : null,
    reading_direction: VALID_READING_DIRECTIONS.has(row.reading_direction) ? row.reading_direction : null,
    origin_country: typeof row.origin_country === 'string' && row.origin_country ? row.origin_country : null,
  };
}

export async function getAllLibrary() {
  await initDatabase();
  const res = await db.execute('SELECT * FROM library ORDER BY updated_at DESC, id DESC');
  return res.rows.map(normalizeLibraryRow);
}

export async function getLibraryById(id) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT * FROM library WHERE id = ?',
    args: [id],
  });
  return normalizeLibraryRow(res.rows[0] || null);
}

export async function getLibraryByUrl(mangaUrl) {
  await initDatabase();
  const res = await db.execute({
    sql: 'SELECT * FROM library WHERE manga_url = ?',
    args: [mangaUrl],
  });
  return normalizeLibraryRow(res.rows[0] || null);
}

export async function getReadingItems() {
  await initDatabase();
  const res = await db.execute(
    "SELECT * FROM library WHERE status = 'READING' ORDER BY updated_at DESC"
  );
  return res.rows.map(normalizeLibraryRow);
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
    rating,
    personal_note,
    tags,
    reading_mode,
    reading_direction,
    origin_country,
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
  const ratingValue =
    rating !== undefined && rating !== null
      ? Math.min(5, Math.max(0, Number.parseInt(rating, 10) || 0))
      : null;
  const noteValue =
    personal_note !== undefined && personal_note !== null
      ? String(personal_note).slice(0, 1000)
      : null;
  const tagsValue = tags !== undefined && tags !== null ? JSON.stringify(sanitizeTags(tags)) : null;
  const modeValue =
    reading_mode !== undefined
      ? VALID_READING_MODES.has(reading_mode)
        ? reading_mode
        : null
      : undefined;
  const dirValue =
    reading_direction !== undefined
      ? VALID_READING_DIRECTIONS.has(reading_direction)
        ? reading_direction
        : null
      : undefined;
  const originValue =
    origin_country !== undefined && origin_country !== null
      ? String(origin_country).trim().toUpperCase().slice(0, 12) || null
      : null;

  const isMarkingCompleted = status === 'COMPLETED';

  await db.execute({
    sql: `
      UPDATE library
      SET
        title = COALESCE(?, title),
        cover_url = COALESCE(?, cover_url),
        preferred_source = COALESCE(?, preferred_source),
        manga_url = COALESCE(?, manga_url),
        last_read_chapter = CASE
          WHEN ? = 1 AND latest_available_chapter > last_read_chapter THEN latest_available_chapter
          ELSE last_read_chapter
        END,
        last_scroll_percent = CASE
          WHEN ? = 1 THEN 100
          ELSE last_scroll_percent
        END,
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
        rating = COALESCE(?, rating),
        personal_note = COALESCE(?, personal_note),
        tags = COALESCE(?, tags),
        reading_mode = CASE WHEN ? = 1 THEN ? ELSE reading_mode END,
        reading_direction = CASE WHEN ? = 1 THEN ? ELSE reading_direction END,
        origin_country = COALESCE(?, origin_country),
        status = COALESCE(?, status),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    args: [
      title ?? null,
      cover_url ?? null,
      preferred_source ?? null,
      manga_url ?? null,
      isMarkingCompleted ? 1 : 0,
      isMarkingCompleted ? 1 : 0,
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
      ratingValue,
      noteValue,
      tagsValue,
      modeValue !== undefined ? 1 : 0,
      modeValue ?? null,
      dirValue !== undefined ? 1 : 0,
      dirValue ?? null,
      originValue,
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
    const safeRating = Math.min(5, Math.max(0, Number.parseInt(raw.rating, 10) || 0));
    const safeNote = typeof raw.personal_note === 'string' ? raw.personal_note.slice(0, 1000) : '';
    const safeTags = JSON.stringify(sanitizeTags(raw.tags));
    const safeMode = VALID_READING_MODES.has(raw.reading_mode) ? raw.reading_mode : null;
    const safeDir = VALID_READING_DIRECTIONS.has(raw.reading_direction) ? raw.reading_direction : null;
    const safeOrigin =
      typeof raw.origin_country === 'string' && raw.origin_country.trim()
        ? raw.origin_country.trim().toUpperCase().slice(0, 12)
        : null;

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
          rating,
          personal_note,
          tags,
          reading_mode,
          reading_direction,
          origin_country,
          status,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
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
          rating = MAX(library.rating, excluded.rating),
          personal_note = CASE WHEN LENGTH(excluded.personal_note) > 0 THEN excluded.personal_note ELSE library.personal_note END,
          tags = CASE WHEN excluded.tags != '[]' THEN excluded.tags ELSE library.tags END,
          reading_mode = COALESCE(excluded.reading_mode, library.reading_mode),
          reading_direction = COALESCE(excluded.reading_direction, library.reading_direction),
          origin_country = COALESCE(excluded.origin_country, library.origin_country),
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
        safeRating,
        safeNote,
        safeTags,
        safeMode,
        safeDir,
        safeOrigin,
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

export async function getReadingHistory(limit = 30) {
  await initDatabase();
  const safeLimit = Math.min(60, Math.max(1, Number.parseInt(limit, 10) || 30));
  const res = await db.execute({
    sql: 'SELECT * FROM reading_history ORDER BY read_at DESC, id DESC LIMIT ?',
    args: [safeLimit],
  });
  return res.rows;
}

export async function recordReadingHistory({
  library_id,
  manga_title,
  cover_url = null,
  preferred_source,
  chapter_number = 0,
  chapter_title = null,
  chapter_url,
}) {
  await initDatabase();
  if (!library_id || !manga_title || !preferred_source || !chapter_url) return null;

  // Évite les doublons si le même chapitre est réouvert : on met simplement à jour la date
  const existing = await db.execute({
    sql: 'SELECT id FROM reading_history WHERE library_id = ? AND chapter_url = ? ORDER BY id DESC LIMIT 1',
    args: [library_id, chapter_url],
  });

  if (existing.rows[0]?.id) {
    await db.execute({
      sql: `
        UPDATE reading_history
        SET manga_title = ?, cover_url = COALESCE(?, cover_url), chapter_title = COALESCE(?, chapter_title), read_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      args: [manga_title, cover_url, chapter_title, existing.rows[0].id],
    });
  } else {
    await db.execute({
      sql: `
        INSERT INTO reading_history (
          library_id, manga_title, cover_url, preferred_source, chapter_number, chapter_title, chapter_url, read_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `,
      args: [
        library_id,
        manga_title,
        cover_url,
        preferred_source,
        Number(chapter_number) || 0,
        chapter_title || null,
        chapter_url,
      ],
    });

    // Garde au maximum les 300 dernières entrées (~12 semaines de heatmap, très léger sur Turso)
    await db.execute(`
      DELETE FROM reading_history
      WHERE id NOT IN (
        SELECT id FROM reading_history ORDER BY read_at DESC, id DESC LIMIT 300
      )
    `);
  }

  return true;
}

export async function clearReadingHistory() {
  await initDatabase();
  await db.execute('DELETE FROM reading_history');
  return true;
}

/**
 * Calcule l'activité quotidienne (84 derniers jours = 12 semaines) et la série de jours consécutifs (Streak)
 * directement depuis la table reading_history (zéro table supplémentaire).
 */
export async function getReadingActivity(days = 84) {
  await initDatabase();
  const safeDays = Math.min(180, Math.max(7, Number.parseInt(days, 10) || 84));
  const res = await db.execute({
    sql: `
      SELECT substr(read_at, 1, 10) AS day, COUNT(*) AS count
      FROM reading_history
      WHERE read_at >= date('now', ?)
      GROUP BY day
      ORDER BY day ASC
    `,
    args: [`-${safeDays} days`],
  });

  const countByDay = new Map();
  for (const row of res.rows || []) {
    if (row.day) countByDay.set(row.day, Number(row.count) || 0);
  }

  // Construit les 84 jours consécutifs jusqu'à aujourd'hui (UTC)
  const today = new Date();
  const daily = [];
  for (let offset = safeDays - 1; offset >= 0; offset--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - offset));
    const key = d.toISOString().slice(0, 10);
    daily.push({ day: key, count: countByDay.get(key) || 0 });
  }

  // Calcul du streak actuel (aujourd'hui ou hier toléré pour ne pas casser la série avant de lire ce soir)
  let currentStreak = 0;
  const lastIdx = daily.length - 1;
  let cursor = daily[lastIdx]?.count > 0 ? lastIdx : lastIdx - 1;
  while (cursor >= 0 && daily[cursor]?.count > 0) {
    currentStreak++;
    cursor--;
  }

  // Record de streak sur la période
  let longestStreak = 0;
  let running = 0;
  let activeDays = 0;
  for (const entry of daily) {
    if (entry.count > 0) {
      activeDays++;
      running++;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  return {
    days: safeDays,
    currentStreak,
    longestStreak,
    activeDays,
    daily,
  };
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
