// Web Speech API (LOG-12, T16): minimal typings and feature detection. Chrome/Edge/Safari expose
// `webkitSpeechRecognition`; Firefox has none, so the voice button stays hidden there.
import { nativeSpeechRecognition } from './nativeSpeech';

export type SpeechAlternative = { transcript: string; confidence?: number };
export type SpeechResult = { isFinal: boolean; length: number; [index: number]: SpeechAlternative };
export type SpeechResultEvent = {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechResult };
};
export type SpeechErrorEvent = { error: string; message?: string };

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** Language of recognition (German UI, ADR-0008). */
export const SPEECH_LANG = 'de-DE';

/** The speech recognition constructor, or null when voice input is unsupported. Inside the
 * Android shell the native plugin wins: the WebView's Web Speech API does not work (ADR-0085). */
export function getSpeechRecognition(
  win: unknown = typeof window === 'undefined' ? undefined : window,
): SpeechRecognitionCtor | null {
  if (!win || typeof win !== 'object') return null;
  const native = nativeSpeechRecognition(win);
  if (native) return native;
  const w = win as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as SpeechRecognitionCtor) : null;
}

/** Whether voice input is available in this browser. */
export function isSpeechSupported(win?: unknown): boolean {
  return getSpeechRecognition(win) !== null;
}

/** Splits a result event into the final text and the still-changing interim text. */
export function transcriptOf(event: SpeechResultEvent): { final: string; interim: string } {
  let final = '';
  let interim = '';
  for (let i = event.resultIndex; i < event.results.length; i++) {
    const result = event.results[i]!;
    const text = result[0]?.transcript ?? '';
    if (result.isFinal) final += text;
    else interim += text;
  }
  return { final: final.trim(), interim: interim.trim() };
}

/** Appends recognised text to what is already typed (one space between). */
export function appendTranscript(current: string, addition: string): string {
  const a = current.trimEnd();
  const b = addition.trim();
  if (!b) return current;
  return a ? `${a} ${b}` : b;
}

/** German message key for a recognition error code (null = ignore, e.g. user aborted). */
export function speechErrorKey(
  code: string,
):
  | 'voice.errors.denied'
  | 'voice.errors.noSpeech'
  | 'voice.errors.network'
  | 'voice.errors.generic'
  | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
    case 'audio-capture':
      return 'voice.errors.denied';
    case 'no-speech':
      return 'voice.errors.noSpeech';
    case 'network':
      return 'voice.errors.network';
    default:
      return 'voice.errors.generic';
  }
}
