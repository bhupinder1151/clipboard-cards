// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClipboardCardsButton } from './ui/indicator.js';

export default class ClipboardCardsExtension extends Extension {
    // Outlives a screen lock, during which GNOME disables extensions. Kept in memory only.
    _session = { isPrivate: false, lastSave: undefined };

    enable() {
        this._button = new ClipboardCardsButton({
            settings: this.getSettings(),
            uuid: this.uuid,
            openSettings: () => this.openPreferences(),
            session: this._session
        });
        Main.panel.addToStatusArea('clipboardCards', this._button, 1);
    }

    disable() {
        this._button.destroy();
        this._button = null;
    }
}
