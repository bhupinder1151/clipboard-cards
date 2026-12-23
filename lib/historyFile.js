// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

// Reading and writing history files: history.json, and registry.txt of Clipboard Indicator (Plus).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { ClipboardEntry } from './clipboardEntry.js';

export const FILES_FOLDER = 'history-files';
export const VERSION = 2;

const OWN_FILE = /^history-files\/([0-9a-f]{64})\.[a-z]{3,4}$/;

/** The file was saved by a version of this extension that is newer than this one */
export class NewerVersionError extends Error {}

/** The contents of an entry are gone, or were never completely written */
export class MissingFileError extends Error {}

export function exists(path) {
    return GLib.file_test(path, GLib.FileTest.EXISTS);
}

/** @returns {Promise<GLib.Bytes>} */
function loadBytes(path) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).load_bytes_async(null, (file, result) => {
            try {
                resolve(file.load_bytes_finish(result)[0]);
            }
            catch (e) {
                reject(e);
            }
        });
    });
}

export async function loadText(path) {
    return new TextDecoder().decode((await loadBytes(path)).toArray());
}

/**
 * Write a file that is always either complete or as it was before, and that only the user can read
 * @param {string} path
 * @param {GLib.Bytes} bytes
 */
export async function writeFile(path, bytes) {
    const file = Gio.File.new_for_path(path);
    // GLib writes a temporary file and renames it, but only when it replaces an existing one
    if (exists(path)) GLib.chmod(path, 0o600);
    else file.create(Gio.FileCreateFlags.PRIVATE, null).close(null);

    await new Promise((resolve, reject) => {
        const flags = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
        file.replace_contents_bytes_async(bytes, null, false, flags, null, (_file, result) => {
            try {
                file.replace_contents_finish(result);
                resolve();
            }
            catch (e) {
                reject(e);
            }
        });
    });
}

/**
 * The list of a history file. Throws if the text is damaged.
 * @returns {{items: Array, imported: object|undefined, isOld: boolean}}
 */
export function parseHistory(text) {
    const history = JSON.parse(text);
    if (Array.isArray(history)) return { items: history, isOld: true };
    if (history?.version > VERSION) throw new NewerVersionError(`it has version ${history.version}`);
    if (history?.version !== VERSION || !Array.isArray(history.entries)) throw new Error('it is not a history');
    return { items: history.entries, imported: history.imported, isOld: false };
}

export function formatHistory(items, imported) {
    return JSON.stringify({ version: VERSION, imported, entries: items });
}

export function itemFromEntry(entry) {
    const { fileName } = entry;
    return {
        type: entry.mimetype(),
        ...fileName ? { file: `${FILES_FOLDER}/${fileName}` } : { text: entry.getStringValue() },
        pinned: entry.isFavorite(),
        copied: entry.timestamp
    };
}

/** The name in the files folder that an item refers to, if any */
export function getFileName(item) {
    return typeof item?.file === 'string' && OWN_FILE.test(item.file) ? GLib.path_get_basename(item.file) : null;
}

/** Rejects if the item cannot be read, with a MissingFileError if there is nothing left to read */
export async function entryFromItem(item, folder) {
    const { type, text, file, pinned, copied = null } = item;
    if (typeof type !== 'string') throw new Error('it has no type');
    if (typeof text === 'string' && ClipboardEntry.isTextType(type))
        return new ClipboardEntry(type, new TextEncoder().encode(text), !!pinned, copied);
    if (getFileName(item) === null) throw new Error('it has no contents');

    const path = `${folder}/${file}`;
    if (!exists(path)) throw new MissingFileError(`${path} is missing`);
    const entry = new ClipboardEntry(type, await loadBytes(path), !!pinned, copied);
    if (entry.checksum !== file.match(OWN_FILE)[1]) throw new Error(`${path} is damaged`);
    return entry;
}

/* From registry.txt. Its image paths are absolute, but the images are always next to it. */
async function entryFromOldItem(item, folder) {
    const { mimetype = 'text/plain;charset=utf-8', contents, favorite, timestamp = null } = item;
    if (typeof mimetype !== 'string' || typeof contents !== 'string') throw new Error('it has no contents');
    if (ClipboardEntry.isTextType(mimetype))
        return new ClipboardEntry(mimetype, new TextEncoder().encode(contents), !!favorite, timestamp);

    const path = `${folder}/${GLib.path_get_basename(contents)}`;
    if (!exists(path)) throw new MissingFileError(`${path} is missing`);
    const bytes = await loadBytes(path);
    if (bytes.get_size() === 0) throw new MissingFileError(`${path} is empty`);
    return new ClipboardEntry(mimetype, bytes, !!favorite, timestamp);
}

/**
 * Read the entries of any history file. The file and its folder are not changed.
 * @returns {Promise<{entries: ClipboardEntry[], total: number, unreadable: number}>}
 */
export async function readHistoryFile(path) {
    const { items, isOld } = parseHistory(await loadText(path));
    const folder = GLib.path_get_dirname(path);
    const entries = [];
    for (const item of items) {
        try {
            entries.push(await (isOld ? entryFromOldItem : entryFromItem)(item, folder));
        }
        catch (e) {
            console.warn(`Skipped an item of ${path}: ${e.message}`);
        }
    }
    return { entries, total: items.length, unreadable: items.length - entries.length };
}

/**
 * Add entries without doubling any. One that is there already stays pinned if either is.
 * @returns {{entries: ClipboardEntry[], duplicates: number}} - Oldest first, the added ones before the others
 */
export function mergeEntries(current, added) {
    const known = new Map(current.map(entry => [entry.getStringValue(), entry]));
    const older = [];
    for (const entry of added) {
        const same = known.get(entry.getStringValue());
        if (same) {
            same.favorite = same.isFavorite() || entry.isFavorite();
            continue;
        }
        known.set(entry.getStringValue(), entry);
        older.push(entry);
    }
    return { entries: [...older, ...current], duplicates: added.length - older.length };
}

/** Drop the oldest ones over the limit, but never pinned ones */
export function limitEntries(entries, limit) {
    let excess = entries.filter(entry => !entry.isFavorite()).length - limit;
    return entries.filter(entry => entry.isFavorite() || excess-- <= 0);
}
