#!/usr/bin/env node
// Used by .github/workflows/android.yml after `pnpm android:build` (ADR-0062).
// Renames the built APK to its release asset name and writes the GitHub Release body:
//   release-signed → sumlife-<version>.apk
//   debug-signed   → sumlife-<version>-debug.apk, plus a warning in the release body
// A debug-signed APK cannot be replaced by a release-signed one (and vice versa), so the asset
// name and the release notes must say which one it is.
//
// Usage: node release-asset.mjs <distDir> <version>
// Writes `asset`, `signing` and `body_path` to $GITHUB_OUTPUT when set.
import { appendFileSync, existsSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BODY = `Sumlife für Android (Health Connect). APK herunterladen und auf dem Handy installieren
(„Installation aus unbekannten Quellen“ erlauben). Beim ersten Start die Adresse des
Sumlife-Servers eingeben.
`;

const DEBUG_NOTE = `
**Achtung: Debug-signiertes APK.** Dieses Release wurde ohne Release-Schlüssel gebaut
(Dateiname endet auf \`-debug.apk\`). Ein späteres release-signiertes APK kann es nicht
ersetzen: dann Sumlife vorher deinstallieren, die Daten werden danach vom Server neu geladen.
`;

/** Pure part: asset file name and release body for a version and signing. */
export function releaseAsset(version, signing) {
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(version)) throw new Error(`bad version: ${version}`);
  if (signing !== 'release' && signing !== 'debug') throw new Error(`bad signing: ${signing}`);
  const debug = signing === 'debug';
  return {
    asset: `sumlife-${version}${debug ? '-debug' : ''}.apk`,
    body: debug ? BODY + DEBUG_NOTE : BODY,
  };
}

function main([distDir, version]) {
  if (!distDir || !version) {
    console.error('usage: release-asset.mjs <distDir> <version>');
    process.exit(2);
  }
  const apks = readdirSync(distDir).filter((f) => f.endsWith('.apk'));
  const signing = apks.includes('sumlife-release.apk')
    ? 'release'
    : apks.includes('sumlife-debug.apk')
      ? 'debug'
      : null;
  if (!signing || apks.length !== 1) {
    console.error(`expected exactly one of sumlife-release.apk / sumlife-debug.apk, got: ${apks}`);
    process.exit(1);
  }
  const { asset, body } = releaseAsset(version, signing);
  renameSync(join(distDir, `sumlife-${signing}.apk`), join(distDir, asset));
  const bodyPath = join(distDir, 'release-body.md');
  writeFileSync(bodyPath, body);
  const out = process.env.GITHUB_OUTPUT;
  if (out) appendFileSync(out, `asset=${asset}\nsigning=${signing}\nbody_path=${bodyPath}\n`);
  console.log(`${signing}-signed APK → ${join(distDir, asset)}`);
  if (!existsSync(join(distDir, asset))) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
