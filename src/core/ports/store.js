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

/** @typedef {{turnIndex?: number|null, deferPrune?: boolean, stopOnFailure?: boolean}} WriteOptions */
/** @typedef {{maxBytes?: number, toolCallId?: string, cutId?: string, metadataOnly?: boolean}} ReadOptions */
/** @typedef {{evictedRecords: number, evictedBlobs: number, evictedV3Sessions: string[],
 *   freedBytes: number, overLimit: boolean}} GcResult */
/** @typedef {{hits?: object[], skipped?: number, scanTruncated?: boolean, scannedBytes?: number,
 *   error?: string}} FindResult */

/**
 * All methods complete synchronously. The engine associates each result with
 * the originating StoreOp id before sending it back to the reducer.
 * @typedef {object} StorePort
 * @property {(sessionId: string) => (() => void)|undefined} pin
 * @property {(sessionId: string) => boolean} hasSession
 * @property {(sessionId: string) => SessionPreferences|undefined} readPrefs
 * @property {(sessionId: string, prefs: SessionPreferences) => boolean} writePrefs
 * @property {(sessionId: string, records: ArchiveInput[], options?: WriteOptions) => ArchivePutResult[]} putMany
 * @property {(sessionId: string, targetId: string, checksum: string) => boolean} verifyFold
 * @property {(sessionId: string, targetId: string, options?: ReadOptions) => object|null} read
 * @property {(sessionId: string) => Iterable<object>} records
 * @property {(sessionId: string, ref: object, options?: ReadOptions) => object|undefined} readRecord
 * @property {(sessionId: string, args: {pattern: string, limit?: number}, options?: {maxScanBytes?: number}) => FindResult} find
 * @property {(sessionId: string, args: object, options?: {onRead?: (target:string,source?:string)=>void,
 *   maxScanBytes?: number}) => object} recall
 * @property {(sessionId: string, targets: string[]) => void} syncRefs
 * @property {(opts: {currentSessionId: string|null, turnIndex?: number|null}) => GcResult} collect
 * @property {(sessionId: string, opts?: WriteOptions) => void} prune
 * @property {(maxBytes?: number) => {invalid: number, orphanBlobs: number, orphanRecords: number}} selfCheck
 */
