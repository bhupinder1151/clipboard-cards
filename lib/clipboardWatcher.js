// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

/** Notices when any app copies something, and reads it unless it must not be recorded. */
export class ClipboardWatcher {
    #clipboard;
    #preferences;
    #session;
    #onCopy;
    #handlerId = null;
    #isReading = false;
    #readAgain = false;
    #discardRead = false;

    /**
     * @param {Clipboard} clipboard
     * @param {Preferences} preferences
     * @param {{isPrivate: boolean}} session
     * @param {(entry: ClipboardEntry) => void} onCopy
     */
    constructor(clipboard, preferences, session, onCopy) {
        this.#clipboard = clipboard;
        this.#preferences = preferences;
        this.#session = session;
        this.#onCopy = onCopy;
    }

    get isRunning() {
        return this.#handlerId !== null;
    }

    start() {
        this.#handlerId = global.display.get_selection().connect('owner-changed', (_selection, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                this.#read().catch(e => console.error('Clipboard Cards: Failed to read the clipboard', e));
        });
    }

    stop() {
        if (this.isRunning) global.display.get_selection().disconnect(this.#handlerId);
        this.#handlerId = null;
    }

    async #read() {
        const window = global.display.focus_window;
        if (this.#session.isPrivate || (window && this.#isExcluded(window))) {
            // A read that is still going on may return what was just copied here
            this.#discardRead = true;
            this.#readAgain = false;
            this.#clipboard.hasOther = true;
            return;
        }

        // If something is being read right now, it may already be outdated
        this.#readAgain = true;
        if (this.#isReading) return;
        this.#isReading = true;

        try {
            while (this.#readAgain) {
                this.#readAgain = false;
                this.#discardRead = false;
                const entry = await this.#clipboard.read();
                if (!this.isRunning) return;
                // If something else was copied meanwhile, this may be a mix of both, so read again
                if (this.#discardRead || this.#readAgain) continue;
                this.#clipboard.hasOther = !entry;
                if (entry) this.#onCopy(entry);
            }
        }
        finally {
            this.#isReading = false;
        }
    }

    /* An app is known by several names. Settings may hold any of them: the launcher when
       it was picked from the list, or a window class when it was typed in. */
    #isExcluded(window) {
        const normalize = name => name.toLowerCase().replace(/\.desktop$/, '');
        const excluded = this.#preferences.excludedApps.map(normalize);
        const names = [
            Shell.WindowTracker.get_default().get_window_app(window)?.get_id(),
            window.get_wm_class(),
            window.get_wm_class_instance(),
            window.get_gtk_application_id(),
            window.get_sandboxed_app_id()
        ];
        return names.some(name => name && excluded.includes(normalize(name)));
    }
}
