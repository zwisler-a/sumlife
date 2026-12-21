import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientResponseError } from 'pocketbase';
import { z } from 'zod';
import {
  emptyNutrients,
  reviewItemsFromResult,
  timeOfDay,
  type AiFoodsResult,
  type FoodRecord,
} from '@sumlife/shared';
import {
  AiQueueProcessor,
  SumlifeDb,
  createRepoFactory,
  deleteUserDb,
  type DataSession,
} from '../../data';
import { ToastProvider } from '../../components/ui';

const USER = 'aiuser000000001';
let session: DataSession;

vi.mock('../../data', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useDataSession: () => session };
});

// "Keine Zahlen" (NUT-8): the review reads the profile through useProfile()
const profileState = vi.hoisted(() => ({
  current: undefined as { no_numbers: boolean; show_calories: boolean } | null | undefined,
}));
vi.mock('../profile/useProfile', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useProfile: () => profileState.current };
});

// imported after the mock
const { describeAiError, toOutcome, registerAiHandlers, enqueueAiRequest } =
  await import('./queue');
const { prepareImage } = await import('./prepareImage');
const { downscaleImage, JPEG_QUALITY } = await import('./downscale');
const { confirmReview } = await import('./confirm');
const { AiReview } = await import('./AiReview');
const { TextPanel } = await import('../text-logging');

const per100 = (kcal: number, protein = 0) => ({ ...emptyNutrients(), kcal, protein_g: protein });

const result: AiFoodsResult = {
  items: [
    { name_de: 'Ei, gekocht', grams: 116, confidence: 'high', nutrients_per_100: per100(155, 13) },
    { name_de: 'Roggenbrot', grams: 45, confidence: 'low', nutrients_per_100: per100(259, 8.5) },
  ],
};

function catalogFood(id: string, name: string): FoodRecord {
  return {
    id,
    owner: '',
    modified_at: 1,
    deleted: false,
    source: 'usda',
    source_id: '1',
    barcode: '',
    name_de: name,
    brand: '',
    base_unit: 'g',
    nutrients_per_100: per100(155, 13),
    servings: null,
    allergens: null,
    diet_flags: null,
    image_url: '',
    verified: true,
    search_text: name.toLowerCase(),
  };
}

function httpError(status: number, code?: string, message = 'Fehler vom Server') {
  return new ClientResponseError({
    url: '/api/sumlife/ai/photo',
    status,
    response: { status, message, data: code ? { code } : {} },
  });
}

let online = true;
beforeEach(() => {
  online = true;
  const db = new SumlifeDb(USER);
  session = {
    userId: USER,
    db,
    repo: createRepoFactory(db, USER),
    engine: {} as DataSession['engine'],
    ai: new AiQueueProcessor(db, { isOnline: () => online }),
  };
});
afterEach(async () => {
  profileState.current = undefined;
  session.ai.stop();
  session.db.close();
  await deleteUserDb(USER);
});

describe('AI errors', () => {
  it('classifies transient and permanent failures', () => {
    expect(describeAiError(httpError(0))).toMatchObject({ retry: true });
    expect(describeAiError(httpError(429, 'rate_limited'))).toMatchObject({
      code: 'rate_limited',
      retry: true,
    });
    expect(describeAiError(httpError(503, 'unavailable')).retry).toBe(true);
    expect(describeAiError(httpError(413, 'image_too_large', 'Das Foto ist zu groß.'))).toEqual({
      code: 'image_too_large',
      message: 'Das Foto ist zu groß.',
      retry: false,
    });
    expect(describeAiError(httpError(422, 'blocked')).retry).toBe(false);
    expect(describeAiError(new TypeError('Failed to fetch')).retry).toBe(true);
    const zodError = z.object({ a: z.string() }).safeParse({}).error;
    expect(describeAiError(zodError)).toMatchObject({ code: 'invalid_response', retry: false });
  });

  it('turns permanent failures into an outcome and rethrows transient ones', async () => {
    await expect(toOutcome(() => Promise.resolve(1))).resolves.toEqual({ ok: true, data: 1 });
    await expect(toOutcome(() => Promise.reject(httpError(422, 'blocked')))).resolves.toEqual({
      ok: false,
      code: 'blocked',
      message: 'Fehler vom Server',
    });
    await expect(toOutcome(() => Promise.reject(httpError(503)))).rejects.toBeInstanceOf(
      ClientResponseError,
    );
  });
});

describe('AI queue handlers', () => {
  it('runs a queued text request and stores the result', async () => {
    const api = { photo: vi.fn(), label: vi.fn(), text: vi.fn().mockResolvedValue(result) };
    registerAiHandlers(session.ai, api);
    const id = await enqueueAiRequest(
      session,
      'text',
      { text: '2 Eier' },
      {
        date: '2026-12-06',
        time: '07:45',
      },
    );
    await session.ai.process();
    expect(api.text).toHaveBeenCalledWith('2 Eier');
    const item = await session.db.ai_queue.get(id);
    expect(item).toMatchObject({ status: 'done', result: { ok: true, data: result } });
    expect(item?.context).toEqual({ date: '2026-12-06', time: '07:45' });
  });

  it('keeps requests queued while offline and processes them after reconnecting', async () => {
    online = false;
    const api = { photo: vi.fn(), label: vi.fn(), text: vi.fn().mockResolvedValue(result) };
    registerAiHandlers(session.ai, api);
    const id = await enqueueAiRequest(
      session,
      'text',
      { text: 'Pizza' },
      {
        date: '2026-12-06',
        time: '19:00',
      },
    );
    await session.ai.process();
    expect(api.text).not.toHaveBeenCalled();
    expect((await session.db.ai_queue.get(id))?.status).toBe('pending');
    online = true;
    await session.ai.process();
    expect((await session.db.ai_queue.get(id))?.status).toBe('done');
  });

  it('finishes permanent failures as a failed outcome and retries transient ones', async () => {
    const api = {
      photo: vi.fn(),
      label: vi.fn(),
      text: vi
        .fn()
        .mockRejectedValueOnce(httpError(400, 'empty_text', 'Bitte beschreibe …'))
        .mockRejectedValueOnce(httpError(429, 'rate_limited', 'Ausgelastet')),
    };
    registerAiHandlers(session.ai, api);
    const bad = await enqueueAiRequest(session, 'text', { text: 'x' }, { date: '' });
    await session.ai.process();
    expect(await session.db.ai_queue.get(bad)).toMatchObject({
      status: 'done',
      result: { ok: false, code: 'empty_text', message: 'Bitte beschreibe …' },
    });
    const busy = await enqueueAiRequest(session, 'text', { text: 'y' }, { date: '' });
    await session.ai.process();
    expect(await session.db.ai_queue.get(busy)).toMatchObject({
      status: 'pending',
      attempts: 1,
      error: 'Ausgelastet',
    });
  });
});

describe('image preparation', () => {
  it('downscales to 1600 px JPEG at quality 0.8', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 4000, height: 3000, close }),
    );
    const drawImage = vi.fn();
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage, imageSmoothingQuality: 'low' } as never);
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      cb,
      type,
      quality,
    ) {
      expect([this.width, this.height, type, quality]).toEqual([
        1600,
        1200,
        'image/jpeg',
        JPEG_QUALITY,
      ]);
      cb(jpeg);
    });
    try {
      const out = await downscaleImage(new Blob(['raw'], { type: 'image/png' }));
      expect(out).toBe(jpeg);
      expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
      expect(close).toHaveBeenCalled();
      expect(JPEG_QUALITY).toBe(0.8);
    } finally {
      vi.unstubAllGlobals();
      getContext.mockRestore();
      toBlob.mockRestore();
    }
  });

  it('falls back to the original file only when the server accepts it', async () => {
    const fail = () => Promise.reject(new Error('cannot decode'));
    const heic = new Blob(['x'], { type: 'image/heic' });
    await expect(prepareImage(heic, 'photo', fail)).resolves.toBe(heic);
    const pdf = new Blob(['x'], { type: 'application/pdf' });
    await expect(prepareImage(pdf, 'photo', fail)).rejects.toThrow('cannot decode');
    const ok = new Blob(['y'], { type: 'image/jpeg' });
    await expect(prepareImage(heic, 'label', () => Promise.resolve(ok))).resolves.toBe(ok);
  });
});

describe('confirmReview', () => {
  const context = {
    date: '2026-12-06',
    logged_at: 1_000,
    input_method: 'photo' as const,
  };

  it('links matched foods, creates AI foods for the rest and reuses them by name', async () => {
    await session.repo('foods').cache(catalogFood('catalogegg00001', 'Ei, gekocht'));
    const rows = reviewItemsFromResult({
      items: [
        { ...result.items[0]!, matched_food_id: 'catalogegg00001' },
        { ...result.items[1]!, grams: 50 },
      ],
    });
    const saved = await confirmReview(session, rows, context);
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({
      food: 'catalogegg00001',
      name: 'Ei, gekocht',
      grams: 116,
      unit: 'g',
      input_method: 'photo',
      date: '2026-12-06',
      logged_at: 1_000,
    });
    expect(saved[0]).not.toHaveProperty('meal');
    expect(saved[0]!.nutrients.kcal).toBe(180);
    const aiFoods = (await session.repo('foods').byIndex('owner', USER)).filter(
      (f) => f.source === 'ai',
    );
    expect(aiFoods).toHaveLength(1);
    expect(aiFoods[0]).toMatchObject({ name_de: 'Roggenbrot', source: 'ai', owner: USER });
    expect(saved[1]).toMatchObject({ food: aiFoods[0]!.id, grams: 50 });
    expect(saved[1]!.nutrients.kcal).toBe(130);

    // the same name again reuses the AI food (with the newest estimate)
    const again = reviewItemsFromResult({
      items: [{ ...result.items[1]!, name_de: ' roggenbrot ', nutrients_per_100: per100(250) }],
    });
    const second = await confirmReview(session, again, { ...context, input_method: 'text' });
    expect(second[0]!.food).toBe(aiFoods[0]!.id);
    expect(second[0]!.input_method).toBe('text');
    const after = (await session.repo('foods').byIndex('owner', USER)).filter(
      (f) => f.source === 'ai',
    );
    expect(after).toHaveLength(1);
    expect(after[0]!.nutrients_per_100.kcal).toBe(250);
    expect(await session.repo('log_entries').byIndex('date', '2026-12-06')).toHaveLength(3);
  });

  it('caches catalog foods the user picked via search', async () => {
    const food = catalogFood('catalogapple001', 'Apfel');
    const rows = [
      {
        key: 'user-0',
        name: 'Apfel',
        grams: 180,
        confidence: null,
        nutrients_per_100: food.nutrients_per_100,
        matched_food_id: food.id,
        base_unit: 'g' as const,
      },
    ];
    await confirmReview(session, rows, context, new Map([[food.id, food]]));
    expect(await session.repo('foods').get(food.id)).toMatchObject({ name_de: 'Apfel' });
  });
});

describe('AiReview', () => {
  function renderReview(onConfirmed = vi.fn(), onDiscard = vi.fn()) {
    render(
      <ToastProvider>
        <AiReview
          initialItems={reviewItemsFromResult(result)}
          date="2026-12-06"
          time="07:45"
          inputMethod="photo"
          onConfirmed={onConfirmed}
          onDiscard={onDiscard}
        />
      </ToastProvider>,
    );
    return { onConfirmed, onDiscard };
  }

  it('shows items with confidence badges, highlights low confidence and totals', () => {
    renderReview();
    const rows = screen.getAllByTestId('ai-review-item');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByTestId('confidence-badge')).toHaveAttribute('data-level', 'high');
    expect(rows[0]).not.toHaveAttribute('data-low');
    expect(rows[1]).toHaveAttribute('data-low', 'true');
    expect(within(rows[1]!).getByText('Unsicher')).toBeInTheDocument();
    expect(screen.getByText(/unsicher – bitte prüfe sie besonders genau/)).toBeInTheDocument();
    // 116 g × 155 = 179,8 → 180; 45 g × 259 = 116,6 → 117
    expect(screen.getByTestId('ai-review-total')).toHaveTextContent('297 kcal');
  });

  it('edits name and grams, removes items and confirms', async () => {
    const user = userEvent.setup();
    const { onConfirmed } = renderReview();
    await user.clear(screen.getByLabelText('Name von Eintrag 1'));
    await user.type(screen.getByLabelText('Name von Eintrag 1'), 'Spiegelei');
    const grams = screen.getByLabelText('Menge von Roggenbrot');
    await user.clear(grams);
    await user.type(grams, '90');
    expect(screen.getAllByTestId('ai-review-kcal')[1]).toHaveTextContent('233 kcal');
    await user.click(screen.getByRole('button', { name: 'Roggenbrot entfernen' }));
    expect(screen.getAllByTestId('ai-review-item')).toHaveLength(1);
    expect(screen.getByTestId('ai-review-total')).toHaveTextContent('180 kcal');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalled());
    const saved = onConfirmed.mock.calls[0]![0] as { name: string; input_method: string }[];
    expect(saved).toEqual([expect.objectContaining({ name: 'Spiegelei', input_method: 'photo' })]);
  });

  it('blocks confirming with an empty name or amount', async () => {
    const user = userEvent.setup();
    const { onConfirmed } = renderReview();
    await user.clear(screen.getByLabelText('Name von Eintrag 2'));
    await user.click(screen.getByRole('button', { name: '2 Lebensmittel eintragen' }));
    expect(screen.getByText('Bitte gib einen Namen ein.')).toBeInTheDocument();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it('has one action that logs, kept in a footer apart from „Weiteres Lebensmittel“', () => {
    renderReview();
    const actions = screen.getByTestId('ai-review-actions');
    expect(actions).toHaveClass('sticky');
    expect(
      within(actions)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Verwerfen', '2 Lebensmittel eintragen']);
    // adding a further food sits under the list, not next to the logging action
    const add = screen.getByRole('button', { name: 'Weiteres Lebensmittel' });
    expect(actions).not.toContainElement(add);
    // the time comes before the list, so the bottom only holds the actions
    const time = screen.getByLabelText('Uhrzeit');
    const firstItem = screen.getAllByTestId('ai-review-item')[0]!;
    expect(time.compareDocumentPosition(firstItem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('discards', async () => {
    const user = userEvent.setup();
    const { onDiscard } = renderReview();
    await user.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(onDiscard).toHaveBeenCalled();
  });

  function setProfile(fields: { no_numbers: boolean; show_calories: boolean }) {
    profileState.current = fields;
  }

  it.each([
    ['Keine Zahlen', { no_numbers: true, show_calories: false }],
    ['Kalorien anzeigen aus', { no_numbers: false, show_calories: false }],
  ])('hides kcal and protein numbers with %s (NUT-8)', async (_label, fields) => {
    setProfile(fields);
    const user = userEvent.setup();
    const { onConfirmed } = renderReview();
    expect(screen.queryByTestId('ai-review-total')).not.toBeInTheDocument();
    const rows = screen.getAllByTestId('ai-review-item');
    expect(rows).toHaveLength(2);
    expect(screen.queryByTestId('ai-review-kcal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-review-kcal-per-100')).not.toBeInTheDocument();
    expect(screen.queryByText(/kcal/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Protein/)).not.toBeInTheDocument();
    // names, amounts and confidence stay so the review still works
    expect(within(rows[1]!).getByText('Unsicher')).toBeInTheDocument();
    expect(screen.getByLabelText('Menge von Roggenbrot')).toHaveValue('45');
    await user.click(screen.getByRole('button', { name: '2 Lebensmittel eintragen' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalled());
  });

  it('shows the numbers when Keine Zahlen is off', async () => {
    setProfile({ no_numbers: false, show_calories: true });
    renderReview();
    expect(screen.getAllByTestId('ai-review-kcal')).toHaveLength(2);
    expect(screen.getAllByTestId('ai-review-kcal-per-100')).toHaveLength(2);
    expect(screen.getByTestId('ai-review-total')).toHaveTextContent('297 kcal');
  });
});

describe('TextPanel', () => {
  it('queues the text and shows the review once the analysis is done', async () => {
    const api = { photo: vi.fn(), label: vi.fn(), text: vi.fn().mockResolvedValue(result) };
    registerAiHandlers(session.ai, api);
    const user = userEvent.setup();
    const onLogged = vi.fn();
    render(
      <ToastProvider>
        <TextPanel date="2026-12-06" time="12:30" onLogged={onLogged} onClose={vi.fn()} />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Analysieren' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte beschreibe');
    await user.type(
      screen.getByLabelText('Was hast du gegessen?'),
      '2 Eier und eine Scheibe Roggenbrot',
    );
    await user.click(screen.getByRole('button', { name: 'Analysieren' }));
    expect(await screen.findByTestId('ai-review')).toBeInTheDocument();
    expect(api.text).toHaveBeenCalledWith('2 Eier und eine Scheibe Roggenbrot');
    // the review logs at the time chosen in the add sheet (editable), never asks for a meal
    expect(screen.getByLabelText('Uhrzeit')).toHaveValue('12:30');
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Uhrzeit'), { target: { value: '13:05' } });
    await user.click(screen.getByRole('button', { name: '2 Lebensmittel eintragen' }));
    await waitFor(() => expect(onLogged).toHaveBeenCalled());
    const entries = await session.repo('log_entries').byIndex('date', '2026-12-06');
    expect(entries.map((e) => [e.name, e.input_method, timeOfDay(e.logged_at)])).toEqual(
      expect.arrayContaining([
        ['Ei, gekocht', 'text', '13:05'],
        ['Roggenbrot', 'text', '13:05'],
      ]),
    );
    expect(entries[0]).not.toHaveProperty('meal');
    expect(await session.db.ai_queue.count()).toBe(0);
  });

  it('tells the add sheet while a request is open, so only one time field shows', async () => {
    const api = { photo: vi.fn(), label: vi.fn(), text: vi.fn().mockResolvedValue(result) };
    registerAiHandlers(session.ai, api);
    const user = userEvent.setup();
    const onDetailChange = vi.fn();
    const view = render(
      <ToastProvider>
        <TextPanel
          date="2026-12-06"
          time="12:30"
          onLogged={vi.fn()}
          onClose={vi.fn()}
          onDetailChange={onDetailChange}
        />
      </ToastProvider>,
    );
    expect(onDetailChange).toHaveBeenLastCalledWith(false);
    await user.type(screen.getByLabelText('Was hast du gegessen?'), '2 Eier');
    await user.click(screen.getByRole('button', { name: 'Analysieren' }));
    expect(await screen.findByTestId('ai-review')).toBeInTheDocument();
    expect(onDetailChange).toHaveBeenLastCalledWith(true);
    // the review's own time field is the only one (the sheet hides its field on `true`)
    expect(screen.getAllByLabelText('Uhrzeit')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(onDetailChange).toHaveBeenLastCalledWith(false));
    await user.type(screen.getByLabelText('Was hast du gegessen?'), '2 Eier');
    await user.click(screen.getByRole('button', { name: 'Analysieren' }));
    await screen.findByTestId('ai-review');
    expect(onDetailChange).toHaveBeenLastCalledWith(true);
    // switching tabs unmounts the panel: the sheet gets its time field back
    view.unmount();
    expect(onDetailChange).toHaveBeenLastCalledWith(false);
  });
});
