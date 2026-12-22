// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import { PrefsFields } from './constants.js';
import { limitEntries, mergeEntries, readHistoryFile } from './historyFile.js';
import { HistoryStore } from './historyStore.js';

/**
 * Decides which folder the history is saved in: loads it, moves it when the user
 * chooses another folder, and imports files. Does these one after another.
 */
export class StorageManager {
    #settings;
    #uuid;
    #preferences;
    #callbacks;
    #nextStore = null;
    #queue = Promise.resolve();
    #isStopped = false;

    /**
     * @param {Gio.Settings} settings
     * @param {string} uuid
     * @param {Preferences} preferences
     * @param {Promise|undefined} previousSave - Resolves when the store from before a screen lock is done
     * @param {object} callbacks
     * @param {() => ClipboardEntry[]} callbacks.getEntries - The current history, oldest first
     * @param {(entries: ClipboardEntry[]) => void} callbacks.replaceEntries
     * @param {() => void} callbacks.onLoaded - Another folder with a history was opened
     * @param {(report: object) => void} callbacks.onImported
     * @param {() => void} callbacks.onMoveFailed
     */
    constructor(settings, uuid, preferences, previousSave, callbacks) {
        this.#settings = settings;
        this.#uuid = uuid;
        this.#preferences = preferences;
        this.#callbacks = callbacks;
        /** The one in use */
        this.store = new HistoryStore(settings, uuid, previousSave);
    }

    /** @param {() => Promise} load - Loads and shows the history. The folder cannot change before that is done. */
    start(load) {
        this.#enqueue(load);
        this.#enqueue(() => this.#importRequestedFile());

        const onFolderChanged = () => this.#enqueue(() => this.#changeFolder());
        this.#settings.connectObject(
            `changed::${PrefsFields.USE_CUSTOM_STORAGE}`, onFolderChanged,
            `changed::${PrefsFields.CUSTOM_STORAGE_PATH}`, onFolderChanged,
            `changed::${PrefsFields.IMPORT_REQUEST}`, () => this.#enqueue(() => this.#importRequestedFile()),
            this);
    }

    /** @returns {Promise} resolves when nothing is being read from or written to any folder anymore */
    stop() {
        this.#isStopped = true;
        this.#settings.disconnectObject(this);
        return Promise.all([this.store, this.#nextStore].map(store => store?.settle()));
    }

    /** @param {boolean} [onlyAdded] - Nothing was deleted, pinned or unpinned */
    save(onlyAdded = false) {
        return this.store.write(this.#callbacks.getEntries(), { onlyAdded })
            .catch(e => console.error('Clipboard Cards: Failed to save the history', e));
    }

    #enqueue(task) {
        this.#queue = this.#queue
            .then(() => this.#isStopped ? null : task())
            .catch(e => console.error('Clipboard Cards:', e));
    }

    async #changeFolder() {
        try {
            await this.#moveToChosenFolder();
        }
        catch (e) {
            console.warn(`Clipboard history stays in ${this.store.folder}: ${e.message}`);
            if (!this.#isStopped) this.#callbacks.onMoveFailed();
        }
    }

    async #moveToChosenFolder() {
        const { getEntries, replaceEntries, onLoaded } = this.#callbacks;
        const previous = this.store;
        const next = new HistoryStore(this.#settings, this.#uuid);
        if (next.folder === previous.folder) return;
        this.#nextStore = next;

        if (next.hasSavedHistory()) {
            // Never overwrite a history. Use the one in the folder, and leave the other where it is.
            await previous.finishSaving();
            const entries = await next.read();
            if (this.#isStopped) return;
            this.store = next;
            replaceEntries(entries);
            onLoaded();
            return;
        }

        await next.write(getEntries());
        if (this.#isStopped) return;
        this.store = next;
        try {
            // Again, in case something was copied in the meantime
            await next.write(getEntries());
        }
        catch (e) {
            console.error('Clipboard Cards: Failed to save the history, so it also stays in the old folder', e);
            return;
        }
        await previous.finishSaving();
        // Something that could not be read is only in the old place
        if (previous.isFullyLoaded) previous.clearAfterMove();
    }

    /* The settings window asks for this by writing the path of a file into a setting */
    async #importRequestedFile() {
        const path = this.#settings.get_string(PrefsFields.IMPORT_REQUEST);
        if (path === '') return;
        // Before reading it, so that a file that crashes the shell does not do so at every login
        this.#settings.set_string(PrefsFields.IMPORT_REQUEST, '');

        let report = { failed: true };
        try {
            if (this.store.problem) throw new Error('nothing can be saved');
            const { entries: added, total, unreadable } = await readHistoryFile(path);
            if (this.#isStopped) {
                // The screen was locked. Continue afterwards.
                this.#settings.set_string(PrefsFields.IMPORT_REQUEST, path);
                return;
            }
            const { entries: merged, duplicates } = mergeEntries(this.#callbacks.getEntries(), added);
            const entries = limitEntries(merged, this.#preferences.historySize);
            this.#callbacks.replaceEntries(entries);
            // The user may delete the file after this, so only report success once everything is on disk
            await this.store.write(entries);
            report = { total, unreadable, duplicates, overLimit: merged.length - entries.length };
        }
        catch (e) {
            console.warn(`${path} cannot be imported: ${e.message}`);
        }
        if (!this.#isStopped) this.#callbacks.onImported(report);
    }
}
