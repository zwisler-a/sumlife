import { useEffect, useRef, useState, type FormEvent } from 'react';
import { normalizeBarcode, type NormalizedBarcode } from '@sumlife/shared';
import { t, type MessageKey } from '../../i18n';
import { Button, Input, cn } from '../../components/ui';
import {
  CAMERA_CONSTRAINTS,
  cameraSupported,
  classifyCameraError,
  grabFrame,
  setTorch,
  stopStream,
  torchSupported,
  type CameraFailure,
} from './camera';
import { createDecoder } from './decode';

export type BarcodeScanResult = NormalizedBarcode & { source: 'camera' | 'manual' };

export type BarcodeScannerProps = {
  /** Called once per detected or typed barcode. The camera is already stopped at that point. */
  onDetected: (result: BarcodeScanResult) => void;
  className?: string;
};

type CameraState = 'starting' | 'scanning' | 'detected' | CameraFailure;

/** Pause between decode attempts; one decode runs at a time. */
export const SCAN_INTERVAL_MS = 120;

/**
 * Camera barcode scanner for EAN-13/8 and UPC-A/E. Uses the rear camera, the native
 * BarcodeDetector where available and zxing-wasm otherwise, offers a torch toggle when the
 * camera supports it and a manual entry field that always works. The camera is released on
 * detection and on unmount.
 */
export function BarcodeScanner({ onDetected, className }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const onDetectedRef = useRef(onDetected);
  const [state, setState] = useState<CameraState>('starting');
  const [attempt, setAttempt] = useState(0);
  const [torch, setTorchState] = useState({ supported: false, on: false });

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement('canvas');

    const release = () => {
      stopStream(stream);
      stream = null;
      trackRef.current = null;
      const video = videoRef.current;
      if (video) video.srcObject = null;
    };

    const start = async () => {
      if (!cameraSupported()) {
        setState('unavailable');
        return;
      }
      let media: MediaStream;
      try {
        media = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
      } catch (error) {
        if (!cancelled) setState(classifyCameraError(error));
        return;
      }
      if (cancelled) {
        // unmounted while the permission prompt was open
        stopStream(media);
        return;
      }
      stream = media;
      const track = media.getVideoTracks()[0];
      trackRef.current = track ?? null;
      setTorchState({ supported: torchSupported(track), on: false });

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = media;
      try {
        await video.play();
      } catch {
        // autoplay of a muted inline video may still reject; frames keep arriving
      }
      if (cancelled) return;
      setState('scanning');

      const decoder = await createDecoder();
      const tick = async () => {
        if (cancelled) return;
        const frame = video.readyState >= 2 ? grabFrame(video, canvas) : null;
        const result = frame ? await decoder.decode(frame).catch(() => null) : null;
        if (cancelled) return;
        if (result) {
          cancelled = true;
          release();
          setState('detected');
          onDetectedRef.current({ ...result, source: 'camera' });
          return;
        }
        timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
      };
      void tick();
    };

    void start();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      release();
    };
  }, [attempt]);

  const retry = () => {
    setState('starting');
    setAttempt((n) => n + 1);
  };

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torch.on;
    try {
      await setTorch(track, next);
      setTorchState({ supported: true, on: next });
    } catch {
      setTorchState({ supported: false, on: false });
    }
  };

  const failed =
    state === 'denied' || state === 'unavailable' || state === 'busy' || state === 'error';
  const live = state === 'starting' || state === 'scanning';

  return (
    <section
      aria-label={t('barcode.scannerLabel')}
      className={cn('flex flex-col gap-4', className)}
    >
      {!failed && (
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-black">
          <video
            ref={videoRef}
            aria-label={t('barcode.videoLabel')}
            className="size-full object-cover"
            muted
            playsInline
            autoPlay
          />
          {live && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[10%] top-1/2 h-1/3 -translate-y-1/2 rounded-xl border-2 border-white/80"
            />
          )}
          {torch.supported && state === 'scanning' && (
            <Button
              variant="secondary"
              className="absolute right-3 top-3"
              aria-pressed={torch.on}
              onClick={() => void toggleTorch()}
            >
              {torch.on ? t('barcode.torchOff') : t('barcode.torchOn')}
            </Button>
          )}
        </div>
      )}

      <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted">
        {state === 'starting' && (
          // decorative: the UI kit Spinner is its own status region and must not nest here
          <span
            aria-hidden="true"
            className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
          />
        )}
        {state === 'starting' && t('barcode.starting')}
        {state === 'scanning' && `${t('barcode.scanning')} ${t('barcode.aimHint')}`}
        {state === 'detected' && t('barcode.detected')}
      </p>

      {failed && <CameraProblem state={state} onRetry={retry} />}

      <ManualBarcodeEntry onSubmit={(result) => onDetectedRef.current(result)} />
    </section>
  );
}

const problemText: Record<CameraFailure, { title: MessageKey; text: MessageKey }> = {
  denied: { title: 'barcode.deniedTitle', text: 'barcode.deniedText' },
  unavailable: { title: 'barcode.unavailableTitle', text: 'barcode.unavailableText' },
  busy: { title: 'barcode.busyTitle', text: 'barcode.busyText' },
  error: { title: 'barcode.errorTitle', text: 'barcode.errorText' },
};

function CameraProblem({ state, onRetry }: { state: CameraFailure; onRetry: () => void }) {
  const { title, text } = problemText[state];
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-2xl bg-surface-2 p-4">
      <p className="font-semibold">{t(title)}</p>
      <p className="text-sm text-muted">{t(text)}</p>
      {state !== 'unavailable' && (
        <Button variant="secondary" onClick={onRetry} className="self-start">
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}

function ManualBarcodeEntry({ onSubmit }: { onSubmit: (result: BarcodeScanResult) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeBarcode(value);
    if (!normalized) {
      setError(t('barcode.manualInvalid'));
      return;
    }
    setError(undefined);
    onSubmit({ ...normalized, source: 'manual' });
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2">
      <h3 className="text-base font-semibold">{t('barcode.manualTitle')}</h3>
      <Input
        label={t('barcode.manualLabel')}
        hint={t('barcode.manualHint')}
        error={error}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(undefined);
        }}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        maxLength={20}
      />
      <Button type="submit" variant="secondary" disabled={value.trim() === ''}>
        {t('barcode.manualSubmit')}
      </Button>
    </form>
  );
}
