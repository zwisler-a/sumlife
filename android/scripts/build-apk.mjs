#!/usr/bin/env node
// `pnpm android:build`: syncs the Capacitor project and builds the APK.
// Debug-signed by default; with SUMLIFE_KEYSTORE_FILE (+ passwords, alias) a signed release APK.
// Output: android/dist/sumlife-<variant>.apk
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { androidDir, gradle } from './gradle.mjs';

const release = Boolean(process.env.SUMLIFE_KEYSTORE_FILE);
const variant = release ? 'release' : 'debug';

const sync = spawnSync('pnpm', ['exec', 'cap', 'sync', 'android'], {
  cwd: androidDir,
  stdio: 'inherit',
});
if (sync.status !== 0) process.exit(sync.status ?? 1);

gradle([release ? 'assembleRelease' : 'assembleDebug']);

const built = join(androidDir, 'app/build/outputs/apk', variant, `app-${variant}.apk`);
if (!existsSync(built)) {
  console.error(`APK not found: ${built}`);
  process.exit(1);
}
mkdirSync(join(androidDir, 'dist'), { recursive: true });
const target = join(androidDir, 'dist', `sumlife-${variant}.apk`);
copyFileSync(built, target);
console.log(`\nAPK: ${target}`);
