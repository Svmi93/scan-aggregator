/**
 * Calcule un résumé propre (chapitres, tomes, ou mixte tomes + chapitres)
 * à partir d'une liste d'éléments { number, kind }.
 */
export function summarizeEntries(entries) {
  const list = Array.isArray(entries) ? entries : [];
  let latestChapterNumber = 0;
  let latestTomeNumber = 0;
  let chapterCount = 0;
  let tomeCount = 0;

  for (const item of list) {
    const num = Number(item?.number);
    if (!Number.isFinite(num)) continue;

    if (item.kind === 'tome') {
      tomeCount++;
      if (num > latestTomeNumber) latestTomeNumber = num;
    } else {
      chapterCount++;
      if (num > latestChapterNumber) latestChapterNumber = num;
    }
  }

  let unitKind = 'chapter';
  if (tomeCount > 0 && chapterCount > 0) {
    unitKind = 'mixed';
  } else if (tomeCount > 0) {
    unitKind = 'tome';
  }

  return {
    latestChapterNumber,
    latestTomeNumber,
    totalChapters: list.length,
    chapterCount,
    tomeCount,
    unitKind,
  };
}

/**
 * Génère un libellé humain lisible dans le comparateur :
 * - "42 tomes + Ch. 386"
 * - "42 tomes"
 * - "Ch. 386"
 */
export function formatCoverageLabel({
  unitKind,
  latestTomeNumber = 0,
  latestChapterNumber = 0,
}) {
  if (unitKind === 'mixed' && latestTomeNumber > 0 && latestChapterNumber > 0) {
    return `${latestTomeNumber} tome${latestTomeNumber > 1 ? 's' : ''} + Ch. ${latestChapterNumber}`;
  }
  if (unitKind === 'tome' && latestTomeNumber > 0) {
    return `${latestTomeNumber} tome${latestTomeNumber > 1 ? 's' : ''}`;
  }
  if (latestChapterNumber > 0) {
    return `Ch. ${latestChapterNumber}`;
  }
  return 'À vérifier';
}
