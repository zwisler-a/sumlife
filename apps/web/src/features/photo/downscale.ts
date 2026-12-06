// Client-side downscale before upload (T11): longest edge ≤ 1600 px, JPEG quality ~0.8.
// Keeps uploads small on mobile data and below the server's image limit (T05).
import { AI_IMAGE_MAX_EDGE_PX, downscaleSize } from '@sumlife/shared';

export const JPEG_QUALITY = 0.8;

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    // honours EXIF orientation, so portrait phone photos stay upright
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => undefined,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('canvas.toBlob failed'))),
      'image/jpeg',
      quality,
    );
  });
}

/**
 * Re-encodes an image as JPEG with its longest edge at most `maxEdge` px. Throws when the
 * browser cannot decode the file (e.g. HEIC outside Safari).
 */
export async function downscaleImage(
  file: Blob,
  options: { maxEdge?: number; quality?: number } = {},
): Promise<Blob> {
  const maxEdge = options.maxEdge ?? AI_IMAGE_MAX_EDGE_PX;
  const decoded = await decode(file);
  try {
    const size = downscaleSize(decoded.width, decoded.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, size.width, size.height);
    return await toBlob(canvas, options.quality ?? JPEG_QUALITY);
  } finally {
    decoded.close();
  }
}
