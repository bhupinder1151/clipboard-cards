// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { PrefsFields } from './lib/constants.js';

export default class ClipboardCardsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        // Keep the settings alive as long as the window
        window._settings = settings;
        window.search_enabled = true;

        window.add(createGeneralPage(settings));
        window.add(createHistoryPage(settings, window));
        window.add(createPrivacyPage(settings, window));
        window.add(createShortcutsPage(settings));
    }
}

// Building blocks -----------------------------------------------------------

function createPage(name, title, iconName, groups) {
    const page = new Adw.PreferencesPage({ name, title, icon_name: iconName });
    groups.forEach(group => page.add(group));
    return page;
}

function createGroup(title, rows, properties = {}) {
    const group = new Adw.PreferencesGroup({ title, ...properties });
    rows.forEach(row => group.add(row));
    return group;
}

function createSwitch(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({ title, subtitle });
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function createNumber(settings, key, title, [lower, upper, step = 1], subtitle = '') {
    const row = new Adw.SpinRow({
        title,
        subtitle,
        adjustment: new Gtk.Adjustment({ lower, upper, step_increment: step })
    });
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function createChoice(settings, key, title, options) {
    const row = new Adw.ComboRow({ title, model: Gtk.StringList.new(options) });
    settings.bind(key, row, 'selected', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/* Gray out rows while the switch they depend on is off */
function enableWith(switchRow, ...rows) {
    for (const row of rows)
        switchRow.bind_property('active', row, 'sensitive', GObject.BindingFlags.SYNC_CREATE);
}

function createIconButton(iconName, tooltip, onClicked) {
    const button = new Gtk.Button({
        icon_name: iconName,
        tooltip_text: tooltip,
        valign: Gtk.Align.CENTER,
        css_classes: ['flat']
    });
    button.connect('clicked', onClicked);
    return button;
}

// General -------------------------------------------------------------------

function createGeneralPage(settings) {
    const displayMode = createChoice(settings, PrefsFields.TOPBAR_DISPLAY_MODE_ID, _('What to show in top bar'),
        [_('Icon'), _('Clipboard Content'), _('Both'), _('Neither')]);
    const characters = createNumber(settings, PrefsFields.TOPBAR_PREVIEW_SIZE,
        _('Number of characters in top bar'), [1, 100]);
    const downArrow = createSwitch(settings, PrefsFields.DISABLE_DOWN_ARROW, _('Remove down arrow in top bar'));

    const updateTopBarRows = () => {
        const [showsText, isHidden] = [[1, 2].includes(displayMode.selected), displayMode.selected === 3];
        characters.sensitive = showsText;
        downArrow.sensitive = !isHidden;
    };
    displayMode.connect('notify::selected', updateTopBarRows);
    updateTopBarRows();

    return createPage('general', _('General'), 'preferences-system-symbolic', [
        createGroup(_('Menu'), [
            createNumber(settings, PrefsFields.PREVIEW_LINES, _('Preview lines'), [1, 3]),
            createChoice(settings, PrefsFields.SHOW_ACTIONS, _('Show actions'), [_('On hover'), _('Always')])
        ]),
        createGroup(_('When selecting an item'), [
            createSwitch(settings, PrefsFields.PASTE_ON_SELECT, _('Paste it immediately')),
            createSwitch(settings, PrefsFields.MOVE_ITEM_FIRST, _('Move it to the top'))
        ]),
        createGroup(_('Search'), [
            createSwitch(settings, PrefsFields.CASE_SENSITIVE_SEARCH, _('Case-sensitive search')),
            createSwitch(settings, PrefsFields.REGEX_SEARCH, _('Regular expression matching in search'))
        ]),
        createGroup(_('Top bar'), [displayMode, characters, downArrow]),
        createGroup(_('Notifications'), [
            createSwitch(settings, PrefsFields.NOTIFY_ON_COPY, _('Show notification on copy')),
            createSwitch(settings, PrefsFields.NOTIFY_ON_CYCLE, _('Show notification on cycle'))
        ])
    ]);
}

// History -------------------------------------------------------------------

function createHistoryPage(settings, window) {
    const customStorage = createSwitch(settings, PrefsFields.USE_CUSTOM_STORAGE, _('Use custom storage location'),
        _('Your history moves along, unless the folder already contains one'));
    const folder = createFolderRow(settings, window);
    enableWith(customStorage, folder);

    return createPage('history', _('History'), 'document-open-recent-symbolic', [
        createGroup(_('Saving'), [
            createNumber(settings, PrefsFields.HISTORY_SIZE, _('History Size'), [1, 1000],
                _('Pinned items do not count')),
            createSwitch(settings, PrefsFields.CACHE_IMAGES, _('Save images in history')),
            createSwitch(settings, PrefsFields.STRIP_TEXT, _('Remove whitespace around text'))
        ]),
        createGroup(_('“Clear history” button'), [
            createSwitch(settings, PrefsFields.CONFIRM_ON_CLEAR, _('Ask before clearing')),
            createSwitch(settings, PrefsFields.KEEP_SELECTED_ON_CLEAR, _('Keep the current item'))
        ]),
        createGroup(_('Storage'), [
            customStorage,
            folder,
            createNumber(settings, PrefsFields.CACHE_FILE_SIZE, _('Maximum amount of text (MB)'), [1, 100],
                _('Above this, the oldest texts that are not pinned are removed at the next start')),
            createImportRow(settings, window)
        ])
    ]);
}

function createFolderRow(settings, window) {
    const row = new Adw.ActionRow({ title: _('Storage folder'), use_markup: false });
    const browse = new Gtk.Button({ label: _('Browse...'), valign: Gtk.Align.CENTER });
    row.add_suffix(browse);
    row.activatable_widget = browse;

    const update = () => {
        row.subtitle = settings.get_string(PrefsFields.CUSTOM_STORAGE_PATH) || _('Not set');
    };
    settings.connect(`changed::${PrefsFields.CUSTOM_STORAGE_PATH}`, update);
    update();

    browse.connect('clicked', () => {
        const dialog = new Gtk.FileDialog({ title: _('Select Storage Folder'), modal: true });
        dialog.select_folder(window, null, (_dialog, result) => {
            try {
                const path = dialog.select_folder_finish(result)?.get_path();
                if (path) settings.set_string(PrefsFields.CUSTOM_STORAGE_PATH, path);
            }
            catch (e) {
                if (!e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    console.error('Error selecting folder:', e);
            }
        });
    });

    return row;
}

function createImportRow(settings, window) {
    const row = new Adw.ActionRow({
        title: _('Import history'),
        subtitle: _('Adds the items of another history.json or of a registry.txt from Clipboard Indicator')
    });
    const choose = new Gtk.Button({ label: _('Choose file...'), valign: Gtk.Align.CENTER });
    row.add_suffix(choose);
    row.activatable_widget = choose;

    choose.connect('clicked', () => {
        const dialog = new Gtk.FileDialog({ title: _('Choose a history file'), modal: true });
        dialog.open(window, null, (_dialog, result) => {
            try {
                const path = dialog.open_finish(result)?.get_path();
                if (path) settings.set_string(PrefsFields.IMPORT_REQUEST, path);
            }
            catch (e) {
                if (!e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    console.error('Error selecting file:', e);
            }
        });
    });

    return row;
}

// Privacy -------------------------------------------------------------------

function createPrivacyPage(settings, window) {
    const clearOnInterval = createSwitch(settings, PrefsFields.CLEAR_HISTORY_ON_INTERVAL,
        _('Clear clipboard history on interval'));
    const interval = createNumber(settings, PrefsFields.CLEAR_HISTORY_INTERVAL,
        _('History clear interval (in minutes)'), [1, 1440, 10]);
    enableWith(clearOnInterval, interval);

    return createPage('privacy', _('Privacy'), 'security-high-symbolic', [
        createExcludedAppsGroup(settings, window),
        createGroup(_('Automatic clearing'), [
            createSwitch(settings, PrefsFields.CLEAR_ON_BOOT, _('Clear clipboard history on system reboot'),
                _('Pinned items are cleared too')),
            clearOnInterval,
            interval
        ]),
        createGroup(_('Disk'), [
            createSwitch(settings, PrefsFields.CACHE_ONLY_FAVORITE, _('Save only pinned items to disk'),
                _('Other items are lost when you lock the screen or log out'))
        ])
    ]);
}

function createExcludedAppsGroup(settings, window) {
    const getExcluded = () => settings.get_strv(PrefsFields.EXCLUDED_APPS);
    const exclude = name => {
        if (name && !getExcluded().includes(name))
            settings.set_strv(PrefsFields.EXCLUDED_APPS, [...getExcluded(), name]);
    };

    const choose = new Adw.ActionRow({ title: _('Choose from installed applications'), activatable: true });
    choose.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
    choose.connect('activated', () => window.push_subpage(createAppChooser(app => {
        exclude(app.get_id().replace(/\.desktop$/, ''));
        window.pop_subpage();
    })));

    const byName = new Adw.EntryRow({
        title: _('Window class name, e.g. "KeePassXC"'),
        show_apply_button: true
    });
    byName.connect('apply', () => {
        exclude(byName.text.trim());
        byName.text = '';
    });

    const group = createGroup(_('Excluded Apps'), [], {
        description: _('Content copied will not be saved while these apps are in focus')
    });

    let rows = [];
    const update = () => {
        [...rows, choose, byName].forEach(row => row.get_parent() && group.remove(row));
        rows = getExcluded().map(name => createExcludedAppRow(name, () => {
            settings.set_strv(PrefsFields.EXCLUDED_APPS, getExcluded().filter(other => other !== name));
        }));
        [...rows, choose, byName].forEach(row => group.add(row));
    };
    settings.connect(`changed::${PrefsFields.EXCLUDED_APPS}`, update);
    update();

    return group;
}

function createExcludedAppRow(name, onRemove) {
    const app = Gio.AppInfo.get_all().find(info => info.get_id() === `${name}.desktop`);
    const row = new Adw.ActionRow({ use_markup: false, title: app?.get_display_name() ?? name });
    if (app) {
        row.subtitle = name;
        row.add_prefix(new Gtk.Image({ gicon: app.get_icon(), pixel_size: 32 }));
    }
    row.add_suffix(createIconButton('user-trash-symbolic', _('Remove'), onRemove));
    return row;
}

function createAppChooser(onChosen) {
    const list = new Gtk.ListBox({
        css_classes: ['boxed-list'],
        selection_mode: Gtk.SelectionMode.NONE,
        valign: Gtk.Align.START
    });
    const search = new Gtk.SearchEntry({ placeholder_text: _('Search applications...') });

    Gio.AppInfo.get_all()
        .filter(app => app.should_show() && app.get_id())
        .sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()))
        .forEach(app => {
            const row = new Adw.ActionRow({
                use_markup: false,
                title: app.get_display_name(),
                activatable: true
            });
            row.add_prefix(new Gtk.Image({ gicon: app.get_icon(), pixel_size: 32 }));
            row.connect('activated', () => onChosen(app));
            list.append(row);
        });

    list.set_filter_func(row => row.title.toLowerCase().includes(search.text.trim().toLowerCase()));
    search.connect('search-changed', () => list.invalidate_filter());

    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 12, margin_bottom: 24, margin_start: 12, margin_end: 12
    });
    box.append(search);
    box.append(list);

    const view = new Adw.ToolbarView({
        content: new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            child: new Adw.Clamp({ child: box })
        })
    });
    view.add_top_bar(new Adw.HeaderBar());
    return new Adw.NavigationPage({ title: _('Choose an application'), child: view });
}

// Shortcuts -----------------------------------------------------------------

function createShortcutsPage(settings) {
    const enabled = createSwitch(settings, PrefsFields.ENABLE_KEYBINDING, _('Enable shortcuts'));
    const shortcuts = [
        createShortcutRow(settings, PrefsFields.BINDING_TOGGLE_MENU, _('Toggle the menu')),
        createShortcutRow(settings, PrefsFields.BINDING_PREV_ENTRY, _('Previous entry')),
        createShortcutRow(settings, PrefsFields.BINDING_NEXT_ENTRY, _('Next entry')),
        createShortcutRow(settings, PrefsFields.BINDING_CLEAR_HISTORY, _('Clear history')),
        createShortcutRow(settings, PrefsFields.BINDING_PRIVATE_MODE, _('Private mode'))
    ];
    enableWith(enabled, ...shortcuts);

    return createPage('shortcuts', _('Shortcuts'), 'input-keyboard-symbolic', [
        createGroup('', [enabled]),
        createGroup('', shortcuts, {
            description: _('Click a shortcut to change it. Press Escape to cancel or Backspace to turn it off.')
        })
    ]);
}

function createShortcutRow(settings, key, title) {
    const button = new Gtk.Button({ has_frame: false, valign: Gtk.Align.CENTER });
    const row = new Adw.ActionRow({ title, activatable_widget: button });
    row.add_suffix(button);

    let keyController = null;

    const showShortcut = () => {
        const [accelerator] = settings.get_strv(key);
        const [valid, keyval, modifiers] = accelerator ? Gtk.accelerator_parse(accelerator) : [false];
        button.label = valid ? Gtk.accelerator_get_label(keyval, modifiers) : accelerator || _('Disabled');
    };

    // The only way out of editing, so that no listener is ever left behind
    const stopEditing = () => {
        if (!keyController) return;
        button.remove_controller(keyController);
        keyController = null;
        showShortcut();
    };

    const onKeyPressed = (_controller, keyval, keycode, state) => {
        const modifiers = state & Gtk.accelerator_get_default_mod_mask();

        if (modifiers === 0 && keyval === Gdk.KEY_Escape) {
            stopEditing();
        }
        else if (modifiers === 0 && keyval === Gdk.KEY_BackSpace) {
            settings.set_strv(key, []);
            stopEditing();
        }
        else if (isUsableShortcut(keyval, modifiers)) {
            settings.set_strv(key, [Gtk.accelerator_name_with_keycode(null, keyval, keycode, modifiers)]);
            stopEditing();
        }
        return Gdk.EVENT_STOP;
    };

    button.connect('clicked', () => {
        if (keyController) {
            stopEditing();
            return;
        }
        // Before the button itself, which reacts to Enter and Space
        keyController = new Gtk.EventControllerKey({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
        keyController.connect('key-pressed', onKeyPressed);
        button.add_controller(keyController);
        button.label = _('Enter shortcut');
        button.grab_focus();
    });

    const focusController = new Gtk.EventControllerFocus();
    focusController.connect('leave', stopEditing);
    button.add_controller(focusController);

    settings.connect(`changed::${key}`, showShortcut);
    showShortcut();

    return row;
}

/* Not a modifier alone, nor a key that is needed for typing */
function isUsableShortcut(keyval, modifiers) {
    if (!Gtk.accelerator_valid(keyval, modifiers)) return false;
    const isTyping = (modifiers & ~Gdk.ModifierType.SHIFT_MASK) === 0 && Gdk.keyval_to_unicode(keyval) !== 0;
    return !isTyping;
}
