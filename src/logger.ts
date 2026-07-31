import { LOG_PREFIX } from './constants.js';

let debugEnabled = false;

export function setDebugLogging(on: boolean): void {
    debugEnabled = on;
}

export const log = (...args: unknown[]): void => console.log(LOG_PREFIX, ...args);
export const warn = (...args: unknown[]): void => console.warn(LOG_PREFIX, ...args);
export const error = (...args: unknown[]): void => console.error(LOG_PREFIX, ...args);

/** Gated by debugMode — journaling is NOT (the journal is always on, §13.7). */
export const debug = (...args: unknown[]): void => {
    if (debugEnabled) console.debug(LOG_PREFIX, ...args);
};
