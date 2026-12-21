// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import St from 'gi://St';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import { VERTICAL } from './compat.js';
import { createQRCode } from './qrcode.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

const MAX_SHOWN_LENGTH = 5000;

export class DialogManager {
  #openDialog;

  open(title, message, sub_message, ok_label, cancel_label, callback) {
    if (this.#openDialog) return;
    this.#openDialog = new ConfirmDialog(title, message + "\n" + sub_message, ok_label, cancel_label, callback);
    const dialog = this.#openDialog;
    const forget = () => {
      if (this.#openDialog === dialog) this.#openDialog = null;
    };
    dialog.onFinish = forget;
    dialog.connect('destroy', forget); // closed in any other way
    dialog.open();
  }

  destroy() {
    // Release the input grab first: destroying alone skips the closing steps
    this.#openDialog?.popModal();
    this.#openDialog?.destroy();
    this.#openDialog = null;
  }
}

export class QRDialogManager {
  #openDialog;

  showReceived(text) {
    this.#openDialog?.showReceived(text);
  }

  /**
   * Show a QR code
   * @param {string} content - What the code holds
   * @param {TextServer} textServer - Stopped when the dialog closes
   * @param {object} [options]
   * @param {string} [options.hint] - What to do with it
   * @param {Function} [options.startTextPage] - Offers a page with the text instead. Resolves to its address, or null.
   */
  open(content, textServer, options = {}) {
    if (this.#openDialog) return;
    this.#openDialog = new QRDialog(content, textServer, options);
    const dialog = this.#openDialog;
    const forget = () => {
      if (this.#openDialog === dialog) this.#openDialog = null;
    };
    dialog.onFinish = forget;
    dialog.connect('destroy', forget); // closed in any other way
    dialog.open();
  }

  destroy() {
    // Release the input grab first: destroying alone skips the closing steps
    this.#openDialog?.popModal();
    this.#openDialog?.destroy();
    this.#openDialog = null;
  }
}

const ConfirmDialog = GObject.registerClass(
  class ConfirmDialog extends ModalDialog.ModalDialog {

    _init(title, desc, ok_label, cancel_label, callback) {
      super._init();

      let main_box = new St.BoxLayout();
      this.contentLayout.add_child(main_box);

      let message_box = new St.BoxLayout({
        ...VERTICAL
      });
      main_box.add_child(message_box);

      let subject_label = new St.Label({
        style: 'font-weight: bold',
        x_align: Clutter.ActorAlign.CENTER,
        text: title
      });
      message_box.add_child(subject_label);

      let desc_label = new St.Label({
        style: 'padding-top: 12px',
        x_align: Clutter.ActorAlign.CENTER,
        text: desc
      });
      message_box.add_child(desc_label);

      this.setButtons([
        {
          label: cancel_label,
          action: () => {
            this.close();
            this.onFinish();
          },
          key: Clutter.KEY_Escape
        },
        {
          label: ok_label,
          action: () => {
            this.close();
            this.onFinish();
            callback();
          }
        }
      ]);
    }
  }
);

const QRDialog = GObject.registerClass(
  class QRDialog extends ModalDialog.ModalDialog {
    _init(content, textServer, { hint, startTextPage }) {
      super._init();
      this._content = content;
      this._hint = hint ?? _('Scan QR or type URL on same WiFi network');
      this._startTextPage = startTextPage;
      this._textServer = textServer;

      // However the dialog goes away, stop sharing
      this.connect('destroy', () => {
        this._isClosed = true;
        this._textServer.stop();
      });

      this._box = new St.BoxLayout({ ...VERTICAL, style: 'spacing: 12px;' });
      this.contentLayout.add_child(this._box);
      this._showCode();
    }

    _addLabel(text, style) {
      const label = new St.Label({ text, style: `max-width: 400px; ${style}`, x_align: Clutter.ActorAlign.CENTER });
      label.clutter_text.set({ line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR });
      this._box.add_child(label);
    }

    _finish() {
      this.close();
      this.onFinish();
    }

    _showCode() {
      this._box.destroy_all_children();
      this._addLabel(_('QR code'), 'font-weight: bold; font-size: 14px;');
      this._box.add_child(createQRCode(this._content, 220));
      // For typing it by hand
      this._addLabel(this._content, 'font-size: 12px; color: #00d4ff; font-family: monospace;');
      this._addLabel(this._hint, 'font-size: 10px; color: #888;');

      this.setButtons([
        ...this._startTextPage ? [{ label: _('Show as text page'), action: () => this._showTextPage() }] : [],
        { label: _('Close'), action: () => this._finish(), key: Clutter.KEY_Escape }
      ]);
    }

    async _showTextPage() {
      const start = this._startTextPage;
      this._startTextPage = null; // Only once
      const url = await start();

      // Closed while the server was starting
      if (this._isClosed) {
        this._textServer.stop();
        return;
      }
      if (url) {
        this._content = url;
        this._hint = _('Scan QR or type URL on same WiFi network');
      }
      this._showCode();
    }

    /** Show what the phone sent, so that nobody can put something on the clipboard unseen */
    showReceived(text) {
      this._box.destroy_all_children();
      this._addLabel(_('Text received from phone'), 'font-weight: bold; font-size: 14px;');

      const shown = text.length > MAX_SHOWN_LENGTH ? `${text.slice(0, MAX_SHOWN_LENGTH)}…` : text;
      const label = new St.Label({ text: shown, style: 'font-family: monospace;', x_expand: true });
      label.clutter_text.set({
        line_wrap: true,
        line_wrap_mode: Pango.WrapMode.WORD_CHAR,
        ellipsize: Pango.EllipsizeMode.NONE
      });
      const content = new St.BoxLayout({ ...VERTICAL, x_expand: true });
      content.add_child(label);
      const scrollView = new St.ScrollView({
        style: 'width: 400px; max-height: 260px;',
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC
      });
      scrollView.add_child(content);
      this._box.add_child(scrollView);
      this._addLabel(_('Copied to clipboard'), 'font-size: 12px; color: #888;');

      this.setButtons([
        {
          label: _('Receive another'),
          action: () => {
            this._textServer.receiveAnother();
            this._showCode();
          }
        },
        { label: _('Done'), action: () => this._finish(), key: Clutter.KEY_Escape, default: true }
      ]);
    }

    close(timestamp) {
      this._isClosed = true;
      // Right away, not after the closing animation
      this._textServer.stop();
      super.close(timestamp);
    }
  }
);
