import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { getBackend } from './compat.js';

export class Keyboard {
    #device;
    #contentPurpose;

    constructor () {
        let seat = getBackend().get_default_seat();
        this.#device = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);

        Main.inputMethod.connectObject('notify::content-purpose', (method) => {
            this.#contentPurpose = method.content_purpose;
        }, this);
    }

    destroy () {
        Main.inputMethod.disconnectObject(this);
        this.#device = null;
    }

    #notify (key, state) {
        this.#device.notify_keyval(
            Clutter.get_current_event_time() * 1000,
            key,
            state
        );
    }

    /** Press the keys that paste in the focused app, which in a terminal are others */
    paste () {
        const keys = [Clutter.KEY_Shift_L, Clutter.KEY_Insert];
        if (this.#contentPurpose === Clutter.InputContentPurpose.TERMINAL) keys.unshift(Clutter.KEY_Control_L);

        keys.forEach(key => this.#notify(key, Clutter.KeyState.PRESSED));
        keys.reverse().forEach(key => this.#notify(key, Clutter.KeyState.RELEASED));
    }
}
