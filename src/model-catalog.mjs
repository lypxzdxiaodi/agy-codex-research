// Read-only picker data from the configured Codex App Server; no invented models.
const fail = () => { throw Error('Codex model catalog unavailable.'); };
const token = v => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\s\p{C}]/u.test(v);
const label = v => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\p{C}]/u.test(v);
const checkAbort = signal => { if (signal?.aborted) fail(); };
export async function readModelCatalog(call, signal) {
  const models = [], seen = new Set(), cursors = new Set();
  let cursor;
  for (let page = 0; page < 4; page++) {
    checkAbort(signal);
    const result = await call('model/list', { includeHidden: false, limit: 50, ...(cursor === undefined ? {} : { cursor }) });
    checkAbort(signal);
    if (!result || !Array.isArray(result.data) || result.data.length > 50 ||
        !(result.nextCursor === null || (typeof result.nextCursor === 'string' && result.nextCursor.length > 0 && result.nextCursor.length <= 4096))) fail();
    for (const m of result.data) {
      if (!m || typeof m !== 'object' || (m.hidden !== undefined && typeof m.hidden !== 'boolean')) fail();
      if (m.hidden === true) continue;
      // Use the explicit wire model field, not the display name or catalog ID.
      if (!token(m.id) || !token(m.model) || !label(m.displayName) || seen.has(m.model) ||
          !Array.isArray(m.supportedReasoningEfforts) || m.supportedReasoningEfforts.length > 32) fail();
      const efforts = m.supportedReasoningEfforts.map(e => e?.reasoningEffort);
      if (efforts.some(e => !token(e)) || new Set(efforts).size !== efforts.length) fail();
      const defaultEffort = m.defaultReasoningEffort ?? null;
      if (defaultEffort !== null && !efforts.includes(defaultEffort)) fail();
      seen.add(m.model);
      models.push({ model: m.model, name: m.displayName, efforts, defaultEffort });
    }
    if (result.nextCursor === null) return models;
    if (cursors.has(result.nextCursor)) fail();
    cursor = result.nextCursor;
    cursors.add(cursor);
  }
  // Never present a truncated catalog as complete.
  return fail();
}
// Separate short-lived connection; no thread/turn RPC or approval.
export function modelCatalogReader(makeApp) {
  return async signal => {
    checkAbort(signal);
    const app = makeApp();
    let closing;
    const close=()=>closing??=Promise.resolve().then(()=>app.close());
    const abort=()=>{void close().catch(()=>{})};
    signal?.addEventListener('abort',abort,{once:true});
    try { checkAbort(signal); return await readModelCatalog((method, params) => app.call(method, params), signal); }
    finally { signal?.removeEventListener('abort',abort); await close(); }
  };
}

/** A persisted profile is an exact wire model/effort pair, never a display label
 * or a suggested default. Missing legacy profiles remain explicitly unset. */
export function exactModelPreference(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !Object.hasOwn(value, 'model') ||
      !Object.hasOwn(value, 'effort') || !token(value.model) || !token(value.effort)) fail();
  return { model: value.model, effort: value.effort };
}

// Require a fresh picker-visible exact match. Never select a default,
// substitute a different model, or coerce an unsupported effort.
export function requireModelPreference(value, catalog) {
  const preference = exactModelPreference(value);
  if (!Array.isArray(catalog)) fail();
  const matches = catalog.filter(m => m?.model === preference.model);
  if (matches.length !== 1 || !Array.isArray(matches[0].efforts) ||
      !matches[0].efforts.includes(preference.effort)) fail();
  return preference;
}
