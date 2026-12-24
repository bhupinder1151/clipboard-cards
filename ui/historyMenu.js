// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as AnimationUtils from 'resource:///org/gnome/shell/misc/animationUtils.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { typeInto, VERTICAL } from '../lib/compat.js';
import { EXTENSION_ICON } from '../lib/constants.js';
import { ContentType } from '../lib/contentType.js';
import { createMatcher } from '../lib/search.js';
import { ClipCard } from './clipCard.js';

// Laying out hundreds of cards takes GNOME Shell half a second, so show more only when scrolling down
const CARDS_PER_PART = 20;

const SHORTCUT_MODIFIERS = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK |
    Clutter.ModifierType.MOD4_MASK | Clutter.ModifierType.SUPER_MASK;

function formatTimeLeft(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours > 0 ? `${hours}h ` : ''}${minutes > 0 ? `${minutes}m ` : ''}${seconds % 60}s`;
}

/**
 * The menu: search, filters, one card for each item, and the buttons below them.
 * It only shows things. What a click does is up to the callbacks.
 */
export class HistoryMenu {
    #menu;
    #preferences;
    #session;
    #callbacks;
    #filter = 'all';
    #focusTimeout = null;
    #limit = CARDS_PER_PART;
    #hasMore = false;
    #outerSection;

    /** The cards, oldest first */
    cards = [];

    /**
     * @param {PopupMenu.PopupMenu} menu - Empty
     * @param {Preferences} preferences
     * @param {{isPrivate: boolean}} session
     * @param {object} callbacks - The first five get the card
     * @param {Function} callbacks.onChoose
     * @param {Function} callbacks.onPin
     * @param {Function} callbacks.onPaste
     * @param {Function} callbacks.onShare
     * @param {Function} callbacks.onDelete
     * @param {Function} callbacks.onReceive
     * @param {Function} callbacks.onClear
     * @param {Function} callbacks.onRestartTimer
     * @param {Function} callbacks.onOpenSettings
     * @param {(isPrivate: boolean) => void} callbacks.onPrivateModeChanged
     */
    constructor(menu, preferences, session, callbacks) {
        this.#menu = menu;
        this.#preferences = preferences;
        this.#session = session;
        this.#callbacks = callbacks;

        menu.box.add_style_class_name('clipboard-cards-menu');
        menu.box.add_child(this.#createHeader());
        menu.box.add_child(this.#createFilterChips());
        this.#addCardList();
        menu.box.add_child(this.#createEmptyState());
        menu.box.add_child(this.#createFooter());
        menu.connect('open-state-changed', (_menu, isOpen) => this.#onOpenStateChanged(isOpen));
        // Before the cards and buttons get the key
        menu.actor.connect('captured-event', (_actor, event) => this.#onCapturedEvent(event));
        // Start over after closing, not when opening, so that the menu opens with few cards
        menu.actor.connect('hide', () => {
            this.searchEntry.set_text('');
            this.#setFilter('all');
        });
        this.#setFilter('all');
    }

    destroy() {
        clearTimeout(this.#focusTimeout);
        // Before GNOME 51 these two keep each other, and with them all cards, in memory forever
        this.#menu.disconnectObject(this.#outerSection);
        this.#outerSection.disconnectObject(this.#menu);
    }

    // Cards -----------------------------------------------------------------

    /** Add a card at the top. Call update() after the last one. */
    addCard(entry) {
        const { onChoose, onPin, onPaste, onShare, onDelete } = this.#callbacks;
        const card = new ClipCard(entry, this.#getCardPreferences(), { onPin, onPaste, onShare, onDelete });
        card.connect('activate', () => onChoose(card));
        card.connect('key-focus-in', () => {
            // Pointing at a card focuses it too, but must not move the list
            if (!card.hover) AnimationUtils.ensureActorVisibleInScrollView(this.scrollView, card);
        });
        card.connect('key-press-event', (_card, event) => this.#onCardKeyPress(card, event));

        this.cards.push(card);
        this._cardSection.addMenuItem(card, 0);
        return card;
    }

    removeCard(card) {
        card.destroy();
        this.cards.splice(this.cards.indexOf(card), 1);
        this.update();
    }

    moveToTop(card) {
        this.cards.push(...this.cards.splice(this.cards.indexOf(card), 1));
        this._cardSection.moveMenuItem(card, 0);
        card.updateDetails();
        this.update();
    }

    replaceCards(entries) {
        this.cards.splice(0).forEach(card => card.destroy());
        entries.forEach(entry => this.addCard(entry));
        this.update();
    }

    #getCardPreferences() {
        const { previewLines, alwaysShowActions } = this.#preferences;
        return { previewLines, alwaysShowActions };
    }

    #onCardKeyPress(card, event) {
        const { onChoose, onPin, onPaste, onDelete } = this.#callbacks;
        const key = event.get_key_symbol();
        if (event.get_state() & Clutter.ModifierType.CONTROL_MASK) {
            if (key === Clutter.KEY_p || key === Clutter.KEY_P) onPin(card);
            else if (key === Clutter.KEY_v || key === Clutter.KEY_V) onPaste(card);
            else return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        }
        switch (key) {
            case Clutter.KEY_Delete:
                this.#focusNeighbour(card);
                onDelete(card);
                return Clutter.EVENT_STOP;
            case Clutter.KEY_KP_Enter:
            case Clutter.KEY_Return:
                onChoose(card);
                return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    /* Move the focus to the card below, or above if this is the last one */
    #focusNeighbour(card) {
        const visible = this.cards.filter(other => other.visible);
        const index = visible.indexOf(card);
        const neighbour = visible[index - 1] ?? visible[index + 1] ?? this.privateModeButton;
        neighbour.grab_key_focus();
    }

    /* Typing goes to the search, whatever has the focus */
    #onCapturedEvent(event) {
        const text = this.searchEntry.get_clutter_text();
        if (event.type() !== Clutter.EventType.KEY_PRESS || !this.searchEntry.visible ||
            text.has_key_focus() || !this.#isTyping(event)) return Clutter.EVENT_PROPAGATE;

        typeInto(text, event);
        return Clutter.EVENT_STOP;
    }

    #isTyping(event) {
        if (event.get_state() & SHORTCUT_MODIFIERS) return false;
        const key = event.get_key_symbol();
        const isSearching = this.searchEntry.get_text() !== '';
        if (key === Clutter.KEY_BackSpace) return isSearching;
        // Space presses a button, and chooses a card unless a search was started
        if (key === Clutter.KEY_space) return isSearching && !(global.stage.key_focus instanceof St.Button);
        const character = Clutter.keysym_to_unicode(key);
        return key === Clutter.KEY_Multi_key || (character > 0x20 && character !== 0x7f);
    }

    // State -----------------------------------------------------------------

    /** Show what fits the current state: the cards that match, or why there are none */
    update() {
        const matchesSearch = createMatcher(this.searchEntry.get_text(), this.#preferences);
        const matching = this.cards.filter(card => this.#matchesFilter(card) && matchesSearch(card.clipContents));
        const shown = new Set(matching.slice(-this.#limit));
        this.cards.forEach(card => card.setShown(shown.has(card)));
        this.#hasMore = matching.length > shown.size;
        const anyVisible = shown.size > 0;

        const { isPrivate } = this.#session;
        const hasHistory = this.cards.length > 0;
        this.privateBanner.visible = isPrivate;
        this.searchEntry.visible = !isPrivate && hasHistory;
        this._chipsView.visible = !isPrivate && hasHistory;
        this.cardList.visible = !isPrivate && anyVisible;
        this._clearButton.visible = !isPrivate && hasHistory;
        this.emptyState.visible = !isPrivate && !anyVisible;
        this.emptyStateLabel.text = hasHistory ? _('Nothing found') : _('Clipboard is empty');

        // Keep the toggle on the right when there is nothing next to it
        this.privateModeButton.x_expand = !isPrivate && !hasHistory;
        this.privateModeButton.x_align = Clutter.ActorAlign.END;
    }

    /** Follow the settings that change how cards look */
    updateCardPreferences() {
        const preferences = this.#getCardPreferences();
        this.cards.forEach(card => card.setPreferences(preferences));
    }

    /** @param {number|null} seconds - Until the history is cleared. Null if that is turned off. */
    showTimeLeft(seconds) {
        this._restartTimerButton.visible = seconds !== null;
        this._timerLabel.visible = seconds !== null;
        if (seconds !== null) this._timerLabel.text = formatTimeLeft(seconds);
    }

    #matchesFilter(card) {
        switch (this.#filter) {
            case 'all': return true;
            case 'pinned': return card.entry.isFavorite();
            default: return card.contentType === this.#filter;
        }
    }

    #setFilter(filter) {
        this.#filter = filter;
        for (const [name, chip] of Object.entries(this.filterChips)) {
            if (name === filter) chip.add_style_pseudo_class('checked');
            else chip.remove_style_pseudo_class('checked');
        }
        this.#showFromTop();
    }

    #showFromTop() {
        this.#limit = CARDS_PER_PART;
        this.scrollView.vadjustment.value = 0;
        this.update();
    }

    #onScrolled({ value, upper, page_size: pageSize }) {
        if (!this.#hasMore || value + 2 * pageSize < upper) return;
        this.#limit += CARDS_PER_PART;
        this.update();
    }

    #onOpenStateChanged(isOpen) {
        clearTimeout(this.#focusTimeout);
        if (!isOpen) return;

        this.cards.forEach(card => card.updateDetails());
        this.#focusTimeout = setTimeout(() => {
            global.stage.set_key_focus(this.searchEntry.visible ? this.searchEntry : this.privateModeButton);
        }, 50);
    }

    // Building --------------------------------------------------------------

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
        this.searchEntry.get_clutter_text().connect('text-changed', () => this.#showFromTop());
        header.add_child(this.searchEntry);

        this.privateBanner = new St.BoxLayout({
            style_class: 'clipboard-cards-private-banner',
            ...VERTICAL,
            x_expand: true
        });
        this.privateBanner.add_child(new St.Label({
            style_class: 'clipboard-cards-private-banner-title',
            text: _('Not recording')
        }));
        this.privateBanner.add_child(new St.Label({
            text: _('What you copy is not being saved')
        }));
        header.add_child(this.privateBanner);

        this.privateModeButton = new St.Button({
            style_class: 'clipboard-cards-private-button',
            can_focus: true,
            toggle_mode: true,
            checked: this.#session.isPrivate,
            accessible_name: _('Private mode'),
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({ icon_name: 'view-conceal-symbolic' })
        });
        this.privateModeButton.connect('notify::checked',
            button => this.#callbacks.onPrivateModeChanged(button.checked));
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

    /* The outer section lets the menu keep track of what is in the scroll view */
    #addCardList() {
        this._cardSection = new PopupMenu.PopupMenuSection();
        this._cardSection.box.add_style_class_name('clipboard-cards-cards');
        this.scrollView = new St.ScrollView({
            style_class: 'clipboard-cards-list',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC
        });
        this.scrollView.add_child(this._cardSection.actor);
        this.scrollView.vadjustment.connect('notify::value', adjustment => this.#onScrolled(adjustment));

        this.#outerSection = new PopupMenu.PopupMenuSection();
        this.#outerSection.actor.add_child(this.scrollView);
        this.#menu.addMenuItem(this.#outerSection);
        this.cardList = this.#outerSection.actor;
    }

    #createEmptyState() {
        this.emptyState = new St.BoxLayout({ style_class: 'clipboard-cards-empty', ...VERTICAL });
        this.emptyState.add_child(new St.Icon({
            icon_name: EXTENSION_ICON,
            x_align: Clutter.ActorAlign.CENTER
        }));
        this.emptyStateLabel = new St.Label({ x_align: Clutter.ActorAlign.CENTER });
        this.emptyState.add_child(this.emptyStateLabel);
        return this.emptyState;
    }

    #createFooter() {
        const { onReceive, onClear, onRestartTimer, onOpenSettings } = this.#callbacks;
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
            button.connect('clicked', () => onClicked());
            footer.add_child(button);
            return button;
        };

        addButton('folder-download-symbolic', _('Receive'), true, onReceive);

        this._clearButton = addButton('edit-clear-all-symbolic', _('Clear history'), true, () => {
            this.#menu.close();
            onClear();
        });
        // Time left until the history is cleared automatically
        this._timerLabel = new St.Label({
            style: 'font-family: monospace;',
            y_align: Clutter.ActorAlign.CENTER
        });
        this._clearButton.child.add_child(this._timerLabel);
        this._restartTimerButton = addButton('view-refresh-symbolic', _('Restart timer'), false, onRestartTimer);

        footer.add_child(new St.Widget({ x_expand: true }));

        addButton('preferences-system-symbolic', _('Settings'), false, () => {
            this.#menu.close();
            onOpenSettings();
        });

        return footer;
    }
}
