/** Why a registry call gave no answer. `status` is the HTTP code, or 0 when the server was unreachable. */
export class RegistryError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'RegistryError';
    this.status = status;
  }
}

/** What to call a failure in one or two words. Only a read-only server answers with 403. */
export const failureName = ({ status }) => (!status ? 'NO SERVER' : status === 403 ? 'READ-ONLY' : `HTTP ${status}`);

export async function fetchWithTimeout(url, options = {}, timeoutMs = 800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns `call(path, body?)`: GET without a body, POST with one. Resolves with the server's answer,
 * or throws a RegistryError. It never returns a substitute answer.
 */
export function createRegistry(baseUrl, timeoutMs = 10000) {
  return async function call(path, body) {
    let res;
    try {
      res = await fetchWithTimeout(`${baseUrl}${path}`, body === undefined ? {} : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, timeoutMs);
    } catch {
      throw new RegistryError('The registry server is not reachable, so nothing was computed.', 0);
    }
    if (res.ok) return res.json();
    let detail = null;
    try {
      detail = (await res.json()).detail;
    } catch { /* the server sent no JSON; the status code is enough */ }
    if (Array.isArray(detail)) detail = detail.map(d => `${(d.loc || []).slice(1).join('.')}: ${d.msg}`).join('; ');
    throw new RegistryError(detail || `The server refused the request (HTTP ${res.status}).`, res.status);
  };
}
