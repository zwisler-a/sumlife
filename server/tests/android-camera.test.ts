// Camera in the Android shell (ADR-0084). Capacitor's BridgeWebChromeClient handles both camera
// paths of the web app, and both silently break when the manifest lacks an entry:
// - Barcode scanner (getUserMedia): Capacitor requests CAMERA at runtime; an undeclared permission
//   is denied without a prompt, so the scanner showed "Kamera verweigert".
// - "Foto aufnehmen" (<input type=file capture>): Capacitor checks that a camera app resolves
//   ACTION_IMAGE_CAPTURE; without a <queries> entry Android 11+ hides it and the gallery opens.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const manifest = readFileSync(
  join(import.meta.dirname, '..', '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
  'utf8',
);
/** The manifest without XML comments, so a commented-out entry does not count. */
const active = manifest.replace(/<!--[\s\S]*?-->/g, '');

describe('Android manifest: camera', () => {
  it('declares the CAMERA permission for getUserMedia (barcode scanner)', () => {
    expect(active).toMatch(/<uses-permission\s+android:name="android\.permission\.CAMERA"\s*\/>/);
  });

  it('does not require a camera, so devices without one can still install the app', () => {
    expect(active).toMatch(
      /<uses-feature\s+android:name="android\.hardware\.camera"\s+android:required="false"\s*\/>/,
    );
  });

  it('can see camera apps for photo capture (package visibility, Android 11+)', () => {
    const queries = /<queries>([\s\S]*?)<\/queries>/.exec(active)?.[1] ?? '';
    expect(queries).toMatch(
      /<intent>\s*<action\s+android:name="android\.media\.action\.IMAGE_CAPTURE"\s*\/>\s*<\/intent>/,
    );
  });

  it('keeps the FileProvider that receives the captured photo', () => {
    expect(active).toContain('android:authorities="${applicationId}.fileprovider"');
  });

  it('can see the speech app for voice input (ADR-0085), without needing RECORD_AUDIO', () => {
    const queries = /<queries>([\s\S]*?)<\/queries>/.exec(active)?.[1] ?? '';
    expect(queries).toMatch(
      /<intent>\s*<action\s+android:name="android\.speech\.action\.RECOGNIZE_SPEECH"\s*\/>\s*<\/intent>/,
    );
    expect(active).not.toContain('android.permission.RECORD_AUDIO');
  });
});
