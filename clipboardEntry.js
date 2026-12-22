// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GLib from 'gi://GLib';

const TEXT_FILE_SIZE = 16 * 1024; // Bytes. Longer texts get their own file, so that saving stays fast.

const FILE_EXTENSIONS = {
    'image/png': 'png',
    'image/gif': 'gif',
    'image/jpg': 'jpg',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/svg+xml': 'svg'
};

/** Something that was copied: a text or an image */
export class ClipboardEntry {
    #mimetype;
    #bytes;
    #favorite;
    #stringValue = null;
    #checksum = null;

    static isTextType(mimetype) {
        return mimetype.startsWith('text/') ||
            mimetype === 'STRING' ||
            mimetype === 'UTF8_STRING';
    }

    /**
     * @param {string} mimetype
     * @param {Uint8Array} bytes
     * @param {boolean} favorite - Whether it is pinned
     * @param {number|null} timestamp - When it was copied; unknown for entries saved by old versions
     */
    constructor(mimetype, bytes, favorite, timestamp = Date.now()) {
        this.timestamp = timestamp;
        this.#mimetype = mimetype;
        this.#bytes = bytes;
        this.#favorite = favorite;
    }

    /** SHA-256 of the contents. Kept, because it takes a while for large images. */
    get checksum() {
        this.#checksum ??= GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, this.asBytes());
        return this.#checksum;
    }

    /** The text, or something unique for an image. Kept, because duplicates are looked for on every copy. */
    getStringValue() {
        this.#stringValue ??= this.isImage() ?
            `[Image ${this.checksum}]` : new TextDecoder().decode(this.#bytes);
        return this.#stringValue;
    }

    /** The name of the file for its contents, or null if they go into the list itself */
    get fileName() {
        if (this.isText() && this.#bytes.length <= TEXT_FILE_SIZE) return null;
        return `${this.checksum}.${this.isText() ? 'txt' : FILE_EXTENSIONS[this.#mimetype] ?? 'bin'}`;
    }

    get size() {
        return this.#bytes.length;
    }

    mimetype() {
        return this.#mimetype;
    }

    isFavorite() {
        return this.#favorite;
    }

    set favorite(val) {
        this.#favorite = !!val;
    }

    isText() {
        return ClipboardEntry.isTextType(this.#mimetype);
    }

    isImage() {
        return this.#mimetype.startsWith('image/');
    }

    asBytes() {
        return GLib.Bytes.new(this.#bytes);
    }

    equals(otherEntry) {
        return this.getStringValue() === otherEntry.getStringValue();
    }
}
