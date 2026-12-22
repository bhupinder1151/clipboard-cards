// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { Problem } from '../lib/historyStore.js';

/**
 * @param {HistoryStore} store - After it has loaded
 * @returns {string|null} what the user should know about it
 */
export function describeLoading({ problem, foundDamagedFile, newlyMissingPins, importReport }) {
    switch (problem) {
        case Problem.UNREADABLE:
            return _('The history file cannot be opened. New items will not be saved.');
        case Problem.NEWER_VERSION:
            return _('The history was saved by a newer version. New items will not be saved.');
        case Problem.NO_FOLDER:
            return _('The storage folder is missing. New items will not be saved.');
    }
    if (foundDamagedFile) return _('The history file was damaged. A copy of it is in the storage folder.');
    if (newlyMissingPins > 0) {
        return _('Pinned items whose files are missing: %d. They come back if the files do within 30 days.')
            .replace('%d', newlyMissingPins);
    }
    return importReport ? describeImport(importReport) : null;
}

/** @returns {string} the result of importing a history */
export function describeImport({ failed, total, unreadable, duplicates, overLimit }) {
    if (failed) return _('The old history cannot be imported. Its files were not changed.');

    const lines = [_('Items imported: %d').replace('%d', total - unreadable - duplicates - overLimit)];
    if (duplicates > 0) lines.push(_('Already in the history: %d').replace('%d', duplicates));
    if (overLimit > 0) lines.push(_('Over the history size: %d').replace('%d', overLimit));
    if (unreadable > 0) lines.push(_('Missing or damaged: %d').replace('%d', unreadable));
    return lines.join('\n');
}
