// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import { PrefsFields } from './constants.js';

const now = () => Math.ceil(Date.now() / 1000);

/** Clears the history every so many minutes, if the user wants that. */
export class ClearTimer {
    #settings;
    #preferences;
    #onTick;
    #onTimeout;
    #intervalId = null;

    /**
     * @param {Gio.Settings} settings
     * @param {Preferences} preferences
     * @param {object} callbacks
     * @param {(secondsLeft: number|null) => void} callbacks.onTick - null if it is turned off
     * @param {() => void} callbacks.onTimeout
     */
    constructor(settings, preferences, { onTick, onTimeout }) {
        this.#settings = settings;
        this.#preferences = preferences;
        this.#onTick = onTick;
        this.#onTimeout = onTimeout;
    }

    start() {
        this.#settings.connectObject(
            `changed::${PrefsFields.CLEAR_HISTORY_INTERVAL}`, () => this.restart(),
            `changed::${PrefsFields.CLEAR_HISTORY_ON_INTERVAL}`, () => this.restart(),
            this);

        // Go on with the time from before a screen lock or restart
        if (this.#preferences.clearOnInterval && this.#preferences.nextClear !== -1) this.#run();
        else this.restart();
    }

    stop() {
        this.#settings.disconnectObject(this);
        clearInterval(this.#intervalId);
        this.#intervalId = null;
    }

    /** Start the full interval again, or stop if it is turned off */
    restart() {
        const { clearOnInterval, clearInterval: minutes } = this.#preferences;
        this.#preferences.nextClear = clearOnInterval ? now() + minutes * 60 : -1;
        this.#run();
    }

    #run() {
        clearInterval(this.#intervalId);
        this.#intervalId = null;

        if (!this.#preferences.clearOnInterval) {
            this.#onTick(null);
            return;
        }

        // Looks at the clock every second, because one long timeout would not count time asleep
        this.#intervalId = setInterval(() => this.#tick(), 1000);
        this.#tick();
    }

    #tick() {
        const secondsLeft = this.#preferences.nextClear - now();
        if (secondsLeft > 0) {
            this.#onTick(secondsLeft);
            return;
        }
        this.#onTimeout();
        this.restart();
    }
}
