import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { t } from '../../i18n';
import {
  SPEECH_LANG,
  getSpeechRecognition,
  speechErrorKey,
  transcriptOf,
  type SpeechRecognitionLike,
} from './speech';

export type VoiceButtonProps = {
  /** Called with each final piece of recognised text. */
  onTranscript: (text: string) => void;
  disabled?: boolean;
};

/**
 * Microphone button for voice logging (LOG-12): Web Speech API in German, the recognised text is
 * handed to the text flow (LOG-10). Renders nothing when the browser has no speech recognition,
 * so the plain text input stays the fallback.
 */
export function VoiceButton({ onTranscript, disabled }: VoiceButtonProps) {
  const [Ctor] = useState(() => getSpeechRecognition());
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recognizer = useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  // stop listening when the panel closes
  useEffect(() => () => recognizer.current?.abort(), []);

  if (!Ctor) return null;

  const start = () => {
    setError(null);
    setInterim('');
    let rec: SpeechRecognitionLike;
    try {
      rec = new Ctor();
    } catch {
      setError(t('voice.errors.generic'));
      return;
    }
    rec.lang = SPEECH_LANG;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const { final, interim: partial } = transcriptOf(event);
      setInterim(partial);
      if (final) onTranscriptRef.current(final);
    };
    rec.onerror = (event) => {
      const key = speechErrorKey(event.error);
      if (key) setError(t(key));
    };
    rec.onend = () => {
      setListening(false);
      setInterim('');
      if (recognizer.current === rec) recognizer.current = null;
    };
    recognizer.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      recognizer.current = null;
      setError(t('voice.errors.generic'));
    }
  };

  const stop = () => recognizer.current?.stop();

  return (
    <div className="flex flex-col gap-1" data-testid="voice-input">
      <Button
        type="button"
        variant={listening ? 'primary' : 'secondary'}
        aria-pressed={listening}
        disabled={disabled}
        onClick={listening ? stop : start}
        className="self-start"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
        <span>{listening ? t('voice.stop') : t('voice.start')}</span>
      </Button>
      <p className="text-sm text-muted" aria-live="polite" data-testid="voice-status">
        {listening ? (interim ? t('voice.heard', { text: interim }) : t('voice.listening')) : ''}
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
