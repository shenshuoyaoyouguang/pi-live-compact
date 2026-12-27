/**
 * The adapter registers the callbacks and converts their arguments to plain
 * HostEvent data. Only the ordered HostEffect list goes back to the host.
 * @template HostEvent, HostEffect
 * @typedef {object} HostPort
 * @property {(dispatch: (event: HostEvent) => HostEffect[]) => void} register
 */
