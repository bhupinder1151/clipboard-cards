// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

/** @param {GLib.Bytes} bytes - The file of an image */
export function loadPixbuf(bytes) {
    return new Promise((resolve, reject) => {
        const stream = Gio.MemoryInputStream.new_from_bytes(bytes);
        GdkPixbuf.Pixbuf.new_from_stream_async(stream, null, (_source, result) => {
            try {
                resolve(GdkPixbuf.Pixbuf.new_from_stream_finish(result));
            }
            catch (e) {
                reject(e);
            }
        });
    });
}

/**
 * The number of pixels that a PNG file says it has, or 0 if it is not a complete one. A small file
 * can hold a picture that takes gigabytes of memory, so ask before loading it.
 * @param {Uint8Array} data
 */
export function countPngPixels(data) {
    const isComplete = data.length > 24 && PNG_START.every((byte, i) => data[i] === byte) &&
        PNG_END.every((byte, i) => data[data.length - PNG_END.length + i] === byte);
    if (!isComplete) return 0;
    const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return header.getUint32(16) * header.getUint32(20);
}
