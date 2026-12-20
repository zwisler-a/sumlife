// Voice input in the Android shell (ADR-0085): the SumlifeSpeech plugin behind the
// SpeechRecognitionLike shape that VoiceButton uses.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VoiceButton } from './VoiceButton';
import { nativeErrorCode, nativeSpeechRecognition, SPEECH_PLUGIN } from './nativeSpeech';
import { getSpeechRecognition } from './speech';

function shell(nativePromise: (...args: unknown[]) => Promise<unknown>, plugins = [SPEECH_PLUGIN]) {
  return {
    Capacitor: {
      isNativePlatform: () => true,
      PluginHeaders: plugins.map((name) => ({ name })),
      nativePromise,
    },
  };
}

/** A promise with its resolve/reject exposed, so a test controls when the dialog "closes". */
function deferred() {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => act(async () => {});

describe('native speech recognition (Android shell)', () => {
  it('is used only inside the shell with the plugin registered', () => {
    const call = vi.fn();
    expect(nativeSpeechRecognition({})).toBeNull();
    expect(nativeSpeechRecognition(shell(call, ['SumlifeHealth']))).toBeNull();
    expect(
      nativeSpeechRecognition({
        Capacitor: { ...shell(call).Capacitor, isNativePlatform: () => false },
      }),
    ).toBeNull();
    expect(nativeSpeechRecognition(shell(call))).not.toBeNull();
  });

  it('wins over the WebView webkitSpeechRecognition, which does not work there', () => {
    const webkit = function WebkitSpeech() {};
    const win = { ...shell(vi.fn()), webkitSpeechRecognition: webkit };
    const ctor = getSpeechRecognition(win);
    expect(ctor).not.toBe(webkit);
    expect(ctor?.name).toBe('NativeSpeechRecognition');
    // a normal browser keeps the Web Speech API
    expect(getSpeechRecognition({ webkitSpeechRecognition: webkit })).toBe(webkit);
  });

  it('maps plugin rejections to Web Speech error codes', () => {
    expect(nativeErrorCode('cancelled')).toBe('aborted');
    expect(nativeErrorCode('no_match')).toBe('no-speech');
    expect(nativeErrorCode('unavailable')).toBe('error');
    expect(nativeErrorCode(undefined)).toBe('error');
  });

  it('passes the language and delivers one final result, then onend', async () => {
    const call = vi.fn().mockResolvedValue({ text: ' zwei Eier ' });
    const Ctor = nativeSpeechRecognition(shell(call))!;
    const rec = new Ctor();
    rec.lang = 'de-DE';
    const events: string[] = [];
    rec.onresult = (e) =>
      events.push(`result:${e.results[0]![0]!.transcript}:${e.results[0]!.isFinal}`);
    rec.onerror = (e) => events.push(`error:${e.error}`);
    rec.onend = () => events.push('end');
    rec.start();
    await flush();
    expect(call).toHaveBeenCalledWith(SPEECH_PLUGIN, 'recognize', { lang: 'de-DE' });
    expect(events).toEqual(['result:zwei Eier:true', 'end']);
  });

  it('reports a closed dialog as aborted and an empty answer as no-speech', async () => {
    const cancelled = nativeSpeechRecognition(
      shell(vi.fn().mockRejectedValue({ code: 'cancelled' })),
    )!;
    const empty = nativeSpeechRecognition(shell(vi.fn().mockResolvedValue({ text: '' })))!;
    const errors: string[] = [];
    for (const Ctor of [cancelled, empty]) {
      const rec = new Ctor();
      rec.onerror = (e) => errors.push(e.error);
      rec.start();
    }
    await flush();
    expect(errors.sort()).toEqual(['aborted', 'no-speech']);
  });

  it('drops a late result after abort but still ends', async () => {
    const d = deferred();
    const Ctor = nativeSpeechRecognition(shell(() => d.promise))!;
    const rec = new Ctor();
    const onresult = vi.fn();
    const onend = vi.fn();
    rec.onresult = onresult;
    rec.onend = onend;
    rec.start();
    rec.abort();
    d.resolve({ text: 'Apfel' });
    await flush();
    expect(onresult).not.toHaveBeenCalled();
    expect(onend).toHaveBeenCalledOnce();
  });

  it('VoiceButton hands the recognised text over and shows errors in German', async () => {
    const d = deferred();
    const call = vi.fn(() => d.promise);
    vi.stubGlobal('Capacitor', shell(call).Capacitor);
    try {
      const onTranscript = vi.fn();
      const { unmount } = render(<VoiceButton onTranscript={onTranscript} />);
      fireEvent.click(screen.getByRole('button', { name: 'Spracheingabe starten' }));
      expect(screen.getByRole('button', { name: 'Spracheingabe beenden' })).toBeTruthy();
      d.resolve({ text: 'ein Brötchen' });
      await flush();
      expect(onTranscript).toHaveBeenCalledWith('ein Brötchen');
      expect(screen.getByRole('button', { name: 'Spracheingabe starten' })).toBeTruthy();

      call.mockImplementationOnce(() => Promise.reject({ code: 'unavailable' }));
      fireEvent.click(screen.getByRole('button', { name: 'Spracheingabe starten' }));
      await flush();
      expect(screen.getByRole('alert').textContent).toContain('Du kannst den Text auch tippen');
      unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
