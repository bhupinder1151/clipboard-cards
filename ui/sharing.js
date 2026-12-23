// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { TextServer } from '../lib/textServer.js';
import { QRDialogManager } from './confirmDialog.js';
import { findLink, fitsInQRCode } from './qrCode.js';

/** Sends texts and images to a phone and back, with a QR code and a small web page. */
export class Sharing {
    #clipboard;
    #beforeDialog;
    #dialogs = new QRDialogManager();
    #isStarting = false;
    #isDestroyed = false;

    /**
     * @param {Clipboard} clipboard - Gets what the phone sends
     * @param {() => void} beforeDialog - Runs before a dialog opens
     */
    constructor(clipboard, beforeDialog) {
        this.#clipboard = clipboard;
        this.#beforeDialog = beforeDialog;
        this.textServer = new TextServer();
    }

    destroy() {
        this.#isDestroyed = true;
        this.#dialogs.destroy();
        this.textServer.stop();
    }

    /** @param {ClipboardEntry} entry */
    send(entry) {
        const link = entry.isText() ? findLink(entry.getStringValue()) : null;
        if (!link) return this.#open(entry);

        // The phone opens it without needing this computer
        this.#showDialog(link, {
            hint: _('Scan to open the link on your phone'),
            startTextPage: () => this.#startServer(entry)
        });
    }

    receive() {
        return this.#open(null);
    }

    /* Show a QR code with the address of a page that shows the entry, or without one that sends something to this computer */
    async #open(entry) {
        // A second click would replace the server of the first
        if (this.#isStarting) return;
        this.#isStarting = true;
        const url = await this.#startServer(entry);
        this.#isStarting = false;
        if (this.#isDestroyed) return;

        const text = entry?.isText() ? entry.getStringValue() : '';
        if (url) {
            this.#showDialog(url);
        }
        else if (text && fitsInQRCode(text)) {
            this.#showDialog(text, { hint: _('No network. The QR code holds the text itself.') });
        }
        else {
            // Not a notification: those are off in private mode
            this.#showDialog(null, { hint: _('Cannot connect to a phone. Are you connected to a network?') });
        }
    }

    /* Start the server. Resolves to its address, or null without a network. */
    async #startServer(entry) {
        let url = null;
        try {
            url = await this.textServer.start(entry, received => this.#onReceived(received));
        }
        catch (e) {
            console.error('Failed to share with the phone:', e);
        }

        if (!this.#isDestroyed) return url;
        this.textServer.stop();
        return null;
    }

    #showDialog(content, options) {
        this.#beforeDialog();
        this.#dialogs.open(content, this.textServer, options);
    }

    #onReceived(received) {
        if (received.image) this.#clipboard.copyImage(received.image);
        else this.#clipboard.copyText(received.text);
        // Not a notification: those are off in private mode
        this.#dialogs.showReceived(received);
    }
}
