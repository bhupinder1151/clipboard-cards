// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { EXTENSION_ICON } from '../lib/constants.js';

/** Shows notifications, one at a time, unless private mode or Do Not Disturb is on. */
export class Notifier {
    #session;

    /** @param {{isPrivate: boolean}} session */
    constructor(session) {
        this.#session = session;
        this._source = null;
    }

    /**
     * @param {string} message
     * @param {{label: string, callback: () => void}} [button]
     */
    show(message, button) {
        const doNotDisturb = !Main.panel.statusArea.dateMenu._indicator._settings.get_boolean('show-banners');
        if (this.#session.isPrivate || doNotDisturb) return;

        const source = this.#getSource();
        let [notification] = source.notifications;
        if (notification) {
            notification.body = message;
            notification.clearActions();
        }
        else {
            notification = new MessageTray.Notification({ source, body: message, 'is-transient': true });
        }
        if (button) notification.addAction(button.label, button.callback);
        source.addNotification(notification);
    }

    destroy() {
        this._source?.destroy();
    }

    #getSource() {
        if (this._source) return this._source;

        this._source = new MessageTray.Source({ title: 'Clipboard Cards', 'icon-name': EXTENSION_ICON });
        this._source.connect('destroy', () => {
            this._source = null;
        });
        Main.messageTray.add(this._source);
        return this._source;
    }
}
