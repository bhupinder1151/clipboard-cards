=============
📋 PasteCards
=============

A clipboard manager for GNOME: everything you copy becomes a card that you can search, pin,
paste, or send to your phone. It is based on the popular Clipboard Indicator extension, and was
called Clipboard Indicator Plus before.

🔗 Original Extension
----------------------

| **Original Repository:** https://github.com/Tudmotu/gnome-shell-extension-clipboard-indicator
| **Original Author:** Yotam Bar-On (Tudmotu)
| **GNOME Extensions:** https://extensions.gnome.org/extension/779/clipboard-indicator/

All credit for the original extension goes to Tudmotu and contributors.

Most of the code this fork adds was written with AI. Files with such code say so at the top.

|Screenshot|

.. |Screenshot| image:: ./screenshot.png
  :width: 400
  :alt: A screenshot of the clipboard manager, showing clipboard history including images

✨ Fork Features
-----------------

This fork adds the following features on top of the original extension:

**Custom Storage Location**
  - Choose a custom folder for your history instead of ``~/.local/state/pastecards@bhupinder1151.github.io``
  - Turn it on in the settings under "History". Your history moves along right away
  - Useful for keeping clipboard data on encrypted drives or custom locations

**Careful with your history**
  - Only you can read the files. A second copy is used if the first one is ever damaged.
    The damaged file is kept for 30 days, so it can still hold texts that you deleted
  - Keeps up to 1000 items, and as many pinned ones as you like
  - *Import history* in the settings adds the items of another history file

**Card layout**
  - Every entry is a card with a two-line preview, its type and its age
  - Links, images, code and colors are recognised and previewed accordingly
  - Filter by pinned items, links, images or code
  - Actions appear when you point at a card or select it with the keyboard

**Sharing with your phone**
  - Share button on a text entry: scan the QR code to open the text on your phone. A link opens directly.
  - *Receive Text*: scan the QR code to send text from your phone to the clipboard. The dialog shows what arrived.
  - Both devices must be on the same network. The address contains a random code and
    stops working when the dialog is closed

🧰 Original Features
---------------------

- Highly customizable
- Supports both text and images
- Allows pinning items, which keeps them when the history is cleared
- Includes a "private" mode
- Does not record passwords that a password manager marks as such, like KeePassXC does
- Has configurable shortcuts
- Keyboard control

In-Menu Keyboard Controls
^^^^^^^^^^^^^^^^^^^^^^^^^^

- Use up and down to move between cards, left and right to reach a card's buttons
- :code:`v` to paste directly from menu
- :code:`p` to pin item
- :code:`<Delete>` to delete an item

📦 Install from source
-----------------------

You need ``git``, ``make`` and ``gettext``. Clone it anywhere, but not into the extensions folder::

    $ git clone https://github.com/bhupinder1151/pastecards.git
    $ cd pastecards
    $ make install

Log out and in again, then turn it on::

    $ gnome-extensions enable pastecards@bhupinder1151.github.io

Shortcuts are empty at first. Set them in the settings.

Coming from Clipboard Indicator Plus
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

Copy your settings and shortcuts before you turn PasteCards on. This needs ``dconf`` (package ``dconf-cli``)::

    $ gnome-extensions disable clipboard-indicator-plus
    $ make install
    $ make migrate-settings

Then log out and in again. Your history is imported at the first start: all pinned items, and the
newest others up to the history size. The old files are only read, never changed. When you are happy
with the result, delete them yourself, because they still hold what you copied: ``registry.txt`` and the
files with only digits in their name, in ``~/.cache/clipboard-indicator-plus`` or in your own folder.

Coming from the original Clipboard Indicator, use *Import history* in the settings and choose its
``registry.txt`` in ``~/.cache/clipboard-indicator@tudmotu.com``.

🧪 Tests
---------

``make test`` installs the extension in a Docker container and tests it in a real
GNOME Shell. Nothing is installed on your computer. Logs and screenshots are written
to ``tests/output``. Use ``UBUNTU=25.10 make test`` to test on GNOME 49 (``26.04``: 50, ``26.10``: 51).

📋 Requirements
----------------

- GNOME 46, 49, 50 or 51

⚠️ Note
--------

This is not the official Clipboard Indicator. For that one, please visit the
`original repository <https://github.com/Tudmotu/gnome-shell-extension-clipboard-indicator>`_.
