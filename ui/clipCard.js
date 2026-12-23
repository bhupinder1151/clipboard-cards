// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { setImageBytes, VERTICAL } from '../lib/compat.js';
import { ContentType, detectContentType } from '../lib/contentType.js';

const PREVIEW_LENGTH = 300;
const THUMBNAIL_WIDTH = 340;
const THUMBNAIL_HEIGHT = 110;

const TYPES = {
    [ContentType.TEXT]: { icon: 'text-x-generic-symbolic', name: () => _('Text') },
    [ContentType.LINK]: { icon: 'web-browser-symbolic', name: () => _('Link') },
    [ContentType.IMAGE]: { icon: 'image-x-generic-symbolic', name: () => _('Image') },
    [ContentType.CODE]: { icon: 'utilities-terminal-symbolic', name: () => _('Code') },
    [ContentType.COLOR]: { icon: null, name: () => _('Color') },
};

function formatAge(timestamp) {
    const minutes = Math.floor((Date.now() - timestamp) / 60000);
    if (minutes < 1) return _('just now');
    if (minutes < 60) return _('%d min').replace('%d', minutes);
    if (minutes < 24 * 60) return _('%d h').replace('%d', Math.floor(minutes / 60));
    return _('%d d').replace('%d', Math.floor(minutes / (24 * 60)));
}

function loadPixbuf(bytes) {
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

/* Shrink to the card's width and cut what is too tall. Small images keep their size. */
function createThumbnail(pixbuf) {
    const { scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
    const maxWidth = THUMBNAIL_WIDTH * scaleFactor;
    const maxHeight = THUMBNAIL_HEIGHT * scaleFactor;

    const scale = Math.min(1, maxWidth / pixbuf.width);
    const width = Math.max(1, Math.round(pixbuf.width * scale));
    const fullHeight = Math.max(1, Math.round(pixbuf.height * scale));
    const height = Math.min(fullHeight, maxHeight);

    const thumbnail = pixbuf
        .scale_simple(width, fullHeight, GdkPixbuf.InterpType.BILINEAR)
        .new_subpixbuf(0, Math.floor((fullHeight - height) / 2), width, height)
        .copy();

    const content = St.ImageContent.new_with_preferred_size(width, height);
    setImageBytes(content, thumbnail.read_pixel_bytes(),
        thumbnail.has_alpha ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
        width, height, thumbnail.rowstride);

    return new St.Widget({ content, width, height, x_align: Clutter.ActorAlign.START });
}

/* As high as its text, up to maxLines. A plain label would shrink to one line in a scroll view. */
const PreviewLabel = GObject.registerClass({
    GTypeName: 'ClipboardCardsPreviewLabel'
}, class PreviewLabel extends St.Label {
    setMaxLines(maxLines) {
        this._maxLines = maxLines;
        this.queue_relayout();
    }

    vfunc_get_preferred_height(forWidth) {
        const text = this.clutter_text;
        // Without a width nothing wraps, which gives the height of the unwrapped text
        const [, unwrappedHeight] = super.vfunc_get_preferred_height(-1);
        if (!text.line_wrap || forWidth < 0) return [unwrappedHeight, unwrappedHeight];

        // Count the lines here, because from GNOME 51 on a label with an ellipsis asks for only one
        const layout = text.get_layout().copy();
        layout.set_width(this.get_theme_node().adjust_for_width(forWidth) * text.get_resource_scale() * Pango.SCALE);
        layout.set_height(-this._maxLines);
        const height = unwrappedHeight * layout.get_line_count();
        return [height, height];
    }
});

/**
 * One clipboard entry in the menu. Emits 'activate' like any menu item, and
 * calls the matching callback when one of its buttons is clicked. Hidden and empty until
 * setShown(), because building hundreds of cards at once would freeze GNOME Shell.
 */
export const ClipCard = GObject.registerClass({
    GTypeName: 'ClipboardCardsCard'
}, class ClipCard extends PopupMenu.PopupBaseMenuItem {
    _init(entry, { previewLines, alwaysShowActions }, callbacks) {
        super._init();
        this.visible = false;
        this._callbacks = callbacks;
        this._previewLines = previewLines;
        this._alwaysShowActions = alwaysShowActions;
        this.entry = entry;
        this.clipContents = entry.getStringValue();
        this.contentType = detectContentType(entry);
        this.currentlySelected = false;

        // Drop the look of a regular menu row
        this.setOrnament(PopupMenu.Ornament.HIDDEN);
        this.remove_style_class_name('popup-menu-item');
        this.add_style_class_name('clipboard-cards-card');

        // Not vfunc_key_press_event, which menu items no longer have in GNOME 51
        this.connect('key-press-event', (_card, event) => this._onKeyPress(event));
        this.connect('notify::active', () => this._updateActions());
        this.connect('notify::hover', () => this._updateActions());
    }

    setShown(shown) {
        if (shown && !this._isBuilt) this._build();
        this.visible = shown;
    }

    _build() {
        const { onPin, onPaste, onShare, onDelete } = this._callbacks;
        this._isBuilt = true;

        this._currentBar = new St.Widget({ style_class: 'clipboard-cards-card-bar', y_expand: true });
        this.add_child(this._currentBar);

        if (this.contentType !== ContentType.IMAGE) this.add_child(this._createTypeIcon());

        this._body = new St.BoxLayout({ ...VERTICAL, x_expand: true, style_class: 'clipboard-cards-card-body' });
        this.add_child(this._body);
        this._body.add_child(this._createPreview());

        const footer = new St.BoxLayout({ style_class: 'clipboard-cards-card-footer' });
        this._pinIcon = new St.Icon({
            icon_name: 'view-pin-symbolic',
            style_class: 'clipboard-cards-card-pin',
            y_align: Clutter.ActorAlign.CENTER
        });
        this._details = new St.Label({
            style_class: 'clipboard-cards-card-details',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER
        });
        footer.add_child(this._pinIcon);
        footer.add_child(this._details);
        this._body.add_child(footer);

        this.pinBtn = this._createButton('view-pin-symbolic', _('Pin'), onPin);
        this.pasteBtn = this._createButton('edit-paste-symbolic', _('Paste'), onPaste);
        this._actions = [this.pinBtn, this.pasteBtn];
        if (this.entry.isText()) {
            this.qrBtn = this._createButton('send-to-symbolic', _('Share'), onShare);
            this._actions.push(this.qrBtn);
        }
        this.deleteBtn = this._createButton('user-trash-symbolic', _('Delete'), onDelete);
        this._actions.push(this.deleteBtn);
        this._actions.forEach(button => footer.add_child(button));

        this._updateActions();
        this.updateDetails();
        this.setCurrent(this.currentlySelected);

        if (this.contentType === ContentType.IMAGE)
            this._showThumbnail().catch(e => console.warn(`Clipboard image cannot be shown: ${e.message}`));
    }

    _createTypeIcon() {
        const { icon } = TYPES[this.contentType];
        const bin = new St.Bin({ style_class: 'clipboard-cards-card-type', y_align: Clutter.ActorAlign.START });
        if (icon) bin.child = new St.Icon({ icon_name: icon });
        // Only text that is nothing but a color value gets this type
        else bin.style = `background-color: ${this.clipContents.trim()};`;
        return bin;
    }

    _createPreview() {
        if (this.contentType === ContentType.IMAGE) {
            this._thumbnailBin = new St.Bin({
                style_class: 'clipboard-cards-card-thumbnail',
                x_align: Clutter.ActorAlign.START
            });
            return this._thumbnailBin;
        }

        const label = new PreviewLabel({ style_class: 'clipboard-cards-card-preview' });
        label.setMaxLines(this._previewLines);
        const { clutter_text: clutterText } = label;
        clutterText.line_wrap = true;
        clutterText.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        clutterText.ellipsize = Pango.EllipsizeMode.END;

        const text = [...this.clipContents.slice(0, PREVIEW_LENGTH * 4)].slice(0, PREVIEW_LENGTH).join('');

        if (this.contentType === ContentType.LINK) {
            const [, domain, rest] = text.trim().match(/^(?:https?:\/\/)?(?:www\.)?([^\/?#]*)(.*)$/is);
            const escape = string => GLib.markup_escape_text(string, -1);
            clutterText.set_markup(`<b>${escape(domain)}</b>${escape(rest === '/' ? '' : rest)}`);
        }
        else if (this.contentType === ContentType.CODE) {
            label.add_style_class_name('clipboard-cards-card-code');
            clutterText.line_wrap = false;
            label.text = this._getCodePreview(text);
        }
        else {
            label.text = text.trim().replace(/\s+/g, ' ');
        }

        this.label_actor = label;
        return label;
    }

    _getCodePreview(text) {
        const lines = text.split('\n').filter(line => line.trim() !== '').slice(0, this._previewLines);
        const indent = Math.min(...lines.map(line => line.match(/^\s*/)[0].length));
        return lines.map(line => line.slice(indent).trimEnd().replaceAll('\t', '    ')).join('\n');
    }

    setPreferences({ previewLines, alwaysShowActions }) {
        this._alwaysShowActions = alwaysShowActions;
        this._updateActions();

        if (this._previewLines === previewLines) return;
        this._previewLines = previewLines;
        if (!this._isBuilt || this.contentType === ContentType.IMAGE) return;
        const preview = this._body.get_first_child();
        this._body.replace_child(preview, this._createPreview());
        preview.destroy();
    }

    async _showThumbnail() {
        const pixbuf = await loadPixbuf(this.entry.asBytes());
        if (this._destroyed) return;

        this._imageSize = `${pixbuf.width}×${pixbuf.height}`;
        this._thumbnailBin.child = createThumbnail(pixbuf);
        this.updateDetails();
    }

    _createButton(iconName, name, callback) {
        const button = new St.Button({
            style_class: 'clipboard-cards-card-action',
            can_focus: true,
            accessible_name: name,
            child: new St.Icon({ icon_name: iconName })
        });
        button.connect('clicked', () => callback(this));
        button.connect('key-focus-in', () => this._updateActions());
        button.connect('key-focus-out', () => this._updateActions());
        return button;
    }

    /* Faded rather than hidden, so that they keep their place and can be reached with the keyboard */
    _updateActions() {
        if (!this._isBuilt) return;
        const highlighted = this.active || this.hover || this._actions.some(button => button.has_key_focus());
        const shown = highlighted || this._alwaysShowActions;
        for (const button of this._actions) {
            button.opacity = shown ? 255 : 0;
            button.reactive = shown;
        }
        if (highlighted) this.add_style_class_name('clipboard-cards-card-highlighted');
        else this.remove_style_class_name('clipboard-cards-card-highlighted');
    }

    /* The left and right arrow keys move between the card and its buttons */
    _onKeyPress(event) {
        const key = event.get_key_symbol();
        if (key !== Clutter.KEY_Left && key !== Clutter.KEY_Right) return Clutter.EVENT_PROPAGATE;

        const forward = (key === Clutter.KEY_Right) === (this.text_direction !== Clutter.TextDirection.RTL);
        const stops = [this, ...this._actions.filter(button => button.visible)];
        const index = stops.findIndex(actor => actor.has_key_focus());
        stops[index + (forward ? 1 : -1)]?.grab_key_focus();
        return Clutter.EVENT_STOP;
    }

    updateDetails() {
        if (!this._isBuilt) return;
        const details = [TYPES[this.contentType].name()];
        if (this._imageSize) details.push(this._imageSize);
        if (this.entry.timestamp) details.push(formatAge(this.entry.timestamp));
        this._details.text = details.join(' · ');

        const pinned = this.entry.isFavorite();
        this._pinIcon.visible = pinned;
        this.pinBtn.accessible_name = pinned ? _('Unpin') : _('Pin');
        if (pinned) this.pinBtn.add_style_pseudo_class('checked');
        else this.pinBtn.remove_style_pseudo_class('checked');
    }

    setCurrent(current) {
        this.currentlySelected = current;
        if (this._isBuilt) this._currentBar.opacity = current ? 255 : 0;
    }

    destroy() {
        this._destroyed = true;
        super.destroy();
    }
});
