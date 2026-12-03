/**
 * The second backend.
 *
 * The shop runs on two free backends: the first one holds the live database,
 * the second one holds a copy of it and answers when the first is down. The
 * copy is a snapshot, so only reads may fail over to it — a request that
 * never reached the shop can be answered again somewhere else, but an order
 * placed against the copy would never reach the live database.
 */
export const BACKUP_API_URL =
  process.env.NEXT_PUBLIC_API_URL_BACKUP || 'https://thrift-shop-api-backup.vercel.app/api';

/** Reads are safe to try again on the second backend. Writes are not. */
export function isReadOnly(method?: string): boolean {
  const verb = (method || 'GET').toUpperCase();
  return verb === 'GET' || verb === 'HEAD';
}

/**
 * Whether a failed request may be tried again on the second backend.
 *
 * An HTTP error is the shop's own answer — a 404 stays a 404. What may be
 * retried is a request that never reached a server at all: a dropped
 * connection, a DNS failure, a timeout.
 */
export function canFailOver(error: unknown): boolean {
  if (!error) return false;
  const failure = error as { status?: number; unreachable?: boolean };
  if (failure.unreachable) return true;
  return typeof failure.status !== 'number';
}
