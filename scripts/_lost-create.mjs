/**
 * The page a create made when its answer never came back. Sending the create
 * again would make a second page, so the retry looks for the first one: same
 * name, made since the create was tried, and linked to nothing here. Pure;
 * `tools/test-lost-create.mjs`.
 */

/** How far Chronicle's clock may run behind this one, plus a request's timeout. */
const SLACK_MS = 2 * 60 * 1000;

/**
 * @param {Array<{id?: string, name?: string, created_at?: string}>} pages
 * @param {{names: string[], since: string, linked: (id: string) => boolean}} opts -
 *   `names`: the document's name now and when it was tried; `since`: when the
 *   try failed.
 * @returns {object|null}
 */
export function pageFromLostCreate(pages, { names, since, linked }) {
  const after = Date.parse(since || '') - SLACK_MS;
  if (!Number.isFinite(after)) return null;
  return (pages || []).find((p) => p?.id && names.includes(p.name)
    && Date.parse(p.created_at || '') >= after && !linked(p.id)) ?? null;
}
