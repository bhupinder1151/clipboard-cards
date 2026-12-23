// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import St from 'gi://St';

import { ClipboardEntry } from './clipboardEntry.js';
import { sliceBytes } from './compat.js';

const CLIPBOARD = St.ClipboardType.CLIPBOARD;
const PASSWORD_HINT = 'x-kde-passwordManagerHint';

// In order of preference
const TYPES = [
    'text/plain;charset=utf-8',
    'UTF8_STRING',
    'text/plain',
    'STRING',
    'image/gif',
    'image/png',
    'image/jpg',
    'image/jpeg',
    'image/webp',
    'image/svg+xml',
    'text/html',
];

/** Reads from and writes to the clipboard of the desktop. */
export class Clipboard {
    #clipboard = St.Clipboard.get_default();
    #preferences;

    /**
     * Whether it holds something that is not in the history, such as a password, or
     * what was copied in private mode. That must not be replaced or shown.
     */
    hasOther = false;

    /** @param {Preferences} preferences */
    constructor(preferences) {
        this.#preferences = preferences;
    }

    get isEmpty() {
        return this.#clipboard.get_mimetypes(CLIPBOARD).length === 0;
    }

    /** @param {ClipboardEntry} entry - From the history */
    write(entry) {
        this.hasOther = false;
        this.#clipboard.set_content(CLIPBOARD, entry.mimetype(), entry.asBytes());
    }

    /** Copy a text like any app does, so that it is recorded */
    copyText(text) {
        this.#clipboard.set_text(CLIPBOARD, text);
    }

    /** @param {GLib.Bytes} bytes - A PNG file. Copied like any app does, so that it is recorded. */
    copyImage(bytes) {
        this.#clipboard.set_content(CLIPBOARD, 'image/png', bytes);
    }

    clear() {
        this.#clipboard.set_text(CLIPBOARD, '');
    }

    /** @returns {Promise<ClipboardEntry|null>} null if there is nothing to record, or it is a password */
    async read() {
        if (await this.#isPassword()) return null;

        for (const type of TYPES) {
            const entry = await this.#readType(type);
            if (entry) return entry.isImage() && !this.#preferences.saveImages ? null : entry;
        }
        return null;
    }

    #readType(type) {
        return new Promise(resolve => {
            this.#clipboard.get_content(CLIPBOARD, type, (_clipboard, bytes) => {
                if (bytes === null || bytes.get_size() === 0) {
                    resolve(null);
                    return;
                }

                // HACK: workaround for GNOME 2nd+ copy mangling mimetypes https://gitlab.gnome.org/GNOME/gnome-shell/-/issues/8233
                // In theory GNOME or XWayland should auto-convert this back to UTF8_STRING for legacy apps when it's needed https://gitlab.gnome.org/GNOME/gtk/-/merge_requests/5300
                const savedType = type === 'UTF8_STRING' ? 'text/plain;charset=utf-8' : type;

                // These bytes are freed after this callback, so keep a reference of our own
                const ownBytes = sliceBytes(bytes, 0, bytes.get_size());
                const entry = new ClipboardEntry(savedType, ownBytes, false);
                if (!this.#preferences.trimText || !entry.isText()) {
                    resolve(entry);
                    return;
                }
                const trimmed = entry.getStringValue().trim();
                resolve(trimmed === '' ? null :
                    new ClipboardEntry(savedType, new TextEncoder().encode(trimmed), false));
            });
        });
    }

    /* Password managers mark what they copy */
    async #isPassword() {
        if (!this.#clipboard.get_mimetypes(CLIPBOARD).includes(PASSWORD_HINT)) return false;

        return new Promise(resolve => {
            this.#clipboard.get_content(CLIPBOARD, PASSWORD_HINT, (_clipboard, bytes) => {
                // The bytes are freed after this callback. Reading them later crashes the shell.
                resolve(!!bytes && new TextDecoder().decode(bytes.get_data()).trim() === 'secret');
            });
        });
    }
}
