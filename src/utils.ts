import * as cheerio from "cheerio";
import ChatExchangeError from "./Exceptions/ChatExchangeError";

/**
 * @module Utils
 */

/**
 * Helper function to resolve promise after ms.
 *
 * @param ms Number of milliseconds to delay
 * @returns A promise that resolves after ms milliseconds
 */
export const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

export interface LazyOptions {
    /**
     * When true, returns `undefined` instead of throwing if the field remains
     * `undefined` after running the updater.
     */
    allowUndefined?: boolean;
}

/**
 * Helper function to provide promises from getters.
 * Used to lazily initialize values when the getter returns undefined.
 *
 * @param getter A function to return the cached value
 * @param updater A function that populates the value, to be retrieved from the getter
 * @param options Optional configuration (e.g. allowUndefined)
 * @returns A promise that returns the value retrieved from the getter
 */
export async function lazy<T>(
    getter: () => T | undefined,
    updater: () => Promise<void>,
    options: { allowUndefined: true }
): Promise<T | undefined>;
export async function lazy<T>(
    getter: () => T | undefined,
    updater: () => Promise<void>,
    options?: { allowUndefined?: false }
): Promise<T>;
export async function lazy<T>(
    getter: () => T | undefined,
    updater: () => Promise<void>,
    options: LazyOptions = {}
): Promise<T | undefined> {
    let result = getter();
    if (typeof result !== "undefined") {
        return result;
    }

    await updater();

    result = getter();

    if (typeof result === "undefined" && !options.allowUndefined) {
        throw new ChatExchangeError("Unable to find field.");
    }

    return result;
}

/**
 * Helper function to convert a flat alternating array into key/value pairs.
 * e.g. `['foo', 'bar', 'meow', 'rawr']` => `{ foo: 'bar', meow: 'rawr' }`
 *
 * Uses a null-prototype object to avoid prototype pollution or key collisions.
 *
 * @param array The array to convert
 * @returns A key/value map created from adjacent pairs
 */
export const arrayToKvp = <T extends { toString(): string }>(
    array: T[]
): Record<string, T> => {
    const kvp: Record<string, T> = Object.create(null);

    for (let idx = 1; idx < array.length; idx += 2) {
        const key = array[idx - 1];
        kvp[key.toString()] = array[idx];
    }

    return kvp;
};

const specialValues = new Map<string, number>([
    ["n/a", -1],
    ["just now", 0],
]);

const suffixes = new Map<string, number>([
    ["s", 1],
    ["m", 60],
    ["h", 3600],
    ["d", 86400],
    ["y", 31536000],
]);

/**
 * Helper function to parse relative time strings (mainly on profile pages) into seconds.
 * For example: `2m ago` => `120`.
 *
 * @param value The string of text to parse, e.g. `5s ago`
 * @throws {ChatExchangeError} If the string does not match a recognized format/suffix.
 * @returns The number of seconds (or `-1` for `n/a`, `0` for `just now`)
 */
export const parseAgoString = <T extends { toString(): string }>(
    value: T
): number => {
    const text = value.toString().trim().toLowerCase();

    const special = specialValues.get(text);
    if (special !== undefined) {
        return special;
    }

    const [str = ""] = text.split(/\s+/);
    const match = /^(\d+)([a-z])$/.exec(str);
    if (!match) {
        throw new ChatExchangeError(`Unrecognized time string: ${text}`);
    }

    const [, amountStr, unit] = match;
    const multiplier = suffixes.get(unit);
    if (multiplier === undefined) {
        throw new ChatExchangeError(`Suffix Character Unrecognized: ${unit}`);
    }

    return parseInt(amountStr, 10) * multiplier;
};

/**
 * Extracts a retry delay in milliseconds from a Stack Exchange HTTP 409 throttle response.
 * Example: `"You can perform this action again in 3 seconds."` => `3000`.
 *
 * @param body The HTTP response body text
 * @returns Delay in milliseconds, or `undefined` if the body is not a throttle message
 */
export const parseThrottleDelay = (body: string): number | undefined => {
    const match = /perform this action again in\s+(\d+)\s+second/i.exec(body);
    if (!match) {
        return undefined;
    }

    const seconds = parseInt(match[1], 10);
    if (Number.isNaN(seconds) || seconds < 0) {
        return undefined;
    }

    return seconds * 1_000;
};

/**
 * Decodes HTML message content into trimmed plain text.
 *
 * @param html Raw HTML message string
 * @returns Decoded, trimmed plain text
 */
export const decodeHtmlToText = (html: string): string => {
    const $ = cheerio.load(`<div id="ce-root">${html}</div>`);
    return $("#ce-root").text().trim();
};
