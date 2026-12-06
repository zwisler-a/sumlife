// Public API of the photo/AI logging feature (T11, LOG-9, DB-3 label prefill).
// Importing this module also registers the label-photo flow for unknown barcodes.
import './LabelPhotoFlow';

export { PhotoPanel, type AiPanelProps } from './PhotoPanel';
export { AiDoneBadge, useAiQueueRunner } from './AiQueueStatus';
export { AiReview, ConfidenceBadge, type AiReviewProps } from './AiReview';
export { AiItemView, AiQueueList, AiStatusCard, useAiItem } from './AiQueueViews';
export { LabelPhotoFlow } from './LabelPhotoFlow';
export { confirmReview, type ConfirmContext } from './confirm';
export { downscaleImage, JPEG_QUALITY } from './downscale';
export { prepareImage, MAX_UPLOAD_BYTES } from './prepareImage';
export {
  describeAiError,
  enqueueAiRequest,
  isReady,
  itemFailure,
  registerAiHandlers,
  toOutcome,
  type AiApi,
  type AiOutcome,
  type AiRequestContext,
} from './queue';
