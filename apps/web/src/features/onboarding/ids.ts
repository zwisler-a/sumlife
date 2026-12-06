const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * PocketBase-format record id (15 chars [a-z0-9]) from a CSPRNG. Client-generated ids keep
 * offline-created records stable (architecture → sync conventions).
 */
export function newRecordId(): string {
  const bytes = new Uint8Array(15);
  crypto.getRandomValues(bytes);
  let id = '';
  for (const b of bytes) id += ID_ALPHABET[b % ID_ALPHABET.length];
  return id;
}
