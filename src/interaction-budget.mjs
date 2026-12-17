// Deliberately below the observed ext-apps 60 s default and 180 s host config.
// Independent server and desktop deadlines also apply if a host drops cancellation.
export const PROMPT_MS = 35000;
export const PANEL_MS = 50000;
export const CLIENT_MS = 55000;
export const categories = new Set(['busy','cancelled','timeout','launch','invisible','invalid_response','conflict','denied','unavailable']);
export class InteractionError extends Error {
  constructor(category) {
    super('AGY interaction: '+category);
    this.category = categories.has(category) ? category : 'unavailable';
  }
}
export function categoryOf(error, signal) {
  if (signal?.aborted) return signal.reason instanceof InteractionError ? signal.reason.category : 'cancelled';
  if (error instanceof InteractionError) return error.category;
  // Only locally defined CAS messages, never raw errors in the returned diagnostic.
  if (typeof error?.message === 'string' && /^Stale (configuration|governance preference)/.test(error.message)) return 'conflict';
  return 'denied';
}
export function throwIfCancelled(signal) {
  if (signal?.aborted) throw new InteractionError(categoryOf(null,signal));
}
