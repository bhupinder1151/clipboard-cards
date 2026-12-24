===============
Clipboard Cards
===============

Copied something, then copied something else, and lost the first one? Clipboard Cards remembers what you
copy on your GNOME desktop. Click its icon in the top bar, find what you need, and use it again.

.. image:: ./screenshot.png
  :width: 466
  :alt: The Clipboard Cards menu with a search field, filters, and cards for a text, an image, code, a color and a link

What you can do
---------------

- **Get back what you copied.** Texts, images, links, code and colors each get a card with a preview.
- **Find it quickly.** Type to search, or show only pinned items, links, images or code.
- **Pin what you use often.** Pinned items stay when you clear the history.
- **Send text and images to your phone.** Click the share button on a card and scan the QR code with your phone.
- **Get text and images from your phone.** Click *Receive*, scan the QR code, and type, paste or choose a photo
  on your phone.

No app is needed on your phone. It only has to be on the same network, such as your home Wi-Fi.

Your privacy
------------

- Your history is saved only on your computer, and other users of the computer cannot read it. It is not encrypted.
- *Private mode* stops recording until you turn it off again.
- Passwords are skipped if your password manager marks them as such, like KeePassXC does. You can also
  exclude apps in the settings.
- Text and images sent to or from your phone are not encrypted on the way, so do not send passwords, and do not
  use it on public Wi-Fi. The link stops working when you close the window with the QR code.
- If a history file is ever damaged, it is kept for 30 days so that it can be rescued. It can still
  hold texts that you deleted.

Install
-------

You need GNOME 46, 49, 50 or 51. To see yours, open Settings, then *System* and *About*.

Clipboard Cards is not in the GNOME extension store yet. Until then, install it with these commands.

1. Open a terminal and install the tools. On Ubuntu or Debian::

    sudo apt install git make gettext libglib2.0-bin

2. Download and install Clipboard Cards::

    git clone https://github.com/bhupinder1151/clipboard-cards.git
    cd clipboard-cards
    make install

3. Log out and in again, then turn it on::

    gnome-extensions enable clipboard-cards@bhupinder1151.github.io

A clipboard icon appears in the top bar.

Keyboard
--------

You can set shortcuts in the settings, for example to open the menu. There are none at first.

In the open menu:

============  ==================================
Key           What it does
============  ==================================
Up, Down      Move between cards
Left, Right   Move to the buttons of a card
Letters       Search, wherever you are in the menu
``Ctrl+V``    Paste the selected card
``Ctrl+P``    Pin or unpin it
``Delete``    Delete it
============  ==================================

Questions
---------

**How much does it remember?**
  As many items as you choose in the settings, up to 1000. Pinned items do not count.

**Where is my history?**
  In the hidden folder ``~/.local/state/clipboard-cards@bhupinder1151.github.io``. You can choose another folder in the settings.

**Can I bring my history from Clipboard Indicator?**
  Yes. Open the settings, choose *Import history*, and select ``registry.txt`` in the hidden folder
  ``~/.cache/clipboard-indicator@tudmotu.com``.

**Something does not work. What now?**
  Please `report it <https://github.com/bhupinder1151/clipboard-cards/issues>`_, with your GNOME version and what you did.

Coming from Clipboard Indicator Plus
------------------------------------

This is an older name of Clipboard Cards. To keep your settings and shortcuts, run these commands instead of
step 3 above. They need the package ``dconf-cli``::

    gnome-extensions disable clipboard-indicator-plus
    make migrate-settings

Then log out and in again. Your pinned items and the newest others are imported at the first start.

The old files are never changed, so they still hold what you copied. When everything has arrived, delete
``registry.txt`` and the files with only digits in their name yourself. They are in
``~/.cache/clipboard-indicator-plus``, or in the folder you had chosen.

Credits and licence
-------------------

Clipboard Cards is based on `Clipboard Indicator <https://github.com/Tudmotu/gnome-shell-extension-clipboard-indicator>`_
by Yotam Bar-On (Tudmotu) and contributors. Thank you! This is not the official Clipboard Indicator.

Most of the code that Clipboard Cards adds was written with AI. Files with such code say so at the top.

It is free software under the MIT licence, see ``LICENSE``.

For developers
--------------

``make test`` installs the extension in a Docker container and tests it in a real
GNOME Shell. Nothing is installed on your computer. Logs and screenshots are written
to ``tests/output``. Use ``UBUNTU=25.10 make test`` to test on GNOME 49 (``26.04``: 50, ``26.10``: 51).
