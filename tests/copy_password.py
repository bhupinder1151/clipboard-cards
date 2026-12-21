"""Copies the text "password" and marks it as one, the way KeePassXC does."""
import sys
from PyQt5.QtCore import QMimeData
from PyQt5.QtWidgets import QApplication

app = QApplication(['copy-password', '-platform', 'xcb'])
data = QMimeData()
data.setText('password')
data.setData('x-kde-passwordManagerHint', b'secret')
app.clipboard().setMimeData(data)
sys.exit(app.exec())
