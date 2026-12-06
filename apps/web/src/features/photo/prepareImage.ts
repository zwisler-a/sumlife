import { downscaleImage } from './downscale';

/** Upload limit of the AI routes (T05). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const SERVER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

/**
 * The image to upload: downscaled JPEG (≤ 1600 px). When the browser cannot decode the file
 * (e.g. HEIC outside Safari) the original is used if the server accepts it; otherwise throws.
 */
export async function prepareImage(
  file: Blob,
  downscale: (file: Blob) => Promise<Blob> = downscaleImage,
): Promise<Blob> {
  try {
    return await downscale(file);
  } catch (error) {
    if (SERVER_TYPES.includes(file.type) && file.size <= MAX_UPLOAD_BYTES) return file;
    throw error;
  }
}
