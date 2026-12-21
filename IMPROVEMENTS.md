# Improvements

Made by an unattended session on 22 December 2026, on the branch `auto-improve`. Newest last.
Every line was tested on GNOME 46, 49, 50 and 51 unless it says otherwise.

- **No other programs needed.** The QR code is drawn by an included library (Nayuki, MIT) instead of `qrencode`, and the network address is found without `hostname`, skipping Docker and VPN addresses. "Save to Downloads" is gone, because a saved code stopped working once the dialog closed. Not tried with a real VPN.
- **Safer phone page.** The server listens on the one address shown, refuses uploads over 1 MB before they fill memory, and tells browsers not to store the page or run foreign code in it. Failed sending gives a clear message, and translations with an apostrophe no longer break the page. The page was also tried in desktop Chrome, not on a real phone.
- **Lighter, private saving.** A copy into a full history is saved once instead of three times, and a burst of copies shares its saves. Only you can read the history files (older ones are corrected at the next start). An unpinned image no longer stays on disk with "save only pinned items", and an entry with a damaged type cannot stop loading. In the first test round several shells froze at once while the computer was busy; the same code passed when repeated.
- **Five small bugs.** The top bar no longer shows what an excluded app copied after any setting changes. "Cancel" on the copy notification removes only the copied item, never another one. The next and previous shortcuts work after the current item was deleted, show at most 200 characters, and no longer bring back an item deleted right after.
- **Received text is shown.** The dialog shows what the phone sent, also in private mode and Do Not Disturb, where nothing appeared before. Only one text is accepted until you press "Receive another", so nobody can swap it unseen. A line break at the start of a shared text is kept.
