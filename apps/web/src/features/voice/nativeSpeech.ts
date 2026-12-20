// Voice input inside the Android shell (ADR-0085). The shell's WebView has no working Web Speech
// API, so the native plugin `SumlifeSpeech` (android/…/speech/SumlifeSpeechPlugin.kt) opens
// Android's speech dialog instead. This class gives it the SpeechRecognitionLike shape, so
// VoiceButton works unchanged: one utterance, then one final result and `onend`.
import type { SpeechRecognitionCtor, SpeechRecognitionLike, SpeechResultEvent } from './speech';

export const SPEECH_PLUGIN = 'SumlifeSpeech';

type NativeCall = (plugin: string, method: string, options?: unknown) => Promise<unknown>;

type CapacitorLike = {
  isNativePlatform?: () => boolean;
  PluginHeaders?: { name: string }[];
  nativePromise?: NativeCall;
};

/** The plugin call of the Android shell, or null in a normal browser. */
function nativeCaller(win: unknown): NativeCall | null {
  const cap = (win as { Capacitor?: CapacitorLike }).Capacitor;
  if (!cap?.isNativePlatform?.() || typeof cap.nativePromise !== 'function') return null;
  if (!cap.PluginHeaders?.some((h) => h.name === SPEECH_PLUGIN)) return null;
  return cap.nativePromise.bind(cap);
}

/** Plugin rejection code → Web Speech API error code (see speechErrorKey). */
export function nativeErrorCode(code: unknown): string {
  switch (code) {
    case 'cancelled':
      return 'aborted';
    case 'no_match':
      return 'no-speech';
    default:
      // 'unavailable' (no speech app) and unknown failures: the generic hint to type instead
      return 'error';
  }
}

function finalEvent(text: string): SpeechResultEvent {
  return {
    resultIndex: 0,
    results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: text } } },
  };
}

/** SpeechRecognition constructor backed by the shell plugin, or null outside the Android shell. */
export function nativeSpeechRecognition(win: unknown): SpeechRecognitionCtor | null {
  const call = nativeCaller(win);
  if (!call) return null;

  return class NativeSpeechRecognition implements SpeechRecognitionLike {
    lang = 'de-DE';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult: SpeechRecognitionLike['onresult'] = null;
    onerror: SpeechRecognitionLike['onerror'] = null;
    onend: SpeechRecognitionLike['onend'] = null;
    private running = false;
    private aborted = false;

    start(): void {
      if (this.running) throw new Error('already started');
      this.running = true;
      this.aborted = false;
      call(SPEECH_PLUGIN, 'recognize', { lang: this.lang })
        .then((value) => {
          const text = String((value as { text?: unknown } | null)?.text ?? '').trim();
          if (this.aborted) return;
          if (text) this.onresult?.(finalEvent(text));
          else this.onerror?.({ error: 'no-speech' });
        })
        .catch((error: unknown) => {
          if (this.aborted) return;
          this.onerror?.({ error: nativeErrorCode((error as { code?: unknown } | null)?.code) });
        })
        .finally(() => {
          this.running = false;
          this.onend?.();
        });
    }

    /** The system dialog has its own controls; a result that still arrives is used. */
    stop(): void {}

    /** Drops the result of the open dialog (e.g. the panel was closed). */
    abort(): void {
      this.aborted = true;
    }
  };
}
