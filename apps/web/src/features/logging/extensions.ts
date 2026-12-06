// Extension points of the add sheet for features built in parallel (T08 custom foods, T11 AI
// label photo). They register a flow at module load (e.g. from their feature index imported by
// the router); the add sheet uses the best available one. See the T07 ADR.
import type { ReactNode } from 'react';
import type { FoodRecord } from '@sumlife/shared';

export type UnknownBarcodeFlowProps = {
  /** The scanned, normalised barcode (GTIN-13 or EAN-8). */
  barcode: string;
  /** Called with the new food; the add sheet continues with the quantity screen. */
  onCreated: (food: FoodRecord) => void;
  onCancel: () => void;
};

export type UnknownBarcodeFlow = {
  /** "label-photo" (T11, preferred) or "custom-food" (T08 form). */
  kind: 'label-photo' | 'custom-food';
  render: (props: UnknownBarcodeFlowProps) => ReactNode;
};

const flows = new Map<UnknownBarcodeFlow['kind'], UnknownBarcodeFlow>();

/** Registers the flow behind "Etikett fotografieren" for unknown barcodes. */
export function registerUnknownBarcodeFlow(flow: UnknownBarcodeFlow): () => void {
  flows.set(flow.kind, flow);
  return () => {
    if (flows.get(flow.kind) === flow) flows.delete(flow.kind);
  };
}

/** The T11 photo flow if registered, else the T08 custom food form, else null (button disabled). */
export function unknownBarcodeFlow(): UnknownBarcodeFlow | null {
  return flows.get('label-photo') ?? flows.get('custom-food') ?? null;
}
