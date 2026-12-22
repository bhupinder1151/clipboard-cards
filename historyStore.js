// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GLib from 'gi://GLib';

import { PrefsFields } from './constants.js';
import {
    FILES_FOLDER, NewerVersionError, MissingFileError, entryFromItem, exists, formatHistory, getFileName,
    itemFromEntry, limitEntries, loadFile, mergeEntries, parseHistory, readHistoryFile, writeFile
} from './historyFile.js';

const OLD_UUID = 'clipboard-indicator-plus';
const OLD_FILE = 'registry.txt';
const RESCUE_TIME = 30 * 24 * 60 * 60 * 1000; // How long damaged files and pins without a file are kept

/** Why nothing can be saved */
export const Problem = {
    UNREADABLE: 'unreadable',
    NEWER_VERSION: 'newer version',
    NO_FOLDER: 'no folder'
};

/**
 * The saved history: a list in history.json, with images and long texts in files next to it.
 * The folder may be one the user picked, so only files that this extension wrote are touched.
 */
export class HistoryStore {
    // Names in the files folder that this extension wrote
    #files = new Set();
    // Those that are certainly complete. An interrupted save can leave an empty one.
    #completeFiles = new Set();
    // Names that history.json.last-good refers to. Null if that is not known.
    #lastGoodFiles = null;
    // A save failed after something was deleted, pinned or unpinned
    #isLastGoodOutdated = false;
    // Items that could not be read, perhaps only for now. They are saved again as they were.
    #unreadableItems = [];
    #imported;
    #waiting = null;
    #saving;
    #reading = null;

    /**
     * @param {Gio.Settings} settings
     * @param {string} uuid
     * @param {Promise} previousSave - Resolves when an earlier store has written everything
     */
    constructor(settings, uuid, previousSave = Promise.resolve()) {
        this.settings = settings;
        this.#saving = previousSave;
        this.problem = null;
        this.foundDamagedFile = false;
        /** How many pinned items lost their file since the last start */
        this.newlyMissingPins = 0;
        /** What happened to the history of the old version, if it was imported just now */
        this.importReport = null;

        const customPath = settings.get_string(PrefsFields.CUSTOM_STORAGE_PATH).trim();
        this.isCustom = settings.get_boolean(PrefsFields.USE_CUSTOM_STORAGE) && customPath !== '';
        this.folder = this.isCustom ? customPath : `${GLib.get_user_state_dir()}/${uuid}`;
        this.path = `${this.folder}/history.json`;
        this.lastGoodPath = `${this.path}.last-good`;
        // Only ever read
        this.oldPath = `${this.isCustom ? customPath : `${GLib.get_user_cache_dir()}/${OLD_UUID}`}/${OLD_FILE}`;
    }

    // Reading ---------------------------------------------------------------

    /** Read the saved history, oldest first. Always resolves, because nothing is recorded until it does. */
    read() {
        this.#reading = this.#read();
        return this.#reading;
    }

    async #read() {
        await this.finishSaving();
        // Perhaps a drive that is not connected. A new folder in its place would hide the real one.
        if (this.isCustom && !exists(this.folder)) {
            this.problem = Problem.NO_FOLDER;
            return [];
        }

        this.#files = new Set(this.#listFolder(FILES_FOLDER).filter(name => /^[0-9a-f]{64}\.[a-z]{3,4}$/.test(name)));
        this.#deleteExpiredDamagedFiles();
        const { items, needsSaving } = await this.#readList();
        // Also if a damaged file could not be set aside
        if (this.problem) return [];

        const saved = await this.#createEntries(items);
        const imported = this.#imported ? saved : await this.#importOldHistory(saved);
        const entries = this.#dropOverSizeLimit(limitEntries(imported, this.settings.get_int(PrefsFields.HISTORY_SIZE)));
        if (this.importReport) this.importReport.overLimit = imported.length - entries.length;

        if (this.importReport) await this.#saveImported(entries);
        else if (needsSaving || entries.length < saved.length || this.newlyMissingPins > 0)
            this.write(entries).catch(e => console.error('Clipboard Cards: Failed to save the history', e));
        return entries;
    }

    /* The list, from the last good copy if the file itself is damaged */
    async #readList() {
        const main = await this.#readListFile(this.path);
        const lastGood = await this.#readListFile(this.lastGoodPath);
        if (main.isNewer || lastGood.isNewer) this.problem = Problem.NEWER_VERSION;
        // Perhaps only for now, so leave both alone. The last good copy only matters without the file itself.
        else if (main.isLocked || (!main.items && lastGood.isLocked)) this.problem = Problem.UNREADABLE;
        if (this.problem) return { items: [] };

        this.#lastGoodFiles = lastGood.items ? new Set(lastGood.items.map(getFileName)) : null;
        if (main.items) {
            this.#imported = main.imported;
            return { items: main.items, needsSaving: main.text !== lastGood.text };
        }

        // An empty file without a copy is what a crash during the very first save leaves
        if (main.text || (main.text === '' && lastGood.text)) this.#setDamagedFileAside(this.path);
        if (lastGood.text && !lastGood.items) this.#setDamagedFileAside(this.lastGoodPath);
        this.#imported = lastGood.imported;
        return { items: lastGood.items ?? [], needsSaving: !!lastGood.items };
    }

    /* Has a text if the file could be opened, and items if it is not damaged either */
    async #readListFile(path) {
        if (!exists(path)) return {};

        let text;
        try {
            text = new TextDecoder().decode(await loadFile(path));
        }
        catch (e) {
            console.warn(`${path} cannot be opened: ${e.message}`);
            return { isLocked: true };
        }

        try {
            return { text, ...parseHistory(text) };
        }
        catch (e) {
            console.warn(`${path} cannot be read: ${e.message}`);
            return { text, isNewer: e instanceof NewerVersionError };
        }
    }

    async #createEntries(items) {
        const entries = await Promise.all(items.map(async item => {
            try {
                const entry = await entryFromItem(item, this.folder);
                if (entry.fileName) this.#completeFiles.add(entry.fileName);
                return entry;
            }
            catch (e) {
                console.warn(`Skipped an item of the history: ${e.message}`);
                this.#keepUnreadableItem(item, e);
                return null;
            }
        }));
        return entries.filter(entry => entry !== null);
    }

    #keepUnreadableItem(item, error) {
        if (error instanceof MissingFileError) {
            if (!item.pinned) return;
            // The folder may be only partly restored or synced, so wait for the file
            if (!item.missingSince) this.newlyMissingPins++;
            const missingSince = item.missingSince ?? Date.now();
            if (Date.now() - missingSince < RESCUE_TIME) this.#unreadableItems.push({ ...item, missingSince });
        }
        else if (item?.pinned || error instanceof GLib.Error) {
            this.#unreadableItems.push(item);
        }
    }

    #dropOverSizeLimit(entries) {
        const limit = this.settings.get_int(PrefsFields.CACHE_FILE_SIZE) * 1024 * 1024;
        let size = entries.reduce((sum, entry) => sum + (entry.isText() ? entry.size : 0), 0);
        return entries.filter(entry => {
            if (size <= limit || entry.isFavorite() || !entry.isText()) return true;
            size -= entry.size;
            return false;
        });
    }

    // Importing -------------------------------------------------------------

    /* Once per folder. Without the record that this leaves in the list, the next start tries again. */
    async #importOldHistory(entries) {
        if (!exists(this.oldPath)) return entries;
        try {
            const { entries: added, total, unreadable } = await readHistoryFile(this.oldPath);
            const merged = mergeEntries(entries, added);
            this.importReport = { total, unreadable, duplicates: merged.duplicates };
            this.#imported = { from: this.oldPath, read: total, missing: unreadable };
            return merged.entries;
        }
        catch (e) {
            console.warn(`${this.oldPath} cannot be imported: ${e.message}`);
            this.importReport = { failed: true };
            // A damaged file will not get better, but one that cannot be opened might
            if (e instanceof SyntaxError || !('code' in e)) this.#imported = { from: this.oldPath, failed: true };
            return entries;
        }
    }

    /* Read back what was written, because the user may delete the old files after this */
    async #saveImported(entries) {
        try {
            await this.write(entries);
            const { total, unreadable } = await readHistoryFile(this.path);
            const expected = this.#getItemsToSave(entries).length;
            if (total !== expected || unreadable > this.#unreadableItems.length)
                throw new Error(`${expected} items were saved, but ${total - unreadable} can be read`);
        }
        catch (e) {
            console.error('Clipboard Cards: The imported history was not saved', e);
            this.importReport.failed = true;
        }
    }

    // Writing ---------------------------------------------------------------

    /**
     * Save the history. Resolves once it is on disk, rejects if that failed.
     * Saves run one at a time. One that is still waiting its turn saves the newest entries instead.
     * @param {ClipboardEntry[]} entries - Oldest first
     * @param {object} [options]
     * @param {boolean} [options.onlyAdded] - Nothing was deleted, pinned or unpinned, so the last good copy can wait
     */
    write(entries, { onlyAdded = false } = {}) {
        if (this.problem) return Promise.resolve();

        if (!this.#waiting) {
            const save = () => {
                const next = this.#waiting;
                this.#waiting = null;
                return this.#save(next);
            };
            this.#saving = this.#saving.then(save, save);
        }
        this.#waiting = { entries, onlyAdded: onlyAdded && (this.#waiting?.onlyAdded ?? true) };
        return this.#saving;
    }

    #getItemsToSave(entries) {
        const items = [...this.#unreadableItems, ...entries.map(itemFromEntry)];
        return this.settings.get_boolean(PrefsFields.CACHE_ONLY_FAVORITE) ? items.filter(item => item.pinned) : items;
    }

    async #save({ entries, onlyAdded }) {
        // Until it is written, in case this save fails and the next one only adds something
        if (!onlyAdded) this.#isLastGoodOutdated = true;
        const items = this.#getItemsToSave(entries);
        const names = new Set(items.map(getFileName));

        // A drive that was disconnected. Do not create a folder in its place.
        if (this.isCustom && !exists(this.folder)) throw new Error(`${this.folder} does not exist anymore`);
        GLib.mkdir_with_parents(this.folder, 0o700);
        // Files first, so that the list never names one that is not there
        for (const entry of entries) {
            if (!entry.fileName || !names.has(entry.fileName)) continue; // Not saved, or part of the list
            if (!this.#completeFiles.has(entry.fileName)) await this.#writeEntryFile(entry);
        }

        const bytes = new GLib.Bytes(formatHistory(items, this.#imported));
        await writeFile(this.path, bytes);
        if (this.#isLastGoodOutdated || !this.#lastGoodFiles) {
            await writeFile(this.lastGoodPath, bytes);
            this.#lastGoodFiles = names;
            this.#isLastGoodOutdated = false;
        }
        this.#deleteFilesExcept(name => names.has(name) || this.#lastGoodFiles.has(name));
    }

    async #writeEntryFile(entry) {
        GLib.mkdir_with_parents(`${this.folder}/${FILES_FOLDER}`, 0o700);
        this.#files.add(entry.fileName);
        await writeFile(`${this.folder}/${FILES_FOLDER}/${entry.fileName}`, entry.asBytes());
        this.#completeFiles.add(entry.fileName);
    }

    /** Resolves when nothing is being saved anymore */
    async finishSaving() {
        await this.#saving.catch(() => {});
    }

    /** Like finishSaving, but also lets an import finish. For whoever uses the folder next. */
    async settle() {
        await this.#reading?.catch(() => {});
        await this.finishSaving();
    }

    // Clearing --------------------------------------------------------------

    /** The user clears the history, so do not wait for items that could not be read, except pinned ones */
    forgetUnreadableItems() {
        this.#unreadableItems = this.#unreadableItems.filter(item => item.pinned);
    }

    /** Whether everything in the file was loaded, so that nothing is lost by deleting it */
    get isFullyLoaded() {
        return !this.problem && this.#unreadableItems.length === 0;
    }

    /** Whether choosing this folder should load a history from it. Throws if it cannot be used. */
    hasSavedHistory() {
        if (this.isCustom && !exists(this.folder)) throw new Error('the folder does not exist');
        if (exists(this.path) && this.#getSize(this.path) > 0) {
            const { items, imported } = this.#parseSync(this.path) ?? { items: [null] };
            this.#imported = imported;
            if (items.length > 0) return true;
        }
        else if (exists(this.lastGoodPath)) {
            return true;
        }
        return !this.#imported && exists(this.oldPath) && this.#parseSync(this.oldPath)?.items.length !== 0;
    }

    /** Empty this folder after its history has moved to another one. Damaged files stay. */
    clearAfterMove() {
        this.#clear(this.#imported);
    }

    /** Delete everything, without waiting: this runs before a new store reads the folder */
    clearSavedHistory() {
        let list = null;
        try {
            list = exists(this.path) && this.#getSize(this.path) > 0 ? this.#parseSync(this.path) : null;
        }
        catch (e) {
            console.warn(`The history cannot be cleared: ${e.message}`);
            return;
        }

        for (const name of this.#getDamagedFiles()) GLib.unlink(`${this.folder}/${name}`);
        this.#files = new Set(this.#listFolder(FILES_FOLDER).filter(name => /^[0-9a-f]{64}\.[a-z]{3,4}$/.test(name)));
        // What was there before this version would have been cleared as well, so do not import it now
        this.#clear(list?.imported ?? (exists(this.oldPath) ? { from: this.oldPath, skipped: true } : undefined));
    }

    #clear(imported) {
        // Without the record, the old history would be imported again. So it is never missing, not even for a moment.
        if (!imported || !this.#writeEmptyList(imported)) GLib.unlink(this.path);
        GLib.unlink(this.lastGoodPath);
        this.#deleteFilesExcept(() => false);
        GLib.rmdir(`${this.folder}/${FILES_FOLDER}`); // Only succeeds when it is empty

        // Perhaps the disk was full before
        if (imported && !exists(this.path)) this.#writeEmptyList(imported);
    }

    #writeEmptyList(imported) {
        try {
            GLib.mkdir_with_parents(this.folder, 0o700);
            return GLib.file_set_contents_full(this.path, new TextEncoder().encode(formatHistory([], imported)),
                GLib.FileSetContentsFlags.CONSISTENT, 0o600);
        }
        catch (e) {
            console.error('Clipboard Cards: Failed to clear the history', e);
            return false;
        }
    }

    // Files -----------------------------------------------------------------

    /* Null if it is damaged. Throws if it cannot be opened or is from a newer version. */
    #parseSync(path) {
        const text = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
        try {
            return parseHistory(text);
        }
        catch (e) {
            if (e instanceof NewerVersionError) throw e;
            return null;
        }
    }

    /* Otherwise the next save would overwrite what may still be rescued from it */
    #setDamagedFileAside(path) {
        let time = Date.now();
        while (exists(`${this.path}.damaged-${time}`)) time++;
        GLib.chmod(path, 0o600);
        if (GLib.rename(path, `${this.path}.damaged-${time}`) === 0) this.foundDamagedFile = true;
        else this.problem = Problem.UNREADABLE;
    }

    /* They hold texts that the user may have deleted since */
    #deleteExpiredDamagedFiles() {
        for (const name of this.#getDamagedFiles()) {
            if (Date.now() - Number(name.split('-').at(-1)) > RESCUE_TIME) GLib.unlink(`${this.folder}/${name}`);
        }
    }

    #getDamagedFiles() {
        return this.#listFolder('').filter(name => /^history\.json\.damaged-\d+$/.test(name));
    }

    #deleteFilesExcept(isNeeded) {
        const unneeded = [...this.#files].filter(name => !isNeeded(name));
        // A damaged list may still name them
        if (unneeded.length === 0 || this.#getDamagedFiles().length > 0) return;
        for (const name of unneeded) {
            GLib.unlink(`${this.folder}/${FILES_FOLDER}/${name}`);
            this.#files.delete(name);
            this.#completeFiles.delete(name);
        }
    }

    #getSize(path) {
        return GLib.file_get_contents(path)[1].length;
    }

    #listFolder(name) {
        const names = [];
        try {
            const dir = GLib.Dir.open(`${this.folder}/${name}`, 0);
            for (let entry = dir.read_name(); entry !== null; entry = dir.read_name()) names.push(entry);
            dir.close();
        }
        catch {
            // There is no folder yet
        }
        return names;
    }
}
