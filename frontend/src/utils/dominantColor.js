/**
 * Extrait la couleur dominante vive d'une couverture sur un mini canvas 16x16.
 * Zéro dépendance externe, résultat mis en cache en mémoire.
 */
const colorCache = new Map();

export function extractDominantColor(imageUrl) {
  if (!imageUrl || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (colorCache.has(imageUrl)) {
    return Promise.resolve(colorCache.get(imageUrl));
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (result) => {
      colorCache.set(imageUrl, result);
      resolve(result);
    };

    img.onload = () => {
      try {
        const size = 16;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return finish(null);

        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lum = (max + min) / 2;
          const sat = max === 0 ? 0 : (max - min) / max;

          // Ignore le noir pur, le blanc pur et les gris très ternes
          if (lum < 28 || lum > 235) continue;

          // Donne plus de poids aux teintes vibrantes
          const weight = 0.25 + sat * sat * 3.5;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          weightSum += weight;
        }

        if (weightSum < 0.5) return finish(null);

        const r = Math.round(rSum / weightSum);
        const g = Math.round(gSum / weightSum);
        const b = Math.round(bSum / weightSum);
        finish({
          r,
          g,
          b,
          rgb: `${r}, ${g}, ${b}`,
        });
      } catch {
        // Canvas tainted (CORS) : on ignore silencieusement
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = imageUrl;
  });
}
