// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import St from 'gi://St';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import { VERTICAL } from './compat.js';
import { createQRCode } from './qrcode.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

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

  open(url, textServer) {
    if (this.#openDialog) return;
    this.#openDialog = new QRDialog(url, textServer);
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
    _init(url, textServer) {
      super._init();
      this._textServer = textServer;

      // However the dialog goes away, stop sharing
      this.connect('destroy', () => this._textServer.stop());

      const box = new St.BoxLayout({ ...VERTICAL, style: 'spacing: 12px;' });
      this.contentLayout.add_child(box);

      box.add_child(new St.Label({
        style: 'font-weight: bold; font-size: 14px;',
        x_align: Clutter.ActorAlign.CENTER,
        text: _('QR Code (URL)')
      }));
      box.add_child(createQRCode(url, 220));

      // For typing it by hand
      box.add_child(new St.Label({
        style: 'font-size: 12px; color: #00d4ff; font-family: monospace;',
        x_align: Clutter.ActorAlign.CENTER,
        text: url
      }));
      box.add_child(new St.Label({
        style: 'font-size: 10px; color: #888;',
        x_align: Clutter.ActorAlign.CENTER,
        text: _('Scan QR or type URL on same WiFi network')
      }));

      this.setButtons([{
        label: _('Close'),
        action: () => {
          this.close();
          this.onFinish();
        },
        key: Clutter.KEY_Escape
      }]);
    }

    close(timestamp) {
      // Right away, not after the closing animation
      this._textServer.stop();
      super.close(timestamp);
    }
  }
);
