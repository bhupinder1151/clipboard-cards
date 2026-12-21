// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import { PrefsFields } from './constants.js';

const FileCopyFlags = Gio.FileCopyFlags;
const FileTest = GLib.FileTest;

function loadContents(path) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).load_contents_async(null, (file, result) => {
            try {
                resolve(file.load_contents_finish(result)[1]);
            }
            catch (e) {
                reject(e);
            }
        });
    });
}

export class Registry {
    constructor({ settings, uuid }) {
        this.uuid = uuid;
        this.settings = settings;
        this.REGISTRY_FILE = 'registry.txt';
        this._saving = Promise.resolve();
        this.foundDamagedFile = false;
        // The file exists but cannot be opened, so it must not be overwritten
        this.isUnreadable = false;
        // Pinned items that could not be read. They are saved again as they were.
        this._unreadablePins = [];
        this._waitingEntries = null;
        this._imageFiles = new Set();

        // Check if custom storage is enabled and has a valid path
        const useCustomStorage = settings.get_boolean(PrefsFields.USE_CUSTOM_STORAGE);
        const customPath = settings.get_string(PrefsFields.CUSTOM_STORAGE_PATH);

        if (useCustomStorage && customPath && customPath.trim() !== '') {
            this.REGISTRY_DIR = customPath;
        } else {
            this.REGISTRY_DIR = GLib.get_user_cache_dir() + '/' + this.uuid;
        }

        this.REGISTRY_PATH = this.REGISTRY_DIR + '/' + this.REGISTRY_FILE;
        this.BACKUP_REGISTRY_PATH = this.REGISTRY_PATH + '~';
    }

    /**
     * Save the history. Resolves once it is on disk, rejects if that failed.
     * Saves run one at a time. One that is still waiting its turn saves the newest entries instead.
     */
    write(entries) {
        if (this.isUnreadable) return Promise.resolve();

        if (!this._waitingEntries) {
            const save = () => {
                const newest = this._waitingEntries;
                this._waitingEntries = null;
                return this.#save(newest);
            };
            this._saving = this._saving.then(save, save);
        }
        this._waitingEntries = entries;
        return this._saving;
    }

    async #save(entries) {
        const images = entries.filter(entry => entry.isImage());
        const items = entries.map(entry => ({
            favorite: entry.isFavorite(),
            mimetype: entry.mimetype(),
            timestamp: entry.timestamp,
            contents: entry.isImage() ? this.getEntryFilename(entry) : entry.getStringValue()
        }));

        // Known before they are written, in case writing the list fails
        images.forEach(entry => this._imageFiles.add(this.getEntryFilename(entry)));
        await Promise.all(images.map(entry => this.writeEntryFile(entry)));
        await this.writeToFile([...this._unreadablePins, ...items]);

        // Only now does the list no longer mention the images that were removed
        const previousImages = this._imageFiles;
        this._imageFiles = new Set(images.map(entry => this.getEntryFilename(entry)));
        const removed = [...previousImages].filter(path => !this._imageFiles.has(path));
        if (removed.length === 0) return;
        // Pinned items that could not be read and the backup may still need them
        const needed = new Set([
            ...this._unreadablePins.map(item => item.contents),
            ...this.#getSavedImages(this.BACKUP_REGISTRY_PATH)
        ]);
        removed.filter(path => !needed.has(path)).forEach(path => GLib.unlink(path));
    }

    /** Resolves when nothing is being saved anymore */
    async finishSaving() {
        await this._saving.catch(() => {});
    }

    /** Whether everything in the file was loaded, so that nothing is lost by deleting it */
    get isFullyLoaded() {
        return !this.isUnreadable && this._unreadablePins.length === 0;
    }

    /** Whether there is a history with at least one item in it. Throws if it cannot be opened. */
    hasSavedHistory() {
        if (!GLib.file_test(this.REGISTRY_PATH, FileTest.EXISTS)) return false;
        const [, contents] = GLib.file_get_contents(this.REGISTRY_PATH);
        return new TextDecoder().decode(contents).trim() !== '[]';
    }

    writeToFile(registry) {
        let json = JSON.stringify(registry);
        let contents = new GLib.Bytes(json);

        // Make sure dir exists
        GLib.mkdir_with_parents(this.REGISTRY_DIR, 0o700);

        // An existing file keeps its mode
        GLib.chmod(this.REGISTRY_PATH, 0o600);
        const file = Gio.file_new_for_path(this.REGISTRY_PATH);
        return new Promise((resolve, reject) => {
            file.replace_contents_bytes_async(contents, null, false, Gio.FileCreateFlags.PRIVATE, null, (_file, result) => {
                try {
                    file.replace_contents_finish(result);
                    resolve();
                }
                catch (e) {
                    reject(e);
                }
            });
        });
    }

    /**
     * Read the saved history. Always resolves, because nothing is recorded until it does.
     */
    async read() {
        if (!GLib.file_test(this.REGISTRY_PATH, FileTest.EXISTS)) return [];

        let contents, saved;
        try {
            contents = await loadContents(this.REGISTRY_PATH);
        }
        catch (e) {
            // Perhaps only for now, so leave the file alone
            console.warn(`The clipboard history cannot be opened: ${e.message}`);
            this.isUnreadable = true;
            return [];
        }

        try {
            saved = JSON.parse(new TextDecoder().decode(contents));
            if (!Array.isArray(saved)) throw new Error('not a list');
        }
        catch (e) {
            this.#setDamagedFileAside(e);
            return [];
        }

        if (contents.length >= this.settings.get_int(PrefsFields.CACHE_FILE_SIZE) * 1024 * 1024 &&
            this.#backUp(saved)) {
            saved = saved.filter(item => item?.favorite);
        }

        const imageFiles = this.#getOwnImages(saved);
        // Older versions let other users of this computer read them
        for (const path of [this.REGISTRY_PATH, this.BACKUP_REGISTRY_PATH, ...imageFiles]) GLib.chmod(path, 0o600);

        const entries = (await Promise.all(saved.map(item => ClipboardEntry.fromJSON(item).catch(e => {
            console.warn(`Skipped a clipboard history item that cannot be read: ${e.message}`);
            if (item?.favorite && item.contents) this._unreadablePins.push(item);
            return null;
        })))).filter(entry => entry !== null);

        const unreadable = new Set(this._unreadablePins.map(item => item.contents));
        this._imageFiles = new Set(imageFiles.filter(path => !unreadable.has(path)));

        // Drop the oldest ones over the limit, but never pinned ones
        let excess = entries.filter(entry => !entry.isFavorite()).length -
            this.settings.get_int(PrefsFields.HISTORY_SIZE);
        return entries.filter(entry => entry.isFavorite() || excess-- <= 0);
    }

    /* Keep a copy of a history that has become too large. False if there is no need to, or it failed. */
    #backUp(saved) {
        // Pinned items stay anyway, and must not replace a backup that has more in it
        if (saved.every(item => item?.favorite)) return false;

        try {
            Gio.File.new_for_path(this.REGISTRY_PATH).copy(
                Gio.File.new_for_path(this.BACKUP_REGISTRY_PATH), FileCopyFlags.OVERWRITE, null, null);
            return true;
        }
        catch (e) {
            console.warn(`Could not back up the clipboard history: ${e.message}`);
            return false;
        }
    }

    /* Otherwise the next save would overwrite what may still be rescued from it */
    #setDamagedFileAside(error) {
        const path = `${this.REGISTRY_PATH}.damaged-${Date.now()}`;
        console.warn(`The clipboard history cannot be read (${error.message}), moving it to ${path}`);
        GLib.chmod(this.REGISTRY_PATH, 0o600);
        if (GLib.rename(this.REGISTRY_PATH, path) === 0) this.foundDamagedFile = true;
        else this.isUnreadable = true;
    }

    #getDamagedFiles() {
        const names = [];
        try {
            const dir = GLib.Dir.open(this.REGISTRY_DIR, 0);
            for (let name = dir.read_name(); name !== null; name = dir.read_name()) names.push(name);
            dir.close();
        }
        catch {
            // There is no folder yet
        }
        return names.filter(name => /^registry\.txt\.damaged-\d+$/.test(name))
            .map(name => `${this.REGISTRY_DIR}/${name}`);
    }

    #entryFileExists(entry) {
        const filename = this.getEntryFilename(entry);
        return GLib.file_test(filename, FileTest.EXISTS);
    }

    async getEntryAsImage(entry) {
        // From memory, so that images which should not be saved never reach the disk
        return new St.Icon({ gicon: Gio.BytesIcon.new(entry.asBytes()) });
    }

    getEntryFilename(entry) {
        return `${this.REGISTRY_DIR}/${entry.asBytes().hash()}`;
    }

    async writeEntryFile(entry) {
        if (this.#entryFileExists(entry)) return;

        GLib.mkdir_with_parents(this.REGISTRY_DIR, 0o700);

        let file = Gio.file_new_for_path(this.getEntryFilename(entry));

        return new Promise((resolve, reject) => {
            file.replace_contents_bytes_async(entry.asBytes(), null, false, Gio.FileCreateFlags.PRIVATE, null, (_file, result) => {
                try {
                    file.replace_contents_finish(result);
                    resolve();
                }
                catch (e) {
                    reject(e);
                }
            });
        });
    }

    /**
     * True the first time this is called after the computer has booted.
     * The extension is also re-enabled on every screen unlock, which is not a boot.
     */
    isFirstRunSinceBoot() {
        const [, contents] = GLib.file_get_contents('/proc/sys/kernel/random/boot_id');
        const bootId = new TextDecoder().decode(contents).trim();
        if (this.settings.get_string(PrefsFields.LAST_BOOT_ID) === bootId) return false;

        this.settings.set_string(PrefsFields.LAST_BOOT_ID, bootId);
        return true;
    }

    /**
     * Delete the saved history. The folder may be one the user picked and keeps
     * other files in, so only files this extension wrote are removed.
     */
    clearSavedHistory({ keepBackup = false } = {}) {
        const paths = new Set([this.REGISTRY_PATH, ...this.#getSavedImages(this.REGISTRY_PATH)]);
        const backup = [this.BACKUP_REGISTRY_PATH, ...this.#getSavedImages(this.BACKUP_REGISTRY_PATH)];

        if (!keepBackup) backup.push(...this.#getDamagedFiles());
        for (const path of backup) {
            if (keepBackup) paths.delete(path);
            else paths.add(path);
        }

        for (const path of paths) GLib.unlink(path);
    }

    /* The image files of saved items, but only ones this extension wrote */
    #getOwnImages(items) {
        return items.filter(item => typeof item?.contents === 'string' &&
                typeof item.mimetype === 'string' && item.mimetype.startsWith('image/') &&
                GLib.path_get_dirname(item.contents) === this.REGISTRY_DIR &&
                /^\d+$/.test(GLib.path_get_basename(item.contents)))
            .map(item => item.contents);
    }

    #getSavedImages(registryPath) {
        if (!GLib.file_test(registryPath, FileTest.EXISTS)) return [];

        try {
            const [, contents] = GLib.file_get_contents(registryPath);
            return this.#getOwnImages(JSON.parse(new TextDecoder().decode(contents)));
        }
        catch (e) {
            console.error(e);
            return [];
        }
    }
}

export class ClipboardEntry {
    #mimetype;
    #bytes;
    #favorite;
    #stringValue = null;

    static __isText(mimetype) {
        return mimetype.startsWith('text/') ||
            mimetype === 'STRING' ||
            mimetype === 'UTF8_STRING';
    }

    /** Null if its image is gone. Rejects if the entry or its image cannot be read. */
    static async fromJSON({ mimetype = 'text/plain;charset=utf-8', favorite, contents, timestamp = null }) {
        if (typeof contents !== 'string') throw new Error('it has no contents');

        let bytes;
        if (ClipboardEntry.__isText(mimetype)) {
            bytes = new TextEncoder().encode(contents);
        }
        else {
            if (!GLib.file_test(contents, FileTest.EXISTS)) return null;
            bytes = await loadContents(contents);
        }

        return new ClipboardEntry(mimetype, bytes, !!favorite, timestamp);
    }

    /**
     * @param {number|null} timestamp - When it was copied; unknown for entries saved by old versions
     */
    constructor(mimetype, bytes, favorite, timestamp = Date.now()) {
        this.timestamp = timestamp;
        this.#mimetype = mimetype;
        this.#bytes = bytes;
        this.#favorite = favorite;
    }

    /** The text, or something unique for an image. Kept, because duplicates are looked for on every copy. */
    getStringValue() {
        this.#stringValue ??= this.isImage() ?
            `[Image ${this.asBytes().hash()}]` : new TextDecoder().decode(this.#bytes);
        return this.#stringValue;
    }

    mimetype() {
        return this.#mimetype;
    }

    isFavorite() {
        return this.#favorite;
    }

    set favorite(val) {
        this.#favorite = !!val;
    }

    isText() {
        return ClipboardEntry.__isText(this.#mimetype);
    }

    isImage() {
        return this.#mimetype.startsWith('image/');
    }

    asBytes() {
        return GLib.Bytes.new(this.#bytes);
    }

    equals(otherEntry) {
        return this.getStringValue() === otherEntry.getStringValue();
    }
}
