// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Clutter from 'gi://Clutter';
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

import { Registry, ClipboardEntry } from './registry.js';
import { DialogManager, QRDialogManager } from './confirmDialog.js';
import { PrefsFields } from './constants.js';
import { VERTICAL } from './compat.js';
import { ClipCard } from './clipCard.js';
import { ContentType } from './contentType.js';
import { Keyboard } from './keyboard.js';
import { deleteQRCode, generateQRCode, TextServer } from './qrcode.js';

const CLIPBOARD_TYPE = St.ClipboardType.CLIPBOARD;

const INDICATOR_ICON = 'edit-paste-symbolic';
const PASSWORD_HINT = 'x-kde-passwordManagerHint';

// The app being pasted into must have read the clipboard before it is restored, even a busy app
const PASTE_RESTORE_DELAY = 600;

let DELAYED_SELECTION_TIMEOUT = 750;
let MAX_REGISTRY_LENGTH = 15;
let CACHE_ONLY_FAVORITE = false;
let DELETE_ENABLED = true;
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

export default class ClipboardIndicatorExtension extends Extension {
    enable() {
        this.clipboardIndicator = new ClipboardIndicator({
            clipboard: St.Clipboard.get_default(),
            settings: this.getSettings(),
            openSettings: this.openPreferences,
            uuid: this.uuid
        });

        Main.panel.addToStatusArea('clipboardIndicator', this.clipboardIndicator, 1);
    }

    disable() {
        this.clipboardIndicator.destroy();
        this.clipboardIndicator = null;
        EXCLUDED_APPS = [];
    }
}

const ClipboardIndicator = GObject.registerClass({
    GTypeName: 'ClipboardIndicator'
}, class ClipboardIndicator extends PanelMenu.Button {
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
        super._init(0.0, "ClipboardIndicator");
        this.extension = extension;
        this.registry = new Registry(extension);
        this.keyboard = new Keyboard();
        this._settingsChangedId = null;
        this._selectionOwnerChangedId = null;
        this._buttonText = null;
        this._disableDownArrow = null;

        this._shortcutsBindingIds = [];
        this._changingStorage = Promise.resolve();
        this.clipItemsRadioGroup = [];
        this._filter = 'all';

        let hbox = new St.BoxLayout({
            style_class: 'panel-status-menu-box clipboard-indicator-hbox'
        });

        this.hbox = hbox;

        this.icon = new St.Icon({
            icon_name: INDICATOR_ICON,
            style_class: 'system-status-icon clipboard-indicator-icon'
        });

        this._buttonText = new St.Label({
            text: _('Text will be here'),
            y_align: Clutter.ActorAlign.CENTER
        });

        this._buttonImgPreview = new St.Bin({
            style_class: 'clipboard-indicator-topbar-preview'
        });

        hbox.add_child(this.icon);
        hbox.add_child(this._buttonText);
        hbox.add_child(this._buttonImgPreview);
        this._downArrow = PopupMenu.arrowIcon(St.Side.BOTTOM);
        hbox.add_child(this._downArrow);
        this.add_child(hbox);
        // Writes a setting, so do it before listening for setting changes
        const firstRunSinceBoot = this.registry.isFirstRunSinceBoot();
        this._loadSettings();

        if (CLEAR_ON_BOOT && firstRunSinceBoot) this.registry.clearSavedHistory();

        this.dialogManager = new DialogManager();
        this.qrDialogManager = new QRDialogManager();
        this.textServer = new TextServer();
        this._buildMenu().then(() => {
            if (this._destroyed) return;
            this._updateTopbarLayout();
            this._setupListener();
            this._setupHistoryIntervalClearing();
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
                this.registry.getEntryAsImage(entry).then(img => {
                    if (this._destroyed) return;
                    img.add_style_class_name('clipboard-indicator-img-preview');
                    img.y_align = Clutter.ActorAlign.CENTER;

                    // icon only renders properly in setTimeout for some arcane reason
                    if (this._imagePreviewTimeout) clearTimeout(this._imagePreviewTimeout);
                    this._imagePreviewTimeout = setTimeout(() => {
                        this._buttonImgPreview.set_child(img);
                    }, 0);
                });
            }
        }
    }

    async _buildMenu() {
        const clipHistory = await this._getCache();
        if (this._destroyed) return;

        this.menu.box.add_style_class_name('ci-menu');
        this.menu.box.add_child(this.#createHeader());
        this.menu.box.add_child(this.#createFilterChips());

        // The cards. The outer section lets the menu keep track of what is in the scroll view.
        this.historySection = new PopupMenu.PopupMenuSection();
        this.historySection.box.add_style_class_name('ci-cards');
        this.historyScrollView = new St.ScrollView({
            style_class: 'ci-list vfade',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.EXTERNAL
        });
        this.historyScrollView.add_child(this.historySection.actor);
        this._listSection = new PopupMenu.PopupMenuSection();
        this._listSection.actor.add_child(this.historyScrollView);
        this.menu.addMenuItem(this._listSection);

        this._emptyState = new St.BoxLayout({ style_class: 'ci-empty', ...VERTICAL });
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
        else if (this.clipItemsRadioGroup.length > 0) {
            this._selectMenuItem(this.clipItemsRadioGroup.at(-1));
        }

        this.#updateVisibility();
        this.#reportLoadingProblems();
    }

    /* Search and the private mode toggle. In private mode a notice replaces the search. */
    #createHeader() {
        const header = new St.BoxLayout({ style_class: 'ci-header' });

        this.searchEntry = new St.Entry({
            name: 'searchEntry',
            style_class: 'ci-search',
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
            style_class: 'ci-private-banner',
            ...VERTICAL,
            x_expand: true
        });
        this._privateBanner.add_child(new St.Label({
            style_class: 'ci-private-banner-title',
            text: _('Not recording')
        }));
        this._privateBanner.add_child(new St.Label({
            text: _('What you copy is not being saved')
        }));
        header.add_child(this._privateBanner);

        this.privateModeButton = new St.Button({
            style_class: 'ci-private-button',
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

        const box = new St.BoxLayout({ style_class: 'ci-chips' });
        this.filterChips = {};
        for (const [filter, label] of Object.entries(names)) {
            const chip = new St.Button({ style_class: 'ci-chip', can_focus: true, label });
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
        const footer = new St.BoxLayout({ style_class: 'ci-footer' });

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
                style_class: 'ci-footer-button',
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
            onShare: () => this.#generateAndShowQR(card),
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
    }

    _favoriteToggle(card) {
        card.entry.favorite = !card.entry.isFavorite();
        card.updateDetails();
        this._updateCache();
        this.#updateVisibility();
    }

    async #generateAndShowQR(menuItem) {
        const text = menuItem.entry.getStringValue();
        if (!text) return;

        try {
            // Always use web server for QR (works for any text size)
            const serverUrl = await this.textServer.start(text, (receivedText) => {
                this.#handleReceivedText(receivedText);
            });
            if (this._destroyed) {
                this.textServer.stop();
                return;
            }
            if (!serverUrl) {
                this._showNotification(_('Failed to start text server'));
                return;
            }

            await this.#showQRDialog(serverUrl);
        } catch (e) {
            console.error('Failed to generate QR code:', e);
            this._showNotification(_('Failed to generate QR code. Is qrencode installed?'));
        }
    }

    async _openClipboardSync() {
        try {
            // Start server in receive-only mode (no "From Laptop" card)
            const serverUrl = await this.textServer.start('', (receivedText) => {
                this.#handleReceivedText(receivedText);
            }, true);  // receiveOnly = true
            if (this._destroyed) {
                this.textServer.stop();
                return;
            }
            if (!serverUrl) {
                this._showNotification(_('Failed to start sync server'));
                return;
            }

            await this.#showQRDialog(serverUrl);
        } catch (e) {
            console.error('Failed to start clipboard sync:', e);
            this._showNotification(_('Failed to start clipboard sync'));
        }
    }

    async #showQRDialog(serverUrl) {
        let qrPath;
        try {
            qrPath = await generateQRCode(serverUrl, this.registry.REGISTRY_DIR);
        }
        catch (e) {
            this.textServer.stop();
            throw e;
        }

        if (this._destroyed) {
            deleteQRCode(qrPath);
            return;
        }

        this.menu.close();
        this.qrDialogManager.open(qrPath, serverUrl, this.textServer);
    }

    #handleReceivedText(text) {
        if (!text) return;

        // Copy to clipboard
        const clipboard = St.Clipboard.get_default();
        clipboard.set_text(CLIPBOARD_TYPE, text);

        // Show notification
        this._showNotification(_('Text received from phone'));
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

    _removeEntry(menuItem, event) {
        let itemIdx = this.clipItemsRadioGroup.indexOf(menuItem);

        if (event === 'delete' && menuItem.currentlySelected) {
            this.#clearClipboard();
        }

        menuItem.destroy();
        this.clipItemsRadioGroup.splice(itemIdx, 1);

        if (menuItem.entry.isImage()) {
            this.registry.deleteEntryFile(menuItem.entry);
        }

        this._updateCache();
        this.#updateVisibility();
    }

    _removeOldestEntries() {
        let that = this;

        let clipItemsRadioGroupNoFavorite = that.clipItemsRadioGroup.filter(
            item => item.entry.isFavorite() === false);

        const origSize = clipItemsRadioGroupNoFavorite.length;

        while (clipItemsRadioGroupNoFavorite.length > MAX_REGISTRY_LENGTH) {
            let oldestNoFavorite = clipItemsRadioGroupNoFavorite.shift();
            that._removeEntry(oldestNoFavorite);

            clipItemsRadioGroupNoFavorite = that.clipItemsRadioGroup.filter(
                item => item.entry.isFavorite() === false);
        }

        if (clipItemsRadioGroupNoFavorite.length < origSize) {
            that._updateCache();
        }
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

    _getCache() {
        return this.registry.read();
    }

    #getEntriesToSave() {
        return this.clipItemsRadioGroup
            .map(menuItem => menuItem.entry)
            .filter(entry => CACHE_ONLY_FAVORITE == false || entry.isFavorite());
    }

    _updateCache() {
        const entries = this.#getEntriesToSave();
        return this.registry.write(entries).catch(e => {
            console.error('Clipboard Indicator Plus: Failed to save the history');
            console.error(e);
        });
    }

    #onStorageLocationChanged() {
        // One after the other, because two settings make up the location
        this._changingStorage = this._changingStorage
            .then(() => this.#applyStorageLocation())
            .catch(e => {
                console.warn(`Clipboard history stays in ${this.registry.REGISTRY_DIR}: ${e.message}`);
                this._showNotification(_('The storage folder cannot be used'));
            });
    }

    async #applyStorageLocation() {
        const previous = this.registry;
        const next = new Registry(this.extension);
        if (this._destroyed || next.REGISTRY_DIR === previous.REGISTRY_DIR) return;

        if (next.hasSavedHistory()) {
            // Never overwrite a history. Use the one in the folder, and leave the other where it is.
            await previous.finishSaving();
            const entries = await next.read();
            if (this._destroyed) return;
            this.registry = next;
            this.#replaceHistory(entries);
            this.#reportLoadingProblems();
        }
        else {
            await next.write(this.#getEntriesToSave());
            if (this._destroyed) return;
            this.registry = next;
            // Again, in case something was copied in the meantime
            await this._updateCache();
            await previous.finishSaving();
            // Something that could not be read is only in the old place
            if (previous.isFullyLoaded) previous.clearSavedHistory({ keepBackup: true });
        }
    }

    #reportLoadingProblems() {
        if (this.registry.isUnreadable) {
            this._showNotification(_('The history file cannot be opened. New items will not be saved.'));
        }
        else if (this.registry.foundDamagedFile) {
            this._showNotification(_('The history file was damaged. A copy of it is in the storage folder.'));
        }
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
                if (entry && !this._discardRead && !this._refreshAgain) this.#recordCopy(entry);
            }
        }
        catch (e) {
            console.error(' Clipboard Indicator Plus: Failed to refresh indicator');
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

        this._addEntry(entry, true, false);
        this.#updateVisibility();
        this._updateCache();
        this._removeOldestEntries();
        if (NOTIFY_ON_COPY) {
            this._showNotification(_("Copied to clipboard"), notif => {
                notif.addAction(_('Cancel'), () => this._cancelNotification());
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
        this._updateCache();
    }

    _findItem(text) {
        return this.clipItemsRadioGroup.filter(
            item => item.clipContents === text)[0];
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
        this._fetchSettings();

        if (this._intervalSettingChangedId) {
            this.extension.settings.disconnect(this._intervalSettingChangedId);
            this._intervalSettingChangedId = null;
        }
        if (this._intervalToggleChangedId) {
            this.extension.settings.disconnect(this._intervalToggleChangedId);
            this._intervalToggleChangedId = null;
        }
        if (this._historyClearTimeoutId) {
            clearTimeout(this._historyClearTimeoutId);
            this._historyClearTimeoutId = null;
        }

        this._intervalSettingChangedId = this.extension.settings.connect(
            `changed::${PrefsFields.CLEAR_HISTORY_INTERVAL}`,
            this._onHistoryIntervalClearSettingsChanged.bind(this)
        );
        this._intervalToggleChangedId = this.extension.settings.connect(
            `changed::${PrefsFields.CLEAR_HISTORY_ON_INTERVAL}`,
            this._onHistoryIntervalClearSettingsChanged.bind(this)
        );



        if (!CLEAR_HISTORY_ON_INTERVAL) {
            this._updateIntervalTimer();
            return;
        }

        const currentTime = Math.ceil(new Date().getTime() / 1000);

        if (NEXT_HISTORY_CLEAR === -1) { //new timer
            this._scheduleNextHistoryClear();
        }
        else if (NEXT_HISTORY_CLEAR < currentTime) { //timer expired
            this._clearHistory(true);
            this._scheduleNextHistoryClear();
        }
        else { //timer already set, but not expired
            const timeoutMs = (NEXT_HISTORY_CLEAR - currentTime) * 1000;
            this._historyClearTimeoutId = setTimeout(() => {
                this._clearHistory(true);
                this._scheduleNextHistoryClear();
            }, timeoutMs);
            this._timerIntervalId = setInterval(() => {
                this._updateIntervalTimer();
            }, 1000);
        }
    }

    _onHistoryIntervalClearSettingsChanged(_settings, key) {
        this._fetchSettings();
        if (key === PrefsFields.CLEAR_HISTORY_INTERVAL) {
            this._scheduleNextHistoryClear();
        }
        else if (key === PrefsFields.CLEAR_HISTORY_ON_INTERVAL) {
            if (CLEAR_HISTORY_ON_INTERVAL) {
                this._resetHistoryClearTimer();
                this._setupHistoryIntervalClearing();
            } else {
                this._resetHistoryClearTimer();
            }
        }
    }

    _scheduleNextHistoryClear() {
        this._fetchSettings();

        clearInterval(this._timerIntervalId);
        if (this._historyClearTimeoutId) {
            clearTimeout(this._historyClearTimeoutId);
            this._historyClearTimeoutId = null;
        }

        if (!CLEAR_HISTORY_ON_INTERVAL) {
            this._resetHistoryClearTimer();
            return;
        }

        const currentTime = Math.ceil(new Date().getTime() / 1000);
        NEXT_HISTORY_CLEAR = currentTime + CLEAR_HISTORY_INTERVAL * 60;
        const timeoutMs = (NEXT_HISTORY_CLEAR - currentTime) * 1000;

        this.extension.settings.set_int(PrefsFields.NEXT_HISTORY_CLEAR, NEXT_HISTORY_CLEAR);

        this._updateIntervalTimer();
        this._timerIntervalId = setInterval(() => {
            this._updateIntervalTimer();
        }, 1000);

        this._historyClearTimeoutId = setTimeout(() => {
            this._clearHistory(true);
            this._scheduleNextHistoryClear();
        }, timeoutMs);
    }

    _resetHistoryClearTimer() {
        //basically just reset and stop the timer
        if (this._historyClearTimeoutId) {
            clearTimeout(this._historyClearTimeoutId);
            this._historyClearTimeoutId = null;
        }
        clearInterval(this._timerIntervalId);
        this._timerIntervalId = null;
        this._updateIntervalTimer();
        this.extension.settings.set_int(PrefsFields.NEXT_HISTORY_CLEAR, -1);
    }

    _updateIntervalTimer() {
        this._fetchSettings();
        this.resetTimerButton.visible = CLEAR_HISTORY_ON_INTERVAL;
        this.timerLabel.visible = CLEAR_HISTORY_ON_INTERVAL;
        if (!CLEAR_HISTORY_ON_INTERVAL) return;


        let currentTime = Math.ceil(new Date().getTime() / 1000);
        let timeLeft = NEXT_HISTORY_CLEAR - currentTime;

        if (timeLeft <= 0) {
            this.timerLabel.set_text('');
            return;
        }

        let hours = Math.floor(timeLeft / 3600);
        let minutes = Math.floor((timeLeft % 3600) / 60);
        let seconds = Math.floor(timeLeft % 60);

        let formattedTime = '';
        if (hours > 0) {
            formattedTime += `${hours}h `;
        }
        if (minutes > 0) {
            formattedTime += `${minutes}m `;
        }
        formattedTime += `${seconds}s`;
        this.timerLabel.set_text(formattedTime);
    }

    _openSettings() {
        this.extension.openSettings();
    }

    _initNotifSource() {
        if (!this._notifSource) {
            this._notifSource = new MessageTray.Source({
                title: 'Clipboard Indicator Plus',
                'icon-name': INDICATOR_ICON
            });

            this._notifSource.connect('destroy', () => {
                this._notifSource = null;
            });

            Main.messageTray.add(this._notifSource);
        }
    }

    _cancelNotification() {
        if (this.clipItemsRadioGroup.length >= 2) {
            let clipSecond = this.clipItemsRadioGroup.length - 2;
            let previousClip = this.clipItemsRadioGroup[clipSecond];
            this._selectMenuItem(previousClip);
        } else {
            this.#clearClipboard();
        }
        let clipFirst = this.clipItemsRadioGroup.length - 1;
        this._removeEntry(this.clipItemsRadioGroup[clipFirst]);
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

            this.#getClipboardContent().then(entry => {
                if (!entry) return;
                this.#updateIndicatorContent(entry);
            }).catch(e => console.error(e));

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
            this);

        this._fetchSettings();

        if (ENABLE_KEYBINDING)
            this._bindShortcuts();
    }

    _fetchSettings() {
        const { settings } = this.extension;
        MAX_REGISTRY_LENGTH = settings.get_int(PrefsFields.HISTORY_SIZE);
        CACHE_ONLY_FAVORITE = settings.get_boolean(PrefsFields.CACHE_ONLY_FAVORITE);
        DELETE_ENABLED = settings.get_boolean(PrefsFields.DELETE);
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

    async _onSettingsChange() {
        try {
            var that = this;

            // Load the settings into variables
            that._fetchSettings();

            // Remove old entries in case the registry size changed
            that._removeOldestEntries();

            this._getAllIMenuItems().forEach(card => card.setPreferences(this.#getCardPreferences()));

            //update topbar
            this._updateTopbarLayout();
            const content = await this.#getClipboardContent();
            if (this._destroyed) return;
            that.#updateIndicatorContent(content);

            // Bind or unbind shortcuts
            if (ENABLE_KEYBINDING)
                that._bindShortcuts();
            else
                that._unbindShortcuts();
        } catch (e) {
            console.error('Clipboard Indicator Plus: Failed to update registry');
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
        if (TOPBAR_DISPLAY_MODE === 0) {
            this.icon.visible = true;
            this._buttonText.visible = false;
            this._buttonImgPreview.visible = false;
            this.show();
        }
        if (TOPBAR_DISPLAY_MODE === 1) {
            this.icon.visible = false;
            this._buttonText.visible = true;
            this._buttonImgPreview.visible = true;
            this.show();
        }
        if (TOPBAR_DISPLAY_MODE === 2) {
            this.icon.visible = true;
            this._buttonText.visible = true;
            this._buttonImgPreview.visible = true;
            this.show();
        }
        if (TOPBAR_DISPLAY_MODE === 3) {
            this.hide();
        }
        if (!DISABLE_DOWN_ARROW) {
            this._downArrow.visible = true;
        } else {
            this._downArrow.visible = false;
        }
    }

    _disconnectSettings() {
        if (!this._settingsChangedId)
            return;

        this.extension.settings.disconnectObject(this);
        this.extension.settings.disconnect(this._settingsChangedId);
        this._settingsChangedId = null;

        if (this._intervalSettingChangedId) {
            this.extension.settings.disconnect(this._intervalSettingChangedId);
            this._intervalSettingChangedId = null;
        }

        if (this._intervalToggleChangedId) {
            this.extension.settings.disconnect(this._intervalToggleChangedId);
            this._intervalToggleChangedId = null;
        }

        if (this._historyClearTimeoutId) {
            clearTimeout(this._historyClearTimeoutId);
            this._historyClearTimeoutId = null;
        }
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

    _selectEntryWithDelay(entry) {
        let that = this;
        that._selectMenuItem(entry, false);

        that._delayedSelectionTimeoutId = setTimeout(function () {
            that._selectMenuItem(entry);  //select the item
            that._delayedSelectionTimeoutId = null;
        }, DELAYED_SELECTION_TIMEOUT);
    }

    _previousEntry() {
        if (PRIVATEMODE) return;
        let that = this;

        that._clearDelayedSelectionTimeout();

        this._getAllIMenuItems().some(function (mItem, i, menuItems) {
            if (mItem.currentlySelected) {
                i--;                                 //get the previous index
                if (i < 0) i = menuItems.length - 1; //cycle if out of bound
                let index = i + 1;                   //index to be displayed

                if (NOTIFY_ON_CYCLE) {
                    that._showNotification(index + ' / ' + menuItems.length + ': ' + menuItems[i].entry.getStringValue());
                }
                if (MOVE_ITEM_FIRST) {
                    that._selectEntryWithDelay(menuItems[i]);
                }
                else {
                    that._selectMenuItem(menuItems[i]);
                }
                return true;
            }
            return false;
        });
    }

    _nextEntry() {
        if (PRIVATEMODE) return;
        let that = this;

        that._clearDelayedSelectionTimeout();

        this._getAllIMenuItems().some(function (mItem, i, menuItems) {
            if (mItem.currentlySelected) {
                i++;                                 //get the next index
                if (i === menuItems.length) i = 0;   //cycle if out of bound
                let index = i + 1;                     //index to be displayed

                if (NOTIFY_ON_CYCLE) {
                    that._showNotification(index + ' / ' + menuItems.length + ': ' + menuItems[i].entry.getStringValue());
                }
                if (MOVE_ITEM_FIRST) {
                    that._selectEntryWithDelay(menuItems[i]);
                }
                else {
                    that._selectMenuItem(menuItems[i]);
                }
                return true;
            }
            return false;
        });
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
            const undisturbed = current === menuItem || current === previous;
            if (undisturbed && this.clipItemsRadioGroup.includes(previous)) this.#updateClipboard(previous.entry);
            else if (current) this.#updateIndicatorContent(current.entry);
        }, PASTE_RESTORE_DELAY);
    }

    #clearTimeouts() {
        if (this._imagePreviewTimeout) clearTimeout(this._imagePreviewTimeout);
        if (this._setFocusOnOpenTimeout) clearTimeout(this._setFocusOnOpenTimeout);
        if (this._pastingKeypressTimeout) clearTimeout(this._pastingKeypressTimeout);
        if (this._pastingResetTimeout) clearTimeout(this._pastingResetTimeout);
        if (this._historyClearTimeoutId) clearTimeout(this._historyClearTimeoutId);
        if (this._timerIntervalId) clearInterval(this._timerIntervalId);
    }

    #clearClipboard() {
        this.extension.clipboard.set_text(CLIPBOARD_TYPE, "");
        this.#updateIndicatorContent(null);
    }

    #updateClipboard(entry) {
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
