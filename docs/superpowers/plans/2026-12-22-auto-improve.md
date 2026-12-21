# Auto-improve session: implementation plan

**Goal:** finish step 3 of the release plan, then as many of the small, independent items of steps 4, 5 and 7 as fit before 4:30 AM.
**Spec:** `docs/superpowers/specs/2026-12-22-publishable-release-design.md` (sections 6.2-6.4, 7 and 10).
**How:** each task starts with a failing test, passes on GNOME 46, 49, 50 and 51, and is one commit with one line in `IMPROVEMENTS.md`.

## Constraints
- No external programs, no push, nothing outside this folder. The history format does not change (that is step 8).
- User-visible text goes through `_()`.

## Tasks
- [x] **1. QR code without `qrencode`.** `lib/qrcodegen.js` (Nayuki, MIT, one `export` line added).
  `createQRCode(text) -> St.DrawingArea` in `qrcode.js`. No image file, so "Save to Downloads" goes.
  Test: `zbarimg` reads the code from a screenshot of the dialog; no source file starts a program.
- [x] **2. Own LAN address.** `lanAddress.js`: `parseDefaultRoutes(text) -> [{name, gateway, metric}]`,
  `findLanAddress() -> Promise<string|null>`. Test: route tables with Wi-Fi, cable, Docker, a VPN, and none.
- [x] **3. Listen on one address only** (`Soup.Server.listen`). Test: `127.0.0.1` refuses.
- [x] **4. Refuse large uploads early** (413 above 1 MB, with and without a length). Test: both, and the clipboard is unchanged.
- [x] **5. Security headers** (`no-store`, CSP with a nonce). Test: headers present, nonce matches script and style.
- [ ] **6. One save per copy, history files private (600).** Test: count writes for a copy into a full history; check modes.
- [ ] **7. The dialog shows received text**, also in private mode. Test: label text after a POST.

## Review focus
- No network at all: a clear message, no crash. - Dialog closed while the address is being looked up.
- Two quick clicks on Share. - Screen locked while sharing. - Unicode in received text.
