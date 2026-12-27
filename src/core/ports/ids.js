/**
 * The app supplies a snapshot-scoped sequence for effects and a UUID source
 * for fold targets. Replay can supply a deterministic sequence for both.
 * @typedef {object} IdGen
 * @property {(prefix: string) => string} next
 * @property {() => string} uuid
 */

/** @typedef {IdGen} Ids */
/** @typedef {(text: string) => string} HashFn SHA-256 of the supplied text. */
