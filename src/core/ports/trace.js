/**
 * @template DecisionTrace
 * @typedef {object} TracePort
 * @property {(event: {event: string, [key: string]: unknown}) => void} logEvent
 * @property {(record: DecisionTrace) => void} trace
 */
