import { Router } from 'express';
import {
  getAllLibrary,
  getLibraryById,
  getLibraryByUrl,
  getReadingItems,
  upsertLibraryItem,
  updateProgress,
  updateLatestChapter,
  updateLibraryMeta,
  importLibraryItems,
  deleteLibraryItem,
  getReadingHistory,
  recordReadingHistory,
  clearReadingHistory,
  getReadingActivity,
} from '../db/database.js';
import { getSourceByName, getChaptersFromSource } from '../sources/index.js';
import { runWithConcurrency } from '../utils/http.js';

const router = Router();
const VALID_STATUSES = new Set(['READING', 'PLAN_TO_READ', 'COMPLETED']);

function parsePositiveId(rawId) {
  const id = Number.parseInt(rawId, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * GET /api/library?status=READING
 */
router.get('/', async (req, res, next) => {
  try {
    const { status } = req.query;
    let items = await getAllLibrary();

    if (status) {
      const upper = String(status).toUpperCase();
      if (!VALID_STATUSES.has(upper)) {
        return res.status(400).json({ error: 'Statut de filtre invalide.' });
      }
      items = items.filter((item) => item.status === upper);
    }

    res.json({ items, total: items.length });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/export
 */
router.get('/export', async (_req, res, next) => {
  try {
    const items = await getAllLibrary();
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      total: items.length,
      items,
    };
    res.setHeader('Content-Disposition', 'attachment; filename="scan-aggregator-backup.json"');
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/import
 */
router.post('/import', async (req, res) => {
  const rawItems = Array.isArray(req.body) ? req.body : req.body?.items;
  if (!Array.isArray(rawItems)) {
    return res.status(400).json({ error: 'Fichier de sauvegarde invalide : tableau "items" attendu.' });
  }

  try {
    const result = await importLibraryItems(rawItems);
    const items = await getAllLibrary();
    res.json({ ...result, total: items.length, items });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Erreur lors de l’import.' });
  }
});

/**
 * POST /api/library/refresh
 */
router.post('/refresh', async (_req, res, next) => {
  try {
    const readingItems = await getReadingItems();
    const updated = [];
    const errors = [];

    await runWithConcurrency(readingItems, 3, async (item) => {
      const source = getSourceByName(item.preferred_source);
      if (!source) {
        if (String(item.preferred_source).toLowerCase() === 'japscan') {
          return;
        }
        errors.push({
          id: item.id,
          title: item.title,
          reason: `Source "${item.preferred_source}" introuvable ou inactive.`,
        });
        return;
      }

      try {
        const chapters = await getChaptersFromSource(source.name, item.manga_url, { bypassCache: true });
        const latestEntry = chapters.length > 0 ? chapters[chapters.length - 1] : null;
        const maxChapter = chapters.reduce(
          (max, ch) => (Number.isFinite(ch.number) && ch.number > max ? ch.number : max),
          item.latest_available_chapter || 0
        );
        const latestDate =
          latestEntry?.date ||
          [...chapters].reverse().find((ch) => ch.date)?.date ||
          null;

        const hasNewChapter = maxChapter > (item.latest_available_chapter || 0);
        const effectiveDate = latestDate || (hasNewChapter ? new Date().toISOString() : null);
        const hasNewDate = Boolean(effectiveDate && effectiveDate !== item.latest_chapter_date);

        if (hasNewChapter || hasNewDate) {
          const refreshedItem = await updateLatestChapter(item.id, maxChapter, effectiveDate);
          if (hasNewChapter) {
            updated.push({
              id: item.id,
              title: item.title,
              previousLatest: item.latest_available_chapter,
              newLatest: refreshedItem.latest_available_chapter,
              latestDate: refreshedItem.latest_chapter_date,
            });
          }
        }
      } catch (err) {
        errors.push({
          id: item.id,
          title: item.title,
          reason: err.message || 'Erreur lors de la vérification des chapitres.',
        });
      }
    });

    res.json({
      checked: readingItems.length,
      updatedCount: updated.length,
      updated,
      errors,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/activity
 */
router.get('/activity', async (req, res, next) => {
  try {
    const days = Number.parseInt(req.query.days || '84', 10) || 84;
    const activity = await getReadingActivity(days);
    res.json(activity);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/history
 */
router.get('/history', async (req, res, next) => {
  try {
    const limit = Number.parseInt(req.query.limit || '30', 10) || 30;
    const items = await getReadingHistory(limit);
    res.json({ items, total: items.length });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/history
 */
router.post('/history', async (req, res, next) => {
  try {
    const {
      library_id,
      manga_title,
      cover_url,
      preferred_source,
      chapter_number,
      chapter_title,
      chapter_url,
    } = req.body || {};

    if (!library_id || !manga_title || !preferred_source || !chapter_url) {
      return res.status(400).json({ error: 'Champs obligatoires manquants pour l’historique.' });
    }

    await recordReadingHistory({
      library_id: Number.parseInt(library_id, 10),
      manga_title: String(manga_title).trim(),
      cover_url: cover_url || null,
      preferred_source: String(preferred_source).trim(),
      chapter_number: Number(chapter_number) || 0,
      chapter_title: chapter_title ? String(chapter_title).trim() : null,
      chapter_url: String(chapter_url).trim(),
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/library/history
 */
router.delete('/history', async (_req, res, next) => {
  try {
    await clearReadingHistory();
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/:id
 */
router.get('/:id', async (req, res, next) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'ID invalide.' });
    }

    const item = await getLibraryById(id);
    if (!item) {
      return res.status(404).json({ error: 'Œuvre introuvable dans la bibliothèque.' });
    }

    res.json(item);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library
 */
router.post('/', async (req, res, next) => {
  try {
    const {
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
    } = req.body || {};

    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'Le champ "title" est obligatoire.' });
    }
    if (!preferred_source || typeof preferred_source !== 'string' || !preferred_source.trim()) {
      return res.status(400).json({ error: 'Le champ "preferred_source" est obligatoire.' });
    }
    if (!manga_url || typeof manga_url !== 'string' || !manga_url.trim()) {
      return res.status(400).json({ error: 'Le champ "manga_url" est obligatoire.' });
    }

    if (status && !VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Le champ "status" est invalide.' });
    }

    const existed = Boolean(await getLibraryByUrl(manga_url.trim()));
    const item = await upsertLibraryItem({
      title: title.trim(),
      cover_url: cover_url || null,
      preferred_source: preferred_source.trim(),
      manga_url: manga_url.trim(),
      last_read_chapter,
      last_read_chapter_url: last_read_chapter_url || null,
      last_read_page,
      last_scroll_percent,
      latest_available_chapter,
      status: status || 'READING',
    });

    res.status(existed ? 200 : 201).json(item);
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH / POST /api/library/:id/progress
 */
async function handleUpdateProgress(req, res, next) {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'ID invalide.' });
    }

    const existing = await getLibraryById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Œuvre introuvable dans la bibliothèque.' });
    }

    const {
      last_read_chapter,
      last_read_chapter_url,
      last_read_page,
      last_scroll_percent,
      status,
    } = req.body || {};

    if (last_read_chapter !== undefined && !Number.isFinite(Number(last_read_chapter))) {
      return res.status(400).json({ error: 'Le champ "last_read_chapter" doit être numérique.' });
    }

    if (status !== undefined && !VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Le champ "status" est invalide.' });
    }

    const autoStatus =
      status ??
      (existing.status === 'PLAN_TO_READ' && Number(last_read_chapter) > 0 ? 'READING' : undefined);

    const updated = await updateProgress(id, {
      last_read_chapter,
      last_read_chapter_url,
      last_read_page,
      last_scroll_percent,
      status: autoStatus,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

router.patch('/:id/progress', handleUpdateProgress);
router.post('/:id/progress', handleUpdateProgress);

/**
 * PATCH /api/library/:id
 */
router.patch('/:id', async (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'ID invalide.' });
  }

  const {
    title,
    cover_url,
    preferred_source,
    manga_url,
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
  } = req.body || {};

  if (status !== undefined && !VALID_STATUSES.has(status)) {
    return res.status(400).json({ error: 'Le champ "status" est invalide.' });
  }

  try {
    const updated = await updateLibraryMeta(id, {
      title,
      cover_url,
      preferred_source,
      manga_url,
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
    });

    if (!updated) {
      return res.status(404).json({ error: 'Œuvre introuvable dans la bibliothèque.' });
    }

    res.json(updated);
  } catch (err) {
    if (String(err.message || err.code).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Cette URL de manga existe déjà dans la bibliothèque.' });
    }
    return res.status(400).json({ error: err.message });
  }
});

/**
 * DELETE /api/library/:id
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'ID invalide.' });
    }

    const deleted = await deleteLibraryItem(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Œuvre introuvable dans la bibliothèque.' });
    }

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

export default router;
