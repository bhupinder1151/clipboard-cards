// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';

import { sliceBytes } from './compat.js';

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
 * @param {GLib.Bytes} bytes
 */
export function countPngPixels(bytes) {
    // Only these parts, because large data does not belong in the memory of JavaScript
    const read = (offset, length) => sliceBytes(bytes, offset, length).toArray();
    const size = bytes.get_size();
    if (size < 24 + PNG_END.length) return 0;
    const start = read(0, 24);
    const end = read(size - PNG_END.length, PNG_END.length);
    if (PNG_START.some((byte, i) => start[i] !== byte) || PNG_END.some((byte, i) => end[i] !== byte)) return 0;

    const header = new DataView(start.buffer, start.byteOffset, start.byteLength);
    return header.getUint32(16) * header.getUint32(20);
}
