import type { HealthRawPayload, HealthSources } from '@sumlife/shared';

/**
 * Contract between the web app and the native plugins of the Android shell (T14):
 * `SumlifeHealth` (android/app/src/main/java/app/sumlife/health/SumlifeHealthPlugin.kt) and
 * `SumlifeShell` (…/shell/SumlifeShellPlugin.kt).
 *
 * The web app does not bundle @capacitor/core: inside the shell, Capacitor injects
 * `window.Capacitor` with `nativePromise()` and the plugin headers; in a normal browser there is
 * no bridge and every Health Connect feature stays hidden.
 */

export type HealthPermissionKey =
  | 'weight'
  | 'body_fat'
  | 'lean_body_mass'
  | 'bone_mass'
  | 'steps'
  | 'active_calories'
  | 'total_calories'
  | 'exercise'
  | 'distance';

export const HEALTH_PERMISSION_KEYS: readonly HealthPermissionKey[] = [
  'weight',
  'body_fat',
  'lean_body_mass',
  'bone_mass',
  'steps',
  'active_calories',
  'total_calories',
  'exercise',
  'distance',
];

export type HealthAvailability = 'available' | 'not_installed' | 'update_required';

export type HealthStatus = {
  availability: HealthAvailability;
  permissions: HealthPermissionKey[];
  /** Background read permission granted (hourly import while the app is closed). */
  background: boolean;
  lastSyncAt: number | null;
  /** '' | 'auth' | 'network' | 'permission' — last background import problem. */
  lastError: string;
  configured: boolean;
};

export type HealthOrigin = { package: string; label: string; types: ('weight' | 'activity')[] };

export type HealthConfig = {
  serverUrl: string;
  userId: string;
  token: string;
  sources: HealthSources | null;
};

export interface HealthBridge {
  getStatus(): Promise<HealthStatus>;
  requestHealthPermissions(): Promise<HealthStatus>;
  openHealthConnect(): Promise<void>;
  /** Hands account + sources to the background worker; empty userId/token signs it out. */
  configure(config: HealthConfig): Promise<void>;
  read(options: { sources: HealthSources | null }): Promise<HealthRawPayload>;
  commit(options: { readAt: number }): Promise<void>;
  listOrigins(): Promise<{ origins: HealthOrigin[] }>;
  syncInBackground(): Promise<void>;
}

export interface ShellBridge {
  getServerUrl(): Promise<{ url: string }>;
  resetServer(): Promise<void>;
}

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  PluginHeaders?: { name: string }[];
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

function capacitor(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

function pluginCaller(
  name: string,
): ((method: string, options?: unknown) => Promise<unknown>) | null {
  const cap = capacitor();
  if (!cap?.isNativePlatform?.() || typeof cap.nativePromise !== 'function') return null;
  if (!cap.PluginHeaders?.some((h) => h.name === name)) return null;
  const call = cap.nativePromise.bind(cap);
  return (method, options) => call(name, method, options ?? {});
}

/** True inside the Sumlife Android app. */
export function isAndroidShell(): boolean {
  return pluginCaller('SumlifeHealth') !== null;
}

/** The Health Connect plugin, or null outside the Android shell. */
export function getHealthBridge(): HealthBridge | null {
  const call = pluginCaller('SumlifeHealth');
  if (!call) return null;
  return {
    getStatus: () => call('getStatus') as Promise<HealthStatus>,
    requestHealthPermissions: () => call('requestHealthPermissions') as Promise<HealthStatus>,
    openHealthConnect: async () => void (await call('openHealthConnect')),
    configure: async (config) => void (await call('configure', config)),
    read: (options) => call('read', options) as Promise<HealthRawPayload>,
    commit: async (options) => void (await call('commit', options)),
    listOrigins: () => call('listOrigins') as Promise<{ origins: HealthOrigin[] }>,
    syncInBackground: async () => void (await call('syncInBackground')),
  };
}

/** The shell plugin (server address), or null outside the Android shell. */
export function getShellBridge(): ShellBridge | null {
  const call = pluginCaller('SumlifeShell');
  if (!call) return null;
  return {
    getServerUrl: () => call('getServerUrl') as Promise<{ url: string }>,
    resetServer: async () => void (await call('resetServer')),
  };
}
