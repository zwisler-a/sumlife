#!/usr/bin/env node
// Runs the Gradle wrapper of the Android project with the JDK/SDK from Android Studio
// (CLAUDE.md → "Android build environment"). JAVA_HOME / ANDROID_HOME from the environment win.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const androidDir = join(dirname(fileURLToPath(import.meta.url)), '..');

export function gradleEnv() {
  const env = { ...process.env };
  const studioJdk = join(
    homedir(),
    'Applications/Android Studio.app/Contents/jbr/Contents/Home',
  );
  const systemStudioJdk = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
  if (!env.JAVA_HOME) {
    if (existsSync(studioJdk)) env.JAVA_HOME = studioJdk;
    else if (existsSync(systemStudioJdk)) env.JAVA_HOME = systemStudioJdk;
  }
  if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT) {
    const sdk =
      process.platform === 'darwin'
        ? join(homedir(), 'Library/Android/sdk')
        : join(homedir(), 'Android/Sdk');
    if (existsSync(sdk)) env.ANDROID_HOME = sdk;
  }
  return env;
}

export function gradle(args) {
  const wrapper = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  const result = spawnSync(wrapper, [...args, '--console=plain'], {
    cwd: androidDir,
    env: gradleEnv(),
    stdio: 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  gradle(process.argv.slice(2));
}
