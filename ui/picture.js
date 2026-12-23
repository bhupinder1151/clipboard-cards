// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';

import { setImageBytes } from '../lib/compat.js';

/**
 * Show an image, shrunk if it is larger. Small images keep their size.
 * @param {GdkPixbuf.Pixbuf} pixbuf
 * @param {number} maxWidth
 * @param {number} maxHeight
 * @param {boolean} cut - Use the full width, and cut off what is too tall
 */
export function createPicture(pixbuf, maxWidth, maxHeight, cut = false) {
    const { scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
    maxWidth *= scaleFactor;
    maxHeight *= scaleFactor;

    const scale = Math.min(1, maxWidth / pixbuf.width, cut ? 1 : maxHeight / pixbuf.height);
    const width = Math.max(1, Math.round(pixbuf.width * scale));
    const fullHeight = Math.max(1, Math.round(pixbuf.height * scale));
    const height = Math.min(fullHeight, maxHeight);

    const shown = pixbuf
        .scale_simple(width, fullHeight, GdkPixbuf.InterpType.BILINEAR)
        .new_subpixbuf(0, Math.floor((fullHeight - height) / 2), width, height)
        .copy();

    const content = St.ImageContent.new_with_preferred_size(width, height);
    setImageBytes(content, shown.read_pixel_bytes(),
        shown.has_alpha ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
        width, height, shown.rowstride);

    return new St.Widget({ content, width, height, x_align: Clutter.ActorAlign.START });
}
