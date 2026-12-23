// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import St from 'gi://St';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import { VERTICAL } from '../lib/compat.js';
import { createPicture } from './picture.js';
import { createQRCode } from './qrCode.js';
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
    // Without the input grab it would stay invisible
    if (!dialog.open()) dialog.destroy();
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

  showReceived(received) {
    this.#openDialog?.showReceived(received);
  }

  /**
   * Show a QR code
   * @param {string|null} content - What the code holds. Without it only the hint is shown.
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
    // Without the input grab it would stay invisible
    if (!dialog.open()) dialog.destroy();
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
      this.connect('destroy', () => this._stop());

      this._box = new St.BoxLayout({ ...VERTICAL, style: 'spacing: 12px;' });
      this.contentLayout.add_child(this._box);
      this._showCode();
    }

    _addLabel(text, style) {
      const label = new St.Label({ text, style: `max-width: 400px; ${style}`, x_align: Clutter.ActorAlign.CENTER });
      label.clutter_text.set({ line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR });
      this._box.add_child(label);
    }

    /* For text that may have many lines */
    _addScrolledText(text, maxHeight) {
      const label = new St.Label({ text, style: 'font-family: monospace;', x_expand: true });
      label.clutter_text.set({
        line_wrap: true,
        line_wrap_mode: Pango.WrapMode.WORD_CHAR,
        ellipsize: Pango.EllipsizeMode.NONE
      });
      const content = new St.BoxLayout({ ...VERTICAL, x_expand: true });
      content.add_child(label);
      const scrollView = new St.ScrollView({
        style: `width: 400px; max-height: ${maxHeight}px;`,
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC
      });
      scrollView.add_child(content);
      this._box.add_child(scrollView);
    }

    /* The last one closes the dialog */
    _replaceButtons(buttons) {
      this.setButtons(buttons);
      // The focused button is gone, and without focus no key works
      if (this.state !== ModalDialog.State.CLOSED) this.buttonLayout.get_last_child().grab_key_focus();
    }

    /* Only once, because by the end of the closing animation the next dialog may be sharing */
    _stop() {
      if (this._isClosed) return;
      this._isClosed = true;
      this._textServer.stop();
    }

    _finish() {
      this.close();
      this.onFinish();
    }

    _closeButton() {
      return { label: _('Close'), action: () => this._finish(), key: Clutter.KEY_Escape, default: true };
    }

    _showCode() {
      this._box.destroy_all_children();
      if (!this._content) {
        this._addLabel(this._hint, '');
        this._replaceButtons([this._closeButton()]);
        return;
      }

      this._addLabel(_('QR code'), 'font-weight: bold; font-size: 14px;');
      this._box.add_child(createQRCode(this._content, 220));
      // For typing it by hand
      if (this._content.includes('\n')) this._addScrolledText(this._content, 120);
      else this._addLabel(this._content, 'font-size: 12px; color: #00d4ff; font-family: monospace;');
      this._addLabel(this._hint, 'font-size: 10px; color: #888;');

      this._replaceButtons([
        ...this._startTextPage ? [{ label: _('Show as text page'), action: () => this._showTextPage() }] : [],
        this._closeButton()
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
      else {
        this._hint = _('Cannot connect to a phone. Are you connected to a network?');
      }
      this._showCode();
    }

    /** Show what the phone sent, so that nobody can put something on the clipboard unseen */
    showReceived({ text, pixbuf }) {
      this._box.destroy_all_children();
      this._addLabel(pixbuf ? _('Image received from phone') : _('Text received from phone'),
        'font-weight: bold; font-size: 14px;');

      if (pixbuf) {
        const picture = createPicture(pixbuf, 400, 260);
        picture.x_align = Clutter.ActorAlign.CENTER;
        this._box.add_child(picture);
      }
      else {
        this._addScrolledText(text.length > MAX_SHOWN_LENGTH ? `${text.slice(0, MAX_SHOWN_LENGTH)}…` : text, 260);
      }
      this._addLabel(_('Copied to clipboard'), 'font-size: 12px; color: #888;');

      this._replaceButtons([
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
      // Right away, not after the closing animation
      this._stop();
      super.close(timestamp);
    }
  }
);
