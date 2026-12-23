# CLAUDE.md

Clipboard Cards is a clipboard manager for GNOME Shell 46, 49, 50 and 51, written in GJS with ES modules. It is a fork of [Clipboard Indicator](https://github.com/Tudmotu/gnome-shell-extension-clipboard-indicator) (MIT). `README.rst` is for users, this file is for whoever changes the code.

## Commands

```bash
make install      # copy to ~/.local/share/gnome-shell/extensions; log out and in to load it
make bundle       # build bundle.zip for extensions.gnome.org
make update-po-files   # after changing a text in _('...')

./tests/run.sh                    # all tests in Docker, nothing is installed on this computer
./tests/run.sh Sharing            # one group, or Group.test_name
SPLIT=1 ./tests/run.sh Cards Search    # each in its own container, at the same time
UBUNTU=26.10 ./tests/run.sh       # GNOME 51 instead of 46 (25.10: 49, 26.04: 50)
```

Logs and screenshots are in `tests/output/<ubuntu>`. The tests drive the real extension in a headless GNOME Shell, through `T` in `tests/shell.py`; `T.ind` is the button in the top bar. Run at most two versions at once.

GNOME Shell loads JavaScript once per session, so turning the extension off and on does not load changed code.

## Structure

- `extension.js` turns the extension on and off. `prefs.js` is the settings window.
- `ui/` is what the user sees. `lib/` is everything else.

| File | Job |
| --- | --- |
| `ui/indicator.js` | The button in the top bar. Connects all parts, and is the only one that decides what is added, chosen, pinned and removed |
| `ui/historyMenu.js`, `ui/clipCard.js` | The menu, and one card in it. They only report clicks |
| `ui/panelContent.js`, `ui/notifier.js` | Text and icon in the top bar, notifications |
| `ui/sharing.js`, `ui/qrCode.js`, `lib/textServer.js` | Phone sharing: the flow, the picture, the web page |
| `lib/clipboard.js`, `lib/clipboardWatcher.js` | Read and write the clipboard; notice copies, except private ones |
| `lib/storageManager.js` → `historyStore.js` → `historyFile.js` | Which folder, moves and imports → when to save → the file format |
| `lib/preferences.js`, `lib/constants.js` | Settings by name, and their keys in the schema |
| `lib/compat.js` | Everything that differs between GNOME versions |
| `lib/pixbuf.js`, `ui/picture.js` | Load an image, and show it |
| `lib/qrcodegen.js` | Library by Nayuki (MIT). Do not edit |

A copy goes: `ClipboardWatcher` → `Clipboard.read` → `#recordCopy` in the indicator → `HistoryMenu.addCard` → `StorageManager.save`.

## Rules

- **Two processes.** `extension.js` and what it imports must not use Gtk, Gdk or Adw. `prefs.js` and what it imports must not use St, Clutter, Meta or Shell. They only share the settings.
- **Everything ends in `destroy()`.** The screen lock disables the extension, so undo every signal, timeout and shortcut. After every `await`, check that it was not destroyed. Only `_session` in `extension.js` outlives a lock.
- **Never lose the history.** Never write before it has loaded, and never overwrite a file that cannot be read. A failed save must not remove a pinned item. Files of the old version (`registry.txt`) are only read.
- **Privacy.** Passwords, private mode and excluded apps are never recorded, shown or replaced; `clipboard.hasOther` says that the clipboard holds such a thing. Only the user may read the files.
- **Never block GNOME Shell.** Read and write files asynchronously, and start no other programs.
- **Three things freeze GNOME Shell or fill its memory** (bugs of GNOME, found with `gdb`): contents of files in `Uint8Array`
  instead of `GLib.Bytes`, freeing a `Gio.Settings` (so `extension.js` keeps one), and menus that stay connected after
  `destroy()`. The tests `test_locking_*` check these.
- **Store rules** ([list](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)): no default shortcuts, clipboard use is in the description, no `version` in `metadata.json`, no unused code. The `Package` tests check these.
- **Keep the notices**: the copyright in `LICENSE`, and the AI notice at the top of files.
- **Bugs**: write a test that fails first. Check new code on all four GNOME versions.
- **Texts** are simple English in `_('...')`, and translated in `locale/`.
