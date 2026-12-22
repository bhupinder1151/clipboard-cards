// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { TextServer } from '../lib/textServer.js';
import { QRDialogManager } from './confirmDialog.js';
import { findLink, fitsInQRCode } from './qrCode.js';

/** Sends texts to a phone and back, with a QR code and a small web page. */
export class Sharing {
    #clipboard;
    #beforeDialog;
    #dialogs = new QRDialogManager();
    #isStarting = false;
    #isDestroyed = false;

    /**
     * @param {Clipboard} clipboard - Gets the texts from the phone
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

    send(text) {
        const link = findLink(text);
        if (!link) return this.#open(text, false);

        // The phone opens it without needing this computer
        this.#showDialog(link, {
            hint: _('Scan to open the link on your phone'),
            startTextPage: () => this.#startServer(text, false)
        });
    }

    receive() {
        return this.#open('', true);
    }

    /* Show a QR code with the address of a page that shows the text, or that sends some to this computer */
    async #open(text, receiveOnly) {
        // A second click would replace the server of the first
        if (this.#isStarting) return;
        this.#isStarting = true;
        const url = await this.#startServer(text, receiveOnly);
        this.#isStarting = false;
        if (this.#isDestroyed) return;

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
    async #startServer(text, receiveOnly) {
        let url = null;
        try {
            url = await this.textServer.start(text, received => this.#onReceived(received), receiveOnly);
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

    #onReceived(text) {
        this.#clipboard.copyText(text);
        // Not a notification: those are off in private mode
        this.#dialogs.showReceived(text);
    }
}
