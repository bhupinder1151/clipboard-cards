// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AnimationUtils from 'resource:///org/gnome/shell/misc/animationUtils.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClipboardEntry } from './lib/clipboardEntry.js';
import { limitEntries, mergeEntries, readHistoryFile } from './lib/historyFile.js';
import { HistoryStore, Problem } from './lib/historyStore.js';
import { DialogManager, QRDialogManager } from './ui/confirmDialog.js';
import { PrefsFields } from './lib/constants.js';
import { VERTICAL } from './lib/compat.js';
import { ClipCard } from './ui/clipCard.js';
import { ContentType } from './lib/contentType.js';
import { Keyboard } from './lib/keyboard.js';
import { TextServer } from './lib/textServer.js';
import { findLink, fitsInQRCode } from './ui/qrCode.js';

const CLIPBOARD_TYPE = St.ClipboardType.CLIPBOARD;

const INDICATOR_ICON = 'edit-paste-symbolic';
const NOTIFICATION_LENGTH = 200;
const PASSWORD_HINT = 'x-kde-passwordManagerHint';

// The app being pasted into must have read the clipboard before it is restored, even a busy app
const PASTE_RESTORE_DELAY = 600;

let DELAYED_SELECTION_TIMEOUT = 750;
let MAX_REGISTRY_LENGTH = 15;
let MOVE_ITEM_FIRST = false;
let ENABLE_KEYBINDING = true;
let PRIVATEMODE = false;
let NOTIFY_ON_COPY = true;
let NOTIFY_ON_CYCLE = true;
let CONFIRM_ON_CLEAR = true;
let MAX_TOPBAR_LENGTH = 15;
let TOPBAR_DISPLAY_MODE = 1; //0 - only icon, 1 - only clipboard content, 2 - both, 3 - neither
let CLEAR_ON_BOOT = false;
let PASTE_ON_SELECT = false;
let DISABLE_DOWN_ARROW = false;
let STRIP_TEXT = false;
let KEEP_SELECTED_ON_CLEAR = false;
let PREVIEW_LINES = 2;
let ALWAYS_SHOW_ACTIONS = false;
let CACHE_IMAGES = true;
let EXCLUDED_APPS = [];
let CLEAR_HISTORY_ON_INTERVAL = false;
let CLEAR_HISTORY_INTERVAL = 60;
let NEXT_HISTORY_CLEAR = -1;
let CASE_SENSITIVE_SEARCH = false;
let REGEX_SEARCH = false;

/* True the first time after the computer has booted. Every screen unlock enables the extension again. */
function isFirstRunSinceBoot(settings) {
    const [, contents] = GLib.file_get_contents('/proc/sys/kernel/random/boot_id');
    const bootId = new TextDecoder().decode(contents).trim();
    if (settings.get_string(PrefsFields.LAST_BOOT_ID) === bootId) return false;

    settings.set_string(PrefsFields.LAST_BOOT_ID, bootId);
    return true;
}

export default class ClipboardCardsExtension extends Extension {
    enable() {
        this.clipboardCards = new ClipboardCardsButton({
            clipboard: St.Clipboard.get_default(),
            settings: this.getSettings(),
            openSettings: this.openPreferences,
            uuid: this.uuid,
            lastSave: this._lastSave
        });

        Main.panel.addToStatusArea('clipboardCards', this.clipboardCards, 1);
    }

    disable() {
        // The next enable() waits for it before it reads the file
        this._lastSave = this.clipboardCards.settleStores();
        this.clipboardCards.destroy();
        this.clipboardCards = null;
        EXCLUDED_APPS = [];
    }
}

const ClipboardCardsButton = GObject.registerClass({
    GTypeName: 'ClipboardCardsButton'
}, class ClipboardCardsButton extends PanelMenu.Button {
    #refreshInProgress = false;

    destroy() {
        this._disconnectSettings();
        this._unbindShortcuts();
        this._disconnectSelectionListener();
        this._clearDelayedSelectionTimeout();
        this.#clearTimeouts();
        this.dialogManager.destroy();
        this.qrDialogManager.destroy();
        this.textServer.stop();
        this._notifSource?.destroy();
        this._destroyed = true;
        this.keyboard.destroy();

        super.destroy();
    }

    _init(extension) {
        super._init(0.0, "ClipboardCardsButton");
        this.extension = extension;
        this.store = new HistoryStore(extension.settings, extension.uuid, extension.lastSave);
        this.keyboard = new Keyboard();
        this._settingsChangedId = null;
        this._selectionOwnerChangedId = null;
        this._buttonText = null;

        this._shortcutsBindingIds = [];
        this._changingStorage = Promise.resolve();
        this.clipItemsRadioGroup = [];
        this._filter = 'all';

        let hbox = new St.BoxLayout({
            style_class: 'panel-status-menu-box clipboard-cards-hbox'
        });

        this.hbox = hbox;

        this.icon = new St.Icon({
            icon_name: INDICATOR_ICON,
            style_class: 'system-status-icon clipboard-cards-icon'
        });

        this._buttonText = new St.Label({
            text: _('Text will be here'),
            y_align: Clutter.ActorAlign.CENTER
        });

        this._buttonImgPreview = new St.Bin({
            style_class: 'clipboard-cards-topbar-preview'
        });

        hbox.add_child(this.icon);
        hbox.add_child(this._buttonText);
        hbox.add_child(this._buttonImgPreview);
        this._downArrow = PopupMenu.arrowIcon(St.Side.BOTTOM);
        hbox.add_child(this._downArrow);
        this.add_child(hbox);
        // Writes a setting, so do it before listening for setting changes
        const firstRunSinceBoot = isFirstRunSinceBoot(this.extension.settings);
        this._loadSettings();

        if (CLEAR_ON_BOOT && firstRunSinceBoot) this.store.clearSavedHistory();

        this.dialogManager = new DialogManager();
        this.qrDialogManager = new QRDialogManager();
        this.textServer = new TextServer();
        // The storage folder cannot change before the history is loaded
        this._changingStorage = this._buildMenu().then(() => {
            if (this._destroyed) return;
            this._hasLoaded = true;
            this._updateTopbarLayout();
            this._setupListener();
            this._setupHistoryIntervalClearing();
            return this.#importRequestedFile();
        }).catch(e => console.error(e));
    }

    #updateIndicatorContent(entry) {
        if (this.preventIndicatorUpdate || (TOPBAR_DISPLAY_MODE !== 1 && TOPBAR_DISPLAY_MODE !== 2)) {
            return;
        }

        if (!entry || PRIVATEMODE) {
            this._buttonImgPreview.destroy_all_children();
            this._buttonText.set_text("...")
        } else {
            if (entry.isText()) {
                this._buttonText.set_text(this._truncate(entry.getStringValue(), MAX_TOPBAR_LENGTH));
                this._buttonImgPreview.destroy_all_children();
            }
            else if (entry.isImage()) {
                this._buttonText.set_text('');
                this._buttonImgPreview.destroy_all_children();
                const img = new St.Icon({
                    gicon: Gio.BytesIcon.new(entry.asBytes()),
                    style_class: 'clipboard-cards-img-preview',
                    y_align: Clutter.ActorAlign.CENTER
                });

                // icon only renders properly in setTimeout for some arcane reason
                if (this._imagePreviewTimeout) clearTimeout(this._imagePreviewTimeout);
                this._imagePreviewTimeout = setTimeout(() => this._buttonImgPreview.set_child(img), 0);
            }
        }
    }

    async _buildMenu() {
        const clipHistory = await this.store.read();
        if (this._destroyed) return;

        this.menu.box.add_style_class_name('clipboard-cards-menu');
        this.menu.box.add_child(this.#createHeader());
        this.menu.box.add_child(this.#createFilterChips());

        // The cards. The outer section lets the menu keep track of what is in the scroll view.
        this.historySection = new PopupMenu.PopupMenuSection();
        this.historySection.box.add_style_class_name('clipboard-cards-cards');
        this.historyScrollView = new St.ScrollView({
            style_class: 'clipboard-cards-list vfade',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.EXTERNAL
        });
        this.historyScrollView.add_child(this.historySection.actor);
        this._listSection = new PopupMenu.PopupMenuSection();
        this._listSection.actor.add_child(this.historyScrollView);
        this.menu.addMenuItem(this._listSection);

        this._emptyState = new St.BoxLayout({ style_class: 'clipboard-cards-empty', ...VERTICAL });
        this._emptyState.add_child(new St.Icon({
            icon_name: INDICATOR_ICON,
            x_align: Clutter.ActorAlign.CENTER
        }));
        this._emptyStateLabel = new St.Label({ x_align: Clutter.ActorAlign.CENTER });
        this._emptyState.add_child(this._emptyStateLabel);
        this.menu.box.add_child(this._emptyState);

        this.menu.box.add_child(this.#createFooter());

        this.menu.connect('open-state-changed', (self, open) => {
            if (open) {
                this.clipItemsRadioGroup.forEach(card => card.updateDetails());
                this.searchEntry.set_text('');
                this.#setFilter('all');
            }

            if (this._setFocusOnOpenTimeout) clearTimeout(this._setFocusOnOpenTimeout);
            this._setFocusOnOpenTimeout = open ? setTimeout(() => {
                global.stage.set_key_focus(this.searchEntry.visible ?
                    this.searchEntry : this.privateModeButton);
            }, 50) : null;
        });

        clipHistory.forEach(entry => this._addEntry(entry));

        // Private mode outlives a screen lock, and must not touch the clipboard
        if (PRIVATEMODE) {
            this.hbox.add_style_class_name('private-mode');
        }
        else {
            await this.#findCurrentItem();
            if (this._destroyed) return;
        }

        this.#updateVisibility();
        this.#reportLoading();
    }

    /* Continue with what is on the clipboard. This also runs after every screen lock. */
    async #findCurrentItem() {
        if (this.extension.clipboard.get_mimetypes(CLIPBOARD_TYPE).length === 0) {
            // After a login. Bring back the last item.
            const newest = this.clipItemsRadioGroup.at(-1);
            if (newest) this._selectMenuItem(newest);
            return;
        }

        // Do not replace or record anything else, because it may come from an excluded app
        const entry = await this.#getClipboardContent();
        if (this._destroyed) return;
        const card = entry && this.clipItemsRadioGroup.find(other => other.entry.equals(entry));
        this._clipboardHasOther = !card;
        if (card) this._selectMenuItem(card, false);
        else this.#updateIndicatorContent(null);
    }

    /* Search and the private mode toggle. In private mode a notice replaces the search. */
    #createHeader() {
        const header = new St.BoxLayout({ style_class: 'clipboard-cards-header' });

        this.searchEntry = new St.Entry({
            name: 'searchEntry',
            style_class: 'clipboard-cards-search',
            can_focus: true,
            hint_text: _('Type here to search...'),
            track_hover: true,
            x_expand: true,
            primary_icon: new St.Icon({ icon_name: 'edit-find-symbolic' })
        });
        this.searchEntry.get_clutter_text().connect(
            'text-changed',
            this._onSearchTextChanged.bind(this)
        );
        header.add_child(this.searchEntry);

        this._privateBanner = new St.BoxLayout({
            style_class: 'clipboard-cards-private-banner',
            ...VERTICAL,
            x_expand: true
        });
        this._privateBanner.add_child(new St.Label({
            style_class: 'clipboard-cards-private-banner-title',
            text: _('Not recording')
        }));
        this._privateBanner.add_child(new St.Label({
            text: _('What you copy is not being saved')
        }));
        header.add_child(this._privateBanner);

        this.privateModeButton = new St.Button({
            style_class: 'clipboard-cards-private-button',
            can_focus: true,
            toggle_mode: true,
            checked: PRIVATEMODE,
            accessible_name: _('Private mode'),
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({ icon_name: 'view-conceal-symbolic' })
        });
        this.privateModeButton.connect('notify::checked', this._onPrivateModeSwitch.bind(this));
        header.add_child(this.privateModeButton);

        return header;
    }

    #createFilterChips() {
        const names = {
            all: _('All'),
            pinned: _('Pinned'),
            [ContentType.LINK]: _('Links'),
            [ContentType.IMAGE]: _('Images'),
            [ContentType.CODE]: _('Code')
        };

        const box = new St.BoxLayout({ style_class: 'clipboard-cards-chips' });
        this.filterChips = {};
        for (const [filter, label] of Object.entries(names)) {
            const chip = new St.Button({ style_class: 'clipboard-cards-chip', can_focus: true, label });
            chip.connect('clicked', () => this.#setFilter(filter));
            this.filterChips[filter] = chip;
            box.add_child(chip);
        }

        // Long translations scroll sideways instead of widening the menu
        this._chipsView = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER
        });
        this._chipsView.add_child(box);
        return this._chipsView;
    }

    #setFilter(filter) {
        this._filter = filter;
        for (const [name, chip] of Object.entries(this.filterChips)) {
            if (name === filter) chip.add_style_pseudo_class('checked');
            else chip.remove_style_pseudo_class('checked');
        }
        this.#updateVisibility();
    }

    #createFooter() {
        const footer = new St.BoxLayout({ style_class: 'clipboard-cards-footer' });

        const addButton = (iconName, name, showName, onClicked) => {
            const content = new St.BoxLayout();
            content.add_child(new St.Icon({
                icon_name: iconName,
                y_align: Clutter.ActorAlign.CENTER
            }));
            if (showName) {
                content.add_child(new St.Label({ text: name, y_align: Clutter.ActorAlign.CENTER }));
            }
            const button = new St.Button({
                style_class: 'clipboard-cards-footer-button',
                can_focus: true,
                accessible_name: name,
                child: content
            });
            button.connect('clicked', onClicked);
            footer.add_child(button);
            return button;
        };

        this.receiveButton = addButton('folder-download-symbolic', _('Receive Text'), true,
            () => this._openClipboardSync());

        this.clearButton = addButton('edit-clear-all-symbolic', _('Clear history'), true, () => {
            this.menu.close();
            this._removeAll();
        });

        // Time left until the history is cleared automatically
        this.timerLabel = new St.Label({
            style: 'font-family: monospace;',
            y_align: Clutter.ActorAlign.CENTER
        });
        this.clearButton.child.add_child(this.timerLabel);
        this.resetTimerButton = addButton('view-refresh-symbolic', _('Restart timer'), false,
            () => this._scheduleNextHistoryClear());

        footer.add_child(new St.Widget({ x_expand: true }));

        this.settingsButton = addButton('preferences-system-symbolic', _('Settings'), false, () => {
            this.menu.close();
            this._openSettings();
        });

        return footer;
    }

    /* Show what fits the current state: the cards that match, or why there are none */
    #updateVisibility() {
        const matchesSearch = this.#createMatcher(this.searchEntry.get_text());
        const matchesFilter = card => {
            switch (this._filter) {
                case 'all': return true;
                case 'pinned': return card.entry.isFavorite();
                default: return card.contentType === this._filter;
            }
        };

        let anyVisible = false;
        for (const card of this.clipItemsRadioGroup) {
            card.visible = matchesFilter(card) && matchesSearch(card.clipContents);
            anyVisible ||= card.visible;
        }

        const hasHistory = this.clipItemsRadioGroup.length > 0;
        this._privateBanner.visible = PRIVATEMODE;
        this.searchEntry.visible = !PRIVATEMODE && hasHistory;
        this._chipsView.visible = !PRIVATEMODE && hasHistory;
        this._listSection.actor.visible = !PRIVATEMODE && anyVisible;
        this.clearButton.visible = !PRIVATEMODE && hasHistory;
        this._emptyState.visible = !PRIVATEMODE && !anyVisible;
        this._emptyStateLabel.text = hasHistory ? _('Nothing found') : _('Clipboard is empty');

        // Keep the toggle on the right when there is nothing next to it
        this.privateModeButton.x_expand = !PRIVATEMODE && !hasHistory;
        this.privateModeButton.x_align = Clutter.ActorAlign.END;
    }

    _onSearchTextChanged() {
        this.#updateVisibility();
    }

    #createMatcher(query) {
        if (query === '') return () => true;

        if (REGEX_SEARCH) {
            try {
                // 'm' so that ^ and $ match on every line of multiline content
                const regex = new RegExp(query, CASE_SENSITIVE_SEARCH ? 'm' : 'mi');
                return text => regex.test(text);
            }
            catch (e) {
                // Not a valid pattern (yet), e.g. while still typing: search for it literally
            }
        }

        if (CASE_SENSITIVE_SEARCH) return text => text.includes(query);

        const lowerCaseQuery = query.toLowerCase();
        return text => text.toLowerCase().includes(lowerCaseQuery);
    }

    _truncate(string, length) {
        let shortened = string.replace(/\s+/g, ' ');

        let chars = [...shortened]
        if (chars.length > length)
            shortened = chars.slice(0, length - 1).join('') + '...';

        return shortened;
    }

    /* Move the focus to the card below, or above if this is the last one */
    #focusNeighbour(card) {
        const cards = this._getAllIMenuItems().filter(item => item.visible);
        const index = cards.indexOf(card);
        const neighbour = cards[index + 1] ?? cards[index - 1] ?? this.privateModeButton;
        neighbour.grab_key_focus();
    }

    #getCardPreferences() {
        return { previewLines: PREVIEW_LINES, alwaysShowActions: ALWAYS_SHOW_ACTIONS };
    }

    #chooseItem(card) {
        this._onMenuItemSelectedAndMenuClose(card);
        if (PASTE_ON_SELECT) this.#pasteItem(card);
    }

    _addEntry(entry, autoSelect, autoSetClip) {
        const card = new ClipCard(entry, this.#getCardPreferences(), {
            onPin: () => this._favoriteToggle(card),
            onPaste: () => this.#pasteItem(card),
            onShare: () => this.#shareText(card),
            onDelete: () => this._removeEntry(card, 'delete')
        });

        card.connect('activate', () => this.#chooseItem(card));
        card.connect('key-focus-in', () => {
            AnimationUtils.ensureActorVisibleInScrollView(this.historyScrollView, card);
        });
        card.connect('key-press-event', (actor, event) => {
            switch (event.get_key_symbol()) {
                case Clutter.KEY_Delete:
                    this.#focusNeighbour(card);
                    this._removeEntry(card, 'delete');
                    return Clutter.EVENT_STOP;
                case Clutter.KEY_p:
                    this._favoriteToggle(card);
                    return Clutter.EVENT_STOP;
                case Clutter.KEY_v:
                    this.#pasteItem(card);
                    return Clutter.EVENT_STOP;
                case Clutter.KEY_KP_Enter:
                case Clutter.KEY_Return:
                    this.#chooseItem(card);
                    return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this.clipItemsRadioGroup.push(card);
        this.historySection.addMenuItem(card, 0);

        if (autoSelect === true) {
            this._selectMenuItem(card, autoSetClip);
        }
        return card;
    }

    _favoriteToggle(card) {
        card.entry.favorite = !card.entry.isFavorite();
        card.updateDetails();
        this._saveHistory();
        this.#updateVisibility();
    }

    #shareText(card) {
        const text = card.entry.getStringValue();
        const link = findLink(text);
        if (!link) return this.#startSharing(text, false);

        // The phone opens it without needing this computer
        this.#openQRDialog(link, {
            hint: _('Scan to open the link on your phone'),
            startTextPage: () => this.#startServer(text, false)
        });
    }

    _openClipboardSync() {
        return this.#startSharing('', true);
    }

    /* Start the server. Resolves to its address, or null without a network. */
    async #startServer(text, receiveOnly) {
        let url = null;
        try {
            url = await this.textServer.start(text, received => this.#handleReceivedText(received), receiveOnly);
        }
        catch (e) {
            console.error('Failed to share with the phone:', e);
        }

        if (!this._destroyed) return url;
        this.textServer.stop();
        return null;
    }

    /* Show a QR code with the address of a page that shows the text, or that sends some to this computer */
    async #startSharing(text, receiveOnly) {
        // A second click would replace the server of the first
        if (this._isStartingToShare) return;
        this._isStartingToShare = true;
        const url = await this.#startServer(text, receiveOnly);
        this._isStartingToShare = false;
        if (this._destroyed) return;

        if (url) {
            this.#openQRDialog(url);
        }
        else if (text && fitsInQRCode(text)) {
            this.#openQRDialog(text, { hint: _('No network. The QR code holds the text itself.') });
        }
        else {
            // Not a notification: those are off in private mode
            this.#openQRDialog(null, { hint: _('Cannot connect to a phone. Are you connected to a network?') });
        }
    }

    #openQRDialog(content, options) {
        this.menu.close();
        this.qrDialogManager.open(content, this.textServer, options);
    }

    #handleReceivedText(text) {
        if (!text) return;

        // Copy to clipboard
        const clipboard = St.Clipboard.get_default();
        clipboard.set_text(CLIPBOARD_TYPE, text);

        // Not a notification: those are off in private mode
        this.qrDialogManager.showReceived(text);
    }

    _confirmRemoveAll() {
        const title = _("Clear all?");
        const message = _("Are you sure you want to delete all clipboard items?");
        const sub_message = _("This operation cannot be undone.");

        this.dialogManager.open(title, message, sub_message, _("Clear"), _("Cancel"), () => {
            this._clearHistory();
        }
        );
    }

    _clearHistory(invokedAutomatically = false) {
        // Don't remove pinned items
        this.clipItemsRadioGroup.filter(card => !card.entry.isFavorite()).forEach(mItem => {
            if (KEEP_SELECTED_ON_CLEAR === false || !mItem.currentlySelected) {
                this._removeEntry(mItem, 'delete');
            }
        });
        this.store.forgetUnreadableItems();
        this._saveHistory();

        if (!invokedAutomatically) {
            this._showNotification(_("Clipboard history cleared"));
        }
        else {
            this._showNotification(_("Clipboard history cleared automatically"));
        }
    }

    _removeAll() {
        if (PRIVATEMODE) return;
        var that = this;

        if (CONFIRM_ON_CLEAR) {
            that._confirmRemoveAll();
        } else {
            that._clearHistory();
        }
    }

    _removeEntry(menuItem, event, afterCopy = false) {
        let itemIdx = this.clipItemsRadioGroup.indexOf(menuItem);

        // Not if something that is not in the history was copied since, for example in private mode
        if (event === 'delete' && menuItem.currentlySelected && !this._clipboardHasOther) {
            this.#clearClipboard();
        }

        menuItem.destroy();
        this.clipItemsRadioGroup.splice(itemIdx, 1);

        this._saveHistory(afterCopy);
        this.#updateVisibility();
    }

    _removeOldestEntries(afterCopy = false) {
        const unpinned = this.clipItemsRadioGroup.filter(card => !card.entry.isFavorite());
        unpinned.slice(0, Math.max(0, unpinned.length - MAX_REGISTRY_LENGTH))
            .forEach(card => this._removeEntry(card, 'too old', afterCopy));
    }

    _onMenuItemSelected(menuItem, autoSet) {
        this.clipItemsRadioGroup.forEach(card => card.setCurrent(card === menuItem));
        if (autoSet !== false) this.#updateClipboard(menuItem.entry);
    }

    _selectMenuItem(menuItem, autoSet) {
        this._onMenuItemSelected(menuItem, autoSet);
        this.#updateIndicatorContent(menuItem.entry);
    }

    _onMenuItemSelectedAndMenuClose(menuItem, autoSet) {
        this._onMenuItemSelected(menuItem, autoSet);
        this.menu.close();
    }

    /**
     * @param {boolean} [onlyAdded] - Nothing was deleted, pinned or unpinned
     */
    _saveHistory(onlyAdded = false) {
        return this.store.write(this.clipItemsRadioGroup.map(card => card.entry), { onlyAdded }).catch(e => {
            console.error('Clipboard Cards: Failed to save the history');
            console.error(e);
        });
    }

    /** Resolves when nothing is being read from or written to any storage folder anymore */
    settleStores() {
        return Promise.all([this.store, this._nextStore].map(store => store?.settle()));
    }

    #onStorageLocationChanged() {
        // One after the other, because two settings make up the location
        this._changingStorage = this._changingStorage
            .then(() => this.#applyStorageLocation())
            .catch(e => {
                console.warn(`Clipboard history stays in ${this.store.folder}: ${e.message}`);
                this._showNotification(_('The storage folder cannot be used'));
            });
    }

    async #applyStorageLocation() {
        const previous = this.store;
        const next = new HistoryStore(this.extension.settings, this.extension.uuid);
        if (this._destroyed || next.folder === previous.folder) return;
        this._nextStore = next;

        if (next.hasSavedHistory()) {
            // Never overwrite a history. Use the one in the folder, and leave the other where it is.
            await previous.finishSaving();
            const entries = await next.read();
            if (this._destroyed) return;
            this.store = next;
            this.#replaceHistory(entries);
            this.#reportLoading();
        }
        else {
            await next.write(this.clipItemsRadioGroup.map(card => card.entry));
            if (this._destroyed) return;
            this.store = next;
            try {
                // Again, in case something was copied in the meantime
                await next.write(this.clipItemsRadioGroup.map(card => card.entry));
            }
            catch (e) {
                console.error('Clipboard Cards: Failed to save the history, so it also stays in the old folder', e);
                return;
            }
            await previous.finishSaving();
            // Something that could not be read is only in the old place
            if (previous.isFullyLoaded) previous.clearAfterMove();
        }
    }

    #reportLoading() {
        const { problem, foundDamagedFile, importReport, newlyMissingPins } = this.store;
        if (problem) {
            this._showNotification({
                [Problem.UNREADABLE]: _('The history file cannot be opened. New items will not be saved.'),
                [Problem.NEWER_VERSION]: _('The history was saved by a newer version. New items will not be saved.'),
                [Problem.NO_FOLDER]: _('The storage folder is missing. New items will not be saved.')
            }[problem]);
        }
        else if (foundDamagedFile) {
            this._showNotification(_('The history file was damaged. A copy of it is in the storage folder.'));
        }
        else if (newlyMissingPins > 0) {
            this._showNotification(_('Pinned items whose files are missing: %d. They come back if the files do within 30 days.')
                .replace('%d', newlyMissingPins));
        }
        else if (importReport) {
            this.#reportImport(importReport);
        }
    }

    #reportImport({ failed, total, unreadable, duplicates, overLimit }) {
        if (failed) {
            this._showNotification(_('The old history cannot be imported. Its files were not changed.'));
            return;
        }

        const lines = [_('Items imported: %d').replace('%d', total - unreadable - duplicates - overLimit)];
        if (duplicates > 0) lines.push(_('Already in the history: %d').replace('%d', duplicates));
        if (overLimit > 0) lines.push(_('Over the history size: %d').replace('%d', overLimit));
        if (unreadable > 0) lines.push(_('Missing or damaged: %d').replace('%d', unreadable));
        this._showNotification(lines.join('\n'));
    }

    /* The settings window asks for this by writing the path of a file into a setting */
    async #importRequestedFile() {
        const { settings } = this.extension;
        const path = settings.get_string(PrefsFields.IMPORT_REQUEST);
        if (path === '') return;
        // Before reading it, so that a file that crashes the shell does not do so at every login
        settings.set_string(PrefsFields.IMPORT_REQUEST, '');

        let report = { failed: true };
        try {
            if (this.store.problem) throw new Error('nothing can be saved');
            const { entries: added, total, unreadable } = await readHistoryFile(path);
            if (this._destroyed) {
                // The screen was locked. Continue afterwards.
                settings.set_string(PrefsFields.IMPORT_REQUEST, path);
                return;
            }
            const { entries: merged, duplicates } = mergeEntries(this.clipItemsRadioGroup.map(card => card.entry), added);
            const entries = limitEntries(merged, MAX_REGISTRY_LENGTH);
            this.#replaceHistory(entries);
            // The user may delete the file after this, so only report success once everything is on disk
            await this.store.write(entries);
            report = { total, unreadable, duplicates, overLimit: merged.length - entries.length };
        }
        catch (e) {
            console.warn(`${path} cannot be imported: ${e.message}`);
        }
        if (!this._destroyed) this.#reportImport(report);
    }

    #replaceHistory(entries) {
        const current = this._getCurrentlySelectedItem()?.entry;
        this.clipItemsRadioGroup.splice(0).forEach(card => card.destroy());
        entries.forEach(entry => this._addEntry(entry));

        const card = this.clipItemsRadioGroup.find(({ entry }) => current?.equals(entry));
        if (card) this._selectMenuItem(card, false);
        this.#updateVisibility();
    }

    async _onSelectionChange(selection, selectionType, selectionSource) {
        if (selectionType === Meta.SelectionType.SELECTION_CLIPBOARD) {
            this._refreshIndicator();
        }
    }

    async _refreshIndicator() {
        const focussedWindow = Shell.Global.get().display.focusWindow;
        if (PRIVATEMODE || (focussedWindow && this.#isExcluded(focussedWindow))) {
            // A read that is still going on may return what was just copied here
            this._discardRead = true;
            this._refreshAgain = false;
            this._clipboardHasOther = true;
            return;
        }

        // If something is being read right now, it may already be outdated
        this._refreshAgain = true;
        if (this.#refreshInProgress) return;
        this.#refreshInProgress = true;

        try {
            while (this._refreshAgain) {
                this._refreshAgain = false;
                this._discardRead = false;
                const entry = await this.#getClipboardContent();
                if (this._destroyed) return;
                // If something else was copied meanwhile, this may be a mix of both, so read again
                if (this._discardRead || this._refreshAgain) continue;
                this._clipboardHasOther = !entry;
                if (entry) this.#recordCopy(entry);
            }
        }
        catch (e) {
            console.error(' Clipboard Cards: Failed to refresh indicator');
            console.error(e);
        }
        finally {
            this.#refreshInProgress = false;
        }
    }

    #recordCopy(entry) {
        const existing = this.clipItemsRadioGroup.find(card => card.entry.equals(entry));
        if (existing) {
            this._selectMenuItem(existing, false);
            if (MOVE_ITEM_FIRST) this._moveItemFirst(existing);
            return;
        }

        const card = this._addEntry(entry, true, false);
        this.#updateVisibility();
        this._saveHistory(true);
        this._removeOldestEntries(true);
        if (NOTIFY_ON_COPY) {
            this._showNotification(_("Copied to clipboard"), notif => {
                notif.addAction(_('Cancel'), () => this.#cancelCopy(card));
            });
        }
    }

    /* An app is known by several names. Settings may hold any of them: the launcher when
       it was picked from the list, or a window class when it was typed in. */
    #isExcluded(window) {
        const normalize = name => name.toLowerCase().replace(/\.desktop$/, '');
        const excluded = EXCLUDED_APPS.map(normalize);
        const names = [
            Shell.WindowTracker.get_default().get_window_app(window)?.get_id(),
            window.get_wm_class(),
            window.get_wm_class_instance(),
            window.get_gtk_application_id(),
            window.get_sandboxed_app_id()
        ];
        return names.some(name => name && excluded.includes(normalize(name)));
    }

    _moveItemFirst(card) {
        const cards = this.clipItemsRadioGroup;
        cards.push(...cards.splice(cards.indexOf(card), 1));
        this.historySection.moveMenuItem(card, 0);
        card.entry.timestamp = Date.now();
        card.updateDetails();
        this._saveHistory(true);
    }

    _getCurrentlySelectedItem() {
        return this.clipItemsRadioGroup.find(item => item.currentlySelected);
    }

    _getAllIMenuItems() {
        return this.historySection._getMenuItems();
    }

    _setupListener() {
        const metaDisplay = Shell.Global.get().get_display();
        const selection = metaDisplay.get_selection();
        this._setupSelectionTracking(selection);
    }

    _setupSelectionTracking(selection) {
        this.selection = selection;
        this._selectionOwnerChangedId = selection.connect('owner-changed', (selection, selectionType, selectionSource) => {
            this._onSelectionChange(selection, selectionType, selectionSource);
        });
    }

    _setupHistoryIntervalClearing() {
        this.extension.settings.connectObject(
            `changed::${PrefsFields.CLEAR_HISTORY_INTERVAL}`, () => this._scheduleNextHistoryClear(),
            `changed::${PrefsFields.CLEAR_HISTORY_ON_INTERVAL}`, () => this._scheduleNextHistoryClear(),
            this);

        // Go on with the time from before a screen lock or restart
        if (CLEAR_HISTORY_ON_INTERVAL && NEXT_HISTORY_CLEAR !== -1) this.#startClearTimer();
        else this._scheduleNextHistoryClear();
    }

    /* Start the full interval again, or stop if it is turned off */
    _scheduleNextHistoryClear() {
        this._fetchSettings();
        NEXT_HISTORY_CLEAR = CLEAR_HISTORY_ON_INTERVAL ?
            Math.ceil(Date.now() / 1000) + CLEAR_HISTORY_INTERVAL * 60 : -1;
        this.extension.settings.set_int(PrefsFields.NEXT_HISTORY_CLEAR, NEXT_HISTORY_CLEAR);
        this.#startClearTimer();
    }

    #startClearTimer() {
        clearInterval(this._timerIntervalId);
        this._timerIntervalId = null;

        this.resetTimerButton.visible = CLEAR_HISTORY_ON_INTERVAL;
        this.timerLabel.visible = CLEAR_HISTORY_ON_INTERVAL;
        if (!CLEAR_HISTORY_ON_INTERVAL) return;

        // Looks at the clock every second, because one long timeout would not count time asleep
        this._timerIntervalId = setInterval(() => this.#onClearTimerTick(), 1000);
        this.#onClearTimerTick();
    }

    #onClearTimerTick() {
        const timeLeft = NEXT_HISTORY_CLEAR - Math.ceil(Date.now() / 1000);
        if (timeLeft <= 0) {
            this._clearHistory(true);
            this._scheduleNextHistoryClear();
            return;
        }

        const hours = Math.floor(timeLeft / 3600);
        const minutes = Math.floor((timeLeft % 3600) / 60);
        this.timerLabel.text = `${hours > 0 ? `${hours}h ` : ''}${minutes > 0 ? `${minutes}m ` : ''}${timeLeft % 60}s`;
    }

    _openSettings() {
        this.extension.openSettings();
    }

    _initNotifSource() {
        if (!this._notifSource) {
            this._notifSource = new MessageTray.Source({
                title: 'Clipboard Cards',
                'icon-name': INDICATOR_ICON
            });

            this._notifSource.connect('destroy', () => {
                this._notifSource = null;
            });

            Main.messageTray.add(this._notifSource);
        }
    }

    /* Undo a copy: go back to the item before it */
    #cancelCopy(card) {
        const cards = this.clipItemsRadioGroup;
        const index = cards.indexOf(card);
        if (index < 0) return; // Deleted in the meantime

        if (card.currentlySelected) {
            const previous = cards[index - 1] ?? cards[index + 1];
            if (previous) this._selectMenuItem(previous);
            else this.#clearClipboard();
        }
        this._removeEntry(card);
    }

    _showNotification(message, transformFn) {
        const dndOn = () =>
            !Main.panel.statusArea.dateMenu._indicator._settings.get_boolean(
                'show-banners',
            );
        if (PRIVATEMODE || dndOn()) {
            return;
        }

        let notification = null;

        this._initNotifSource();

        if (this._notifSource.count === 0) {
            notification = new MessageTray.Notification({
                source: this._notifSource,
                body: message,
                'is-transient': true
            });
        }
        else {
            notification = this._notifSource.notifications[0];
            notification.body = message;
            notification.clearActions();
        }

        if (typeof transformFn === 'function') {
            transformFn(notification);
        }

        this._notifSource.addNotification(notification);
    }

    togglePrivateMode() {
        this.privateModeButton.checked = !this.privateModeButton.checked;
    }

    _onPrivateModeSwitch() {
        let that = this;
        PRIVATEMODE = this.privateModeButton.checked;
        // The history is hidden in private mode, because the selected item will not reflect the clipboard
        this.#updateVisibility();
        // If we get out of private mode then we restore the clipboard to old state
        if (!PRIVATEMODE) {
            let selectList = this.clipItemsRadioGroup.filter((item) => !!item.currentlySelected);

            if (selectList.length) {
                this._selectMenuItem(selectList[0]);
            } else {
                // Nothing to return to, let's empty it instead
                this.#clearClipboard();
            }

            this.hbox.remove_style_class_name('private-mode');
        } else {
            this.hbox.add_style_class_name('private-mode');
            this.#updateIndicatorContent(null);
        }
    }

    _loadSettings() {
        this._settingsChangedId = this.extension.settings.connect('changed',
            this._onSettingsChange.bind(this));
        this.extension.settings.connectObject(
            `changed::${PrefsFields.USE_CUSTOM_STORAGE}`, () => this.#onStorageLocationChanged(),
            `changed::${PrefsFields.CUSTOM_STORAGE_PATH}`, () => this.#onStorageLocationChanged(),
            `changed::${PrefsFields.IMPORT_REQUEST}`, () => {
                // After anything that is still being loaded or moved
                this._changingStorage = this._changingStorage.then(() => this.#importRequestedFile());
            },
            // Otherwise the other items would stay on disk until something is copied
            `changed::${PrefsFields.CACHE_ONLY_FAVORITE}`, () => {
                this._fetchSettings();
                if (this._hasLoaded) this._saveHistory();
            },
            this);

        this._fetchSettings();

        if (ENABLE_KEYBINDING)
            this._bindShortcuts();
    }

    _fetchSettings() {
        const { settings } = this.extension;
        MAX_REGISTRY_LENGTH = settings.get_int(PrefsFields.HISTORY_SIZE);
        MOVE_ITEM_FIRST = settings.get_boolean(PrefsFields.MOVE_ITEM_FIRST);
        NOTIFY_ON_COPY = settings.get_boolean(PrefsFields.NOTIFY_ON_COPY);
        NOTIFY_ON_CYCLE = settings.get_boolean(PrefsFields.NOTIFY_ON_CYCLE);
        CONFIRM_ON_CLEAR = settings.get_boolean(PrefsFields.CONFIRM_ON_CLEAR);
        ENABLE_KEYBINDING = settings.get_boolean(PrefsFields.ENABLE_KEYBINDING);
        MAX_TOPBAR_LENGTH = settings.get_int(PrefsFields.TOPBAR_PREVIEW_SIZE);
        TOPBAR_DISPLAY_MODE = settings.get_int(PrefsFields.TOPBAR_DISPLAY_MODE_ID);
        CLEAR_ON_BOOT = settings.get_boolean(PrefsFields.CLEAR_ON_BOOT);
        PASTE_ON_SELECT = settings.get_boolean(PrefsFields.PASTE_ON_SELECT);
        DISABLE_DOWN_ARROW = settings.get_boolean(PrefsFields.DISABLE_DOWN_ARROW);
        STRIP_TEXT = settings.get_boolean(PrefsFields.STRIP_TEXT);
        KEEP_SELECTED_ON_CLEAR = settings.get_boolean(PrefsFields.KEEP_SELECTED_ON_CLEAR);
        PREVIEW_LINES = settings.get_int(PrefsFields.PREVIEW_LINES);
        ALWAYS_SHOW_ACTIONS = settings.get_int(PrefsFields.SHOW_ACTIONS) === 1;
        CACHE_IMAGES = settings.get_boolean(PrefsFields.CACHE_IMAGES);
        EXCLUDED_APPS = settings.get_strv(PrefsFields.EXCLUDED_APPS);
        CLEAR_HISTORY_ON_INTERVAL = settings.get_boolean(PrefsFields.CLEAR_HISTORY_ON_INTERVAL);
        CLEAR_HISTORY_INTERVAL = settings.get_int(PrefsFields.CLEAR_HISTORY_INTERVAL);
        NEXT_HISTORY_CLEAR = settings.get_int(PrefsFields.NEXT_HISTORY_CLEAR);
        CASE_SENSITIVE_SEARCH = settings.get_boolean(PrefsFields.CASE_SENSITIVE_SEARCH);
        REGEX_SEARCH = settings.get_boolean(PrefsFields.REGEX_SEARCH);
    }

    _onSettingsChange() {
        try {
            var that = this;

            // Load the settings into variables
            that._fetchSettings();

            // Remove old entries in case the registry size changed
            that._removeOldestEntries();

            this._getAllIMenuItems().forEach(card => card.setPreferences(this.#getCardPreferences()));

            //update topbar
            this._updateTopbarLayout();
            // Not what is on the clipboard: it may come from an excluded app or a password manager
            this.#updateIndicatorContent(this._getCurrentlySelectedItem()?.entry);

            // Bind or unbind shortcuts
            if (ENABLE_KEYBINDING)
                that._bindShortcuts();
            else
                that._unbindShortcuts();
        } catch (e) {
            console.error('Clipboard Cards: Failed to update registry');
            console.error(e);
        }
    }

    _bindShortcuts() {
        this._unbindShortcuts();
        this._bindShortcut(PrefsFields.BINDING_CLEAR_HISTORY, this._removeAll);
        this._bindShortcut(PrefsFields.BINDING_PREV_ENTRY, this._previousEntry);
        this._bindShortcut(PrefsFields.BINDING_NEXT_ENTRY, this._nextEntry);
        this._bindShortcut(PrefsFields.BINDING_TOGGLE_MENU, this._toggleMenu);
        this._bindShortcut(PrefsFields.BINDING_PRIVATE_MODE, this.togglePrivateMode);
    }

    _unbindShortcuts() {
        this._shortcutsBindingIds.forEach(
            (id) => Main.wm.removeKeybinding(id)
        );

        this._shortcutsBindingIds = [];
    }

    _bindShortcut(name, cb) {
        var ModeType = Shell.hasOwnProperty('ActionMode') ?
            Shell.ActionMode : Shell.KeyBindingMode;

        Main.wm.addKeybinding(
            name,
            this.extension.settings,
            Meta.KeyBindingFlags.NONE,
            ModeType.ALL,
            cb.bind(this)
        );

        this._shortcutsBindingIds.push(name);
    }

    _updateTopbarLayout() {
        const [ICON, CONTENT, BOTH, NEITHER] = [0, 1, 2, 3];
        const showsContent = [CONTENT, BOTH].includes(TOPBAR_DISPLAY_MODE);
        this.icon.visible = [ICON, BOTH].includes(TOPBAR_DISPLAY_MODE);
        this._buttonText.visible = showsContent;
        this._buttonImgPreview.visible = showsContent;
        this._downArrow.visible = !DISABLE_DOWN_ARROW;
        this.visible = TOPBAR_DISPLAY_MODE !== NEITHER;
    }

    _disconnectSettings() {
        if (!this._settingsChangedId)
            return;

        this.extension.settings.disconnectObject(this);
        this.extension.settings.disconnect(this._settingsChangedId);
        this._settingsChangedId = null;
    }

    _disconnectSelectionListener() {
        if (!this._selectionOwnerChangedId)
            return;

        this.selection.disconnect(this._selectionOwnerChangedId);
    }

    _clearDelayedSelectionTimeout() {
        if (this._delayedSelectionTimeoutId) {
            clearInterval(this._delayedSelectionTimeoutId);
        }
    }

    _selectEntryWithDelay(card) {
        this._selectMenuItem(card, false);

        this._delayedSelectionTimeoutId = setTimeout(() => {
            this._delayedSelectionTimeoutId = null;
            // Unless it was deleted or something else was copied in the meantime
            if (!this._clipboardHasOther && card.currentlySelected && this.clipItemsRadioGroup.includes(card))
                this._selectMenuItem(card);
        }, DELAYED_SELECTION_TIMEOUT);
    }

    _previousEntry() {
        this.#cycle(-1);
    }

    _nextEntry() {
        this.#cycle(1);
    }

    /* Select the next (1) or previous (-1) item, starting over at the end */
    #cycle(step) {
        const cards = this._getAllIMenuItems();
        if (PRIVATEMODE || cards.length === 0) return;

        this._clearDelayedSelectionTimeout();
        const current = cards.findIndex(card => card.currentlySelected);
        // Without a current item, because it was deleted, start with the newest
        const index = current < 0 ? 0 : (current + step + cards.length) % cards.length;
        const card = cards[index];

        if (NOTIFY_ON_CYCLE) {
            const text = card.entry.getStringValue().slice(0, NOTIFICATION_LENGTH);
            this._showNotification(`${index + 1} / ${cards.length}: ${text}`);
        }
        if (MOVE_ITEM_FIRST) this._selectEntryWithDelay(card);
        else this._selectMenuItem(card);
    }

    _toggleMenu() {
        this.menu.toggle();
    }

    #pasteItem(menuItem) {
        this.menu.close();
        // When pasting several items in a row, go back to the one from before the first
        if (this._pastingResetTimeout) clearTimeout(this._pastingResetTimeout);
        else this._selectedBeforePaste = this._getCurrentlySelectedItem();
        const previous = this._selectedBeforePaste;
        this.preventIndicatorUpdate = true;
        this.#updateClipboard(menuItem.entry);
        this._pastingKeypressTimeout = setTimeout(() => {
            if (this.keyboard.purpose === Clutter.InputContentPurpose.TERMINAL) {
                this.keyboard.press(Clutter.KEY_Control_L);
                this.keyboard.press(Clutter.KEY_Shift_L);
                this.keyboard.press(Clutter.KEY_Insert);
                this.keyboard.release(Clutter.KEY_Insert);
                this.keyboard.release(Clutter.KEY_Shift_L);
                this.keyboard.release(Clutter.KEY_Control_L);
            }
            else {
                this.keyboard.press(Clutter.KEY_Shift_L);
                this.keyboard.press(Clutter.KEY_Insert);
                this.keyboard.release(Clutter.KEY_Insert);
                this.keyboard.release(Clutter.KEY_Shift_L);
            }

        }, 50);

        this._pastingResetTimeout = setTimeout(() => {
            this._pastingResetTimeout = null;
            this.preventIndicatorUpdate = false;

            // Unless something else was copied in the meantime, or the item was deleted
            const current = this._getCurrentlySelectedItem();
            const undisturbed = !this._clipboardHasOther && (current === menuItem || current === previous);
            if (undisturbed && this.clipItemsRadioGroup.includes(previous)) this.#updateClipboard(previous.entry);
            else if (current) this.#updateIndicatorContent(current.entry);
        }, PASTE_RESTORE_DELAY);
    }

    #clearTimeouts() {
        if (this._imagePreviewTimeout) clearTimeout(this._imagePreviewTimeout);
        if (this._setFocusOnOpenTimeout) clearTimeout(this._setFocusOnOpenTimeout);
        if (this._pastingKeypressTimeout) clearTimeout(this._pastingKeypressTimeout);
        if (this._pastingResetTimeout) clearTimeout(this._pastingResetTimeout);
        if (this._timerIntervalId) clearInterval(this._timerIntervalId);
    }

    #clearClipboard() {
        this.extension.clipboard.set_text(CLIPBOARD_TYPE, "");
        this.#updateIndicatorContent(null);
    }

    #updateClipboard(entry) {
        this._clipboardHasOther = false;
        this.extension.clipboard.set_content(CLIPBOARD_TYPE, entry.mimetype(), entry.asBytes());
        this.#updateIndicatorContent(entry);
    }

    /* Password managers mark what they copy */
    async #isPassword() {
        const { clipboard } = this.extension;
        if (!clipboard.get_mimetypes(CLIPBOARD_TYPE).includes(PASSWORD_HINT)) return false;

        return new Promise(resolve => {
            clipboard.get_content(CLIPBOARD_TYPE, PASSWORD_HINT, (_clipboard, bytes) => {
                // The bytes are freed after this callback. Reading them later crashes the shell.
                resolve(!!bytes && new TextDecoder().decode(bytes.get_data()).trim() === 'secret');
            });
        });
    }

    /* Null if there is nothing to record, or it is a password */
    async #getClipboardContent() {
        if (await this.#isPassword()) return null;

        const mimetypes = [
            "text/plain;charset=utf-8",
            "UTF8_STRING",
            "text/plain",
            "STRING",
            'image/gif',
            'image/png',
            'image/jpg',
            'image/jpeg',
            'image/webp',
            'image/svg+xml',
            'text/html',
        ];

        for (let type of mimetypes) {
            let result = await new Promise(resolve => this.extension.clipboard.get_content(CLIPBOARD_TYPE, type, (clipBoard, bytes) => {
                if (bytes === null || bytes.get_size() === 0) {
                    resolve(null);
                    return;
                }

                // HACK: workaround for GNOME 2nd+ copy mangling mimetypes https://gitlab.gnome.org/GNOME/gnome-shell/-/issues/8233
                // In theory GNOME or XWayland should auto-convert this back to UTF8_STRING for legacy apps when it's needed https://gitlab.gnome.org/GNOME/gtk/-/merge_requests/5300
                if (type === "UTF8_STRING") {
                    type = "text/plain;charset=utf-8";
                }

                let entry = new ClipboardEntry(type, bytes.get_data(), false);
                if (STRIP_TEXT && entry.isText()) {
                    const stripped = entry.getStringValue().trim();
                    entry = stripped === '' ? null :
                        new ClipboardEntry(type, new TextEncoder().encode(stripped), false);
                }
                resolve(entry);
            }));

            if (result) {
                if (!CACHE_IMAGES && result.isImage()) {
                    return null;
                }
                else {
                    return result;
                }
            }
        }

        return null;
    }
});
