/**
 * Modèle standardisé pour implémenter un connecteur de site source.
 * Chaque source active doit exporter ces propriétés et méthodes.
 */
export const templateSource = {
  name: 'TemplateSource',
  baseUrl: 'https://example.com',

  /**
   * Recherche un manga sur le site source.
   * @param {string} query
   * @returns {Promise<Array<{ title: string, url: string, cover: string, sourceName: string, latestChapterNumber: number, totalChapters: number }>>}
   */
  async search(query) {
    void query;
    return [];
  },

  /**
   * Récupère la liste ordonnée des chapitres d'un manga.
   * @param {string} mangaUrl
   * @returns {Promise<Array<{ number: number, title: string, url: string, date: string | null }>>}
   */
  async getChapters(mangaUrl) {
    void mangaUrl;
    return [];
  },

  /**
   * Récupère les URLs brutes des planches d'un chapitre.
   * @param {string} chapterUrl
   * @returns {Promise<string[]>}
   */
  async getPages(chapterUrl) {
    void chapterUrl;
    return [];
  },
};

export default templateSource;
