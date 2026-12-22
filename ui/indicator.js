// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GObject from 'gi://GObject';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClearTimer } from '../lib/clearTimer.js';
import { Clipboard } from '../lib/clipboard.js';
import { ClipboardWatcher } from '../lib/clipboardWatcher.js';
import { PrefsFields } from '../lib/constants.js';
import { Keyboard } from '../lib/keyboard.js';
import { Preferences } from '../lib/preferences.js';
import { Shortcuts } from '../lib/shortcuts.js';
import { StorageManager } from '../lib/storageManager.js';
import { DialogManager } from './confirmDialog.js';
import { HistoryMenu } from './historyMenu.js';
import { Notifier } from './notifier.js';
import { PanelContent } from './panelContent.js';
import { Sharing } from './sharing.js';
import { describeImport, describeLoading } from './storageNotices.js';

const NOTIFICATION_LENGTH = 200;

// All in milliseconds
const PASTE_DELAY = 50;
// The app being pasted into must have read the clipboard before it is restored, even a busy app
const PASTE_RESTORE_DELAY = 600;
// While cycling with "move item first", wait until the user has stopped
const CYCLE_DELAY = 750;

/**
 * The button in the top bar. It connects all other parts, and is the only one that
 * changes the history: what is added, chosen, pinned and removed.
 */
export const ClipboardCardsButton = GObject.registerClass({
    GTypeName: 'ClipboardCardsButton'
}, class ClipboardCardsButton extends PanelMenu.Button {
    /**
     * @param {object} options
     * @param {Gio.Settings} options.settings
     * @param {string} options.uuid
     * @param {Function} options.openSettings
     * @param {object} options.session - What outlives a screen lock: isPrivate and lastSave
     */
    constructor({ settings, uuid, openSettings, session }) {
        super(0.0, 'ClipboardCardsButton');
        this._settings = settings;
        this._openSettings = openSettings;
        this._session = session;
        this._preferences = new Preferences(settings);

        this._panelContent = new PanelContent(this._preferences, session);
        this.add_child(this._panelContent.actor);
        this._history = null; // The menu, once the history is loaded

        this._clipboard = new Clipboard(this._preferences);
        this._keyboard = new Keyboard();
        this._notifier = new Notifier(session);
        this._dialogs = new DialogManager();
        this._sharing = new Sharing(this._clipboard, () => this.menu.close());
        this._watcher = new ClipboardWatcher(this._clipboard, this._preferences, session,
            entry => this.#recordCopy(entry));
        this._clearTimer = new ClearTimer(settings, this._preferences, {
            onTick: secondsLeft => this._history.showTimeLeft(secondsLeft),
            onTimeout: () => this.clearHistory(true)
        });
        this._shortcuts = new Shortcuts(settings, {
            [PrefsFields.BINDING_TOGGLE_MENU]: () => this.menu.toggle(),
            [PrefsFields.BINDING_CLEAR_HISTORY]: () => this.askToClearHistory(),
            [PrefsFields.BINDING_PREV_ENTRY]: () => this.cycle(-1),
            [PrefsFields.BINDING_NEXT_ENTRY]: () => this.cycle(1),
            [PrefsFields.BINDING_PRIVATE_MODE]: () => this.togglePrivateMode()
        });
        this._storage = new StorageManager(settings, uuid, this._preferences, session.lastSave, {
            getEntries: () => this._history.cards.map(card => card.entry),
            replaceEntries: entries => this.#replaceHistory(entries),
            onLoaded: () => this.#reportLoading(),
            onImported: report => this._notifier.show(describeImport(report)),
            onMoveFailed: () => this._notifier.show(_('The storage folder cannot be used'))
        });

        // Writes a setting, so do it before listening for setting changes
        const isFirstRunSinceBoot = this._preferences.checkFirstRunSinceBoot();
        if (this._preferences.clearOnBoot && isFirstRunSinceBoot) this._storage.store.clearSavedHistory();

        settings.connectObject(
            'changed', () => this.#onSettingsChanged(),
            // Otherwise the other items would stay on disk until something is copied
            `changed::${PrefsFields.CACHE_ONLY_FAVORITE}`, () => {
                if (this._isReady) this._storage.save();
            },
            this);
        this._storage.start(() => this.#load());
    }

    destroy() {
        this._isDestroyed = true;
        this._settings.disconnectObject(this);
        // The next button waits for it before it reads the files
        this._session.lastSave = this._storage.stop();

        this._shortcuts.turnOff();
        this._watcher.stop();
        this._clearTimer.stop();
        clearTimeout(this._cycleTimeout);
        clearTimeout(this._pasteTimeout);
        clearTimeout(this._restoreTimeout);

        this._dialogs.destroy();
        this._sharing.destroy();
        this._notifier.destroy();
        this._keyboard.destroy();
        this._history?.destroy();
        this._panelContent.destroy();
        super.destroy();
    }

    // Starting --------------------------------------------------------------

    async #load() {
        const entries = await this._storage.store.read();
        if (this._isDestroyed) return;

        this._history = new HistoryMenu(this.menu, this._preferences, this._session, {
            onChoose: card => this.#choose(card),
            onPin: card => this.#togglePin(card),
            onPaste: card => this.#paste(card),
            onShare: card => this._sharing.send(card.entry.getStringValue()),
            onDelete: card => this.#delete(card),
            onReceive: () => this._sharing.receive(),
            onClear: () => this.askToClearHistory(),
            onRestartTimer: () => this._clearTimer.restart(),
            onOpenSettings: () => this._openSettings(),
            onPrivateModeChanged: isPrivate => this.#onPrivateModeChanged(isPrivate)
        });
        entries.forEach(entry => this._history.addCard(entry));

        // Private mode outlives a screen lock, and must not touch the clipboard
        if (!this._session.isPrivate) {
            await this.#findCurrentItem();
            if (this._isDestroyed) return;
        }

        this._history.update();
        this.#reportLoading();
        this.#updatePanel();
        this._watcher.start();
        this._clearTimer.start();
        this.#updateShortcuts();
        this._isReady = true;
    }

    /* Continue with what is on the clipboard. This also runs after every screen lock. */
    async #findCurrentItem() {
        if (this._clipboard.isEmpty) {
            // After a login. Bring back the last item.
            const newest = this._history.cards.at(-1);
            if (newest) this.#select(newest);
            return;
        }

        // Do not replace or record anything else, because it may come from an excluded app
        const entry = await this._clipboard.read();
        if (this._isDestroyed) return;
        const card = entry && this.#findCard(entry);
        this._clipboard.hasOther = !card;
        if (card) this.#select(card, false);
        else this._panelContent.show(null);
    }

    #reportLoading() {
        const message = describeLoading(this._storage.store);
        if (message) this._notifier.show(message);
    }

    // Settings --------------------------------------------------------------

    #onSettingsChanged() {
        if (!this._isReady) return;

        this.#removeOldest();
        this._history.updateCardPreferences();
        this.#updatePanel();
        // Not what is on the clipboard: it may come from an excluded app or a password manager
        this._panelContent.show(this.currentCard?.entry);
        this.#updateShortcuts();
    }

    #updatePanel() {
        this._panelContent.update();
        this.visible = this._preferences.showButton;
    }

    #updateShortcuts() {
        if (this._preferences.enableShortcuts) this._shortcuts.turnOn();
        else this._shortcuts.turnOff();
    }

    togglePrivateMode() {
        const button = this._history.privateModeButton;
        button.checked = !button.checked;
    }

    #onPrivateModeChanged(isPrivate) {
        this._session.isPrivate = isPrivate;
        // The history is hidden in private mode, because the selected item will not reflect the clipboard
        this._history.update();
        this._panelContent.update();

        if (isPrivate) this._panelContent.show(null);
        // Go back to the item from before
        else if (this.currentCard) this.#select(this.currentCard);
        else this.#clearClipboard();
    }

    // The current item ------------------------------------------------------

    /** The card of the item that was last on the clipboard */
    get currentCard() {
        return this._history.cards.find(card => card.currentlySelected);
    }

    #findCard(entry) {
        return this._history.cards.find(card => card.entry.equals(entry));
    }

    #select(card, writeToClipboard = true) {
        this._history.cards.forEach(other => other.setCurrent(other === card));
        if (writeToClipboard) this._clipboard.write(card.entry);
        this._panelContent.show(card.entry);
    }

    #clearClipboard() {
        this._clipboard.clear();
        this._panelContent.show(null);
    }

    #choose(card) {
        this.#select(card);
        this.menu.close();
        if (this._preferences.pasteOnSelect) this.#paste(card);
    }

    /** Select the next (1) or previous (-1) item, starting over at the end */
    cycle(step) {
        const cards = [...this._history.cards].reverse(); // As in the menu
        if (this._session.isPrivate || cards.length === 0) return;

        clearTimeout(this._cycleTimeout);
        const current = cards.findIndex(card => card.currentlySelected);
        // Without a current item, because it was deleted, start with the newest
        const index = current < 0 ? 0 : (current + step + cards.length) % cards.length;
        const card = cards[index];

        if (this._preferences.notifyOnCycle) {
            const text = card.entry.getStringValue().slice(0, NOTIFICATION_LENGTH);
            this._notifier.show(`${index + 1} / ${cards.length}: ${text}`);
        }

        if (!this._preferences.moveItemFirst) {
            this.#select(card);
            return;
        }
        // Writing to the clipboard would move the item, and the next step would start from there
        this.#select(card, false);
        this._cycleTimeout = setTimeout(() => {
            // Unless it was deleted or something else was copied in the meantime
            if (!this._clipboard.hasOther && card.currentlySelected && this._history.cards.includes(card))
                this.#select(card);
        }, CYCLE_DELAY);
    }

    /* Put the item on the clipboard, press the keys that paste, and put the previous item back */
    #paste(card) {
        this.menu.close();
        // When pasting several items in a row, go back to the one from before the first
        if (this._restoreTimeout) clearTimeout(this._restoreTimeout);
        else this._cardBeforePaste = this.currentCard;
        const previous = this._cardBeforePaste;
        this._panelContent.isFrozen = true;
        this._clipboard.write(card.entry);
        this._pasteTimeout = setTimeout(() => this._keyboard.paste(), PASTE_DELAY);

        this._restoreTimeout = setTimeout(() => {
            this._restoreTimeout = null;
            this._panelContent.isFrozen = false;

            // Unless something else was copied in the meantime, or the item was deleted
            const current = this.currentCard;
            const isUndisturbed = !this._clipboard.hasOther && (current === card || current === previous);
            if (isUndisturbed && this._history.cards.includes(previous)) {
                this._clipboard.write(previous.entry);
                this._panelContent.show(previous.entry);
            }
            else if (current) {
                this._panelContent.show(current.entry);
            }
        }, PASTE_RESTORE_DELAY);
    }

    // Changing the history --------------------------------------------------

    /* Something was copied in an app */
    #recordCopy(entry) {
        const existing = this.#findCard(entry);
        if (existing) {
            this.#select(existing, false);
            if (this._preferences.moveItemFirst) {
                existing.entry.timestamp = Date.now();
                this._history.moveToTop(existing);
                this._storage.save(true);
            }
            return;
        }

        const card = this._history.addCard(entry);
        this.#select(card, false);
        this._history.update();
        this._storage.save(true);
        this.#removeOldest(true);
        if (this._preferences.notifyOnCopy) {
            this._notifier.show(_('Copied to clipboard'), {
                label: _('Cancel'),
                callback: () => this.#cancelCopy(card)
            });
        }
    }

    /* Undo a copy: go back to the item before it */
    #cancelCopy(card) {
        const { cards } = this._history;
        const index = cards.indexOf(card);
        if (index < 0) return; // Deleted in the meantime

        if (card.currentlySelected) {
            const previous = cards[index - 1] ?? cards[index + 1];
            if (previous) this.#select(previous);
            else this.#clearClipboard();
        }
        this.#remove(card);
    }

    #togglePin(card) {
        card.entry.favorite = !card.entry.isFavorite();
        card.updateDetails();
        this._storage.save();
        this._history.update();
    }

    #delete(card) {
        // Not if something that is not in the history was copied since, for example in private mode
        if (card.currentlySelected && !this._clipboard.hasOther) this.#clearClipboard();
        this.#remove(card);
    }

    #remove(card, afterCopy = false) {
        this._history.removeCard(card);
        this._storage.save(afterCopy);
    }

    #removeOldest(afterCopy = false) {
        const unpinned = this._history.cards.filter(card => !card.entry.isFavorite());
        unpinned.slice(0, Math.max(0, unpinned.length - this._preferences.historySize))
            .forEach(card => this.#remove(card, afterCopy));
    }

    #replaceHistory(entries) {
        const current = this.currentCard?.entry;
        this._history.replaceCards(entries);
        const card = current && this.#findCard(current);
        if (card) this.#select(card, false);
    }

    /** Clear the history, after asking if the user wants to be asked */
    askToClearHistory() {
        if (this._session.isPrivate) return;
        if (!this._preferences.confirmClear) {
            this.clearHistory();
            return;
        }
        this._dialogs.open(_('Clear all?'), _('Are you sure you want to delete all clipboard items?'),
            _('This operation cannot be undone.'), _('Clear'), _('Cancel'), () => this.clearHistory());
    }

    /** Delete everything that is not pinned */
    clearHistory(isAutomatic = false) {
        this._history.cards
            .filter(card => !card.entry.isFavorite())
            .filter(card => !(this._preferences.keepSelectedOnClear && card.currentlySelected))
            .forEach(card => this.#delete(card));
        this._storage.store.forgetUnreadableItems();
        this._storage.save();
        this._notifier.show(isAutomatic ? _('Clipboard history cleared automatically') : _('Clipboard history cleared'));
    }
});
