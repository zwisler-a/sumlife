import { downscaleImage } from './downscale';

/** Upload limit of the AI routes (T05). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MEAL_MAX_EDGE_PX = 1024;
const SERVER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

/**
 * The image to upload: JPEG (≤ 1024 px for meals, ≤ 1600 px for label text). When the browser cannot decode the file
 * (e.g. HEIC outside Safari) the original is used if the server accepts it; otherwise throws.
 */
export async function prepareImage(
  file: Blob,
  kind: 'photo' | 'label',
  downscale: typeof downscaleImage = downscaleImage,
): Promise<Blob> {
  try {
    return await downscale(file, kind === 'photo' ? { maxEdge: MEAL_MAX_EDGE_PX } : undefined);
  } catch (error) {
    if (SERVER_TYPES.includes(file.type) && file.size <= MAX_UPLOAD_BYTES) return file;
    throw error;
  }
}
