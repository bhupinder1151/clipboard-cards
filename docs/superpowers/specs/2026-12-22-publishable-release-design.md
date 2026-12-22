# Clipboard Indicator Plus: plan for a publishable release

Date: 2026-12-22, revised the same day after three independent reviews (Appendix C). Status: proposal.

The working tree was changing while this was written, so code is named by function rather than line. "Measured"
means I or a reviewer ran it (Appendix A). "Unverified" means nobody could confirm it (Appendix B).

## 1. Summary

The extension works and has a good test suite. The biggest obstacle to publishing it on extensions.gnome.org (EGO)
is a rule, not a bug: EGO does not accept AI-generated extensions, and most of this code was written with AI.
Approval is not assured whatever else is done, so the owner has to choose a route first (section 2). The other
blockers are ordinary work: an own identity, no default shortcuts, a clipboard declaration, no external programs,
and GNOME 50 and 51. **Keep one JSON file for storage; do not add a database.** At the sizes we will allow, saving
costs a few milliseconds while opening the menu costs hundreds. The plan is ten small steps, and every step is
useful even if the extension stays on GitHub.

## 2. The AI rule, and the honest options

The [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) have a section
titled **"Extensions must not be AI-generated"**. In full:

> While it is not prohibited to use AI as a learning aid or a development tool (i.e. code completions), extension
> developers should be able to justify and explain the code they submit, within reason.
>
> Submissions with large amounts of unnecessary code, inconsistent code style, imaginary API usage, comments
> serving as LLM prompts, or other indications of AI-generated output will be rejected.

The [best practices page](https://gjs.guide/extensions/review-guidelines/best-practices.html) adds: "If the author
does not know how to read or debug JavaScript, they should keep the generated extension for personal local use and
do not upload it to EGO." It also asks for a "Generated with AI for personal use" notice in generated files.

**Where this project stands.** It is a fork of a human-written extension. The phone and storage features, the card
menu, the recent fixes and this plan were largely written by AI. Under the rule as titled, that is a reason to
reject. Understanding the code is necessary, but may not be enough. Carrying out this plan with an AI makes the
code better, not less AI-generated.

| Option | What it means |
|---|---|
| A. GitHub only | No approval needed. Say in the README that the code was largely written with AI. Every step except the last still applies |
| B. The owner makes the code their own | Learn enough GJS to rewrite the AI-written parts by hand, using them as reference, with AI only for learning and completion. Weeks or months of real work |
| C. Ask the EGO reviewers first | Describe the project and how it was made in the [GNOME Extensions Matrix channel](https://matrix.to/#/#extensions:gnome.org), and ask whether a submission would be considered |

**Recommendation: A now, C before spending effort on EGO, and B only if the owner wants to become a GNOME
developer.** Whatever the route, do not hide how the code was made, and do not restyle it to look hand-written.
The clean-up in this plan is there because it makes faults easier to find. Until option B is done, the generated
files should carry the notice the page asks for.

## 3. Other publishing blockers

Quotes are from the review guidelines unless linked otherwise.

| | Rule | In this project | Fix |
|---|---|---|---|
| P1 | uuid "must be of the form `extension-id@namespace`" | `clipboard-indicator-plus`, no namespace | step 8 |
| P2 | "Extensions that access the clipboard, with or without user interaction, MUST declare it in the description" | the description says neither this nor that a web server is opened | section 11 |
| P3 | "An extension MUST NOT ship with default keyboard shortcuts for interacting with clipboard data" | Ctrl+F8 to Ctrl+F12 set and enabled. Upstream does the same and is published; do not rely on that | default `[]`, step 8 |
| P4 | "Use of external scripts and binaries is strongly discouraged" | `qrencode`, `hostname -I`, and an unused `which`. GNU `hostname`, which Arch has shipped, [has no `-I`](https://bbs.archlinux.org/viewtopic.php?id=262080) | step 3 |
| P5 | "Any main loop sources created MUST be removed in `disable()`" | `GLib.child_watch_add` in `generateQRCode` is never removed | goes away in step 3 |
| P6 | "Any objects or widgets created by an extension MUST be destroyed in `disable()`" | the notification source is not destroyed | step 1 |
| P7 | `run_dispose()` "MUST have a comment explaining the real-world situation" | `keyboard.js` has none | step 1 |
| P8 | "Extension MUST NOT print excessively to the log" | the checker Shexli warns above 5 calls in a file; `extension.js` had 11 | step 6 |
| P9 | a fork "MUST have a unique name" | the name is unique, but schema, gettext domain, panel id and type name equal upstream's, so the two share settings and probably cannot run together | step 8 |
| P10 | "Extensions must not claim to support future GNOME Shell versions" | 50 and 51 are released but missing; 47 and 48 are claimed but untested | step 2 |

Also expect questions about:
- **Synchronous file access.** Not in the written rules, but Shexli (which EGO labels experimental)
  [warns about it](https://extensions.gnome.org/review/70631). `registry.js` and the token code do it.
- **Clipboard use.** Shexli always sends `St.Clipboard.get_default()` to a person.
- **The phone page.** The guidelines call reviewing "HTML, and web JavaScript dependencies" out of scope. Ask about
  the web server and the page together (option C).

**GNOME 51** ([port guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html)):
- The `vertical` property and `Clutter.get_default_backend()` are gone; we use both. GNOME 46 has only `vertical`.
- `disable()` "will now throw an error if you make it" async.
- `PopupBaseMenuItem` [no longer has](https://raw.githubusercontent.com/GNOME/gnome-shell/51.0/js/ui/popupMenu.js)
  `vfunc_key_press_event`, which `ClipCard` overrides and calls. Enter and Space take another path, so card keys
  can break or fire twice.

**Fine as it is:** the schema id and path, MIT as licence, no telemetry, no minified code, no `session-modes`, no
GTK in the shell, and sharing only after a click.

## 4. Where we are

Upstream is active (last push 2026-11-14, about 2.7 million downloads, GNOME 47-51). This fork is about 3300 lines,
of which `extension.js` is 1400, with end-to-end tests on GNOME 46 and 49.

**Done alongside this plan** by the maintaining session, with tests. The licence and the damaged-file handling were
already in the files when I looked; I have not reviewed the rest.
- `LICENSE` names Yotam Bar-On again, as the MIT licence and EGO require.
- Loading always finishes. A damaged file is set aside as `registry.txt.damaged-<ms>`, and pinned items
  survive the size limit. A bad entry is skipped, but a pinned one is written back as it was. A file that cannot be
  opened is never overwritten.
- What is copied in private mode or an excluded app is no longer recorded when another copy was still being read.
- The last of several quick copies is no longer lost.
- The leaked label and the focus and image-preview timers are cleaned up. Shortcuts are no longer bound after
  `disable()`.
- The menu updates once after loading, not once per entry.
- The server answers 405 to text sent while sharing, and 400 to an empty message.
- The phone page copies the whole text (it stopped at 99,999 characters) and says "Copied!" only if it is true.

## 5. Goals and non-goals

Goals:
1. Never lose a history, above all pinned items, and never report success that did not happen.
2. Work after installation, with no other package.
3. Be its own product, next to the original without conflict.
4. Be honest about what it does and how it was made.

Not in this release:
- A database, cloud, accounts, permanent phone pairing, a phone app, or sync between computers.
- HTTPS with a self-signed certificate: the phone shows a full-page warning, and users learn to ignore warnings.
- Encrypting the history (the key would lie beside it) or encryption in the page's JavaScript (whoever can change
  the unencrypted page can remove it).
- Images or files between phone and laptop. A good next release.
- Taking over the original extension's history unasked. The import button (section 9) can do it on request.

## 6. Design

### 6.1 Icons

I looked up and drew every candidate in the icon themes of GNOME 46 and 49. **The Share icon,
`emblem-shared-symbolic`, is missing on 49.** All others below exist in both.

| Use | Now | Proposed | Why |
|---|---|---|---|
| Send to phone | `emblem-shared` | `send-to` | the familiar arrow out of a box |
| Get from phone | `folder-download` | keep | the arrow down pairs with it |
| Private mode | `security-high` | `view-conceal` | a crossed-out eye says "not looking"; a shield says "protected" |
| Delete one | `edit-delete` | `user-trash` | the circled X looks like "close" |
| Clear history | `user-trash` | `edit-clear-all` | several sheets with an X |
| Everything else | | keep | clear at small size |

Theme icons, bundled icons, or both? **Pick: theme icons, plus a test that looks up every name in every supported
version.** They match the desktop and need no licence work. If a name disappears, draw our own SVG. The phone page
uses small inline SVGs instead of emojis.

### 6.2 Share: laptop to phone

```
NOW       share button > QR > scan > page > tap Copy
PROPOSED  a web address:   "Send to phone" > QR holds the address > scan > it opens
                           [Show as text page] in the dialog switches to the page below
          anything else:   "Send to phone" > QR > scan > page > tap Copy > "Copied!"
                                                          or "Press and hold the text, then Copy"
          no network:      text up to 300 bytes goes into the QR code itself
```

| Approach | For | Against |
|---|---|---|
| Always the page (now) | one path | a link needs an extra tap and the same Wi-Fi |
| Always in the QR code | no server | long text does not fit; cameras treat plain text differently |
| **Addresses direct, the rest by page (pick)** | shortest way for each | two paths |

- Direct only if the whole entry is one `http://` or `https://` address of at most 300 bytes. An entry like
  `www.example.com` gets `https://` in front. 300 is an estimate of what scans easily; check it on phones.
- "Show as text page" stays because scanning only opens the address. Someone may want to copy it instead, and some
  login links work only once.
- "Save to Downloads" goes: the saved code points at a server that stops with the dialog.

**Copying on the phone.** The page is plain http, so `navigator.clipboard` does not exist there
([WebKit](https://webkit.org/blog/10855/async-clipboard-api/), and measured in desktop Chrome 159). The older
`document.execCommand('copy')` works after a real tap in that Chrome. By their interface definitions, neither
[Chromium](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/core/dom/document.idl)
nor [WebKit](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebCore/dom/Document%2BHTML.idl) limits it
to https. It is not tested on real phones, so the "press and hold" text stays as a way out. Select the text inside
the tap; an iPhone may not show a selection made earlier.

**Warnings.** Chrome's new warning for http pages skips private addresses, except for people who turned on the full
"Always use secure connections" setting or have Advanced Protection
([source](https://raw.githubusercontent.com/chromium/chromium/main/chrome/browser/ssl/https_first_mode_settings_tracker.cc)).

### 6.3 Receive: phone to laptop

```
NOW       Receive Text > QR > scan > type or paste > Send > "Sent!"
          laptop: a notification; nothing at all in private mode or Do Not Disturb
PROPOSED  Get from phone > QR > scan > paste > Send
          laptop dialog:  "Received: <the text>"   [Receive another]  [Done]
          phone:          "On your laptop's clipboard."
```

One-time QR code, permanent pairing, or leave it to GSConnect? **Pick: the one-time code, with feedback.** Pairing
needs keys, an always-open server and a device list, and GSConnect already does that.

- The dialog shows the result because the user is looking at it, and because it reveals text sent by someone else
  (section 8).
- On an iPhone, expect one tap on the text box before the keyboard appears.
- Do not trim what was sent; "trim whitespace" is a setting. Give errors in the user's language.

### 6.4 Server, address and QR code

**QR code.** Use [Nayuki's generator](https://www.nayuki.io/page/qr-code-generator-library) (MIT): the JavaScript
file from release 1.8.0, about 840 readable lines, with one `export` line added, its header kept, and the version
and change noted. Draw it directly, with no image file. EGO rejected ClipQR's first version partly for a
[minified QR library](https://extensions.gnome.org/review/50338). GNOME 51 has its own QR widget, but 46 does not.

**Which address.** Today it is the first result of `hostname -I`, which can be Docker or a VPN.
1. Read `/proc/net/route` asynchronously. Take default routes that have a gateway and whose interface is real
   hardware (`/sys/class/net/<name>/device` exists), lowest metric first.
2. Connect a UDP socket to that gateway. Nothing is sent, but the socket then knows our own address on that network.
3. If there is none, do the same towards 192.0.2.1, which follows the system's general route.
4. If several remain, such as Wi-Fi and cable, let the user switch in the dialog.

A full-tunnel VPN's own route is skipped, so the phone gets the Wi-Fi address. I ran steps 1 and 2 here on Wi-Fi
without a VPN and they gave the LAN address. **With a VPN it is unverified**, and some VPNs block local traffic
whatever we do; the dialog then says so.

**Listening.** On the chosen address only, at port 47531 with fallbacks. A fixed port can be opened in a firewall.
Fedora Workstation [leaves 1025-65535 open](https://src.fedoraproject.org/rpms/firewalld/raw/rawhide/f/FedoraWorkstation.xml).

**Token.** Keep reading `/dev/urandom`, but asynchronously (tested). GLib's random functions are documented as unfit
for security, and the token is the only lock on the door.

**Large uploads.** Today the handler runs after the whole body is in memory. Use `add_early_handler`, which runs after
the headers: check path, method and `Content-Length`, and answer 413 above 1 MB. If no length is given, count chunks
and close the connection at the limit. Tested: a 20 MB upload got 413 without reaching the normal handler, and one
without a length was cut off at 1 MB. Also turn off body collection for refused requests.

**Headers.** `Cache-Control: no-store`, and a Content-Security-Policy with a nonce. Without the nonce, a strict policy
would block the page's own script and styles.

**Life.** The server lives exactly as long as the dialog, and stops at screen lock.

### 6.5 Passwords

KeePassXC marks its copies with the clipboard type `x-kde-passwordManagerHint` and the value `secret`
([source](https://github.com/keepassxreboot/keepassxc/blob/develop/src/gui/Clipboard.cpp)). Do not record an entry
that carries it. This needs no setup and does not depend on window names. The excluded-apps list stays.

### 6.6 Entries apart from cards

Today the menu's cards **are** the history (`clipItemsRadioGroup`). Saving, duplicate checks, next/previous, the
limit and pins all walk over widgets, and so do about 33 lines of tests. That blocks everything in section 10's
step 9. Introduce one `History` object that holds the entries, the current entry and the pins, and announces changes.
The menu shows it, and the store saves it. Tests get helpers that ask `History`, so later steps do not rewrite them.

### 6.7 Long histories

| Entries | Opening the menu | One search | Loading at login |
|---|---|---|---|
| 15 | 52 ms | 1.5 ms | 0.1 s |
| 200 | 165 ms | 8 ms | 0.5 s |
| 1000 | 700-825 ms | 34-42 ms | 2.6-3.4 s |
| 3000 | the shell stopped answering for 10 s | | |

Measured before the "one update after loading" fix, which should shorten loading. With 6.6 in place, build cards for
the first 50 matches and 50 more when scrolling near the end; search `History`, not cards; load image files when they
are first shown. Offer at most 1000 entries.

## 7. Storage: text file or database?

**Answer: one JSON file, `history.json`.** The cost depends on bytes, not on the number of entries:

| History | File | JSON as today | **JSON, decoded text kept** | JSON Lines, append | Duplicate check today |
|---|---|---|---|---|---|
| 15 mixed | 24 kB | 0.7 ms | **0.5 ms** | 0.08 ms | 0.2 ms |
| 1000 × 1 kB | 1 MB | 11 ms | **5 ms** | 0.04-0.08 ms | 6-11 ms |
| 1000 × 5 kB | 5.4 MB | 44 ms | **21 ms** | 0.06 ms | 39 ms |
| 10,000 × 1 kB | 12 MB | 102-146 ms | **52-77 ms** | 0.06-0.09 ms | 81-100 ms |
| 200 × 100 kB | 21 MB | 151 ms | **77 ms** | 0.11 ms | 140 ms |

These are times during which the desktop cannot draw; a frame lasts 16.7 ms. Today a copy into a full history also
saves **three** times. With decoded text kept, the duplicate check takes under 1 ms.

So JSON is not fast at every size. It is fast enough once four things are done:
1. **Keep decoded text** on each entry.
2. **Merge saves.** After a copy, wait for 500 ms of quiet, 2 s at most, then write once. Pinning, deleting and
   clearing are saved at once. A crash can cost the copies of the last 2 seconds, never a pin.
3. **Put large texts in their own files.** Texts above 16 kB are stored like images. One thousand entries then stay at
   16 MB in the worst case, where one save blocks for roughly 50-75 ms, and usually near 1 MB. Pins are not limited.
4. **Limit the history to 1000 entries.**

**Against JSON Lines.** It is truly faster, a deleted password can be removed by rewriting the file, and damage costs
one line instead of the whole file. (My comparison also flattered it: replacing JSON is synced to disk, appending was
not.) But it needs replay, regular compaction and handling of half-written lines, to save about 5 ms per copy next to
a menu that takes hundreds. If the limit ever rises far above 1000, choose it then. JSON's real weakness, losing all
at once, is covered by the last-good copy below.

**Against a database.**

| Way | Why not |
|---|---|
| SQLite through libgda | works, and EGO accepts it: Pano is published that way. But users must install a package, which breaks goal 2. It is absent on this Ubuntu desktop and in both test images |
| SQLite through the `sqlite3` command | absent here too; starting any program took 4-45 ms |
| SQLite shipped with the extension | "Extensions MUST NOT include binary executables or libraries" |
| GVariant file | about twice as slow as today's JSON, and not readable |
| One file per entry | 0.3 s to load 1000, 2.9 s for 10,000 |

SQLite itself is fast: 0.02 ms per insert, or 4 ms when fully synced, measured from Python. Reaching it is the
problem, and it would not make the menu faster.

### The file

```json
{ "version": 2,
  "imported": { "from": "/home/me/clips/registry.txt", "read": 300, "missing": 1 },
  "entries": [
    { "type": "text/plain;charset=utf-8", "text": "Hello", "pinned": false, "copied": 1766350000000 },
    { "type": "image/png", "file": "history-files/<sha256>.png", "pinned": true, "copied": 1766350100000 } ] }
```

- **Place:** `~/.local/state/<uuid>`, or the user's folder. The [XDG standard](https://specifications.freedesktop.org/basedir/latest/)
  names history as state data and calls the cache folder "non-essential"; cleaners empty it.
- **Permissions:** files 600. Folders that we create get 700. Never change a folder the user picked.
- **File names:** SHA-256 instead of a 32-bit hash that also decides whether two images are equal. It is not free
  (38 ms for 10 MB), so compute it once per entry and keep it.
- **Safe writing:** GLib writes a temporary file, syncs it and renames it, but **only when replacing**. A first write
  goes straight into the file. So create an empty file first and then replace it; I confirmed that this gives the sync
  and the rename. An empty file counts as "no history yet". Use the same helper for all files, write entry files before
  the list that names them, and set `REPLACE_DESTINATION` and `PRIVATE`.
  An interrupted write can leave an empty or partial entry file, so reuse an existing one only if its size and
  SHA-256 match. If `history.json` is empty but a last-good copy exists, treat it as damaged, not as new.
- **Use `GLib.Bytes`** for asynchronous writes. `write_all_async` with a plain array wrote foreign memory into the file
  in my test.
- **Last-good copy:** after each complete load, copy the list to `history.json.last-good`. After a delete, clear,
  pin or unpin, write both, so that deleted text does not survive there and a new pin is never only in one file.
- **Clearing** writes an empty list that keeps the `imported` record. Deleting the file, as clear-on-reboot does
  today, would import the old history again.
- **Damaged file:** set it aside as `history.json.damaged-<ms>`, load the last-good copy, tell the user.
- **Newer version:** never write to it. Work in memory and say that nothing is being saved. The same applies when the
  chosen folder is missing, such as an unplugged drive.
- **Removing unused files:** only after a complete load, only names of 64 hex digits plus an extension, only in
  `history-files/`, never while a damaged file exists, and never a file that the last-good copy names.
- **Size limit:** drop the oldest unpinned entries. If the pinned ones alone are over it, keep them and warn. As
  today, the setting counts text, not images; counting images now would delete some at the first start. Offer 100 MB
  at most.
- **`disable()` stays synchronous.** It starts the last write and keeps its promise on the extension object. The next
  start of the store waits for that promise before reading.

## 8. Security and privacy

| Risk | Plan |
|---|---|
| Others on this computer read the history (files were 664) | 600 and 700 |
| Passwords are recorded | password hint, excluded apps, private mode |
| Deleted text stays on disk | gone from both files at once. Damaged files are deleted after 30 days, or by clear-on-reboot. Files of the old version are never touched; the README says how to delete them |
| Guessing the address | 10 random characters, about 50 bits, for a server open for minutes |
| Someone listening on the Wi-Fi reads shared text | cannot be prevented without certificates; stated in the dialog, README and description |
| The same person learns the address and **sends** text into the clipboard, such as a command for a terminal | sending is refused while sharing; one message at a time, and the next needs "Receive another" on the laptop; the laptop shows exactly what arrived |
| Reachable from Docker or VPN networks | listen on one address |

## 9. One migration

There is exactly one change of name, folder and format, all in step 8. The owner's real setup is the test case: a
custom folder, a limit of 300, a size limit of 100 MB, images, and no `~/.cache` folder.

**Settings.** The new schema starts with defaults: no custom folder, no excluded apps, a limit of 15. So settings come
first. `make migrate-settings` (not in the zip) refuses to run while the old or the new extension
is enabled. Otherwise it runs the line below, and enables the new extension itself as the last step, so that it never
records without the user's excluded apps:

```
dconf dump /org/gnome/shell/extensions/clipboard-indicator/ | dconf load /org/gnome/shell/extensions/NEW-ID/
```

Default shortcuts have to be set again.

**History.** One rule for every storage folder: when the new version opens a folder whose `history.json` has no
`imported` record, it imports `registry.txt` from that folder. For the default folder, it looks in
`~/.cache/clipboard-indicator-plus`.
- **The old files are only read.** Nothing is moved, changed or deleted.
- Import **adds**. An entry that is already there is not doubled, and stays pinned if either copy is pinned.
- Images are found by file name in the source folder, because the stored paths are absolute. They are copied first.
- All pins and the newest others up to the user's own limit are taken, because the next copy would trim to it anyway;
  the user is told how many were not. "Save only pinned items" is respected.
- Entries and the `imported` record are in the same file and appear in one rename. It is then read back and compared:
  taken + already there + missing images + over the limit = entries in the source.
- "Import history..." in settings repeats this from any chosen `registry.txt`, `registry.txt~` or damaged file. It also
  serves people who come from the original extension.

| What happens | Result |
|---|---|
| Interrupted at any point | no `imported` record, so it runs again; copied images are reused |
| Runs twice | nothing is doubled. Automatic import runs once per folder, so deleted entries do not come back |
| Enabled before the settings were copied | it starts in the default folder. Disable it, copy the settings and enable it again: it switches to the custom folder and imports there. Entries copied in between stay in the default folder and can be imported |
| More entries than the limit | all pins and the newest others; the rest stay in the old file. Raise the limit and press "Import history..." |
| Images missing or unreadable | counted and reported; everything else is imported |
| `registry.txt` cannot be opened | reported; no `imported` record, so it is tried again at the next start |
| `registry.txt` damaged | reported; recorded in `imported` as failed, so it is not tried at every start; the file stays. The user is told if a `~` or damaged file exists, as it may hold pins |
| Back to the old version | it continues with its own untouched files. Entries added there can be imported later |
| Custom folder with other files in it | only `history.json*` and `history-files/` are ever touched |

## 10. Steps

Each step can be released and used alone. All of them end with the tests passing on every listed GNOME version.

**1. Small fixes (done).** Commit the current work first. New icons with a name test. Destroy the notification source; remove
or explain `run_dispose()`. Read the token asynchronously. Record nothing that carries the password hint. Notice in the
generated files, and a line in the README about AI.
*Files:* `clipCard.js`, `extension.js`, `keyboard.js`, `qrcode.js`, `README.rst`.
*Done:* the Share icon shows on 49; a marked password is not recorded.

**2. GNOME 50 and 51 (done; 47 and 48 are no longer claimed).** Test images for Ubuntu 26.04 and 26.10. Orientation, backend and image differences in one small
`compat.js`. Claim 47 and 48 only after testing them.
*Tests:* every card key on every version: Enter, Space, Left/Right, `p`, `v`, Delete, none firing twice.
*Done:* the suite passes on 46, 49, 50 and 51.

**3. No external programs (done, but not tried with a real VPN).** QR library, drawn code, address lookup.
*Files:* `qrcode.js`, `confirmDialog.js`, new `lib/qrcodegen.js`, `lanAddress.js`.
*Tests:* the code on screen is read by `zbar`; `qrencode` removed from the images; route tables with Docker, a VPN and
two networks.
*Done:* no `spawn` in the code; tried once with a real VPN.

**4. A safer server (done).** One address, early refusal, nonce and headers, one message at a time, with
"Receive another" in the dialog.
*Tests:* 20 MB with and without a length; wrong token; second message; nothing on other addresses.
*Done:* all refused, and the shell's memory does not grow.

**5. Phone flows (built; still to be tried on real phones).** Sections 6.2 and 6.3.
*Tests:* what the QR code holds for each kind of entry; the dialog shows received text in private mode too.
*Done:* tried on one real Android phone and one iPhone: scan, copy, send, long text, dialog closed too early.

**6. Entries apart from cards.** Section 6.6, then split `extension.js` into entry point, history, clipboard watcher,
menu, timer and shortcuts, each cleaning up after itself. Replace `_destroyed` checks with one `Gio.Cancellable`, remove
unused code, reduce logging, add ESLint. No visible change.
*Done:* the behaviour tests pass with only their helpers changed.

**7. Cheaper, private saving (done)**, still in the old format. Keep decoded text, merge saves, mode 600 (also for
files that already exist: images are never rewritten, so change their mode).
*Tests:* 50 quick copies cause at most two writes; a pin is on disk at once; the last write survives a disable.
*Done:* one save per copy instead of three.

**8. New identity, new file, one migration (done: Clipboard Cards; tried on a copy of the real folder).** Saves are not delayed
by 500 ms as section 7 suggests: with one save per copy there was no need, and no copy waits in memory. Sections 7 and 9. Needs decisions 2 and 3. Limit of 1000 included, so
that no later step has to trim a file. Schema, gettext domain, type names, panel id, empty shortcuts, description, zip
without README and compiled schema.
*Tests:* every row of the table in section 9; clear-on-reboot after the migration; damaged, empty and newer files; the shell killed during saves 20 times,
after which the file parses, all pins are there, and at most the last 2 seconds are missing; both extensions enabled.
*Done:* passes on a **copy** of the owner's real folder; then on the real one.

**9. Long histories.** Section 6.7.
*Tests:* 1000 entries open in under 150 ms in the test image; pinned, searched, next and previous entries beyond the
first 50 work.

**10. Release.** README, screenshots, logo, changelog. Keyboard-only and screen-reader check. Uncertain ("fuzzy")
translations reviewed or removed; a missing one just shows English. Publish on GitHub. For EGO, section 11.

## 11. EGO submission, if that route is chosen

Description (placeholder name):

> A clipboard history with cards, search and pinned items.
>
> \* Reads the clipboard: what you copy is saved on your computer until it is replaced, deleted or cleared. Private
> mode and excluded apps are not recorded.
> \* Sends text or links to your phone, or gets text from it, by QR code. While the code is shown, a small web server
> runs on your local network. The transfer is not encrypted.
> \* Nothing is sent anywhere else.
>
> Based on Clipboard Indicator by Tudmotu (Yotam Bar-On) and contributors.

- [ ] The reviewers were told openly how the code was made, and did not say no. Same for the server and the page.
- [ ] The owner wrote or rewrote the code, and can explain without notes: what happens from Ctrl+C to the card; what
      `disable()` undoes; who can reach the server and what stops it; how a save survives a crash.
- [ ] The AI notice is gone only from files where it is no longer true.
- [ ] Only tested GNOME versions are claimed. ESLint is clean, Shexli findings fixed or explained, lines under 200
      characters.
- [ ] The zip holds only JavaScript, `metadata.json`, `stylesheet.css`, `LICENSE`, `.mo` files and the schema XML.
- [ ] Installed from the zip on a fresh account, with a clean log after a day.

## 12. Risks

| Risk | Likelihood | Answer |
|---|---|---|
| EGO rejects it as AI-generated | high | choose the route first; GitHub needs no approval |
| EGO objects to a web server in the shell | medium | ask first. A separate process would isolate it better but adds a script and messages between processes |
| The migration loses something | low | old files are never touched; tried on a copy first |
| VPNs or guest Wi-Fi block the phone | medium | short text and addresses work without the network |
| Copying fails on some phones | medium | "press and hold" |
| Each new GNOME version breaks something | certain | one new test image per release |

## 13. Decisions for the owner

1. **GitHub only, or try EGO?** *Recommendation:* GitHub now. Ask the reviewers openly before working towards EGO, and
   submit only code you have made your own. Saying "I will maintain it" does not by itself make it publishable.
2. **A new name?** *Recommendation:* yes, before step 8. "Clipdeck" and "Clipshelf" had no exact match on EGO;
   trademarks are not checked.
3. **The uuid namespace?** *Recommendation:* `@bhupinder1151.github.io`. Permanent once published.
4. **Unencrypted transfer?** Others on the same Wi-Fi could read shared text or send text. *Recommendation:* accept,
   with the notices and limits in section 8. The alternative is no phone feature.
5. **Which GNOME versions?** *Recommendation:* 46 (your computer), 49, 50 and 51.
6. **At most 1000 entries?** *Recommendation:* yes. 3000 froze the desktop in the test.

## Appendix A. How the numbers were made

- **Storage:** GJS scripts on an AMD Ryzen 5 3500U with ext4, medians of 15-40 runs. Two people, two sets of generated
  texts; a range in the table shows both. SQLite was called from Python, a best case.
- **Menu:** the real extension in headless GNOME 46 and 49 with software drawing. Real graphics will be faster; the
  growth is what matters.
- **Crash safety:** system calls watched with `strace`. **Uploads and address:** small GJS scripts on this computer.
- **Phone page:** desktop Chrome 159 without a window, over http to a LAN address, with simulated clicks.

## Appendix B. Not verified

- Real phones; GNOME 47, 48, 50 and 51; address lookup with a VPN; both extensions enabled together.
- What EGO reviewers think of the server, the page or this project.
- `make migrate-settings`, whose command has not been run.
- Whether Fedora and Arch install `sqlite3` by default.

## Appendix C. Review log

E = engineering review, F = fact review.

| Finding | Result | Reason |
|---|---|---|
| E M1, M2, M6 migration loses entries | accepted | section 9 is new. An empty file followed by a replace is used instead of a separate `.new` file; same protection, tested |
| E M3 image clean-up; M4 fix loading first; M5 lost copy | accepted | M4 and M5 are being fixed now |
| E M7, M8 storage reasoning, last-good copy | accepted | texts are split off above 16 kB, not 64, so that the worst case is 16 MB |
| E M9 VPN; M10 links; M11 entries before cards | accepted | |
| E text can be sent in; early 413; CSP nonce | accepted | |
| E stop after 10 minutes must close the dialog | timer removed | the server already ends with the visible dialog and at screen lock |
| E cut translation gate and issue templates | accepted | |
| E no separate `compat.js` | rejected | four modules need it, so a shared file is the smallest form |
| E total size cap that includes images | rejected for now | it would delete images at the first start; the 1000 limit bounds their number |
| E second review: partial entry files, empty file with a last-good copy, clear must keep `imported`, pins in both files, import outcomes, "Receive another" in step 4 | accepted | sections 7, 9 and 10 |
| F1 keep `/dev/urandom`; F2 AI rule; F3 synchronous `disable()` | accepted | |
| F4 card keys on 51; F5 iPhone focus; F6, F7 browser sources; F8, F9 QR library | accepted | |
| F10 Fedora link | accepted | replaced with Fedora's own file, which I could open |
| F11, F12 wording and certainty | accepted | both claims removed |
| F missed rules: sources, work after `disable()`, logging, page, long lines | accepted | sections 3, 4 and 11 |
