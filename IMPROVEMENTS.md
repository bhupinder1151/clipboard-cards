# Improvements

Made by an unattended session on 22 December 2026, on the branch `auto-improve`. Newest last.
Every line was tested on GNOME 46, 49, 50 and 51 unless it says otherwise.

- **No other programs needed.** The QR code is drawn by an included library (Nayuki, MIT) instead of `qrencode`, and the network address is found without `hostname`, skipping Docker and VPN addresses. "Save to Downloads" is gone, because a saved code stopped working once the dialog closed. Not tried with a real VPN.
