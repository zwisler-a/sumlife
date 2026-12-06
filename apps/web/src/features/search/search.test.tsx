import { act, renderHook, waitFor } from '@testing-library/react';
import type { FoodRecord } from '@sumlife/shared';
import { ClientResponseError } from 'pocketbase';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pb } from '../../api/pocketbase';
import { lookupBarcode, searchFoods, searchOffProducts } from '../../api/sumlife';
import { useFoodSearch } from './useFoodSearch';

function food(name: string, extra: Partial<FoodRecord> = {}): FoodRecord {
  return {
    id: name
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .padEnd(15, 'x')
      .slice(0, 15),
    created: '2026-12-06 10:00:00.000Z',
    updated: '2026-12-06 10:00:00.000Z',
    owner: '',
    modified_at: 1,
    deleted: false,
    source: 'usda',
    source_id: '1',
    barcode: '',
    name_de: name,
    brand: '',
    base_unit: 'g',
    nutrients_per_100: {
      kcal: 52,
      kj: 218,
      protein_g: 0.3,
      carbs_g: 14,
      sugar_g: 10,
      fat_g: 0.2,
      sat_fat_g: 0,
      fibre_g: 2.4,
      salt_g: 0,
    },
    servings: [{ label: '1 Stück', grams: 180 }],
    allergens: [],
    diet_flags: [],
    image_url: '',
    verified: true,
    search_text: name.toLowerCase(),
    ...extra,
  } as FoodRecord;
}

function notFound(): ClientResponseError {
  return new ClientResponseError({ status: 404, response: { message: 'Produkt nicht gefunden.' } });
}

let send: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  send = vi.spyOn(pb, 'send');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('api wrappers (T04)', () => {
  it('searchFoods calls /foods/search with q and default limit and validates the result', async () => {
    send.mockResolvedValue([food('Apfel')]);
    const result = await searchFoods('apfel');
    expect(result.map((f) => f.name_de)).toEqual(['Apfel']);
    expect(send).toHaveBeenCalledWith(
      '/api/sumlife/foods/search',
      expect.objectContaining({ method: 'GET', query: { q: 'apfel', limit: 20 } }),
    );
  });

  it('searchFoods rejects an empty query without a request', async () => {
    await expect(searchFoods('')).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('searchFoods rejects malformed responses', async () => {
    send.mockResolvedValue([{ name_de: 'kaputt' }]);
    await expect(searchFoods('apfel')).rejects.toThrow();
  });

  it('lookupBarcode returns the product, or null on 404', async () => {
    send.mockResolvedValueOnce(food('Haferdrink', { source: 'off', barcode: '4061462240133' }));
    const found = await lookupBarcode('4061462240133');
    expect(found?.name_de).toBe('Haferdrink');
    expect(send).toHaveBeenLastCalledWith(
      '/api/sumlife/off/barcode/4061462240133',
      expect.objectContaining({ method: 'GET' }),
    );

    send.mockRejectedValueOnce(notFound());
    expect(await lookupBarcode('4000000000001')).toBeNull();
  });

  it('lookupBarcode validates the code and rethrows other errors', async () => {
    await expect(lookupBarcode('abc')).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValueOnce(new ClientResponseError({ status: 503 }));
    await expect(lookupBarcode('4000000000001')).rejects.toBeInstanceOf(ClientResponseError);
  });

  it('searchOffProducts calls /off/search', async () => {
    send.mockResolvedValue([food('Haferdrink', { source: 'off' })]);
    const result = await searchOffProducts('haferdrink');
    expect(result).toHaveLength(1);
    expect(send).toHaveBeenCalledWith(
      '/api/sumlife/off/search',
      expect.objectContaining({ query: { q: 'haferdrink' } }),
    );
  });
});

describe('useFoodSearch', () => {
  it('is idle for an empty query', () => {
    const { result } = renderHook(() => useFoodSearch('   '));
    expect(result.current).toEqual({ status: 'idle', query: '', results: [], error: null });
    expect(send).not.toHaveBeenCalled();
  });

  it('debounces typing and only requests the latest query', async () => {
    vi.useFakeTimers();
    send.mockImplementation((_path: string, options: { query?: { q?: string } }) =>
      Promise.resolve([food(options.query?.q === 'apfel' ? 'Apfel' : 'Ap')]),
    );
    const { result, rerender } = renderHook(({ q }) => useFoodSearch(q, { debounceMs: 100 }), {
      initialProps: { q: 'ap' },
    });
    expect(result.current.status).toBe('loading');
    rerender({ q: 'apf' });
    rerender({ q: 'apfel' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('success');
    expect(result.current.results.map((f) => f.name_de)).toEqual(['Apfel']);
  });

  it('uses Open Food Facts when source is "off"', async () => {
    send.mockResolvedValue([food('Haferdrink', { source: 'off' })]);
    const { result } = renderHook(() =>
      useFoodSearch('haferdrink', { source: 'off', debounceMs: 0 }),
    );
    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(send).toHaveBeenCalledWith('/api/sumlife/off/search', expect.anything());
  });

  it('reports German error messages', async () => {
    send.mockRejectedValue(new ClientResponseError({ status: 503 }));
    const { result } = renderHook(() =>
      useFoodSearch('haferdrink', { source: 'off', debounceMs: 0 }),
    );
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBe('Open Food Facts ist gerade nicht erreichbar.');

    send.mockRejectedValue(new ClientResponseError({ status: 500 }));
    const second = renderHook(() => useFoodSearch('apfel', { debounceMs: 0 }));
    await waitFor(() => expect(second.result.current.status).toBe('error'));
    expect(second.result.current.error).toBe(
      'Die Suche ist fehlgeschlagen. Bitte versuche es erneut.',
    );
  });

  it('says offline that only the foods on this device are searched (catalog only)', async () => {
    send.mockRejectedValue(new ClientResponseError({ status: 0 }));
    const catalog = renderHook(() => useFoodSearch('quark', { debounceMs: 0 }));
    await waitFor(() => expect(catalog.result.current.status).toBe('error'));
    expect(catalog.result.current.error).toBe(
      'Keine Verbindung – gesucht wird nur in den Lebensmitteln auf diesem Gerät.',
    );
    const off = renderHook(() => useFoodSearch('quark', { source: 'off', debounceMs: 0 }));
    await waitFor(() => expect(off.result.current.status).toBe('error'));
    expect(off.result.current.error).toBe(
      'Keine Verbindung – die Suche ist gerade nicht verfügbar.',
    );
  });
});
