// ==UserScript==
// @name         Scan Aggregator — Sync Japscan
// @namespace    http://127.0.0.1:3001/
// @version      1.0.0
// @description  Synchronise automatiquement les chapitres lus sur Japscan et ajoute un bouton "+ Scan Aggregator" sur chaque fiche manga.
// @author       Scan Aggregator
// @match        *://*.japscan.*/*
// @match        *://japscan.*/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      localhost
// ==/UserScript==

(function () {
  'use strict';

  const API_ENDPOINT = 'http://127.0.0.1:3001/api/external-progress';

  function showToast(message, isError = false) {
    const existing = document.getElementById('scan-agg-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'scan-agg-toast';
    toast.textContent = message;
    Object.assign(toast.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '999999',
      padding: '10px 14px',
      borderRadius: '10px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '600',
      color: '#fff',
      background: isError ? '#991b1b' : '#4338ca',
      border: isError ? '1px solid #ef4444' : '1px solid #6366f1',
      boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
      transition: 'opacity 0.25s ease',
    });

    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 300);
    }, 2800);
  }

  function sendSync(payload, onDone) {
    GM_xmlhttpRequest({
      method: 'POST',
      url: API_ENDPOINT,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify(payload),
      timeout: 5000,
      onload(res) {
        if (res.status >= 200 && res.status < 300) {
          onDone?.(null, res.responseText);
        } else {
          onDone?.(new Error(`HTTP ${res.status}`));
        }
      },
      onerror() {
        onDone?.(new Error('Serveur local Scan Aggregator éteint (127.0.0.1:3001)'));
      },
      ontimeout() {
        onDone?.(new Error('Timeout serveur local'));
      },
    });
  }

  function cleanTitle(raw) {
    return String(raw || '')
      .replace(/^Manga\s+/i, '')
      .replace(/\s*[-–|]\s*Japscan.*$/i, '')
      .replace(/\s*(?:Chapitre|Scan|Tome|Volume)\s+[0-9.]+.*$/i, '')
      .replace(/\s+VF\s*$/i, '')
      .trim();
  }

  function extractSlugFromPath(pathname) {
    const m = pathname.match(/^\/(?:manga|lecture-en-ligne)\/([^/]+)/i);
    return m ? m[1] : null;
  }

  function slugToReadableTitle(slug) {
    return String(slug || '')
      .split('-')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  const pathname = window.location.pathname;
  const origin = window.location.origin;

  // 1. Page de lecture d'un chapitre (/lecture-en-ligne/<slug>/<num>/ ou /manga/<slug>/<num>/)
  const chapterMatch = pathname.match(
    /^\/(?:lecture-en-ligne|manga)\/([^/]+)\/(?:volume-|tome-)?([0-9]+(?:[.-][0-9]+)?)\/?$/i
  );

  if (chapterMatch) {
    const slug = chapterMatch[1];
    const chapNum = Number.parseFloat(chapterMatch[2].replace('-', '.'));
    if (!Number.isFinite(chapNum)) return;

    const h1 = document.querySelector('h1')?.textContent || document.title;
    const breadcrumbLink = document.querySelector(`a[href*="/manga/${slug}"]`);
    const title =
      cleanTitle(breadcrumbLink?.textContent) ||
      cleanTitle(h1) ||
      slugToReadableTitle(slug);

    const mangaUrl = `${origin}/manga/${slug}/`;
    const chapterUrl = window.location.href;

    sendSync(
      {
        title,
        manga_url: mangaUrl,
        chapter_number: chapNum,
        chapter_url: chapterUrl,
        source_name: 'Japscan',
      },
      (err) => {
        if (!err) {
          showToast(`✓ Scan Aggregator : ${title} — Ch. ${chapNum} synchronisé`);
        }
      }
    );
    return;
  }

  // 2. Page fiche manga (/manga/<slug>/) : ajoute un bouton "+ Ajouter à Scan Aggregator"
  const mangaMatch = pathname.match(/^\/manga\/([^/]+)\/?$/i);
  if (mangaMatch) {
    const slug = mangaMatch[1];
    const h1 = document.querySelector('h1')?.textContent || document.title;
    const title = cleanTitle(h1) || slugToReadableTitle(slug);

    const coverEl =
      document.querySelector('.m-2 img, #main img[src*="imgs"], img[alt*="' + title + '"]') ||
      document.querySelector('#main img');
    const coverUrl = coverEl?.src || null;

    // Détecte le dernier numéro de chapitre présent sur la fiche
    let latestChapter = 0;
    document.querySelectorAll(`a[href*="/${slug}/"]`).forEach((a) => {
      const m = a.getAttribute('href')?.match(/\/(?:volume-|tome-)?([0-9]+(?:[.-][0-9]+)?)\/?$/i);
      if (m) {
        const n = Number.parseFloat(m[1].replace('-', '.'));
        if (Number.isFinite(n) && n > latestChapter) latestChapter = n;
      }
    });

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '+ Ajouter à Scan Aggregator';
    Object.assign(btn.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '999998',
      padding: '10px 14px',
      borderRadius: '10px',
      border: '1px solid #6366f1',
      background: '#4f46e5',
      color: '#fff',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '600',
      cursor: 'pointer',
      boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    });

    btn.addEventListener('click', () => {
      btn.disabled = true;
      btn.textContent = 'Synchronisation...';
      sendSync(
        {
          title,
          manga_url: `${origin}/manga/${slug}/`,
          cover_url: coverUrl,
          latest_available_chapter: latestChapter,
          source_name: 'Japscan',
        },
        (err) => {
          btn.disabled = false;
          if (err) {
            btn.textContent = '+ Ajouter à Scan Aggregator';
            showToast(`Erreur : ${err.message}`, true);
          } else {
            btn.textContent = '✓ Dans Scan Aggregator';
            btn.style.background = '#059669';
            btn.style.borderColor = '#10b981';
            showToast(`✓ "${title}" ajouté à ta bibliothèque !`);
          }
        }
      );
    });

    document.body.appendChild(btn);
  }
})();
