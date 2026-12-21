const API_BASE = '/api';

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
    ...options,
  });

  if (response.status === 204) {
    return null;
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const err = new Error(errorBody.error || `Erreur API (${response.status})`);
    err.status = response.status;
    err.authRequired = Boolean(errorBody.authRequired);
    throw err;
  }

  return response.json();
}

export const api = {
  health: () => request('/health'),

  getAuthStatus: () => request('/auth/status'),

  login: (password) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),

  logout: () => request('/auth/logout', { method: 'POST' }),

  getNetworkInfo: () => request('/network-info'),

  getLibrary: (status) =>
    request(status ? `/library?status=${encodeURIComponent(status)}` : '/library'),

  getLibraryItem: (id) => request(`/library/${id}`),

  addToLibrary: (payload) =>
    request('/library', { method: 'POST', body: JSON.stringify(payload) }),

  updateLibraryItem: (id, payload) =>
    request(`/library/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  updateProgress: (id, payload) =>
    request(`/library/${id}/progress`, { method: 'PATCH', body: JSON.stringify(payload) }),

  sendProgressBeacon: (id, payload) => {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      return navigator.sendBeacon(`${API_BASE}/library/${id}/progress`, blob);
    }
    return false;
  },

  deleteLibraryItem: (id) =>
    request(`/library/${id}`, { method: 'DELETE' }),

  refreshLibrary: () => request('/library/refresh', { method: 'POST' }),

  exportLibrary: () => request('/library/export'),

  importLibrary: (payload) =>
    request('/library/import', { method: 'POST', body: JSON.stringify(payload) }),

  getHistory: (limit = 30) => request(`/library/history?limit=${limit}`),

  getActivity: (days = 84) => request(`/library/activity?days=${days}`),

  addHistory: (payload) =>
    request('/library/history', { method: 'POST', body: JSON.stringify(payload) }),

  clearHistory: () => request('/library/history', { method: 'DELETE' }),

  getRecommendations: (titles) =>
    request('/recommendations', { method: 'POST', body: JSON.stringify({ titles }) }),

  translate: (text) =>
    request('/translate', { method: 'POST', body: JSON.stringify({ text }) }),

  getSources: () => request('/sources'),

  search: (query, { media = 'all' } = {}) => {
    const p = new URLSearchParams({ q: query });
    if (media && media !== 'all') p.set('media', media);
    return request(`/search?${p.toString()}`);
  },

  getChapters: (source, mangaUrl, { refresh = false } = {}) =>
    request(
      `/chapters?source=${encodeURIComponent(source)}&mangaUrl=${encodeURIComponent(mangaUrl)}${refresh ? '&refresh=true' : ''}`
    ),

  getPages: (source, chapterUrl) =>
    request(
      `/pages?source=${encodeURIComponent(source)}&chapterUrl=${encodeURIComponent(chapterUrl)}`
    ),

  getComicSommaire: (editionUrl) =>
    request(`/comics/sommaire?editionUrl=${encodeURIComponent(editionUrl)}`),

  getMetadata: (title, { source = '', mangaUrl = '' } = {}) => {
    const p = new URLSearchParams({ title });
    if (source) p.set('source', source);
    if (mangaUrl) p.set('mangaUrl', mangaUrl);
    return request(`/metadata?${p.toString()}`);
  },

  getDiscover: ({ source = '', category = 'trending', genre = '', page = 1 } = {}) => {
    const p = new URLSearchParams({ category, page: String(page) });
    if (source && source !== 'ALL') p.set('source', source);
    if (genre) p.set('genre', genre);
    return request(`/discover?${p.toString()}`);
  },

  getDomains: () => request('/domains'),

  updateDomains: (domains) =>
    request('/domains', { method: 'PUT', body: JSON.stringify({ domains }) }),

  resetDomains: () => request('/domains/reset', { method: 'POST' }),

  getProxyUrl: (imageUrl, referer) =>
    `${API_BASE}/proxy?imageUrl=${encodeURIComponent(imageUrl)}&referer=${encodeURIComponent(referer || '')}`,
};
