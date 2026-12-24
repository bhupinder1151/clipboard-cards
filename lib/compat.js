// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

// Everything that differs between the supported versions of GNOME Shell.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

/** Constructor properties for a vertical St.BoxLayout. `orientation` is new in 48, `vertical` is gone in 51. */
export const VERTICAL = GObject.Object.find_property.call(St.BoxLayout, 'orientation')
    ? { orientation: Clutter.Orientation.VERTICAL }
    : { vertical: true };

/** Clutter.get_default_backend() is gone in 51 */
export function getBackend() {
    return Clutter.get_default_backend?.() ?? global.stage.context.get_backend();
}

/** A part of some GLib.Bytes, without copying it. A method until 49, and a static function in later versions. */
export function sliceBytes(bytes, offset, length) {
    return bytes.new_from_bytes?.(offset, length) ?? GLib.Bytes.new_from_bytes(bytes, offset, length);
}

/** Fill an St.ImageContent. Since 48 it needs the Cogl context first. */
export function setImageBytes(content, ...args) {
    if (St.ImageContent.prototype.set_bytes.length > args.length)
        args.unshift(getBackend().get_cogl_context());
    content.set_bytes(...args);
}

/** Move the focus to a Clutter.Text and type a key there. From 51 on, passing it the event does nothing. */
export function typeInto(text, event) {
    text.grab_key_focus();
    if (!text.set_input_interceptor) {
        text.event(event, false);
        return;
    }
    const key = event.get_key_symbol();
    const character = Clutter.keysym_to_unicode(key);
    const hadSelection = text.delete_selection();
    if (key === Clutter.KEY_BackSpace) {
        const cursor = text.cursor_position < 0 ? [...text.text].length : text.cursor_position;
        if (hadSelection || cursor === 0) return;
        text.delete_text(cursor - 1, cursor);
        text.set_cursor_position(cursor - 1);
    } else if (character) {
        text.insert_unichar(String.fromCodePoint(character));
    }
}
