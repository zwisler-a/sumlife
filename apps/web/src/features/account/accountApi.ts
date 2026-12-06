// Account actions of the web client (T10). Server routes: export.pb.js, account.pb.js.
import { ClientResponseError } from 'pocketbase';
import { pb } from '../../api/pocketbase';
import { deleteAccount, downloadExport } from '../../api/sumlife';
import type { ExportFormat } from '@sumlife/shared';
import { t, type MessageKey } from '../../i18n';
import { logout } from '../auth/session';
import { sessionManager } from '../../data';

/** Offers a Blob as a file download. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // give the browser a moment to start the download before revoking
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type ExportResult = {
  filename: string;
  /** Local changes that were still not on the server when the export was built. */
  missing: number;
};

/**
 * Pushes pending local changes, then downloads the export and saves it (ADR-0059). The export
 * is built on the server, so a change still waiting for its push would otherwise be left out
 * silently; `missing` counts the changes that could not be pushed in time.
 */
export async function exportData(format: ExportFormat): Promise<ExportResult> {
  const missing = await sessionManager().pushAndCountDirty();
  const { blob, filename } = await downloadExport(format);
  saveBlob(blob, filename);
  return { filename, missing };
}

function isNetworkError(err: unknown): boolean {
  return err instanceof ClientResponseError && err.status === 0;
}

/** German message for a failed export. */
export function exportErrorMessage(err: unknown): string {
  return isNetworkError(err) ? t('account.export.offline') : t('account.export.error');
}

/** Field code from a PocketBase validation error (`data.<field>.code`). */
function fieldCode(err: unknown, field: string): string | undefined {
  if (!(err instanceof ClientResponseError)) return undefined;
  const data = (err.response?.data ?? {}) as Record<string, { code?: string } | undefined>;
  return data[field]?.code;
}

/**
 * Deletes the account on the server, then signs out (which also removes the local database).
 * Returns null on success, else a German error message.
 */
export async function deleteOwnAccount(password: string): Promise<string | null> {
  if (!password) return t('account.delete.required');
  try {
    await deleteAccount(password);
  } catch (err) {
    if (isNetworkError(err)) return t('account.delete.offline');
    const code = fieldCode(err, 'password');
    if (code === 'invalid_password') return t('account.delete.wrongPassword');
    if (code === 'required') return t('account.delete.required');
    return t('account.delete.error');
  }
  await logout();
  return null;
}

export type PasswordForm = { current: string; next: string; repeat: string };
export type PasswordErrors = Partial<Record<keyof PasswordForm | 'form', string>>;

/** Client-side checks with the same limits as registration (8–71 characters). */
export function validatePasswordForm(form: PasswordForm): PasswordErrors {
  const errors: PasswordErrors = {};
  const key = (k: MessageKey) => t(k);
  if (!form.current) errors.current = key('account.password.required');
  if (form.next.length < 8) errors.next = key('account.password.tooShort');
  else if (form.next.length > 71) errors.next = key('account.password.tooLong');
  if (!errors.next && form.next !== form.repeat) errors.repeat = key('account.password.mismatch');
  return errors;
}

/**
 * Changes the own password. PocketBase ends all sessions on a password change, so the device
 * signs in again with the new password right away.
 */
export async function changePassword(
  user: { id: string; email: string },
  form: PasswordForm,
): Promise<PasswordErrors> {
  const errors = validatePasswordForm(form);
  if (Object.keys(errors).length > 0) return errors;
  try {
    await pb.collection('users').update(user.id, {
      oldPassword: form.current,
      password: form.next,
      passwordConfirm: form.repeat,
    });
  } catch (err) {
    if (fieldCode(err, 'oldPassword')) return { current: t('account.password.wrongCurrent') };
    return { form: t('account.password.error') };
  }
  try {
    await pb.collection('users').authWithPassword(user.email, form.next);
  } catch {
    // the password is changed; if re-login fails the guard asks for a new sign-in
  }
  return {};
}
