/**
 * Where pads are stored. A deployment detail, not a user setting: nobody
 * should have to know what a server is to use their task list on two devices.
 *
 * The Worker that serves the app also answers /pad/<id>, so a production build
 * talks to its own origin and needs no address at all. Development, and anyone
 * hosting the app apart from the Worker, set VITE_SYNC_ENDPOINT.
 */
export const SYNC_ENDPOINT = import.meta.env.VITE_SYNC_ENDPOINT ?? "";
