// Public API of the local-first data layer (T03). Features import from here.
export * from './types';
export { SumlifeDb, dbName, openUserDb, deleteUserDb, SCHEMA_V1, SCHEMA_V2_CHANGES } from './db';
export type { AiQueueItem, AiQueueKind, AiQueueStatus, MetaRow } from './db';
export { Repository, createRepoFactory, toRecord, type RepoFactory } from './repository';
export { SyncEngine, type SyncStatus, type SyncEngineOptions } from './engine';
export {
  PocketBaseRemote,
  RemoteError,
  toRemoteError,
  type SyncRemote,
  type RemoteRecord,
} from './remote';
export {
  AiQueueProcessor,
  enqueueAi,
  removeAiItem,
  retryAiItem,
  AI_MAX_ATTEMPTS,
  type AiHandler,
} from './aiQueue';
export {
  SessionManager,
  sessionManager,
  initDataSession,
  signOut,
  createSession,
  type DataSession,
} from './session';
export {
  useDataSession,
  useRepo,
  useLiveRecords,
  useRecord,
  useSyncStatus,
  useAiQueue,
} from './hooks';
export { DataProvider } from './DataProvider';
export { newRecordId as newId } from '@sumlife/shared';
