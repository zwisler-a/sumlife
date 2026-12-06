// ADR-0050: service-worker updates are prompted, never applied by an automatic reload.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { UpdatePrompt } from './UpdatePrompt';
import { resetUpdateForTest, setUpdateAvailable, wireServiceWorker } from './swUpdate';

const registerSW = vi.fn();

afterEach(() => {
  resetUpdateForTest();
  registerSW.mockReset();
});

describe('UpdatePrompt', () => {
  it('shows nothing until a new service worker is waiting', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByText('Update verfügbar')).not.toBeInTheDocument();
  });

  it('shows "Update verfügbar" and keeps typed input; applies only on "Neu laden"', async () => {
    const apply = vi.fn(() => Promise.resolve());
    render(
      <>
        <input aria-label="Notiz" />
        <UpdatePrompt />
      </>,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Notiz'), 'halb ausgefüllt');

    act(() => setUpdateAvailable(apply));
    expect(screen.getByRole('status')).toHaveTextContent('Update verfügbar');
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Notiz')).toHaveValue('halb ausgefüllt');

    await user.click(screen.getByRole('button', { name: 'Neu laden' }));
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('"Später" hides the prompt without activating the update', async () => {
    const apply = vi.fn(() => Promise.resolve());
    render(<UpdatePrompt />);
    act(() => setUpdateAvailable(apply));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Später' }));
    expect(screen.queryByText('Update verfügbar')).not.toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('wireServiceWorker', () => {
  function fakeContainer(controlled: boolean) {
    const target = new EventTarget();
    return {
      controller: (controlled ? {} : null) as ServiceWorker | null,
      addEventListener: target.addEventListener.bind(target),
      fire: () => target.dispatchEvent(new Event('controllerchange')),
    };
  }

  function fakeRegistration() {
    const reg = new EventTarget() as EventTarget & {
      installing: (EventTarget & { state: string }) | null;
      waiting: { postMessage: ReturnType<typeof vi.fn> } | null;
      update: () => Promise<void>;
    };
    reg.installing = null;
    reg.waiting = null;
    reg.update = () => Promise.resolve();
    return {
      reg,
      /** A new deploy: a worker installs and then waits. */
      deploy() {
        const worker = Object.assign(new EventTarget(), { state: 'installing' });
        reg.installing = worker;
        reg.dispatchEvent(new Event('updatefound'));
        worker.state = 'installed';
        reg.installing = null;
        reg.waiting = { postMessage: vi.fn() };
        worker.dispatchEvent(new Event('statechange'));
        return reg.waiting;
      },
    };
  }

  type Opts = {
    immediate: boolean;
    onNeedRefresh: () => void;
    onNeedReload: () => void;
    onRegisteredSW: (url: string, reg: unknown) => void;
  };

  it('onNeedRefresh shows the prompt; "Neu laden" calls updateSW(true), reload after takeover', async () => {
    const updateSW = vi.fn(() => Promise.resolve());
    registerSW.mockReturnValue(updateSW);
    const reload = vi.fn();
    const container = fakeContainer(true);
    wireServiceWorker(registerSW, { reload, container });
    const opts = registerSW.mock.calls[0]![0] as Opts;
    expect(opts.immediate).toBe(true);

    render(<UpdatePrompt />);
    act(() => opts.onNeedRefresh());
    expect(updateSW).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Neu laden' }));
    expect(updateSW).toHaveBeenCalledWith(true);
    expect(reload).not.toHaveBeenCalled();
    // workbox's own reload and the controllerchange both end in one reload
    container.fire();
    opts.onNeedReload();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('every later deploy in an open tab shows the prompt again and waits for "Neu laden"', async () => {
    registerSW.mockReturnValue(vi.fn(() => Promise.resolve()));
    const reload = vi.fn();
    const container = fakeContainer(true);
    wireServiceWorker(registerSW, { reload, container });
    const opts = registerSW.mock.calls[0]![0] as Opts;
    const { reg, deploy } = fakeRegistration();
    opts.onRegisteredSW('/sw.js', reg);
    render(<UpdatePrompt />);
    const user = userEvent.setup();

    act(() => void deploy());
    expect(screen.getByRole('status')).toHaveTextContent('Update verfügbar');
    await user.click(screen.getByRole('button', { name: 'Später' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    let waiting!: ReturnType<typeof deploy>;
    act(() => {
      waiting = deploy();
    });
    expect(screen.getByRole('status')).toHaveTextContent('Update verfügbar');
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Neu laden' }));
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();
    container.fire();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('the first install (no controller yet) shows no prompt', () => {
    registerSW.mockReturnValue(vi.fn(() => Promise.resolve()));
    wireServiceWorker(registerSW, { reload: vi.fn(), container: fakeContainer(false) });
    const opts = registerSW.mock.calls[0]![0] as Opts;
    const { reg, deploy } = fakeRegistration();
    opts.onRegisteredSW('/sw.js', reg);
    render(<UpdatePrompt />);
    act(() => void deploy());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('vite PWA config', () => {
  const config = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf8');
  it('uses the prompt flow without skipWaiting (no automatic reload of open tabs)', () => {
    expect(config).toMatch(/registerType:\s*'prompt'/);
    expect(config).not.toMatch(/registerType:\s*'autoUpdate'/);
    expect(config).not.toMatch(/skipWaiting:\s*true/);
  });
});
