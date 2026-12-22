// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GLib from 'gi://GLib';

import { PrefsFields } from './constants.js';

/** What to show in the top bar. The numbers are saved in the settings. */
const DisplayMode = { ICON: 0, CONTENT: 1, BOTH: 2, NOTHING: 3 };

/** The user's settings by name. Always up to date, because GSettings keeps them in memory. */
export class Preferences {
    #settings;

    /** @param {Gio.Settings} settings */
    constructor(settings) {
        this.#settings = settings;
    }

    // History
    get historySize() { return this.#settings.get_int(PrefsFields.HISTORY_SIZE); }
    get saveImages() { return this.#settings.get_boolean(PrefsFields.CACHE_IMAGES); }
    get trimText() { return this.#settings.get_boolean(PrefsFields.STRIP_TEXT); }
    get moveItemFirst() { return this.#settings.get_boolean(PrefsFields.MOVE_ITEM_FIRST); }
    get excludedApps() { return this.#settings.get_strv(PrefsFields.EXCLUDED_APPS); }

    // Clearing
    get confirmClear() { return this.#settings.get_boolean(PrefsFields.CONFIRM_ON_CLEAR); }
    get keepSelectedOnClear() { return this.#settings.get_boolean(PrefsFields.KEEP_SELECTED_ON_CLEAR); }
    get clearOnBoot() { return this.#settings.get_boolean(PrefsFields.CLEAR_ON_BOOT); }
    get clearOnInterval() { return this.#settings.get_boolean(PrefsFields.CLEAR_HISTORY_ON_INTERVAL); }
    /** In minutes */
    get clearInterval() { return this.#settings.get_int(PrefsFields.CLEAR_HISTORY_INTERVAL); }
    /** In seconds since 1970, or -1 */
    get nextClear() { return this.#settings.get_int(PrefsFields.NEXT_HISTORY_CLEAR); }
    set nextClear(time) { this.#settings.set_int(PrefsFields.NEXT_HISTORY_CLEAR, time); }

    // Menu
    get previewLines() { return this.#settings.get_int(PrefsFields.PREVIEW_LINES); }
    get alwaysShowActions() { return this.#settings.get_int(PrefsFields.SHOW_ACTIONS) === 1; }
    get pasteOnSelect() { return this.#settings.get_boolean(PrefsFields.PASTE_ON_SELECT); }
    get caseSensitiveSearch() { return this.#settings.get_boolean(PrefsFields.CASE_SENSITIVE_SEARCH); }
    get regexSearch() { return this.#settings.get_boolean(PrefsFields.REGEX_SEARCH); }

    // Top bar
    get #displayMode() { return this.#settings.get_int(PrefsFields.TOPBAR_DISPLAY_MODE_ID); }
    get showButton() { return this.#displayMode !== DisplayMode.NOTHING; }
    get showIcon() { return [DisplayMode.ICON, DisplayMode.BOTH].includes(this.#displayMode); }
    get showContent() { return [DisplayMode.CONTENT, DisplayMode.BOTH].includes(this.#displayMode); }
    get showArrow() { return !this.#settings.get_boolean(PrefsFields.DISABLE_DOWN_ARROW); }
    get topBarLength() { return this.#settings.get_int(PrefsFields.TOPBAR_PREVIEW_SIZE); }

    // Notifications and shortcuts
    get notifyOnCopy() { return this.#settings.get_boolean(PrefsFields.NOTIFY_ON_COPY); }
    get notifyOnCycle() { return this.#settings.get_boolean(PrefsFields.NOTIFY_ON_CYCLE); }
    get enableShortcuts() { return this.#settings.get_boolean(PrefsFields.ENABLE_KEYBINDING); }

    /** True the first time after the computer has booted. Every screen unlock enables the extension again. */
    checkFirstRunSinceBoot() {
        const [, contents] = GLib.file_get_contents('/proc/sys/kernel/random/boot_id');
        const bootId = new TextDecoder().decode(contents).trim();
        if (this.#settings.get_string(PrefsFields.LAST_BOOT_ID) === bootId) return false;

        this.#settings.set_string(PrefsFields.LAST_BOOT_ID, bootId);
        return true;
    }
}
