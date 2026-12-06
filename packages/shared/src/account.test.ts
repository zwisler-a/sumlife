import { describe, expect, it } from 'vitest';
import {
  accountDeleteRequestSchema,
  accountExportSchema,
  apiPaths,
  exportFormatSchema,
  resetPasswordResponseSchema,
} from './api';

describe('account contracts (T10)', () => {
  it('builds member paths', () => {
    expect(apiPaths.householdMember('abc')).toBe('/household/members/abc');
    expect(apiPaths.householdMemberResetPassword('a/b')).toBe(
      '/household/members/a%2Fb/reset-password',
    );
  });

  it('validates requests and responses', () => {
    expect(exportFormatSchema.parse('csv')).toBe('csv');
    expect(() => exportFormatSchema.parse('xml')).toThrow();
    expect(accountDeleteRequestSchema.safeParse({ password: '' }).success).toBe(false);
    expect(resetPasswordResponseSchema.parse({ password: 'Abcdefgh2345' }).password).toHaveLength(
      12,
    );
    expect(resetPasswordResponseSchema.safeParse({ password: 'short' }).success).toBe(false);
  });

  it('accepts the JSON export document', () => {
    const doc = accountExportSchema.parse({
      format: 'sumlife-export',
      version: 1,
      exported_at: '2026-12-06T08:00:00.000Z',
      user: { id: 'u1', email: 'a@x.invalid', name: 'Anna', role: 'admin', created: 'c' },
      collections: { log_entries: [{ id: 'l1', name: 'Ei' }], workouts: [] },
    });
    expect(doc.collections.log_entries).toHaveLength(1);
    expect(accountExportSchema.safeParse({ format: 'other' }).success).toBe(false);
  });
});
