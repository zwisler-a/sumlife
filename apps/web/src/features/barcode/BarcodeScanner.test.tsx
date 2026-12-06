import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NormalizedBarcode } from '@sumlife/shared';
import { BarcodeScanner } from './BarcodeScanner';
import { BarcodeScanPanel } from './BarcodeScanPanel';
import { createDecoder, type BarcodeDecoder } from './decode';

vi.mock('./decode', () => ({ createDecoder: vi.fn() }));

type FakeTrack = {
  stop: ReturnType<typeof vi.fn>;
  getCapabilities: () => Record<string, unknown>;
  applyConstraints: ReturnType<typeof vi.fn>;
};

function fakeStream(capabilities: Record<string, unknown> = {}) {
  const track: FakeTrack = {
    stop: vi.fn(),
    getCapabilities: () => capabilities,
    applyConstraints: vi.fn().mockResolvedValue(undefined),
  };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  return { stream: stream as unknown as MediaStream, track };
}

const getUserMedia = vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>();
let decodeResults: (NormalizedBarcode | null)[];

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true });
}

beforeEach(() => {
  setMediaDevices({ getUserMedia });
  decodeResults = [];
  const decoder: BarcodeDecoder = {
    kind: 'zxing',
    decode: vi.fn(async () => decodeResults.shift() ?? null),
  };
  vi.mocked(createDecoder).mockResolvedValue(decoder);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(4),
    }),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  vi.restoreAllMocks();
  getUserMedia.mockReset();
});

describe('BarcodeScanner camera', () => {
  it('opens the rear camera and reports a detected barcode once, then releases the camera', async () => {
    const { stream, track } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    decodeResults = [null, { code: '4006381333931', format: 'ean_13' }];
    const onDetected = vi.fn();
    render(<BarcodeScanner onDetected={onDetected} />);

    await waitFor(() => expect(onDetected).toHaveBeenCalledTimes(1));
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: false,
        video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
      }),
    );
    expect(onDetected).toHaveBeenCalledWith({
      code: '4006381333931',
      format: 'ean_13',
      source: 'camera',
    });
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Barcode erkannt');
  });

  it('shows the scanning hint while searching', async () => {
    getUserMedia.mockResolvedValue(fakeStream().stream);
    render(<BarcodeScanner onDetected={vi.fn()} />);
    expect(await screen.findByText(/Suche nach Barcode/)).toBeInTheDocument();
    expect(screen.getByLabelText('Kamerabild')).toBeInTheDocument();
  });

  it('stops the camera on unmount', async () => {
    const { stream, track } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const { unmount } = render(<BarcodeScanner onDetected={vi.fn()} />);
    await screen.findByText(/Suche nach Barcode/);
    expect(track.stop).not.toHaveBeenCalled();
    unmount();
    expect(track.stop).toHaveBeenCalled();
  });

  it('stops a camera that starts after the scanner was closed', async () => {
    const { stream, track } = fakeStream();
    let resolve!: (s: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise((r) => (resolve = r)));
    const { unmount } = render(<BarcodeScanner onDetected={vi.fn()} />);
    unmount();
    resolve(stream);
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
  });

  it('explains a denied permission in German and can retry', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    render(<BarcodeScanner onDetected={vi.fn()} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Kein Zugriff auf die Kamera');
    expect(alert).toHaveTextContent('Browser-Einstellungen');
    // manual entry stays available
    expect(screen.getByLabelText('EAN / Barcode-Nummer')).toBeInTheDocument();

    getUserMedia.mockResolvedValueOnce(fakeStream().stream);
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText(/Suche nach Barcode/)).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('reports a camera that is in use by another app', async () => {
    getUserMedia.mockRejectedValue(new DOMException('busy', 'NotReadableError'));
    render(<BarcodeScanner onDetected={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Kamera ist belegt');
  });

  it('reports a missing camera API', async () => {
    setMediaDevices(undefined);
    render(<BarcodeScanner onDetected={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Keine Kamera verfügbar');
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe('BarcodeScanner torch', () => {
  it('toggles the torch when the camera supports it', async () => {
    const { stream, track } = fakeStream({ torch: true });
    getUserMedia.mockResolvedValue(stream);
    render(<BarcodeScanner onDetected={vi.fn()} />);
    const button = await screen.findByRole('button', { name: 'Licht einschalten' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(button);
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    const off = await screen.findByRole('button', { name: 'Licht ausschalten' });
    expect(off).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(off);
    expect(track.applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: false }] });
  });

  it('hides the torch toggle without torch support', async () => {
    getUserMedia.mockResolvedValue(fakeStream({}).stream);
    render(<BarcodeScanner onDetected={vi.fn()} />);
    await screen.findByText(/Suche nach Barcode/);
    expect(screen.queryByRole('button', { name: /Licht/ })).not.toBeInTheDocument();
  });
});

describe('BarcodeScanner manual entry', () => {
  beforeEach(() => {
    getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
  });

  it('rejects an invalid number with a German message', async () => {
    const onDetected = vi.fn();
    render(<BarcodeScanner onDetected={onDetected} />);
    await userEvent.type(screen.getByLabelText('EAN / Barcode-Nummer'), '4006381333932');
    await userEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(screen.getByText(/Ungültige Nummer/)).toBeInTheDocument();
    expect(screen.getByLabelText('EAN / Barcode-Nummer')).toHaveAttribute('aria-invalid', 'true');
    expect(onDetected).not.toHaveBeenCalled();
  });

  it('accepts a valid number and normalises UPC-A to GTIN-13', async () => {
    const onDetected = vi.fn();
    render(<BarcodeScanner onDetected={onDetected} />);
    await userEvent.type(screen.getByLabelText('EAN / Barcode-Nummer'), '0360 0029 1452{Enter}');
    expect(onDetected).toHaveBeenCalledWith({
      code: '0036000291452',
      format: 'upc_a',
      source: 'manual',
    });
  });

  it('uses a numeric keyboard', () => {
    render(<BarcodeScanner onDetected={vi.fn()} />);
    expect(screen.getByLabelText('EAN / Barcode-Nummer')).toHaveAttribute('inputmode', 'numeric');
  });
});

describe('BarcodeScanPanel', () => {
  it('shows the recognised code and scans again', async () => {
    getUserMedia.mockResolvedValue(fakeStream().stream);
    render(<BarcodeScanPanel />);
    await userEvent.type(screen.getByLabelText('EAN / Barcode-Nummer'), '96385074{Enter}');
    expect(screen.getByTestId('barcode-result')).toHaveTextContent('96385074');
    await userEvent.click(screen.getByRole('button', { name: 'Erneut scannen' }));
    expect(screen.getByLabelText('EAN / Barcode-Nummer')).toHaveValue('');
  });
});
