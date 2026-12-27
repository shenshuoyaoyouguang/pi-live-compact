/**
 * @typedef {{targetId: string, text: string, archiveKind?: string,
 *   toolCallId?: string, toolName?: string, fullOutputPath?: string}} ArchiveInput
 */

/**
 * @typedef {{targetId: string, status: 'stored'|'exists'|'mismatch'|'full'|'unavailable',
 *   path?: string, reason?: string}} ArchivePutResult
 */

/**
 * @typedef {{preset: string, frozen: boolean, enabled?: boolean,
 *   panel?: boolean, statusbar?: boolean}} SessionPreferences
 */

/**
 * All methods complete synchronously. The engine associates each result with
 * the originating StoreOp id before sending it back to the reducer.
 * @typedef {object} StorePort
 * @property {(sessionId: string) => (() => void)|undefined} pin
 * @property {(sessionId: string) => boolean} hasSession
 * @property {(sessionId: string) => SessionPreferences|undefined} loadPreferences
 * @property {(sessionId: string, prefs: SessionPreferences) => boolean} savePreferences
 * @property {(sessionId: string, records: ArchiveInput[], turnIndex?: number) => ArchivePutResult[]} putMany
 * @property {(sessionId: string, targetId: string, checksum: string) => boolean} verify
 * @property {(sessionId: string, targetId: string, options?: {maxBytes?: number,
 *   metadataOnly?: boolean}) => object|undefined} read
 * @property {(sessionId: string) => Iterable<object>} records
 * @property {(sessionId: string, args: {pattern: string, limit?: number}) => object} find
 * @property {(sessionId: string, targets: string[]) => void} syncRefs
 * @property {(sessionId: string, turnIndex?: number) => void} prune
 * @property {() => {ok: boolean, reason?: string}} selfCheck
 */
