// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { EXTENSION_ICON } from '../lib/constants.js';

const NOTHING_TO_SHOW = '...';

function shorten(text, length) {
    const oneLine = text.replace(/\s+/g, ' ');
    const characters = [...oneLine];
    return characters.length > length ? `${characters.slice(0, length - 1).join('')}...` : oneLine;
}

/** What the top bar shows: the icon, and the start of the current item. */
export class PanelContent {
    #preferences;
    #session;
    #imageTimeout = null;

    /** While this is on, the content stays as it is */
    isFrozen = false;

    /**
     * @param {Preferences} preferences
     * @param {{isPrivate: boolean}} session
     */
    constructor(preferences, session) {
        this.#preferences = preferences;
        this.#session = session;

        this.icon = new St.Icon({
            icon_name: EXTENSION_ICON,
            style_class: 'system-status-icon clipboard-cards-icon'
        });
        this.label = new St.Label({ text: NOTHING_TO_SHOW, y_align: Clutter.ActorAlign.CENTER });
        this.image = new St.Bin({ style_class: 'clipboard-cards-topbar-preview' });
        this._arrow = PopupMenu.arrowIcon(St.Side.BOTTOM);

        this.actor = new St.BoxLayout({ style_class: 'panel-status-menu-box clipboard-cards-hbox' });
        for (const child of [this.icon, this.label, this.image, this._arrow]) this.actor.add_child(child);
    }

    destroy() {
        clearTimeout(this.#imageTimeout);
    }

    /** Follow the settings and private mode */
    update() {
        this.icon.visible = this.#preferences.showIcon;
        this.label.visible = this.#preferences.showContent;
        this.image.visible = this.#preferences.showContent;
        this._arrow.visible = this.#preferences.showArrow;

        if (this.#session.isPrivate) this.actor.add_style_class_name('private-mode');
        else this.actor.remove_style_class_name('private-mode');
    }

    /** @param {ClipboardEntry} [entry] - Nothing is shown without one, or in private mode */
    show(entry) {
        if (this.isFrozen || !this.#preferences.showContent) return;

        clearTimeout(this.#imageTimeout);
        this.image.destroy_all_children();
        if (!entry || this.#session.isPrivate) {
            this.label.text = NOTHING_TO_SHOW;
        }
        else if (entry.isText()) {
            this.label.text = shorten(entry.getStringValue(), this.#preferences.topBarLength);
        }
        else if (entry.isImage()) {
            this.label.text = '';
            const icon = new St.Icon({
                gicon: Gio.BytesIcon.new(entry.asBytes()),
                style_class: 'clipboard-cards-img-preview',
                y_align: Clutter.ActorAlign.CENTER
            });
            // The icon only shows up when it is added a moment later
            this.#imageTimeout = setTimeout(() => this.image.set_child(icon), 0);
        }
    }
}
