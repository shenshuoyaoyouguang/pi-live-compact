// Record reads, cumulative search and individual archive writes have separate limits.
export const LIMITS = Object.freeze({
  RECALL_MAX_BYTES: 8 * 1024 * 1024,
  RECALL_SCAN_MAX_BYTES: 64 * 1024 * 1024,
  ARCHIVE_MAX_BYTES: 64 * 1024 * 1024,
});

// Fixed reasons emitted by the planner, guards and store. Host-provided outcomes
// and error messages stay on the event that supplied them.
export const reasonCode = Object.freeze(/** @type {const} */ ({
  PROPOSED_COMPACTION: "proposed_compaction",
  EMPTY_PROJECTION: "empty_projection",
  USAGE_UNKNOWN: "usage_unknown",
  BELOW_START: "below_start",
  COMPACTED_NO_USER: "compacted_no_user",
  AFTER_COMPACT: "after_compact",
  CACHE_REWRITE: "cache_rewrite",
  EVALUATED: "evaluated",
  STOP_LENGTH: "stop_length",
  THRESHOLD: "threshold",
  FORCED: "forced",
  PROTECTED_REPLAY: "protected-replay",
  RESPONSES: "responses",
  APPEND_ONLY_PRESSURE: "append-only-pressure",
  MISSING_BOUNDARY_FIELDS: "missing_boundary_fields",
  TOOL_RESULT_NOT_PROJECTED: "tool_result_not_projected",
  AMBIGUOUS_FORK: "ambiguous_fork",
  PEER_ABSENT: "peer_absent",
  PENRO_LOOP: "penro-loop",
  EXPLICIT: "explicit",
  PROXY_ROUTE: "proxy_route",
  NATIVE_EXTENSION: "native_extension",
  SESSION_NOT_PINNED: "session_not_pinned",
  SESSION_NOT_PERSISTED: "session_not_persisted",
  MISSING_SESSION: "missing_session",
  MISSING_TARGET: "missing_target",
  ARCHIVE_LIMIT: "archive_limit",
  INVALID_RECORD: "invalid_record",
  BYTES_MISMATCH: "bytes_mismatch",
  SHA256_MISMATCH: "sha256_mismatch",
  LINES_MISMATCH: "lines_mismatch",
  CHANGED_BODY: "changed_body",
  STORAGE_ERROR: "storage_error",
  UNKNOWN: "unknown",
}));

/** @typedef {(typeof reasonCode)[keyof typeof reasonCode]} ReasonCode */

// Host data is projected to plain values. A capability records the presence of
// a host feature, not a reference to the host's implementation.
/** @typedef {'yes'|'no'|'unknown'} Observed */
/** @typedef {{ hostVersion:string|null, projection:boolean, usage:boolean,
 *   turnEntries:Observed, contextMessages:Observed, beforeCompactCancel:Observed,
 *   toolResultReplace:Observed, persistProbe:boolean, contractWarnings:string[] }} Capabilities */
/** @typedef {{ preset?:string, statusbar?:boolean, panel?:boolean, enabled?:boolean, frozen?:boolean }} Preferences */
/** @typedef {{ model?:ModelInfo|null, hostSettings?:object, usage?:Usage|null }} DerivedInputs */
/** @typedef {{ type:string, text?:string, thinking?:string, data?:string, mimeType?:string,
 *   id?:string, name?:string, arguments?:object, [key:string]:unknown }} Block */
/** @typedef {{ role:string, content?:string|Block[], toolName?:string, toolCallId?:string,
 *   isError?:boolean, api?:string, stopReason?:string, timestamp?:number,
 *   usage?:Record<string,number>, [key:string]:unknown }} Message */
// An entry may project to multiple messages. Each item keeps the source ID
// and its own position in the flattened message list.
/** @typedef {{ type?:string, targetId?:string, sourceEntry?:{id?:string,type?:string},
 *   sourceId?:string, messages?:Message[], message?:Message }} Entry */
/** @typedef {{ index:number, sourceId:string|undefined, message:Message }} Item */
/** @typedef {{ id?:string, provider?:string, api?:string, baseUrl?:string, contextWindow?:number,
 *   cost?:{input?:number, output?:number, cacheRead?:number, cacheWrite?:number} }} ModelInfo */
// Usage is the host's context reading. Route identity includes the effective
// window and reserve, which can change without a model change.
/** @typedef {{ tokens:number|null, contextWindow:number, percent?:number|null }} Usage */
/** @typedef {{ provider?:string, api?:string, id?:string, window:number, reserve:number }} RouteInfo */
// A fold spans both endpoints. Omitting end_id selects one group, null deletes it.
/** @typedef {{ start_id:string, end_id?:string, text:string|null, correction?:boolean, override?:boolean }} Change */

// Candidate IDs drive the notice. Only authorized IDs can be committed.
/** @typedef {{ shouldNotify:boolean, mode:'none'|'urgent'|'fold'|'cliff'|'done'|'active',
 *   urgent:boolean, urgentHeadroom?:number, piggybackFold:boolean, emergencyTailRelaxed:boolean,
 *   tauSteps:number, brakingMargin:number, protectedCount:number, protectedTokens:number,
 *   activeOlderTokens:number, inventory:object, removableTokens:number, candidateIds:string[],
 *   authorizedIds:string[], authorizedWorkIds:string[], authorizedSummaryIds:string[],
 *   foldOnlyAuthorized:boolean, allowedUpToId?:string, protectedTailStartId?:string, notice:string }} Decision */
// A trace records only the effect identities and statuses. The engine measures elapsedMs.
/** @typedef {{ event:string, turnIndex:number|null, step:number, engine:'core'|'legacy',
 *   reasonCode:string, level:string, errorClass:string|null, decision:Decision|null,
 *   throw?:string, receipt?:{queued:string[],boundary:'turn_end'},
 *   effects:Array<{kind:string,status:string,id:string}>, elapsedMs:number }} DecisionTrace */

/** @typedef {{ type:'session_start', sessionId:string, persisted:boolean, forked:boolean,
 *   isolated:boolean, unsafeFork:boolean, model:ModelInfo|null, hostSettings:object,
 *   prefs:Preferences, hasShadowSession:boolean, owner?:string|null,
 *   capabilities:Capabilities }} SessionStartEvent */
/** @typedef {{ type:'session_shutdown' }} SessionShutdownEvent */
/** @typedef {{ type:'owner_changed', owner:string|null }} OwnerChangedEvent */
/** @typedef {{ type:'model_changed', model:ModelInfo|null, hostSettings:object,
 *   usage:Usage|null }} ModelChangedEvent */
/** @typedef {{ type:'command', cmd:string, value:string|undefined, persisted:boolean, presetInputs?:DerivedInputs }} CommandEvent */
/** @typedef {{ type:'user_turn_start' }} UserTurnStartEvent */
/** @typedef {{ type:'tool_result', toolName:string, toolCallId:string, content:Block[],
 *   details:any, isError:boolean, input:any, structuredContent:any,
 *   parentToolCallId:string|undefined, cwd:string, touchesVault:boolean,
 *   projectionMessages:Message[]|null }} ToolResultEvent */
/** @typedef {{ type:'context_build', items:Item[], messages:Message[], model:ModelInfo|null,
 *   hostSettings:object, usage:Usage|null, routeInfo:RouteInfo }} ContextBuildEvent */
/** @typedef {{ type:'tool_call_fold', callId:string, changes:Change[], items:Item[] }} ToolCallFoldEvent */
/** @typedef {{ type:'tool_call_failed', callId:string, reason:string,
 *   anchor:string|undefined }} ToolCallFailedEvent */
/** @typedef {{ type:'boundary', kind:'turn'|'settle', turnIndex:number|null, entries:Entry[],
 *   messageEntryId:string, toolResultEntryIds:string[], toolResults:Message[],
 *   message:Message, outcome:string|null, contextEntries:Entry[],
 *   usage:Usage|null, model:ModelInfo|null, hostSettings:object,
 *   routeInfo:RouteInfo, contextWindow:number|null, l2Usage?:Usage|null }} BoundaryEvent */
/** @typedef {{ type:'agent_settled', entries:Entry[]|null }} AgentSettledEvent */
/** @typedef {{ type:'before_compact', reason:string, branchEntries:Entry[],
 *   preparation:any, settings:any, compactionSettings?:object, model:ModelInfo|null, usage:Usage|null,
 *   hostSettings:object, items:Item[], messages:Message[],
 *   guardReason:string|undefined }} BeforeCompactEvent */
/** @typedef {{ type:'compact', reason:string, willRetry:boolean, entries:Entry[],
 *   contextEntries:Entry[], items:Item[], model:ModelInfo|null }} CompactEvent */
/** @typedef {{ type:'compact_failed', reason:string, aborted:boolean, willRetry:boolean,
 *   errorMessage:string }} CompactFailedEvent */
/** @typedef {{ type:'recall_used', target:string, source:string|undefined }} RecallUsedEvent */
/** @typedef {{ type:'store_put_result', requestId:string,
 *   results:Array<{targetId:string, status:'stored'|'exists'|'mismatch'|'full'|'unavailable', path?:string, reason?:string}> }} StorePutResultEvent */
/** @typedef {{ type:'store_verify_result', requestId:string, ok:boolean, reason?:string }} StoreVerifyResultEvent */
/** @typedef {{ type:'store_op_result', requestId:string, ok:boolean, reason?:string }} StoreOpResultEvent */

/** @typedef {DerivedInputs & (SessionStartEvent | SessionShutdownEvent | OwnerChangedEvent | ModelChangedEvent
 *   | CommandEvent | UserTurnStartEvent | ToolResultEvent | ContextBuildEvent
 *   | ToolCallFoldEvent | ToolCallFailedEvent | BoundaryEvent | AgentSettledEvent
 *   | BeforeCompactEvent | CompactEvent | CompactFailedEvent | RecallUsedEvent
 *   | StorePutResultEvent | StoreVerifyResultEvent | StoreOpResultEvent)} HostEvent */

/** @typedef {object} ReducerContext
 * @property {Readonly<object>} config
 * @property {boolean} pinned
 * @property {DerivedInputs} [derived]
 * @property {{ shadowPath:string, vaultDir:string, archivePathFor:(targetId:string)=>string,
 *   tmpDir:string, basename:(path:string)=>string, isAbsolute:(path:string)=>boolean,
 *   resolve:(path:string)=>string, relative:(from:string,to:string)=>string, sep:string,
 *   posix:{normalize:(path:string)=>string, basename:(path:string)=>string} }} paths
 * @property {(text:string)=>number} byteLength
 * @property {Readonly<object>} budget
 * @property {Ids} ids
 * @property {HashFn} hash
 * @property {Clock} clock
 */

/** @typedef {{ id:string, kind:'context_edit'|'append_message'|'replace_tool_result'|'cancel_compaction',
 *   idempotencyKey:string, payload:object, expect:object|null }} HostEffect */
/** @typedef {{ id:string, kind:'archive_put_many'|'archive_verify'|'prefs_write'|'refs_sync'|'prune'|'self_check',
 *   payload:object }} StoreOp */
/** @typedef {{ id:string, kind:'ui_refresh'|'notify'|'log'|'trace', payload:object }} Signal */

/**
 * @param {ReducerContext} ctx
 * @param {HostEffect['kind']} kind
 * @param {object} payload
 * @param {{idempotencyKey?:string, expect?:object|null}} [options]
 * @returns {HostEffect}
 */
export function hostEffect(ctx, kind, payload, { idempotencyKey, expect = null } = {}) {
  const id = ctx.ids.next(kind);
  return { id, kind, idempotencyKey: idempotencyKey ?? id, payload, expect };
}

/**
 * @param {ReducerContext} ctx
 * @param {StoreOp['kind']} kind
 * @param {object} payload
 * @returns {StoreOp}
 */
export function storeOp(ctx, kind, payload) {
  return { id: ctx.ids.next(kind), kind, payload };
}

/**
 * @param {ReducerContext} ctx
 * @param {Signal['kind']} kind
 * @param {object} payload
 * @returns {Signal}
 */
export function signal(ctx, kind, payload) {
  return { id: ctx.ids.next(kind), kind, payload };
}
