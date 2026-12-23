// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClipboardCardsButton } from './ui/indicator.js';

export default class ClipboardCardsExtension extends Extension {
    // Outlives a screen lock, during which GNOME disables extensions. Kept in memory only.
    _session = { isPrivate: false, lastSave: undefined };

    // Kept as well, because GNOME Shell freezes if a setting changes at the moment that its object is freed
    _settings = null;

    enable() {
        this._settings ??= this.getSettings();
        this._button = new ClipboardCardsButton({
            settings: this._settings,
            uuid: this.uuid,
            openSettings: () => this.openPreferences(),
            session: this._session
        });
        Main.panel.addToStatusArea('clipboardCards', this._button, 1);
    }

    disable() {
        const { menu } = this._button;
        this._button.destroy();
        this._button = null;
        // GNOME's top bar keeps a menu forever, which would keep the whole history in memory after every screen lock
        menu.disconnectObject(Main.panel);
    }
}
