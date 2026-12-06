import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeEan13 } from '@sumlife/shared';

/**
 * Writes a Y4M video (YUV 4:2:0) showing an EAN-13 barcode on white paper and returns its path.
 * Chromium plays it as the camera when launched with
 * `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<path>`.
 */
export function writeBarcodeVideo(code: string, width = 640, height = 480): string {
  const modules = encodeEan13(code);
  const moduleWidth = 4;
  const barsWidth = modules.length * moduleWidth;
  const left = Math.floor((width - barsWidth) / 2);
  const top = Math.floor(height * 0.25);
  const bottom = Math.floor(height * 0.75);

  const luma = Buffer.alloc(width * height, 235); // white
  for (let y = top; y < bottom; y++) {
    for (let m = 0; m < modules.length; m++) {
      if (modules[m] !== '1') continue;
      luma.fill(16, y * width + left + m * moduleWidth, y * width + left + (m + 1) * moduleWidth);
    }
  }
  const chroma = Buffer.alloc((width / 2) * (height / 2), 128); // no colour
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma, chroma]);
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F15:1 Ip A1:1 C420jpeg\n`);
  // a few identical frames; Chromium loops the file
  const video = Buffer.concat([header, frame, frame, frame]);

  const dir = mkdtempSync(join(tmpdir(), 'sumlife-barcode-'));
  const file = join(dir, `ean13-${code}.y4m`);
  writeFileSync(file, video);
  return file;
}

/** Chromium flags for a fake, auto-accepted camera (optionally playing `videoFile`). */
export function fakeCameraArgs(videoFile?: string): string[] {
  return [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...(videoFile ? [`--use-file-for-fake-video-capture=${videoFile}`] : []),
  ];
}
