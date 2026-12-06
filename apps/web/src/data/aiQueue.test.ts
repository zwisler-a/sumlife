import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiQueueProcessor, enqueueAi, removeAiItem, retryAiItem } from './aiQueue';
import { SumlifeDb, deleteUserDb } from './db';
import { RemoteError } from './remote';

const USER = 'useraiaiaiaiaia';
let db: SumlifeDb;
let online: boolean;
let clock: number;
let processor: AiQueueProcessor;

beforeEach(() => {
  db = new SumlifeDb(USER);
  online = true;
  clock = 1_000_000;
  processor = new AiQueueProcessor(db, {
    isOnline: () => online,
    now: () => clock,
    maxAttempts: 3,
  });
});

afterEach(async () => {
  processor.stop();
  db.close();
  await deleteUserDb(USER);
});

describe('enqueueAi', () => {
  it('stores a pending item with payload and context', async () => {
    const id = await enqueueAi(
      db,
      'text',
      { text: 'Ein Apfel' },
      { context: { date: '2026-12-06', time: '12:30' } },
    );
    expect(await db.ai_queue.get(id)).toMatchObject({
      kind: 'text',
      payload: { text: 'Ein Apfel' },
      status: 'pending',
      attempts: 0,
      context: { date: '2026-12-06', time: '12:30' },
    });
  });

  it('can store binary payloads (photos)', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const id = await enqueueAi(db, 'photo', { image: bytes });
    const item = await db.ai_queue.get(id);
    expect(Array.from((item?.payload as { image: Uint8Array }).image)).toEqual([1, 2, 3]);
  });
});

describe('AiQueueProcessor', () => {
  it('processes items oldest first with the registered handler', async () => {
    const first = await enqueueAi(db, 'text', { text: 'eins' }, { now: 1 });
    const second = await enqueueAi(db, 'text', { text: 'zwei' }, { now: 2 });
    const order: string[] = [];
    processor.register<{ text: string }, { items: string[] }>('text', async (item) => {
      order.push(item.payload.text);
      return { items: [item.payload.text] };
    });
    await processor.process();
    expect(order).toEqual(['eins', 'zwei']);
    expect(await db.ai_queue.get(first)).toMatchObject({
      status: 'done',
      result: { items: ['eins'] },
    });
    expect((await db.ai_queue.get(second))?.status).toBe('done');
  });

  it('leaves items without a handler pending and does nothing offline', async () => {
    const photo = await enqueueAi(db, 'photo', {}, { now: clock });
    const text = await enqueueAi(db, 'text', {}, { now: clock });
    online = false;
    const handler = vi.fn(async () => 'ok');
    processor.register('text', handler);
    await processor.process();
    expect(handler).not.toHaveBeenCalled();
    online = true;
    await processor.process();
    expect(handler).toHaveBeenCalledTimes(1);
    expect((await db.ai_queue.get(text))?.status).toBe('done');
    expect((await db.ai_queue.get(photo))?.status).toBe('pending');
  });

  it('does not count network failures as attempts', async () => {
    const id = await enqueueAi(db, 'text', {}, { now: clock });
    processor.register('text', async () => {
      throw new RemoteError('network', 'Failed to fetch');
    });
    await processor.process();
    expect(await db.ai_queue.get(id)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('backs off after errors and gives up after maxAttempts', async () => {
    const id = await enqueueAi(db, 'label', {}, { now: clock });
    let calls = 0;
    processor.register('label', async () => {
      calls++;
      throw new RemoteError('server', 'KI-Dienst nicht erreichbar', 503);
    });
    await processor.process();
    expect(await db.ai_queue.get(id)).toMatchObject({
      status: 'pending',
      attempts: 1,
      error: 'KI-Dienst nicht erreichbar',
    });
    // not yet due
    await processor.process();
    expect(calls).toBe(1);
    clock += 60_000;
    await processor.process();
    clock += 60_000;
    await processor.process();
    expect(calls).toBe(3);
    expect(await db.ai_queue.get(id)).toMatchObject({ status: 'error', attempts: 3 });

    await retryAiItem(db, id, clock);
    expect(await db.ai_queue.get(id)).toMatchObject({ status: 'pending', attempts: 0 });
    await removeAiItem(db, id);
    expect(await db.ai_queue.get(id)).toBeUndefined();
  });

  it('picks up items left in processing by a closed tab', async () => {
    const id = await enqueueAi(db, 'text', {}, { now: clock });
    await db.ai_queue.update(id, { status: 'processing' });
    processor.register('text', async () => 'ok');
    await processor.process();
    expect((await db.ai_queue.get(id))?.status).toBe('done');
  });
});
