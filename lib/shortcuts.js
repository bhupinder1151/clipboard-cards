// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/** The global keyboard shortcuts. None is set until the user chooses one. */
export class Shortcuts {
    #settings;
    #actions;
    #isOn = false;

    /**
     * @param {Gio.Settings} settings
     * @param {Object<string, () => void>} actions - What to do, by the name of the setting that holds the keys
     */
    constructor(settings, actions) {
        this.#settings = settings;
        this.#actions = actions;
    }

    /** GNOME follows changes of the keys by itself */
    turnOn() {
        if (this.#isOn) return;
        this.#isOn = true;
        for (const [name, action] of Object.entries(this.#actions))
            Main.wm.addKeybinding(name, this.#settings, Meta.KeyBindingFlags.NONE, Shell.ActionMode.ALL, action);
    }

    turnOff() {
        if (!this.#isOn) return;
        this.#isOn = false;
        for (const name of Object.keys(this.#actions)) Main.wm.removeKeybinding(name);
    }
}
