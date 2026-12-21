============================
📋 Clipboard Indicator Plus
============================

This is a **personal fork** of the popular Clipboard Indicator GNOME Shell extension 
with additional features for my own use.

🔗 Original Extension
----------------------

| **Original Repository:** https://github.com/Tudmotu/gnome-shell-extension-clipboard-indicator
| **Original Author:** Tudmotu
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
  - Choose a custom folder for storing clipboard history instead of ``~/.cache/``
  - Turn it on in the settings under "History". Your history moves along right away
  - Useful for keeping clipboard data on encrypted drives or custom locations

**Card layout**
  - Every entry is a card with a two-line preview, its type and its age
  - Links, images, code and colors are recognised and previewed accordingly
  - Filter by pinned items, links, images or code
  - Actions appear when you point at a card or select it with the keyboard

**Sharing with your phone**
  - Share button on a text entry: scan the QR code to open the text on your phone
  - *Receive Text*: scan the QR code to send text from your phone to the clipboard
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

Clone and install::

    $ git clone <this-repo> ~/.local/share/gnome-shell/extensions/clipboard-indicator-plus
    $ cd ~/.local/share/gnome-shell/extensions/clipboard-indicator-plus
    $ make compile-settings

Enable the extension::

    $ gnome-extensions enable clipboard-indicator-plus

**Requirements for QR feature:**

::

    $ sudo apt install qrencode

🧪 Tests
---------

``make test`` installs the extension in a Docker container and tests it in a real
GNOME Shell. Nothing is installed on your computer. Logs and screenshots are written
to ``tests/output``. Use ``UBUNTU=25.10 make test`` to test on GNOME 49 (``26.04``: 50, ``26.10``: 51).

📋 Requirements
----------------

- GNOME 46, 49, 50 or 51
- ``qrencode`` package (for QR code generation)

⚠️ Note
--------

This is a personal fork with modifications. For the official extension, 
please visit the `original repository <https://github.com/Tudmotu/gnome-shell-extension-clipboard-indicator>`_.
