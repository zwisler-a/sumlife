import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom has no EventSource. Signed-in component tests (T02) open a data session (T03) whose
// PocketBase realtime client needs one; a never-connecting stub keeps it idle.
if (typeof globalThis.EventSource === 'undefined') {
  class EventSourceStub extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSED = 2;
    readyState = 0;
    readonly withCredentials = false;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    constructor(readonly url: string) {
      super();
    }
    close() {
      this.readyState = 2;
    }
  }
  globalThis.EventSource = EventSourceStub as unknown as typeof EventSource;
}

afterEach(() => {
  cleanup();
});
