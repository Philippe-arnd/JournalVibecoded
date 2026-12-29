// Generated from docs/openapi.json by `npm run docs:generate`: do not edit.
// The client of the Journal API: no dependency, works in a browser and in Node.
// Copy this file into your own project.

/** @typedef {{ signal?: AbortSignal, keepalive?: boolean }} RequestOptions */

/** A refused request. Branch on `code`; `message` says how to fix it. */
export class JournalApiError extends Error {
  constructor(status, error) {
    super(error?.message ?? `HTTP ${status}`)
    this.name = 'JournalApiError'
    this.status = status
    this.code = error?.code ?? 'unknown'
    /** The rest of the answer, e.g. `current` on a conflict. */
    this.details = error ?? {}
  }
}

/**
 * @param {object} [settings]
 * @param {string} [settings.baseUrl] The instance, e.g. https://journal.example.org. Default: this site.
 * @param {string} [settings.token] A personal access token. Default: the browser's session.
 * @param {string} [settings.client] Your app's name and version, shown in the activity log.
 * @param {typeof fetch} [settings.fetch]
 */
export function createJournalApi({ baseUrl = '', token, client, fetch: send } = {}) {
  async function call(method, path, { body, query, signal, keepalive } = {}) {
    const given = Object.entries(query ?? {}).filter(([, value]) => value !== undefined)
    const search = given.length > 0 ? `?${new URLSearchParams(given)}` : ''
    const headers = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    if (client) headers['X-Client'] = client
    const res = await (send ?? fetch)(`${baseUrl}/api/v1${path}${search}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: token ? 'omit' : 'include',
      signal,
      keepalive,
    })
    if (!res.ok) {
      const answer = await res.json().catch(() => null)
      throw new JournalApiError(res.status, answer?.error)
    }
    return res.json()
  }

  return {
    /**
     * Sections and limits. Any token.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ sections: Array<{ id: 'professional' | 'personal' | 'learning' | 'gratitude', title: string }>, limits: { appendLength: number, trashDays: number, activityDays: number, tokens: number } }>}
     */
    getMeta: (options) =>
      call('GET', `/meta`, { ...options }),
    /**
     * List or search entries, last day first. Any token.
     * @param {{ from?: string, to?: string, q?: string, limit?: number, cursor?: string, format?: 'html' | 'markdown' }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string }>, nextCursor: string | null }>}
     */
    listEntries: (query, options) =>
      call('GET', `/entries`, { query, ...options }),
    /**
     * Read a day. 404 when nothing is written that day. Any token.
     * @param {string} date
     * @param {{ format?: 'html' | 'markdown' }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string }>}
     */
    getEntry: (date, query, options) =>
      call('GET', `/entries/${encodeURIComponent(date)}`, { query, ...options }),
    /**
     * Write sections of a day. Creates the day if needed. To add a line, use append: it cannot erase anything. Needs a token with write access.
     * @param {string} date
     * @param {{ sections?: { professional?: string | null, personal?: string | null, learning?: string | null, gratitude?: string | null }, ifUpdatedAt?: string | null }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string }>}
     */
    saveEntry: (date, body, options) =>
      call('PATCH', `/entries/${encodeURIComponent(date)}`, { body, ...options }),
    /**
     * Move a day to the trash, recordings included. The person can bring it back in the app for 30 days. Needs a token with write access.
     * @param {string} date
     * @param {RequestOptions} [options]
     * @returns {Promise<{ deleted: true }>}
     */
    deleteEntry: (date, options) =>
      call('DELETE', `/entries/${encodeURIComponent(date)}`, { ...options }),
    /**
     * Add text at the end of a section. Creates the day if needed. Safe to retry with an idempotencyKey. Needs a token with write access.
     * @param {string} date
     * @param {{ section: 'professional' | 'personal' | 'learning' | 'gratitude', text: string, idempotencyKey?: string }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ appended: boolean, entry: { date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string } | null }>}
     */
    appendToEntry: (date, body, options) =>
      call('POST', `/entries/${encodeURIComponent(date)}/append`, { body, ...options }),
    /**
     * What changed since the last call. Without a cursor: the whole journal. Repeat while hasMore is true, then keep the cursor for next time. An entry may come twice. Any token.
     * @param {{ cursor?: string, format?: 'html' | 'markdown' }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ changed: Array<{ date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string }>, dates: Array<string> | null, hasMore: boolean, cursor: string }>}
     */
    syncEntries: (query, options) =>
      call('GET', `/sync`, { query, ...options }),
    /**
     * Days written in a row. Any token.
     * @param {{ today: string }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ days: number, atRisk: boolean }>}
     */
    getStreak: (query, options) =>
      call('GET', `/streak`, { query, ...options }),
    /**
     * The text of the whole journal as one file. The same journal.json as in the app's export, which can import it. Recordings are listed, not included. Any token.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ format: 'journal-export', version: 1, exportedAt: string, appVersion: string, days: Array<{ date: string, entry: { completed: boolean, createdAt: string | null, updatedAt: string | null, professionalRecap: string | null, personalRecap: string | null, learningReflections: string | null, gratitude: string | null, aiFeedback: string | null, aiCitedEntries: string | null }, recordings: Array<never> }>, milestones: Array<{ type: string, achievedAt: string | null }>, unreadable: Array<{ date: string, item: string }>, recordingsNotIncluded: Array<{ date: string, section: 'professionalRecap' | 'personalRecap' | 'learningReflections' | 'gratitude' }> }>}
     */
    exportText: (options) =>
      call('GET', `/export`, { ...options }),
    /**
     * Deleted days, last deleted first. For a signed-in person only: refused to tokens.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, date: string, deletedAt: string, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'> }> }>}
     */
    listTrash: (options) =>
      call('GET', `/trash`, { ...options }),
    /**
     * Bring a deleted day back. For a signed-in person only: refused to tokens.
     * @param {string} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ date: string, entry: { date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string } | null }>}
     */
    restoreEntry: (id, options) =>
      call('POST', `/trash/${encodeURIComponent(id)}/restore`, { ...options }),
    /**
     * What tokens and agents did, last first. Never a text. For a signed-in person only: refused to tokens.
     * @param {{ limit?: number, cursor?: string }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: number, at: string, channel: 'web' | 'token' | 'mcp', tokenId: string | null, tokenName: string | null, client: string | null, action: 'read' | 'create' | 'append' | 'update' | 'delete' | 'undo', dateFrom: string, dateTo: string, count: number, undoneAt: string | null, canUndo: boolean }>, nextCursor: string | null }>}
     */
    listActivity: (query, options) =>
      call('GET', `/activity`, { query, ...options }),
    /**
     * What a write changed: the texts before it, and now. For a signed-in person only: refused to tokens.
     * @param {number} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ activity: { id: number, at: string, channel: 'web' | 'token' | 'mcp', tokenId: string | null, tokenName: string | null, client: string | null, action: 'read' | 'create' | 'append' | 'update' | 'delete' | 'undo', dateFrom: string, dateTo: string, count: number, undoneAt: string | null, canUndo: boolean }, changedSince: boolean, changes: Array<{ section: 'professional' | 'personal' | 'learning' | 'gratitude', before: string | null, now: string | null }> }>}
     */
    getActivity: (id, options) =>
      call('GET', `/activity/${encodeURIComponent(id)}`, { ...options }),
    /**
     * Undo a write or a deletion. For a signed-in person only: refused to tokens.
     * @param {number} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ date: string, entry: { date: string, completed: boolean, sections: { professional: string | null, personal: string | null, learning: string | null, gratitude: string | null }, recordings: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, unreadable: Array<'professional' | 'personal' | 'learning' | 'gratitude'>, createdAt: string | null, updatedAt: string } | null }>}
     */
    undoActivity: (id, options) =>
      call('POST', `/activity/${encodeURIComponent(id)}/undo`, { ...options }),
    /**
     * Whether tokens and connected applications may be used. For a signed-in person only: refused to tokens.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ enabled: boolean }>}
     */
    getExternalAccess: (options) =>
      call('GET', `/external-access`, { ...options }),
    /**
     * Allow external access, or revoke every token and application. For a signed-in person only: refused to tokens.
     * @param {{ enabled: boolean }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ enabled: boolean }>}
     */
    setExternalAccess: (body, options) =>
      call('PUT', `/external-access`, { body, ...options }),
    /**
     * Your personal access tokens. For a signed-in person only: refused to tokens.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, name: string, start: string | null, access: 'read' | 'write', createdAt: string, expiresAt: string | null, lastUsedAt: string | null }> }>}
     */
    listTokens: (options) =>
      call('GET', `/tokens`, { ...options }),
    /**
     * Create a personal access token. For a signed-in person only: refused to tokens.
     * @param {{ name: string, access: 'read' | 'write', expiresInDays: number | null }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ id: string, name: string, start: string | null, access: 'read' | 'write', createdAt: string, expiresAt: string | null, lastUsedAt: string | null, token: string }>}
     */
    createToken: (body, options) =>
      call('POST', `/tokens`, { body, ...options }),
    /**
     * Revoke a token, at once. For a signed-in person only: refused to tokens.
     * @param {string} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ ok: true }>}
     */
    revokeToken: (id, options) =>
      call('DELETE', `/tokens/${encodeURIComponent(id)}`, { ...options }),
    /**
     * Applications you connected, such as claude.ai. For a signed-in person only: refused to tokens.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, name: string, host: string, access: 'read' | 'write', createdAt: string }> }>}
     */
    listConnections: (options) =>
      call('GET', `/connections`, { ...options }),
    /**
     * Disconnect an application, at once. For a signed-in person only: refused to tokens.
     * @param {string} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ ok: true }>}
     */
    revokeConnection: (id, options) =>
      call('DELETE', `/connections/${encodeURIComponent(id)}`, { ...options }),
  }
}
