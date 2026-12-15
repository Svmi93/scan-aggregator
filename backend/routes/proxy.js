import { Router } from 'express';
import { httpClient, DEFAULT_USER_AGENT, parseSafeHttpUrl } from '../utils/http.js';

const router = Router();

/**
 * GET /api/proxy?imageUrl=...&referer=...
 * Streaming pur d'images avec contournement anti-hotlink (Referer / User-Agent) et cache navigateur.
 */
router.get('/', async (req, res) => {
  const { imageUrl, referer } = req.query;

  const allowLocalhost = process.env.ALLOW_LOCAL_PROXY === 'true';
  const parsedImageUrl = parseSafeHttpUrl(imageUrl, { allowLocalhost });

  if (!parsedImageUrl) {
    return res.status(400).json({ error: 'Paramètre imageUrl invalide ou non autorisé.' });
  }

  const parsedReferer = referer ? parseSafeHttpUrl(referer, { allowLocalhost }) : null;
  const effectiveReferer = parsedReferer ? parsedReferer.href : `${parsedImageUrl.origin}/`;

  const controller = new AbortController();
  let upstreamStream = null;

  res.on('close', () => {
    if (!res.writableFinished) {
      controller.abort();
      if (upstreamStream) {
        upstreamStream.destroy();
      }
    }
  });

  const isMangaDexHost =
    parsedImageUrl.hostname === 'mangadex.org' ||
    parsedImageUrl.hostname.endsWith('.mangadex.org') ||
    parsedImageUrl.hostname.endsWith('.mangadex.network');

  const requestHeaders = isMangaDexHost
    ? {
        'User-Agent': 'ScanAggregator/1.0 (personal-reader)',
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      }
    : {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        Referer: effectiveReferer,
        Origin: new URL(effectiveReferer).origin,
      };

  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const upstream = await httpClient.get(parsedImageUrl.href, {
        responseType: 'stream',
        timeout: 20_000,
        signal: controller.signal,
        headers: requestHeaders,
        validateStatus: (status) => status >= 200 && status < 400,
      });

      upstreamStream = upstream.data;
      const contentType = upstream.headers['content-type'] || 'application/octet-stream';
      if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
        upstreamStream.destroy();
        return res.status(415).json({ error: `Type de contenu non image : ${contentType}` });
      }

      res.setHeader('Content-Type', contentType);
      if (upstream.headers['content-length']) {
        res.setHeader('Content-Length', upstream.headers['content-length']);
      }
      // Cache navigateur 24h pour relire instantanément sans surcharger le réseau
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      upstreamStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).json({ error: "Erreur lors du streaming de l'image." });
        } else {
          // Détruit la réponse (au lieu de res.end()) pour éviter que le navigateur
          // ne mette en cache une image coupée à moitié !
          res.destroy();
        }
      });

      upstreamStream.pipe(res);
      return;
    } catch (err) {
      lastErr = err;
      if (controller.signal.aborted) {
        return;
      }

      const status = err.response?.status;
      const isRetryable =
        !status || status === 429 || (status >= 500 && status <= 599);

      if (attempt < maxAttempts && isRetryable) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }

      if (status === 403 || status === 404) {
        return res.status(status).json({ error: `Image inaccessible côté source (HTTP ${status}).` });
      }

      return res.status(502).json({
        error: "Impossible de récupérer l'image depuis la source.",
        details: lastErr?.code || lastErr?.message,
      });
    }
  }
});

export default router;
