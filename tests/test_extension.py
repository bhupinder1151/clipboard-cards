"""End-to-end tests: every test drives the installed extension in a real GNOME Shell."""
import glob, hashlib, html, json, os, re, shutil, socket, struct, subprocess, sys, tempfile, time, unittest, zipfile, zlib
import urllib.error, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from shell import STATE, OLD_CACHE, EXT_DIR, HOME, OUTPUT, SCHEMA, UUID, Shell, wait

shell = None


def make_png(width=16, height=16):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    rows = b''.join(b'\0' + bytes(c for x in range(width) for c in (
        40 + 180 * x // width, 90 + 100 * y // height, 200 - 120 * x // width)) for y in range(height))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))


def setUpModule():
    global shell
    shell = Shell()


def tearDownModule():
    shell.stop()


def http(url, data=None):
    body = urllib.parse.urlencode(data).encode() if data else None
    try:
        with urllib.request.urlopen(url, body, timeout=3) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, ''


def server_up(url):
    try:
        http(url)
        return True
    except OSError:
        return False


class Base(unittest.TestCase):
    def setUp(self):
        self.apps = []
        self.log_start = shell.log_position()
        shell.js('T.move(100, 700); 0')
        if shell.js('!!T.ind'):
            shell.disable()
        time.sleep(0.2)
        shutil.rmtree(STATE, ignore_errors=True)
        shutil.rmtree(OLD_CACHE, ignore_errors=True)
        shell.reset_settings()
        shell.js('T.St.Clipboard.get_default().set_text(T.St.ClipboardType.CLIPBOARD, ""); 0')
        time.sleep(0.1)
        shell.enable()

    def tearDown(self):
        for app in self.apps:
            app.kill()
            app.wait()
        failed = any(e for _, e in getattr(self._outcome, 'errors', [])) or \
            any(t is self for t, _ in self._outcome.result.failures + self._outcome.result.errors)
        if failed:
            shell.screenshot(f'FAILED-{self.id().split(".", 1)[1]}')
        # Clean up anything a failed test left open.
        shell.js('for (const d of T.dialogs()) d.close(); T.ind?._sharing.textServer.stop(); T.ind?.menu.close();'
                 'if (T.ind?._history?.privateModeButton.checked) T.ind.togglePrivateMode(); 0')
        if not failed:
            errors = shell.errors_since(self.log_start)
            self.assertFalse(errors, 'the extension logged errors:\n' + '\n'.join(errors[:3]))

    # Helpers -------------------------------------------------------------
    def copy_raw(self, data):
        subprocess.run(['xclip', '-selection', 'clipboard'], input=data, check=True, timeout=5,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def copy(self, *texts):
        """Copy text from another app and wait for it to show up."""
        for text in texts:
            self.copy_raw(text.encode())
            wait(lambda: self.selected() == text, f'{text!r} to be recorded')
            time.sleep(0.05)

    def copy_image(self, *size):
        # Not xclip: it answers requests for text with the image, unlike real apps.
        with open(f'{HOME}/image.png', 'wb') as f:
            f.write(make_png(*size))
        shell.js(f'T.St.Clipboard.get_default().set_content(T.St.ClipboardType.CLIPBOARD, "image/png",'
                 f' new T.GLib.Bytes(T.GLib.file_get_contents("{HOME}/image.png")[1])); 0')
        wait(lambda: (self.selected() or '').startswith('[Image'), 'image to be recorded')

    def open_menu(self):
        shell.js('T.ind.menu.open(); 0')
        wait(lambda: shell.js('global.stage.key_focus === T.ind._history.searchEntry.clutter_text'), 'search to have focus')
        time.sleep(0.3)  # opening animation

    def key(self, name, ctrl=False):
        control = 'T.kbd.notify_keyval(T.GLib.get_monotonic_time(), T.Clutter.KEY_Control_L, {}); '
        press = f'T.key(T.Clutter.KEY_{name}); '
        shell.js((control.format(1) + press + control.format(0) if ctrl else press) + '0')
        time.sleep(0.15)

    def point_at(self, actor, click=False):
        x, y = shell.js(f'(() => {{ const a = {actor}; const [x, y] = a.get_transformed_position();'
                        ' return [x + a.width / 2, y + a.height / 2]; })()')
        shell.js(f'T.move({x}, {y}); 0')
        time.sleep(0.25)
        if click:
            shell.js('T.clickHere(); 0')
            time.sleep(0.25)

    def history(self):
        return shell.js('T.items().map(i => i.entry.getStringValue())')

    def selected(self):
        return shell.js('T.ind.currentCard?.entry.getStringValue() ?? null')

    def clipboard(self):
        return shell.js_async('T.clip()')

    def visible(self):
        return shell.js('T.items().filter(i => i.visible).map(i => i.entry.getStringValue())')

    def search(self, text):
        shell.js(f'T.ind._history.searchEntry.set_text({json.dumps(text)}); 0')
        return self.visible()

    def click(self, text, button):
        shell.js(f'T.item({json.dumps(text)}).{button}.emit("clicked", 0); 0')

    def pin(self, text):
        self.click(text, 'pinBtn')
        time.sleep(0.1)

    def saved(self, folder=STATE):
        try:
            with open(f'{folder}/history.json') as f:
                return json.load(f)['entries']
        except (OSError, ValueError):
            return []

    def saved_text(self, folder=STATE):
        return [e.get('text') for e in self.saved(folder)]

    def press(self, label):
        wait(lambda: shell.js(f'T.press({json.dumps(label)})'), f'dialog button {label!r}')

    def open_window(self):
        path = f'{HOME}/typed.txt'
        open(path, 'w').close()
        self.apps.append(subprocess.Popen(['gjs', '-m', '/src/tests/typing_window.js', path]))
        wait(lambda: shell.js('global.display.focus_window?.title') == 'Typing window', 'window focus', 10)
        time.sleep(0.3)

        def typed():
            with open(path) as f:
                return f.read()
        return typed


class Basics(Base):
    def test_extension_loads(self):
        info = shell.js(f'(() => {{ const e = T.Main.extensionManager.lookup("{UUID}"); return [e.state, e.error ?? ""]; }})()')
        self.assertEqual(info, [1, ''])

    def test_survives_repeated_disable_and_enable(self):
        for _ in range(5):
            shell.reload()
        self.copy('still works')

    def test_starts_no_other_programs(self):
        for path in glob.glob(f'{EXT_DIR}/**/*.js', recursive=True):
            with open(path) as f:
                self.assertNotRegex(f.read(), r'spawn|Gio\.Subprocess', path)

    def test_nothing_is_left_behind_after_disabling(self):
        shell.reload()
        count = shell.js('global.stage.get_n_children()')
        for _ in range(3):
            shell.reload()
        self.assertEqual(shell.js('global.stage.get_n_children()'), count)

    def test_disabling_right_after_opening_and_closing_the_menu(self):
        # tearDown checks that this logs no errors
        for _ in range(5):
            shell.js(f'T.ind.menu.open(); T.ind.menu.close(); T.Main.extensionManager.disableExtension("{UUID}"); 0')
            wait(lambda: shell.js('!T.ind'), 'extension to be disabled')
            time.sleep(0.2)
            shell.js('imports.system.gc(); 0')
            shell.enable()

    def test_every_icon_exists(self):
        names = set()
        for path in glob.glob(f'{EXT_DIR}/**/*.js', recursive=True):
            with open(path) as f:
                names |= set(re.findall(r"'([a-z0-9-]+-symbolic)'", f.read()))
        self.assertGreater(len(names), 10)
        missing = shell.js(f'(() => {{ const theme = new T.St.IconTheme(); return {json.dumps(sorted(names))}'
                           '.filter(name => !theme.has_icon(name)); })()')
        self.assertEqual(missing, [])

    def test_notifications_are_gone_after_disabling(self):
        shell.setting('notify-on-copy', 'true')
        self.copy('one')
        count = 'T.Main.messageTray.getSources().filter(s => s.title === "Clipboard Cards").length'
        wait(lambda: shell.js(count) == 1, 'notification')
        shell.disable()
        self.assertEqual(shell.js(count), 0)
        shell.enable()

    def test_top_bar_after_unlocking_in_private_mode(self):
        shell.setting('display-mode', '1')
        self.copy('visible')
        shell.js('T.ind.togglePrivateMode(); 0')
        shell.reload()
        self.assertEqual(shell.js('T.ind._panelContent.label.text'), '...')

    def test_empty_menu(self):
        shell.js('T.ind.menu.open(); 0')
        time.sleep(0.5)
        self.assertEqual(shell.js('T.ind._history.emptyStateLabel.text'), 'Clipboard is empty')
        shell.screenshot('menu-empty')


class History(Base):
    def test_copied_text_is_recorded_and_saved(self):
        self.copy('hello', 'world')
        self.assertEqual(self.history(), ['hello', 'world'])
        wait(lambda: self.saved_text() == ['hello', 'world'], 'history to be saved')

    def test_unicode_and_multiline_text(self):
        text = 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ 👋\nline two\t<b>&amp;</b>'
        self.copy(text)
        shell.reload()
        self.assertEqual(self.history(), [text])

    def test_last_of_several_quick_copies_is_recorded(self):
        for round in range(5):
            shell.js('for (let i = 0; i < 20; i++) T.St.Clipboard.get_default()'
                     f'.set_text(T.St.ClipboardType.CLIPBOARD, "{round}-" + i); 0')
            wait(lambda: self.selected() == f'{round}-19', 'the last copy to be recorded', 2)

    def test_duplicates_are_not_added_twice(self):
        self.copy('a', 'b', 'a')
        self.assertEqual(self.history(), ['a', 'b'])

    def test_locking_the_screen_frees_the_memory(self):
        self.copy('text')
        shell.js('T.settings = new WeakRef(T.ind._settings); T.old = []; 0')
        for _ in range(8):
            shell.js('T.old.push(new WeakRef(T.items()[0].entry)); 0')
            shell.reload()
        for _ in range(4):
            shell.js('imports.system.gc(); 0')
            time.sleep(0.3)
        # Caches of the JavaScript engine may hold the last one or two for a while, but it must not add up
        self.assertLessEqual(shell.js('T.old.filter(ref => ref.deref()).length'), 2)
        # GNOME Shell can freeze when a settings object is freed, so there is only one
        self.assertTrue(shell.js('T.settings.deref() === T.ind._settings'))

    def test_locking_often_with_images_does_not_freeze(self):
        # Images in the memory of JavaScript made GJS drop callbacks, after about ten times
        for i in range(4):
            with open(f'{HOME}/image-{i}', 'wb') as f:
                f.write(bytes([i]) * 1000000)
        shell.js_async(f'''import("file://{EXT_DIR}/lib/clipboardEntry.js").then(({{ ClipboardEntry }}) => {{
            const load = i => T.Gio.File.new_for_path(`{HOME}/image-${{i}}`).load_bytes(null)[0];
            for (let i = 0; i < 4; i++) T.ind._history.addCard(new ClipboardEntry("image/png", load(i), true));
            const text = i => new TextEncoder().encode(`item ${{i}} ${{"some words ".repeat(40)}}`);
            for (let i = 0; i < 300; i++) T.ind._history.addCard(new ClipboardEntry("text/plain", text(i), true));
            return T.ind._storage.save(); }})''')
        for _ in range(25):
            shell.js(f'T.Main.extensionManager.disableExtension("{UUID}"); 0')
            shell.enable()
        self.assertEqual(len(self.history()), 304)

    def test_copied_image_is_recorded_and_survives_reload(self):
        self.copy_image()
        wait(lambda: len(self.history()) == 1, 'image')
        self.assertTrue(shell.js('T.items()[0].entry.isImage()'))
        shell.reload()
        self.assertTrue(shell.js('T.items().length === 1 && T.items()[0].entry.isImage()'))

    def test_history_survives_reload(self):
        self.copy('one', 'two')
        shell.reload()
        self.assertEqual(self.history(), ['one', 'two'])

    def test_oldest_entries_are_dropped_at_the_limit(self):
        shell.setting('history-size', '3')
        self.copy('1', '2', '3', '4', '5')
        self.assertEqual(self.history(), ['3', '4', '5'])

    def test_delete_button(self):
        self.copy('keep', 'remove')
        self.click('remove', 'deleteBtn')
        self.assertEqual(self.history(), ['keep'])

    def test_selecting_an_item_copies_it(self):
        self.copy('old', 'new')
        shell.js('T.item("old").activate(null); 0')
        wait(lambda: self.clipboard() == 'old', 'clipboard to change')

    def test_next_and_previous_shortcuts(self):
        self.copy('a', 'b', 'c')
        shell.js('T.ind.cycle(1); 0')
        wait(lambda: self.clipboard() == 'b', 'next entry')
        shell.js('T.ind.cycle(-1); 0')
        wait(lambda: self.clipboard() == 'c', 'previous entry')

    def test_pressing_shortcuts(self):
        def press(letter):
            shell.js('(() => { const k = T.Clutter, t = () => T.GLib.get_monotonic_time();'
                     f'const keys = [k.KEY_Control_L, k.KEY_Alt_L, k.KEY_{letter}];'
                     'for (const key of keys) T.kbd.notify_keyval(t(), key, 1);'
                     'for (const key of keys.reverse()) T.kbd.notify_keyval(t(), key, 0); })(); 0')
            time.sleep(0.3)
        self.copy('a', 'b')
        shell.setting('clipboard-cards-prev-entry', "['<Control><Alt>j']")
        press('j')
        self.assertEqual(self.selected(), 'a')
        shell.setting('clipboard-cards-prev-entry', "['<Control><Alt>k']")
        press('j')
        self.assertEqual(self.selected(), 'a', 'the old keys still work')
        press('k')
        self.assertEqual(self.selected(), 'b')
        shell.setting('enable-keybindings', 'false')
        press('k')
        self.assertEqual(self.selected(), 'b', 'shortcuts are off')
        shell.setting('enable-keybindings', 'true')
        press('k')
        self.assertEqual(self.selected(), 'a')
        shell.setting('clipboard-cards-private-mode', "['<Control><Alt>u']")
        press('u')
        self.assertTrue(shell.js('T.ind._session.isPrivate'))

    def test_shortcuts_work_after_the_current_item_was_deleted(self):
        self.copy('a', 'b', 'c')
        self.click('c', 'deleteBtn')
        shell.js('T.ind.cycle(1); 0')
        self.assertEqual(self.selected(), 'b')
        self.click('b', 'deleteBtn')
        shell.js('T.ind.cycle(-1); 0')
        self.assertEqual(self.selected(), 'a')
        self.click('a', 'deleteBtn')
        shell.js('T.ind.cycle(1); 0')  # nothing to select
        self.assertIsNone(self.selected())

    def test_item_deleted_right_after_a_shortcut_does_not_come_back(self):
        shell.setting('move-item-first', 'true')
        self.copy('a', 'b')
        shell.js('T.ind.cycle(1); 0')
        self.click('a', 'deleteBtn')
        time.sleep(1.2)
        self.assertNotEqual(self.clipboard(), 'a')
        self.assertEqual(self.history(), ['b'])

    def test_shortcut_does_not_undo_a_copy_right_after_it(self):
        shell.setting('move-item-first', 'true')
        for private in (False, True):
            with self.subTest(private=private):
                self.copy('a', 'b')
                shell.js('T.ind.cycle(1); 0')
                if private:
                    shell.js('T.ind.togglePrivateMode(); 0')
                self.copy_raw(b'newer')
                time.sleep(1.2)
                self.assertEqual(self.clipboard(), 'newer')

    def test_shortcut_notification_is_short(self):
        shell.setting('notify-on-cycle', 'true')
        self.copy('long text ' * 5000, 'b')
        shell.js('T.ind.cycle(1); 0')
        body = wait(lambda: shell.js('T.ind._notifier._source?.notifications[0]?.body'), 'notification')
        self.assertTrue(body.startswith('2 / 2: long text'), body[:50])
        self.assertLess(len(body), 300)

    def test_clearing_leaves_a_private_copy_on_the_clipboard(self):
        self.copy('a')
        shell.js('T.ind.togglePrivateMode(); 0')
        self.copy_raw(b'private')
        time.sleep(0.3)
        shell.js('T.ind.clearHistory(true); 0')
        time.sleep(0.3)
        self.assertEqual(self.clipboard(), 'private')
        self.assertEqual(self.history(), [])

    def test_automatic_clearing_does_not_depend_on_time_awake(self):
        self.copy('a')
        shell.setting('clear-history-on-interval', 'true')
        time.sleep(0.3)
        self.assertEqual(self.history(), ['a'])
        # As after a suspend: the clock is past the time, but a timeout would not have fired yet
        shell.setting('next-history-clear', '1000')
        wait(lambda: self.history() == [], 'history to be cleared', 4)

    def test_clear_history_keeps_pinned_items(self):
        self.copy('pinned', 'normal')
        self.pin('pinned')
        shell.js('T.ind.askToClearHistory(); 0')
        self.press('Clear')
        wait(lambda: self.history() == ['pinned'], 'history to be cleared')

    def test_overdue_automatic_clear_runs(self):
        self.copy('secret')
        time.sleep(0.3)
        shell.disable()
        shell.setting('clear-history-on-interval', 'true')
        shell.setting('next-history-clear', '1000')
        shell.enable()
        wait(lambda: self.history() == [], 'automatic clear')


class Cards(Base):
    def actions_shown(self, text):
        return shell.js(f'T.item({json.dumps(text)})._actions.map(b => b.opacity)')

    def test_content_types(self):
        samples = {
            'https://github.com/user/repo': 'link', 'www.example.com': 'link', 'http://localhost:8080/x?y=1': 'link',
            '#ff8800': 'color', 'rgb(10, 20, 30)': 'color', '#hashtag': 'text',
            'function add(a, b) {\n  return a + b;\n}': 'code', 'def f(x):\n    return x == 1 and {}': 'code',
            'git commit -m "x"': 'code', '{\n  "name": "x",\n  "n": 1\n}': 'code',
            '<div class="a">\n  <p>hi</p>\n</div>': 'code', 'SELECT * FROM users;': 'code',
            'Hello sir, the help center page is now live.': 'text', 'see https://example.com for more': 'text',
            'Dear team,\n\nPlease return the form (by Friday); thanks!\n- Sam': 'text', '12:30 -> lunch': 'text',
        }
        found = {}
        for text in samples:
            self.copy(text)
            found[text] = shell.js(f'T.item({json.dumps(text)}).contentType')
        self.assertEqual(found, samples)

    def test_filter_chips(self):
        self.copy('plain', 'https://example.com/a', 'git status --short', 'https://example.com/b')
        self.pin('plain')
        self.open_menu()
        expected = {'pinned': ['plain'], 'link': ['https://example.com/a', 'https://example.com/b'],
                    'code': ['git status --short'], 'image': [], 'all': self.history()}
        for name, items in expected.items():
            self.point_at(f'T.ind._history.filterChips["{name}"]', click=True)
            self.assertEqual(self.visible(), items, name)
        self.point_at('T.ind._history.filterChips.link', click=True)
        self.assertEqual(self.search('/b'), ['https://example.com/b'])

    def test_no_matches_message(self):
        self.copy('something')
        self.open_menu()
        self.search('zzz')
        self.assertTrue(shell.js('T.ind._history.emptyState.visible'))
        self.assertEqual(shell.js('T.ind._history.emptyStateLabel.text'), 'Nothing found')

    def test_mouse_wheel_scrolls(self):
        self.copy(*[f'item {i}' for i in range(12)])
        self.open_menu()
        self.point_at('T.ind._history.scrollView')
        shell.js('T.scrollDown(); 0')
        time.sleep(0.4)
        self.assertGreater(shell.js('T.ind._history.scrollView.vadjustment.value'), 0)

    def fill(self, count):
        """Add many cards at once, 'item 0' being the oldest."""
        shell.js_async(f'''import("file://{EXT_DIR}/lib/clipboardEntry.js").then(({{ ClipboardEntry }}) =>
            T.ind._history.replaceCards(Array.from({{ length: {count} }}, (_, i) =>
                new ClipboardEntry("text/plain", new TextEncoder().encode(`item ${{i}}`), false))))''')

    def shown(self):
        return shell.js('T.items().filter(i => i.visible).map(i => i.entry.getStringValue()).reverse()')

    def scroll_to_end(self):
        shell.js('(() => { const a = T.ind._history.scrollView.vadjustment; a.value = a.upper - a.page_size; })()')

    def test_long_history_is_shown_in_parts(self):
        # GNOME Shell lays out every visible card when the menu opens, which takes long for hundreds
        self.fill(100)
        self.open_menu()
        first = self.shown()
        self.assertLess(len(first), 40)
        self.assertEqual(first[0], 'item 99')
        self.scroll_to_end()
        wait(lambda: len(self.shown()) > len(first), 'more cards')
        for _ in range(10):
            self.scroll_to_end()
            time.sleep(0.1)
        self.assertEqual(self.shown(), [f'item {i}' for i in reversed(range(100))])
        # Search looks at all of them, and the next time the menu opens fast again
        self.search('item 3')
        self.assertEqual(len(self.shown()), 11)
        shell.js('T.ind.menu.close(); 0')
        time.sleep(0.4)
        self.open_menu()
        self.assertEqual(self.shown(), first)
        self.assertEqual(shell.js('T.ind._history.scrollView.vadjustment.value'), 0)

    def test_keyboard_reaches_cards_that_are_not_shown_yet(self):
        self.fill(60)
        self.open_menu()
        last = self.shown()[-1]
        shell.js(f'T.item("{last}").grab_key_focus(); 0')
        wait(lambda: len(self.shown()) > 20, 'more cards')
        self.key('Down')
        following = f'item {int(last.split()[1]) - 1}'
        self.assertTrue(shell.js(f'T.item("{following}").has_key_focus()'))

    def test_extension_can_be_turned_off_while_the_menu_is_open(self):
        self.fill(30)
        self.open_menu()
        self.search('item 2')
        shell.disable()
        shell.enable()  # tearDown looks for errors in the log

    def test_scrollbar_is_only_there_when_needed(self):
        self.fill(2)
        self.open_menu()
        self.assertTrue(shell.js('T.ind._history.filterChips.all.has_style_pseudo_class("checked")'))
        self.assertFalse(shell.js('T.ind._history.scrollView.vscrollbar_visible'))
        self.fill(30)
        wait(lambda: shell.js('T.ind._history.scrollView.vscrollbar_visible'), 'scrollbar')
        time.sleep(0.3)
        shell.screenshot('scrollbar')

    def test_pointing_at_a_card_does_not_scroll(self):
        self.fill(30)
        self.open_menu()
        # The bottom edge of the list, where a card is cut off
        x, y, height = shell.js('(() => { const v = T.ind._history.scrollView; return [...v.get_transformed_position(), v.height]; })()')
        for offset in (height - 5, 5, height - 5):
            shell.js(f'T.move({x + 150}, {y + offset}); 0')
            time.sleep(0.4)
            self.assertTrue(shell.js('T.items().some(i => i.hover)'))
            self.assertEqual(shell.js('T.ind._history.scrollView.vadjustment.value'), 0)

    def test_preview_height_follows_the_text(self):
        long_text = 'many words that need several lines to fit ' * 20
        self.copy('short', long_text)
        self.open_menu()
        short, long = (shell.js(f'T.item({json.dumps(t)}).label_actor.height') for t in ('short', long_text))
        self.assertAlmostEqual(long / short, 2, delta=0.2)

    def test_actions_appear_on_hover_only(self):
        self.copy('a', 'b')
        self.open_menu()
        self.assertEqual(set(self.actions_shown('a')), {0})
        self.point_at('T.item("a")')
        self.assertEqual(set(self.actions_shown('a')), {255})
        self.assertEqual(set(self.actions_shown('b')), {0})

    def test_mouse_clicks_reach_card_and_buttons(self):
        self.copy('a', 'b', 'c')
        self.open_menu()
        self.point_at('T.item("b")')
        self.point_at('T.item("b").deleteBtn', click=True)
        self.assertEqual(self.history(), ['a', 'c'])
        self.point_at('T.item("a")', click=True)
        wait(lambda: self.clipboard() == 'a', 'clipboard to change')
        self.assertFalse(shell.js('T.ind.menu.isOpen'))

    def test_keyboard_control(self):
        self.copy('a', 'b', 'c')
        self.open_menu()
        for _ in range(8):  # past the chips to the first card
            if shell.js('T.item("c").has_key_focus()'):
                break
            self.key('Down')
        self.assertTrue(shell.js('T.item("c").has_key_focus()'), 'the arrow keys do not reach the cards')
        self.assertEqual(set(self.actions_shown('c')), {255})
        self.key('p', ctrl=True)
        self.assertTrue(shell.js('T.item("c").entry.isFavorite()'))
        for button in ('pinBtn', 'pasteBtn', 'qrBtn', 'deleteBtn'):
            self.key('Right')
            self.assertTrue(shell.js(f'T.item("c").{button}.has_key_focus()'), button)
            self.assertEqual(set(self.actions_shown('c')), {255})
        for _ in range(4):
            self.key('Left')
        self.assertTrue(shell.js('T.item("c").has_key_focus()'))
        self.key('Down')
        self.key('Delete')
        self.assertEqual(self.history(), ['a', 'c'])
        self.key('Return')
        wait(lambda: self.clipboard() == 'a', 'clipboard to change')

    def test_activation_keys_work_exactly_once(self):
        typed = self.open_window()
        shell.setting('paste-on-select', 'true')
        self.copy('x')
        for count, key in enumerate(('Return', 'KP_Enter', 'space', 'v'), 1):
            self.open_menu()
            shell.js('T.item("x").grab_key_focus(); 0')
            self.key(key, ctrl=key == 'v')
            wait(lambda: len(typed()) >= count, f'{key} to paste')
            time.sleep(0.8)
            self.assertEqual(typed(), 'x' * count, key)

    def test_private_mode_banner(self):
        self.copy('a')
        self.open_menu()
        self.point_at('T.ind._history.privateModeButton', click=True)
        self.assertTrue(shell.js('T.ind._history.privateBanner.visible'))
        self.assertFalse(shell.js('T.ind._history.cardList.visible || T.ind._history.searchEntry.visible'))
        shell.screenshot('private-mode')
        self.point_at('T.ind._history.privateModeButton', click=True)
        self.assertTrue(shell.js('T.ind._history.cardList.visible && !T.ind._history.privateBanner.visible'))

    def test_age_survives_reload(self):
        self.copy('a')
        shell.js('T.item("a").entry.timestamp -= 5 * 60000; T.ind._storage.save(); 0')
        shell.reload()
        self.assertEqual(shell.js('T.item("a")._details.text'), 'Text · 5 min')

    def test_move_to_top_keeps_images(self):
        shell.setting('move-item-first', 'true')
        self.copy_image()
        self.copy('text')
        shell.js('T.items()[0].activate(null); 0')
        wait(lambda: self.history()[0] == 'text', 'image to move to the top')
        shell.reload()
        self.assertEqual(len(self.history()), 2)

    def test_appearance(self):
        self.copy('Meeting moved to Thursday', '#e66100', 'const total = items\n    .filter(i => i.ok)\n    .length;')
        self.copy_image(1920, 1080)
        self.copy('Hello sir, the help center page is now live and you can review it whenever you have time. '
                  'Please tell me if anything is missing or needs to change.', 'https://github.com/user/repo')
        self.pin('Meeting moved to Thursday')
        self.open_menu()
        wait(lambda: shell.js('T.items().some(i => i._imageSize === "1920×1080")'), 'thumbnail')
        heights = shell.js('T.items().map(i => i.height)')
        self.assertLess(max(heights), 170)
        self.point_at('T.items()[4]')
        shell.screenshot('menu')
        shell.js('T.item("#e66100").grab_key_focus(); 0')
        time.sleep(0.5)
        shell.screenshot('menu-scrolled')


class Pinning(Base):
    def test_pin_survives_reload(self):
        self.copy('pinned', 'normal')
        self.pin('pinned')
        shell.reload()
        self.assertTrue(shell.js('T.item("pinned").entry.isFavorite()'))
        self.assertFalse(shell.js('T.item("normal").entry.isFavorite()'))

    def test_history_limit_never_drops_pinned_items_on_reload(self):
        self.copy('p1', 'p2', 'p3')
        for p in ('p1', 'p2', 'p3'):
            self.pin(p)
        shell.setting('history-size', '2')
        shell.reload()
        self.assertEqual(sorted(self.history()), ['p1', 'p2', 'p3'])


class Search(Base):
    def test_plain_search(self):
        self.copy('Apple pie', 'banana')
        self.assertEqual(self.search('apple'), ['Apple pie'])
        self.assertEqual(self.search(''), ['Apple pie', 'banana'])

    def test_case_sensitive_search(self):
        shell.setting('case-sensitive-search', 'true')
        self.copy('Apple pie', 'apple tart')
        self.assertEqual(self.search('Apple'), ['Apple pie'])

    def test_regex_search(self):
        shell.setting('regex-search', 'true')
        self.copy('order 123', 'order abc')
        self.assertEqual(self.search('order [0-9]+'), ['order 123'])

    def test_regex_uppercase_classes(self):
        shell.setting('regex-search', 'true')
        self.copy('12345', 'abc')
        self.assertEqual(self.search(r'^\D+$'), ['abc'])

    def test_unfinished_regex_does_not_raise_errors(self):
        shell.setting('regex-search', 'true')
        self.copy('call(me)')
        self.search('call(')  # tearDown fails the test if an error is logged

    def search_text(self):
        return shell.js('T.ind._history.searchEntry.get_text()')

    def test_typing_while_a_card_has_focus_searches(self):
        self.copy('vip pass', 'banana')
        self.open_menu()
        self.point_at('T.item("banana")')
        self.assertTrue(shell.js('T.item("banana").has_key_focus()'))
        for key in 'vip':  # v and p must not paste or pin
            self.key(key)
        self.assertEqual(self.search_text(), 'vip')
        self.assertEqual(self.visible(), ['vip pass'])
        self.assertFalse(shell.js('T.items().some(i => i.entry.isFavorite())'))

    def test_typing_while_a_button_has_focus_searches(self):
        self.copy('apple', 'banana')
        self.open_menu()
        for button in ('filterChips.all', 'privateModeButton', '_clearButton'):
            shell.js(f'T.ind._history.searchEntry.set_text(""); T.ind._history.{button}.grab_key_focus(); 0')
            self.key('a')
            self.key('p')
            self.assertEqual(self.search_text(), 'ap', button)
            self.assertEqual(self.visible(), ['apple'], button)

    def test_typing_right_after_opening_searches(self):
        self.copy('apple', 'banana')
        shell.js('T.ind.menu.open(); for (const k of "app") T.key(T.Clutter[`KEY_${k}`]); 0')
        wait(lambda: self.search_text() == 'app', 'the text in the search')
        self.assertEqual(self.visible(), ['apple'])

    def test_space_and_backspace_continue_a_search(self):
        self.copy('ab cd', 'abc')
        self.open_menu()
        self.search('ab')
        shell.js('T.item("abc").grab_key_focus(); 0')
        self.key('space')
        self.assertEqual(self.search_text(), 'ab ')
        self.assertTrue(shell.js('T.ind.menu.isOpen'))
        shell.js('T.item("ab cd").grab_key_focus(); 0')
        self.key('BackSpace')
        self.assertEqual(self.search_text(), 'ab')

    def test_typing_in_private_mode_does_nothing(self):
        self.copy('apple')
        self.open_menu()
        self.point_at('T.ind._history.privateModeButton', click=True)
        shell.js('T.ind._history.privateModeButton.grab_key_focus(); 0')
        self.key('a')
        self.assertEqual(self.search_text(), '')


class Privacy(Base):
    def test_private_mode_records_nothing(self):
        self.copy('public')
        shell.js('T.ind.togglePrivateMode(); 0')
        self.copy_raw(b'secret')
        time.sleep(0.5)
        self.assertEqual(self.history(), ['public'])

    def test_secret_copied_while_another_copy_is_being_read_is_not_recorded(self):
        for round in range(5):
            # Reading an image takes several steps, so the second copy comes in between
            shell.js('(() => { const clip = T.St.Clipboard.get_default(), type = T.St.ClipboardType.CLIPBOARD;'
                     f'clip.set_content(type, "image/webp", new T.GLib.Bytes("image {round}"));'
                     f'T.ind.togglePrivateMode(); clip.set_content(type, "text/plain", new T.GLib.Bytes("secret {round}")); }})(); 0')
            time.sleep(0.4)
            self.assertFalse([text for text in self.history() if 'secret' in text])
            shell.js('T.ind.togglePrivateMode(); 0')
            time.sleep(0.2)

    def test_copy_marked_as_password_is_not_recorded(self):
        self.copy('before')
        self.apps.append(subprocess.Popen(['python3', '/src/tests/copy_password.py']))
        wait(lambda: self.clipboard() == 'password', 'password on the clipboard', 15)
        time.sleep(0.4)
        self.assertEqual(self.history(), ['before'])
        self.copy('after')
        self.assertEqual(self.history(), ['before', 'after'])

    def test_excluded_app_is_not_recorded(self):
        self.open_window()
        wm_class = shell.js('global.display.focus_window.get_wm_class()')
        self.copy('before')
        shell.setting('excluded-apps', f"['{wm_class}']")
        self.copy_raw(b'secret')
        time.sleep(0.5)
        self.assertNotIn('secret', self.history())

    def test_top_bar_never_shows_what_an_excluded_app_copied(self):
        self.copy('public')
        shell.setting('display-mode', '1')
        shell.setting('excluded-apps', "['test.TypingWindow']")
        self.open_window()
        self.copy_raw(b'secret')
        time.sleep(0.3)
        shell.setting('preview-lines', '3')  # any setting
        time.sleep(0.3)
        self.assertEqual(shell.js('T.ind._panelContent.label.text'), 'public')

    def test_unlocking_the_screen_leaves_the_clipboard_alone(self):
        # The extension is off while the screen is locked
        self.copy('old', 'recorded')
        shell.setting('excluded-apps', "['test.TypingWindow']")
        self.open_window()
        self.copy_raw(b'from an excluded app')
        time.sleep(0.3)
        shell.reload()
        time.sleep(0.5)
        self.assertEqual(self.clipboard(), 'from an excluded app')
        self.assertEqual(self.history(), ['old', 'recorded'])
        self.assertIsNone(self.selected())

    def test_current_item_is_still_current_after_unlocking(self):
        self.copy('older', 'newest', 'older')
        shell.reload()
        wait(lambda: self.selected() == 'older', 'older item to be current')
        self.assertEqual(self.clipboard(), 'older')

    def test_app_picked_from_the_list_is_not_recorded(self):
        # The list saves the launcher name, which differs from this window's class name
        shell.setting('excluded-apps', "['my-password-safe']")
        self.open_window()
        self.assertNotEqual(shell.js('global.display.focus_window.get_wm_class()'), 'my-password-safe')
        self.copy_raw(b'secret')
        time.sleep(0.5)
        self.assertEqual(self.history(), [])

    def test_turning_on_save_only_pinned_removes_the_others_from_disk(self):
        self.copy('keep', 'secret')
        self.pin('keep')
        wait(lambda: 'secret' in self.saved_text(), 'history to be saved')
        shell.setting('cache-only-favorites', 'true')
        wait(lambda: self.saved_text() == ['keep'], 'unpinned item to leave the disk')
        self.assertEqual(self.history(), ['keep', 'secret'])
        shell.setting('cache-only-favorites', 'false')
        wait(lambda: self.saved_text() == ['keep', 'secret'], 'unpinned item to be saved again')

    def test_cache_only_pinned_never_writes_other_items_to_disk(self):
        shell.setting('cache-only-favorites', 'true')
        self.copy('my password')
        time.sleep(0.5)
        self.assertNotIn('my password', self.saved_text())
        shell.setting('display-mode', '2')
        self.copy_image()
        time.sleep(0.5)
        self.assertFalse(os.path.exists(f'{STATE}/history-files'))
        for name in os.listdir(STATE):
            with open(f'{STATE}/{name}') as f:
                self.assertNotIn('my password', f.read())


class Options(Base):
    def test_pasting_twice_and_copying_right_after_pasting(self):
        typed = self.open_window()
        self.copy('one ', 'two ', 'before')
        self.click('one ', 'pasteBtn')
        wait(lambda: typed() == 'one ', 'first paste')
        self.click('two ', 'pasteBtn')
        wait(lambda: typed() == 'one two ', 'second paste')
        wait(lambda: self.clipboard() == 'before', 'clipboard to be restored')
        self.click('one ', 'pasteBtn')
        wait(lambda: typed() == 'one two one ', 'third paste')
        self.copy_raw(b'new')
        time.sleep(1)
        self.assertEqual(self.clipboard(), 'new')

    def test_strip_whitespace(self):
        shell.setting('strip-text', 'true')
        self.copy_raw(b'  padded  ')
        wait(lambda: self.history(), 'text')
        self.assertEqual(self.history(), ['padded'])

    def test_preview_lines_and_always_shown_actions(self):
        text = 'many words that need several lines to fit ' * 20
        code = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;'
        self.copy('short', text, code)
        self.open_menu()
        height = 'T.item({}).label_actor.height'
        line = shell.js(height.format('"short"'))
        for lines in (1, 3, 2):
            shell.setting('preview-lines', str(lines))
            time.sleep(0.1)
            self.assertAlmostEqual(shell.js(height.format(json.dumps(text))) / line, lines, delta=0.2)
            self.assertEqual(shell.js(f'T.item({json.dumps(code)}).label_actor.text').count('\n'), lines - 1)
        self.assertEqual(shell.js('T.item("short").pinBtn.opacity'), 0)
        shell.setting('show-actions', '1')
        self.assertEqual(shell.js('T.item("short").pinBtn.opacity'), 255)

    def test_paste_on_select(self):
        typed = self.open_window()
        shell.setting('paste-on-select', 'true')
        self.copy('paste me', 'other')
        self.open_menu()
        self.point_at('T.item("paste me")', click=True)
        wait(lambda: typed() == 'paste me', 'text to be pasted')
        time.sleep(0.8)
        self.assertEqual((self.clipboard(), self.selected()), ('paste me', 'paste me'))

    def test_cancel_button_on_copy_notification(self):
        shell.setting('notify-on-copy', 'true')
        self.copy('first', 'second')
        wait(lambda: shell.js('!!T.ind._notifier._source?.notifications[0]?.actions.length'), 'notification')
        shell.js('T.ind._notifier._source.notifications[0].actions[0].activate(); 0')
        time.sleep(0.4)
        self.assertEqual(self.history(), ['first'])
        self.assertEqual(self.clipboard(), 'first')

    def test_cancel_after_the_item_was_deleted_leaves_others_alone(self):
        self.copy('old')
        self.pin('old')
        shell.setting('notify-on-copy', 'true')
        self.copy('new')
        notification = 'T.ind._notifier._source?.notifications[0]'
        wait(lambda: shell.js(f'{notification}?.actions.length'), 'cancel button')
        self.click('new', 'deleteBtn')
        shell.js(f'{notification}.actions[0].activate(); 0')
        self.assertEqual(self.history(), ['old'])

    def test_what_the_top_bar_shows(self):
        state = '[T.ind.visible, T.ind._panelContent.icon.visible, T.ind._panelContent.label.visible, T.ind._panelContent.image.visible]'
        for mode, expected in enumerate(([True, True, False, False], [True, False, True, True],
                                         [True, True, True, True], None)):
            with self.subTest(mode=mode):
                shell.setting('display-mode', str(mode))
                if expected:
                    wait(lambda: shell.js(state) == expected, 'top bar to change')
                else:
                    wait(lambda: not shell.js('T.ind.visible'), 'top bar button to disappear')

    def test_pasting_does_not_undo_a_private_copy_right_after_it(self):
        self.copy('a', 'b')
        self.click('a', 'pasteBtn')
        shell.js('T.ind.togglePrivateMode(); 0')
        self.copy_raw(b'private')
        time.sleep(1.5)
        self.assertEqual(self.clipboard(), 'private')

    def test_paste_button_types_into_the_focused_window(self):
        typed = self.open_window()
        self.copy('paste me', 'other')
        self.click('paste me', 'pasteBtn')
        wait(lambda: typed() == 'paste me', 'text to be pasted')
        wait(lambda: self.clipboard() == 'other', 'clipboard to be restored')


class SettingsWindow:
    """The real settings window, controlled with JavaScript."""
    def __init__(self):
        self.errors = open(f'{OUTPUT}/settings-window.log', 'w+')
        lib = '/usr/lib/gnome-shell'
        self.process = subprocess.Popen(
            ['gjs', '-m', '/src/tests/settings_window.js', UUID], text=True,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.errors,
            env={**os.environ, 'GI_TYPELIB_PATH': f'{lib}/girepository-1.0:{lib}', 'LD_LIBRARY_PATH': lib})
        wait(lambda: shell.js('global.display.focus_window?.title') == 'Clipboard Cards', 'settings window', 15)
        time.sleep(0.5)

    def js(self, code):
        self.process.stdin.write(code + '\n')
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        answer = json.loads(line or '{"error": "the settings window has crashed"}')
        assert 'error' not in answer, f'{answer}\n{code}'
        return answer['value']

    def close(self):
        self.process.kill()
        self.process.wait()
        self.process.stdin.close()
        self.process.stdout.close()
        self.errors.seek(0)
        lines = [line for line in self.errors if 'CRITICAL' in line or 'JS ERROR' in line or 'Adwaita-WARNING' in line]
        self.errors.close()
        return lines


class Settings(Base):
    def setUp(self):
        super().setUp()
        self.window = SettingsWindow()

    def tearDown(self):
        errors = self.window.close()
        super().tearDown()
        self.assertFalse(errors, 'the settings window logged errors')

    def get(self, key):
        return subprocess.run(['gsettings', '--schemadir', f'{EXT_DIR}/schemas', 'get', SCHEMA, key],
                              capture_output=True, text=True, check=True).stdout.strip()

    def expect(self, key, value):
        # Changes made in the window take a moment to reach other processes
        wait(lambda: self.get(key) == value, f'{key} to become {value}')

    def show(self, page):
        self.window.js(f'win.visible_page_name = "{page}"; 0')
        time.sleep(0.4)

    def sensitive(self, title):
        return self.window.js(f'row({json.dumps(title)}).sensitive')

    def test_every_page_fits_both_themes_and_a_narrow_window(self):
        for page in ('general', 'history', 'privacy', 'shortcuts'):
            self.show(page)
            shell.screenshot(f'settings-{page}')
        self.window.js('Adw.StyleManager.get_default().color_scheme = Adw.ColorScheme.FORCE_DARK; 0')
        self.show('privacy')
        shell.screenshot('settings-dark')
        self.window.js('win.set_default_size(360, 600); 0')
        time.sleep(0.5)
        self.assertLessEqual(self.window.js('win.get_width()'), 360)
        shell.screenshot('settings-narrow')

    def test_rows_show_and_change_saved_settings(self):
        shell.setting('history-size', '77')
        shell.setting('display-mode', '2')
        self.assertEqual(self.window.js('row("History Size").value'), 77)
        self.assertEqual(self.window.js('row("What to show in top bar").selected'), 2)
        self.window.js('row("Show actions").selected = 1; row("Preview lines").value = 3; 0')
        self.expect('show-actions', '1')
        self.expect('preview-lines', '3')

    def test_every_setting_has_a_row(self):
        # Set each through its row at least once: a row bound to the wrong setting shows up here
        rows = self.window.js('all(Adw.SwitchRow).map(r => r.title)')
        self.assertEqual(len(rows), len(set(rows)))
        before = self.dump()
        self.window.js('all(Adw.SwitchRow).forEach(r => { r.active = !r.active; }); 0')
        time.sleep(0.4)
        changed = [k for k, v in self.dump().items() if before[k] != v and k not in ('last-boot-id', 'next-history-clear')]
        self.assertEqual(len(changed), len(rows), changed)

    def dump(self):
        out = subprocess.run(['gsettings', '--schemadir', f'{EXT_DIR}/schemas', 'list-recursively', SCHEMA],
                             capture_output=True, text=True, check=True).stdout
        return {line.split(' ', 2)[1]: line.split(' ', 2)[2] for line in out.splitlines()}

    def test_dependent_rows_are_grayed_out(self):
        expected = {
            'Storage folder': ('use-custom-storage', 'true', 'false'),
            'History clear interval (in minutes)': ('clear-history-on-interval', 'true', 'false'),
            'Toggle the menu': ('enable-keybindings', 'true', 'false'),
            'Number of characters in top bar': ('display-mode', '1', '0'),
            'Remove down arrow in top bar': ('display-mode', '0', '3'),
        }
        for title, (key, on, off) in expected.items():
            shell.setting(key, on)
            self.assertTrue(self.sensitive(title), title)
            shell.setting(key, off)
            self.assertFalse(self.sensitive(title), title)

    def edit_shortcut(self):
        self.window.js('buttonIn("Next entry").emit("clicked"); 0')
        time.sleep(0.2)

    def label(self):
        return self.window.js('buttonIn("Next entry").label')

    def test_shortcut_can_be_changed_and_turned_off(self):
        shell.setting('clipboard-cards-next-entry', "['<Control>F12']")
        self.show('shortcuts')
        self.assertEqual(self.label(), 'Ctrl+F12')
        self.edit_shortcut()
        self.assertEqual(self.label(), 'Enter shortcut')
        self.key('Control_L')  # a modifier alone, or a letter, is not a shortcut
        self.key('a')
        time.sleep(0.5)
        self.assertEqual(self.get('clipboard-cards-next-entry'), "['<Control>F12']")
        self.key('F7')
        self.expect('clipboard-cards-next-entry', "['F7']")
        self.edit_shortcut()
        self.key('BackSpace')
        self.expect('clipboard-cards-next-entry', '@as []')
        self.assertEqual(self.label(), 'Disabled')

    def test_cancelled_shortcut_does_not_change(self):
        shell.setting('clipboard-cards-next-entry', "['<Control>F12']")
        self.show('shortcuts')
        self.edit_shortcut()
        self.key('Escape')
        self.assertEqual(self.label(), 'Ctrl+F12')
        self.key('F7')
        self.edit_shortcut()
        self.edit_shortcut()  # clicking again cancels as well
        self.key('F7')
        self.edit_shortcut()
        self.window.js('row("Enable shortcuts").grab_focus(); 0')  # and so does going elsewhere
        self.key('F7')
        time.sleep(0.5)
        self.assertEqual((self.get('clipboard-cards-next-entry'), self.label()), ("['<Control>F12']", 'Ctrl+F12'))

    def test_excluded_apps_can_be_added_and_removed(self):
        self.show('privacy')
        self.window.js('const e = row(\'Window class name, e.g. "KeePassXC"\'); e.text = " Secret & Co "; e.emit("apply"); 0')
        self.expect('excluded-apps', "['Secret & Co']")
        self.window.js('buttonIn("Secret & Co").emit("clicked"); 0')
        self.expect('excluded-apps', '@as []')
        self.window.js('row("Choose from installed applications").activate(); 0')
        time.sleep(0.6)
        shell.screenshot('settings-app-chooser')
        self.window.js('row("Password Safe").activate(); 0')
        self.expect('excluded-apps', "['my-password-safe']")
        time.sleep(0.6)
        self.assertTrue(self.window.js('!!row("Password Safe")'))


class StorageHelpers(Base):
    folder = f'{HOME}/my-files'
    text = {'type': 'text/plain;charset=utf-8', 'pinned': False}
    old_text = {'mimetype': 'text/plain;charset=utf-8', 'favorite': False}

    def reboot(self):
        time.sleep(0.3)
        shell.disable()
        shell.setting('last-boot-id', "'previous boot'")
        shell.enable()

    def make_folder(self, path):
        shutil.rmtree(path, ignore_errors=True)
        os.makedirs(path)

    def use_custom_folder(self, prepare=None):
        self.make_folder(self.folder)
        if prepare:
            prepare()
        shell.setting('custom-storage-path', f"'{self.folder}'")
        shell.setting('use-custom-storage', 'true')

    def write_history(self, entries, folder=STATE, name='history.json', **rest):
        os.makedirs(folder, exist_ok=True)
        with open(f'{folder}/{name}', 'w') as f:
            json.dump({'version': 2, 'entries': entries, **rest}, f)

    def start_with(self, contents, name='history.json'):
        shell.disable()
        os.makedirs(STATE, exist_ok=True)
        with open(f'{STATE}/{name}', 'w') as f:
            f.write(contents)
        shell.enable()

    def files(self, folder=STATE):
        try:
            # Without the temporary files that GLib writes first and then renames
            return sorted(f for f in os.listdir(f'{folder}/history-files') if not f.startswith('.goutputstream-'))
        except FileNotFoundError:
            return []

    def last_good(self, folder=STATE):
        with open(f'{folder}/history.json.last-good') as f:
            return [e.get('text') for e in json.load(f)['entries']]

    def notification(self):
        return shell.js('T.ind._notifier._source?.notifications[0]?.body ?? ""')


class Storage(StorageHelpers):
    # Where it is saved ---------------------------------------------------

    def test_history_moves_to_the_custom_folder_and_back(self):
        self.copy('one', 'two')
        self.copy_image()
        self.pin('one')
        history = self.history()
        for target, source in ((self.folder, STATE), (STATE, self.folder)):
            if target == self.folder:
                self.use_custom_folder()
            else:
                shell.setting('use-custom-storage', 'false')
            wait(lambda: len(self.saved(target)) == 3, 'history in the new place')
            wait(lambda: not os.listdir(source), 'old copy to be removed')
            self.assertEqual(self.history(), history)
            shell.reload()
            self.assertEqual(self.history(), history)
            self.assertTrue(shell.js('T.item("one").entry.isFavorite()'))
        shell.setting('use-custom-storage', 'true')
        self.copy('three')
        wait(lambda: 'three' in self.saved_text(self.folder), 'new items in the custom folder')

    def test_history_in_the_chosen_folder_is_not_overwritten(self):
        self.copy('mine')
        self.use_custom_folder(lambda: self.write_history([{**self.text, 'text': 'theirs'}], self.folder))
        wait(lambda: self.history() == ['theirs'], 'history of the chosen folder')
        self.assertEqual(self.saved_text(self.folder), ['theirs'])
        self.assertEqual(self.saved_text(), ['mine'])

    def test_unusable_folder_keeps_the_history_where_it_is(self):
        self.copy('safe')
        shell.setting('custom-storage-path', "'/proc/nope'")
        shell.setting('use-custom-storage', 'true')
        self.copy('still saved')
        wait(lambda: self.saved_text() == ['safe', 'still saved'], 'history in the old place')

    def test_locking_the_screen_while_the_history_moves_loses_nothing(self):
        self.copy('pinned')
        self.pin('pinned')
        time.sleep(0.3)
        self.make_folder(self.folder)
        # Large enough that moving takes a while
        shell.js('(() => { const Entry = T.item("pinned").entry.constructor;'
                 'for (let i = 0; i < 3; i++) T.ind._history.addCard(new Entry("image/png", new Uint8Array(4e6).fill(65 + i), true)); })(); 0')
        history = self.history()
        # Lock and unlock as soon as the first file is there, but not the list
        shell.js(f'''(() => {{ const s = T.ind._settings, m = T.Main.extensionManager;
            const exists = name => T.GLib.file_test('{self.folder}/' + name, T.GLib.FileTest.EXISTS);
            T.midway = null;
            s.set_string('custom-storage-path', '{self.folder}'); s.set_boolean('use-custom-storage', true);
            T.GLib.timeout_add(T.GLib.PRIORITY_HIGH, 1, () => {{
                if (!exists('history-files') && !exists('history.json')) return true;
                T.midway = !exists('history.json');
                m.disableExtension('{UUID}'); m.enableExtension('{UUID}'); return false; }}); }})(); 0''')
        wait(lambda: shell.js('T.midway !== null && !!T.ind?._isReady'), 'extension to be ready', 20)
        self.assertTrue(shell.js('T.midway'), 'the lock came too late to test this')
        self.assertEqual(self.history(), history)
        self.copy('new')
        wait(lambda: len(self.saved(self.folder)) == 5, 'everything in the new folder')

    def test_missing_folder_is_not_created_again(self):
        # Such as a drive that is not connected
        self.use_custom_folder()
        self.copy('on the drive')
        wait(lambda: self.saved_text(self.folder) == ['on the drive'], 'text on the drive')
        time.sleep(0.3)
        shell.disable()
        os.rename(self.folder, f'{self.folder}-away')
        shell.enable()
        self.assertIn('folder is missing', self.notification())
        self.copy('in memory')
        time.sleep(0.4)
        self.assertFalse(os.path.exists(self.folder))
        shell.disable()
        os.rename(f'{self.folder}-away', self.folder)
        shell.enable()
        self.assertEqual(self.history(), ['on the drive'])

    # Damage --------------------------------------------------------------

    def test_damaged_history_is_restored_from_the_last_good_copy(self):
        self.copy('old', 'precious')
        self.copy_image()
        self.pin('precious')
        history = self.history()
        shell.reload()
        self.copy('newest')
        wait(lambda: 'newest' in self.saved_text(), 'text to be saved')
        self.assertNotIn('newest', self.last_good())
        with open(f'{STATE}/history.json') as f:
            damaged = f.read()[:-9]
        self.start_with(damaged)
        self.assertEqual(self.history(), history)
        self.assertTrue(shell.js('T.item("precious").entry.isFavorite()'))
        kept = [name for name in os.listdir(STATE) if '.damaged-' in name]
        self.assertEqual(len(kept), 1)
        with open(f'{STATE}/{kept[0]}') as f:
            self.assertEqual(f.read(), damaged)
        self.assertEqual(oct(os.stat(f'{STATE}/{kept[0]}').st_mode & 0o777), '0o600')
        self.assertIn('damaged', self.notification())
        wait(lambda: len(self.saved()) == 3, 'restored history to be saved')

        # An empty file, after a crash during the very first save
        shell.disable()
        open(f'{STATE}/history.json', 'w').close()
        shell.enable()
        self.assertEqual(self.history(), history)

    def test_damage_without_a_good_copy_does_not_stop_recording(self):
        for number, damaged in enumerate(('[{"text":', '{}', 'null', '{"version": 2}'), 1):
            shell.disable()
            shutil.rmtree(STATE, ignore_errors=True)
            self.start_with(damaged)
            self.assertEqual(self.history(), [])
            self.assertEqual(len([name for name in os.listdir(STATE) if '.damaged-' in name]), 1)
            self.copy('new')
            wait(lambda: self.saved_text() == ['new'], 'new items to be saved')
        shell.setting('clear-on-boot', 'true')
        self.reboot()
        self.assertEqual([name for name in os.listdir(STATE) if 'damaged' in name], [])

    def test_one_bad_entry_does_not_lose_the_others(self):
        name = f'history-files/{"a" * 64}.png'
        os.makedirs(f'{STATE}/{name}', exist_ok=True)  # exists, but cannot be read as a file
        pinned = {'type': 'image/png', 'pinned': True, 'copied': 1, 'file': name}
        self.start_with(json.dumps({'version': 2, 'entries': [
            {**self.text, 'text': 'before'}, None, self.text, {'type': 5, 'text': 'x'},
            {**self.text, 'file': '../../../etc/passwd'}, {'type': 'image/png', 'file': f'history-files/{"b" * 64}.png'},
            pinned, {**self.text, 'text': 'after'}]}))
        self.assertEqual(self.history(), ['before', 'after'])
        # A pinned item is not given up, because the problem may be temporary
        self.copy('new')
        wait(lambda: 'new' in self.saved_text(), 'new items to be saved')
        self.assertIn(pinned, self.saved())

    def test_incomplete_image_is_written_again(self):
        # As left by a crash: the file has the right name but no contents
        self.copy_image()
        wait(lambda: self.files(), 'image to be saved')
        name, text = self.files()[0], self.selected()
        self.click(text, 'deleteBtn')
        wait(lambda: not self.files(), 'image to be deleted')
        time.sleep(0.3)
        shell.disable()
        os.makedirs(f'{STATE}/history-files', exist_ok=True)
        open(f'{STATE}/history-files/{name}', 'w').close()
        shell.enable()
        self.copy_image()
        wait(lambda: os.path.getsize(f'{STATE}/history-files/{name}') > 0, 'complete image')
        shell.reload()
        self.assertEqual(self.history(), [text])

    def test_history_that_cannot_be_opened_is_left_alone(self):
        for folder in (STATE, self.folder):
            self.make_folder(folder)
            self.write_history([{**self.text, 'text': 'precious', 'pinned': True}], folder)
            os.chmod(f'{folder}/history.json', 0)
        shell.reload()
        self.copy('new')
        # Neither saving nor choosing another folder may replace a file that cannot be read
        shell.setting('custom-storage-path', f"'{self.folder}'")
        shell.setting('use-custom-storage', 'true')
        self.copy('newer')
        time.sleep(0.5)
        for folder in (STATE, self.folder):
            self.assertEqual(os.listdir(folder), ['history.json'])
            os.chmod(f'{folder}/history.json', 0o600)
            self.assertEqual(self.saved_text(folder), ['precious'])
        shell.setting('use-custom-storage', 'false')
        shell.reload()
        self.assertEqual(self.history(), ['precious'])

    def test_history_of_a_newer_version_is_left_alone(self):
        newer = json.dumps({'version': 3, 'something': 'else'})
        self.start_with(newer)
        self.assertIn('newer version', self.notification())
        self.copy('new')
        shell.setting('clear-on-boot', 'true')
        self.reboot()
        self.assertEqual(os.listdir(STATE), ['history.json'])
        with open(f'{STATE}/history.json') as f:
            self.assertEqual(f.read(), newer)

    # What is saved -------------------------------------------------------

    def test_size_limit_drops_the_oldest_unpinned_texts(self):
        shell.setting('cache-size', '1')
        self.copy('pinned')
        self.pin('pinned')
        self.copy('a' * 600000, 'b' * 600000)
        self.copy_image()
        time.sleep(0.4)
        shell.reload()
        self.assertEqual([text[:6] for text in self.history()], ['pinned', 'bbbbbb', '[Image'])
        wait(lambda: len(self.files()) == 2, 'file of the dropped text to be deleted')

    def test_long_text_has_its_own_file(self):
        text = 'ਸ long ' * 5000
        self.copy(text, 'short')
        wait(lambda: len(self.saved()) == 2, 'history to be saved')
        self.assertLess(os.path.getsize(f'{STATE}/history.json'), 1000)
        with open(f'{STATE}/history-files/{self.files()[0]}') as f:
            self.assertEqual(f.read(), text)
        shell.reload()
        self.assertEqual(self.history(), [text, 'short'])
        self.click(text, 'deleteBtn')
        wait(lambda: not self.files(), 'file of the deleted text to be deleted')

    def test_deleted_text_leaves_every_file(self):
        self.copy('secret', 'other')
        shell.reload()
        wait(lambda: 'secret' in self.last_good(), 'last good copy')
        self.click('secret', 'deleteBtn')
        wait(lambda: self.last_good() == ['other'], 'text to leave the last good copy')
        self.assertEqual(self.saved_text(), ['other'])
        self.pin('other')
        wait(lambda: '"pinned":true' in open(f'{STATE}/history.json.last-good').read(), 'pin in the last good copy')

    def test_copy_into_a_full_history_saves_once(self):
        shell.setting('history-size', '2')
        self.copy('a', 'b')
        time.sleep(0.3)
        shell.js('(() => { const s = T.ind._storage.store, write = s.write; T.writes = [];'
                 's.write = function(...args) { const p = write.apply(s, args); T.writes.push(p); return p; }; })(); 0')
        self.copy('c')
        wait(lambda: self.saved_text() == ['b', 'c'], 'history to be saved')
        time.sleep(0.3)
        self.assertEqual(shell.js('new Set(T.writes).size'), 1)

    def test_only_the_user_can_read_the_files(self):
        self.copy('text')
        self.copy_image()
        wait(lambda: len(self.saved()) == 2, 'history to be saved')
        time.sleep(0.3)
        for path, folders, names in os.walk(STATE):
            self.assertEqual(oct(os.stat(path).st_mode & 0o777), '0o700', path)
            for name in names:
                self.assertEqual(oct(os.stat(f'{path}/{name}').st_mode & 0o777), '0o600', name)
        # Files that others can read, in a folder the user picked
        self.make_folder(self.folder)
        self.write_history([], self.folder)
        os.chmod(self.folder, 0o755)
        os.chmod(f'{self.folder}/history.json', 0o664)
        shell.setting('custom-storage-path', f"'{self.folder}'")
        shell.setting('use-custom-storage', 'true')
        wait(lambda: len(self.saved(self.folder)) == 2, 'history in the custom folder')
        self.assertEqual(oct(os.stat(f'{self.folder}/history.json').st_mode & 0o777), '0o600')
        self.assertEqual(oct(os.stat(self.folder).st_mode & 0o777), '0o755')

    def test_images_that_are_not_saved_anymore_are_deleted(self):
        shell.setting('cache-only-favorites', 'true')
        self.copy_image()
        text = self.selected()
        self.pin(text)
        wait(lambda: self.files(), 'pinned image to be saved')
        self.pin(text)
        wait(lambda: not self.files(), 'unpinned image to be deleted')

    def test_image_copied_again_after_deleting_it_is_kept(self):
        self.copy_image()
        text = self.selected()
        wait(lambda: self.saved(), 'image to be saved')
        for _ in range(5):
            self.click(text, 'deleteBtn')
            self.copy_image()
            time.sleep(0.4)
            self.assertEqual((len(self.files()), len(self.saved())), (1, 1))

    # Clearing at boot ----------------------------------------------------

    def test_clear_on_reboot_clears_history(self):
        self.copy('old')
        self.copy_image()
        shell.setting('clear-on-boot', 'true')
        self.reboot()
        self.assertEqual(self.history(), [])
        self.assertEqual(os.listdir(STATE), [])

    def test_clear_on_reboot_keeps_history_when_screen_is_unlocked(self):
        self.copy('today')
        shell.setting('clear-on-boot', 'true')
        shell.reload()  # locking and unlocking disables and enables the extension
        self.assertEqual(self.history(), ['today'])

    def test_clear_on_reboot_does_not_delete_other_files(self):
        self.use_custom_folder()
        os.makedirs(f'{self.folder}/history-files')
        for name in ('family-photo.jpg', 'registry.txt', 'history-files/mine.txt'):
            with open(f'{self.folder}/{name}', 'w') as f:
                f.write('precious')
        self.copy('x')
        shell.setting('clear-on-boot', 'true')
        self.reboot()
        for name in ('family-photo.jpg', 'registry.txt', 'history-files/mine.txt'):
            self.assertTrue(os.path.exists(f'{self.folder}/{name}'), name)


class Migration(StorageHelpers):
    """From Clipboard Indicator Plus, and importing by hand."""

    def write_old(self, items, folder=OLD_CACHE, name='registry.txt'):
        os.makedirs(folder, exist_ok=True)
        with open(f'{folder}/{name}', 'w') as f:
            json.dump(items, f)

    def old_image(self, name, size=20, folder=OLD_CACHE, contents=None, **rest):
        os.makedirs(folder, exist_ok=True)
        with open(f'{folder}/{name}', 'wb') as f:
            f.write(make_png(size, size) if contents is None else contents)
        # The stored path is absolute and may be from another place
        return {'mimetype': 'image/png', 'favorite': False, 'contents': f'/somewhere/else/{name}', **rest}

    def snapshot(self, folder=OLD_CACHE):
        return {name: (open(f'{folder}/{name}', 'rb').read(), os.stat(f'{folder}/{name}').st_mode,
                       os.stat(f'{folder}/{name}').st_mtime_ns) for name in sorted(os.listdir(folder))}

    def typical(self, folder=OLD_CACHE):
        self.write_old([
            {**self.old_text, 'contents': 'pinned long ago', 'favorite': True},
            self.old_image('111', folder=folder, favorite=True),
            *({**self.old_text, 'contents': f'text {i}', 'timestamp': 1000 + i} for i in range(20)),
            self.old_image('222', 30, folder=folder),
            self.old_image('333', folder=folder, contents=b''),
            {'mimetype': 'image/png', 'favorite': False, 'contents': f'{folder}/444'},
            {**self.old_text, 'contents': 'y' * 40000},
        ], folder)

    def check_typical(self, folder):
        history = self.history()
        # All pins, and the newest 15 others
        self.assertEqual(history[0], 'pinned long ago')
        self.assertTrue(history[1].startswith('[Image'))
        self.assertEqual(history[2:15], [f'text {i}' for i in range(7, 20)])
        self.assertEqual(len(history), 17)
        with open(f'{folder}/history.json') as f:
            saved = json.load(f)
        self.assertEqual(len(saved['entries']), 17)
        self.assertEqual(saved['imported']['read'], 26)
        self.assertEqual(saved['imported']['missing'], 2)
        self.assertEqual([e['pinned'] for e in saved['entries']], [True] * 2 + [False] * 15)
        self.assertEqual(saved['entries'][2]['copied'], 1007)
        self.assertIsNone(saved['entries'][0]['copied'])
        self.assertEqual(len(self.files(folder)), 3)

    def test_old_history_is_imported_once_and_only_read(self):
        shell.disable()
        self.typical()
        before = self.snapshot()
        shell.enable()
        self.check_typical(STATE)
        self.assertEqual(self.notification().split('\n'),
                         ['Items imported: 17', 'Over the history size: 7', 'Missing or damaged: 2'])
        self.assertEqual(self.snapshot(), before)
        # What is deleted does not come back
        history = self.history()
        self.click('text 19', 'deleteBtn')
        shell.reload()
        self.assertEqual(self.history(), [text for text in history if text != 'text 19'])
        shell.js('T.ind.clearHistory(); 0')
        self.pin('pinned long ago')
        self.click('pinned long ago', 'deleteBtn')
        time.sleep(0.3)
        shell.reload()
        self.assertEqual(len(self.history()), 1)  # the pinned image
        self.assertEqual(self.snapshot(), before)

    def test_old_history_in_a_custom_folder_is_imported_there(self):
        self.use_custom_folder(lambda: self.typical(self.folder))
        wait(lambda: len(self.history()) == 17, 'old history')
        self.check_typical(self.folder)
        for name in ('registry.txt', '111', '222', '333'):
            self.assertTrue(os.path.exists(f'{self.folder}/{name}'), name)
        # Entries copied before the settings were there stay in the default folder
        self.assertFalse(os.path.exists(f'{STATE}/history.json'))

    def test_import_adds_to_what_was_copied_already(self):
        self.copy('text 1', 'mine')
        self.write_old([{**self.old_text, 'contents': 'text 1', 'favorite': True},
                        {**self.old_text, 'contents': 'text 2'}, {**self.old_text, 'contents': 'text 2'}])
        shell.reload()
        self.assertEqual(self.history(), ['text 2', 'text 1', 'mine'])
        self.assertTrue(shell.js('T.item("text 1").entry.isFavorite()'))
        self.assertEqual(self.notification().split('\n'), ['Items imported: 1', 'Already in the history: 2'])

    def test_import_that_was_interrupted_runs_again(self):
        shell.disable()
        self.typical()
        # A copied image, and a list without the record
        shell.enable()
        shell.disable()
        with open(f'{STATE}/history.json') as f:
            saved = json.load(f)
        del saved['imported']
        self.write_history(saved['entries'][:5])
        os.unlink(f'{STATE}/history.json.last-good')
        shell.enable()
        self.assertEqual(len(self.history()), 17)
        self.assertEqual(len(set(self.history())), 17)

    def test_old_history_that_cannot_be_opened_is_tried_again(self):
        self.write_old([{**self.old_text, 'contents': 'old'}])
        os.chmod(f'{OLD_CACHE}/registry.txt', 0)
        shell.reload()
        self.assertIn('cannot be imported', self.notification())
        self.copy('new')
        time.sleep(0.3)
        os.chmod(f'{OLD_CACHE}/registry.txt', 0o600)
        shell.reload()
        self.assertEqual(self.history(), ['old', 'new'])

    def test_damaged_old_history_is_reported_once(self):
        os.makedirs(OLD_CACHE, exist_ok=True)
        with open(f'{OLD_CACHE}/registry.txt', 'w') as f:
            f.write('[{"mimetype"')
        shell.reload()
        self.assertIn('cannot be imported', self.notification())
        shell.js('T.ind._notifier._source.destroy(); 0')
        shell.reload()
        self.assertEqual(self.notification(), '')
        self.assertTrue(os.path.exists(f'{OLD_CACHE}/registry.txt'))

    def test_only_pinned_items_are_imported_to_disk_if_asked(self):
        shell.setting('cache-only-favorites', 'true')
        shell.disable()
        self.typical()
        shell.enable()
        self.assertEqual(len(self.saved()), 2)
        self.assertEqual(len(self.files()), 1)
        self.assertNotIn('text 19', open(f'{STATE}/history.json').read())

    def test_clear_on_reboot_does_not_import_afterwards(self):
        self.write_old([{**self.old_text, 'contents': 'old'}])
        shell.setting('clear-on-boot', 'true')
        self.reboot()
        self.assertEqual(self.history(), [])
        shell.reload()
        self.assertEqual(self.history(), [])
        # Also when it was imported before
        shell.disable()
        shutil.rmtree(STATE, ignore_errors=True)
        shell.enable()
        self.assertEqual(self.history(), ['old'])
        self.reboot()
        self.assertEqual(self.history(), [])

    def test_import_is_refused_when_nothing_can_be_saved(self):
        self.write_old([{**self.old_text, 'contents': 'old'}], f'{HOME}/other')
        self.start_with(json.dumps({'version': 3}))
        shell.setting('import-request', f"'{HOME}/other/registry.txt'")
        wait(lambda: 'cannot be imported' in self.notification(), 'message')
        self.assertEqual(self.history(), [])

    def test_import_requested_just_before_a_lock_happens_afterwards(self):
        self.write_old([{**self.old_text, 'contents': 'old'}], f'{HOME}/other')
        shell.disable()
        shell.setting('import-request', f"'{HOME}/other/registry.txt'")
        shell.enable()
        wait(lambda: self.history() == ['old'], 'items of the file')
        wait(lambda: self.saved_text() == ['old'], 'items to be saved')

    def test_import_from_a_chosen_file(self):
        self.copy('current')
        other = f'{HOME}/other'
        self.make_folder(other)
        self.write_old([{**self.old_text, 'contents': 'from the original'}, self.old_image('5', folder=other)],
                       other, 'registry.txt~')
        shell.setting('import-request', f"'{other}/registry.txt~'")
        wait(lambda: len(self.history()) == 3, 'items of the file')
        self.assertEqual((self.history()[0], self.history()[2]), ('from the original', 'current'))
        self.assertEqual(self.selected(), 'current')
        wait(lambda: len(self.saved()) == 3, 'items to be saved')
        # Its own format too, for example from the default folder
        self.write_history([{**self.text, 'text': 'from another folder'}], other)
        shell.setting('import-request', f"'{other}/history.json'")
        wait(lambda: 'from another folder' in self.history(), 'items of the other file')
        for bad in ('/nope', f'{other}/5'):
            shell.setting('import-request', f"'{bad}'")
            wait(lambda: 'cannot be imported' in self.notification(), 'message')
            self.assertEqual(len(self.history()), 4)
            shell.js('T.ind._notifier._source?.destroy(); 0')


class MigrateSettings(Base):
    """tools/migrate-settings.sh"""
    old = '/org/gnome/shell/extensions/clipboard-indicator/'

    def run_tool(self):
        return subprocess.run([f'{HOME}/build/tools/migrate-settings.sh'], capture_output=True, text=True)

    def get(self, key):
        return subprocess.run(['gsettings', '--schemadir', f'{EXT_DIR}/schemas', 'get', SCHEMA, key],
                              capture_output=True, text=True, check=True).stdout.strip()

    def test_settings_are_copied(self):
        values = {'history-size': '3000', 'cache-size': '1024', 'excluded-apps': "['KeePassXC', 'it''s']".replace("''", ''),
                  'custom-storage-path': "'/home/tester/my clips@v1'", 'toggle-menu': "['<Alt><Super>v']",
                  'prev-entry': '@as []', 'strip-text': 'true', 'paste-button': 'true'}
        for key, value in values.items():
            subprocess.run(['dconf', 'write', self.old + key, value], check=True)
        before = subprocess.run(['dconf', 'dump', self.old], capture_output=True, text=True).stdout
        result = self.run_tool()
        self.assertEqual(result.returncode, 1)
        self.assertIn(f'disable {UUID}', result.stderr)
        self.assertEqual(self.get('history-size'), '15')
        try:
            shell.gsettings('org.gnome.shell', 'enabled-extensions', f"['other@example.com', '{UUID}']")
            subprocess.run(['gnome-extensions', 'disable', UUID], check=True)
            wait(lambda: shell.js('!T.ind'), 'extension to be disabled')
            result = self.run_tool()
            self.assertEqual(result.returncode, 0, result.stderr)
            wait(lambda: shell.js('!!T.ind?._isReady'), 'extension to be enabled')
            enabled = subprocess.run(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'],
                                     capture_output=True, text=True).stdout.strip()
            self.assertEqual(enabled, f"['other@example.com', '{UUID}']")
        finally:
            shell.gsettings('org.gnome.shell', 'disabled-extensions', '[]')
            shell.gsettings('org.gnome.shell', 'enabled-extensions', f"['{UUID}']")
        expected = {'history-size': '1000', 'cache-size': '100', 'strip-text': 'true', 'excluded-apps': values['excluded-apps'],
                    'custom-storage-path': values['custom-storage-path'], 'clipboard-cards-toggle-menu': "['<Alt><Super>v']",
                    'clipboard-cards-prev-entry': '@as []', 'clipboard-cards-clear-history': "['<Control>F10']",
                    'clipboard-cards-private-mode': "['<Control>F8']", 'preview-lines': '2'}
        self.assertEqual({key: self.get(key) for key in expected}, expected)
        after = subprocess.run(['dconf', 'dump', self.old], capture_output=True, text=True).stdout
        self.assertEqual(after, before)


class Store(unittest.TestCase):
    """The saved history when something goes wrong, without a GNOME Shell."""
    PRELUDE = '''
        import GLib from 'gi://GLib';
        import { HistoryStore } from 'file://EXT/lib/historyStore.js';
        import { ClipboardEntry } from 'file://EXT/lib/clipboardEntry.js';
        const settings = { get_string: () => 'FOLDER', get_boolean: key => key === 'use-custom-storage',
                           get_int: key => key === 'history-size' ? 50 : 5 };
        const open = previous => new HistoryStore(settings, 'x', previous);
        const text = (string, pinned = false) => new ClipboardEntry('text/plain', new TextEncoder().encode(string), pinned);
        const show = entries => entries.map(e => (e.isFavorite() ? '*' : '') + e.getStringValue().slice(0, 9));
        const load = async () => { const store = open(); const list = await store.read(); await store.settle(); return [store, list]; };
        const failing = promise => promise.then(() => 'saved', () => 'failed');
    '''

    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.path = f'{self.folder}/history.json'
        self.long = 'long pin ' * 4000

    def tearDown(self):
        os.chmod(self.folder, 0o700)
        shutil.rmtree(self.folder)

    def run_js(self, code):
        script = f'{HOME}/store-test.js'
        with open(script, 'w') as f:
            f.write(self.PRELUDE.replace('EXT', EXT_DIR).replace('FOLDER', self.folder) +
                    f'const LONG = {json.dumps(self.long)}; print(JSON.stringify(await (async () => {{ {code} }})()));')
        result = subprocess.run(['gjs', '-m', script], text=True, capture_output=True, timeout=20)
        self.assertTrue(result.stdout, result.stderr)
        return json.loads(result.stdout.splitlines()[-1])

    def write(self, path, contents):
        with open(path, 'w') as f:
            f.write(contents)

    def names(self):
        return sorted(re.sub(r'\d{6,}', 'N', name) for name in os.listdir(self.folder))

    def test_copy_after_a_failed_save_updates_the_last_good_copy(self):
        self.assertEqual(self.run_js('''
            const [store] = await load();
            const keep = text('keep');
            await store.write([text('SECRET'), keep]);
            GLib.chmod('%s', 0o500);
            keep.favorite = true;
            const result = await failing(store.write([keep]));
            GLib.chmod('%s', 0o700);
            await store.write([keep, text('new')], { onlyAdded: true });
            return result;''' % (self.folder, self.folder)), 'failed')
        self.write(self.path, 'damaged')
        self.assertEqual(self.run_js('return show((await load())[1]);'), ['*keep', 'new'])

    def test_missing_file_of_a_pinned_item_is_reported_and_waited_for(self):
        self.run_js('const [s] = await load(); await s.write([text(LONG, true), text("x")]); return 1;')
        os.rename(f'{self.folder}/history-files', f'{self.folder}/away')
        self.assertEqual(self.run_js('''const [s, list] = await load(); await s.write([...list, text("y")]);
            return [show(list), s.newlyMissingPins, s.isFullyLoaded];'''), [['x'], 1, False])
        self.assertEqual(self.run_js('return (await load())[0].newlyMissingPins;'), 0)
        shutil.rmtree(f'{self.folder}/history-files', ignore_errors=True)
        os.rename(f'{self.folder}/away', f'{self.folder}/history-files')
        self.assertEqual(self.run_js('return show((await load())[1]);'), ['*long pin ', 'x', 'y'])

    def test_item_that_cannot_be_opened_for_now_is_kept(self):
        self.run_js('const [s] = await load(); await s.write([text(LONG), text("x")]); return 1;')
        file = glob.glob(f'{self.folder}/history-files/*')[0]
        os.chmod(file, 0)
        self.assertEqual(self.run_js('const [s, l] = await load(); await s.write([...l, text("y")]); return show(l);'), ['x'])
        os.chmod(file, 0o600)
        self.assertEqual(self.run_js('return show((await load())[1]);'), ['long pin ', 'x', 'y'])

    def test_clearing_forgets_items_that_cannot_be_opened(self):
        self.run_js('const [s] = await load(); await s.write([text(LONG)]); return 1;')
        os.chmod(glob.glob(f'{self.folder}/history-files/*')[0], 0)
        self.run_js('const [s] = await load(); s.forgetUnreadableItems(); await s.write([]); return 1;')
        self.assertEqual(os.listdir(f'{self.folder}/history-files'), [])

    def test_damage_to_both_files_keeps_both(self):
        for main in ('', '{"vers'):
            for name in os.listdir(self.folder):
                os.unlink(f'{self.folder}/{name}')
            self.write(self.path, main)
            self.write(f'{self.path}.last-good', '{"version":2,"entries":[{"text":"pin"')
            self.assertEqual(self.run_js('const [s, l] = await load(); await s.write([text("new")]); return [show(l), s.foundDamagedFile];'),
                             [[], True])
            kept = [open(f'{self.folder}/{name}').read() for name in os.listdir(self.folder) if '.damaged-' in name]
            self.assertIn('{"version":2,"entries":[{"text":"pin"', kept)
            if main:
                self.assertIn(main, kept)

    def test_good_copy_that_cannot_be_opened_for_now_is_kept(self):
        self.run_js('const [s] = await load(); await s.write([text("pin", true)]); return 1;')
        self.write(self.path, 'damaged')
        os.chmod(f'{self.path}.last-good', 0)
        self.assertEqual(self.run_js('const [s] = await load(); await s.write([text("new")]); return s.problem;'), 'unreadable')
        os.chmod(f'{self.path}.last-good', 0o600)
        self.assertEqual(self.run_js('return show((await load())[1]);'), ['*pin'])

    def test_damaged_files_are_deleted_after_a_month(self):
        now = int(time.time() * 1000)
        old, recent = (f'{self.path}.damaged-{now - days * 86400000}' for days in (31, 29))
        self.write(old, 'x')
        self.write(recent, 'x')
        self.run_js('await load(); return 1;')
        self.assertEqual((os.path.exists(old), os.path.exists(recent)), (False, True))

    def test_clearing_a_read_only_folder_does_not_throw(self):
        self.run_js('const [s] = await load(); await s.write([text("x")]); return 1;')
        self.write(f'{self.folder}/registry.txt', '[]')
        os.chmod(self.folder, 0o500)
        self.assertEqual(self.run_js('open().clearSavedHistory(); return 1;'), 1)


class Interrupted(unittest.TestCase):
    def test_killing_it_while_saving_never_loses_a_pin(self):
        folder = tempfile.mkdtemp()
        script = f'{folder}/save.js'
        with open(script, 'w') as f:
            f.write(f'''
                import GLib from 'gi://GLib';
                import {{ HistoryStore }} from 'file://{EXT_DIR}/lib/historyStore.js';
                import {{ ClipboardEntry }} from 'file://{EXT_DIR}/lib/clipboardEntry.js';
                const settings = {{ get_string: () => '{folder}/s', get_boolean: key => key === 'use-custom-storage',
                                    get_int: key => key === 'history-size' ? 50 : 5 }};
                const text = string => new ClipboardEntry('text/plain', new TextEncoder().encode(string), false);
                const store = new HistoryStore(settings, 'x');
                let entries = await store.read();
                const pins = entries.filter(e => e.isFavorite()).length;
                print(`${{store.problem}} ${{store.foundDamagedFile}} ${{pins}}`);
                for (let i = 0; ; i++) {{
                    entries.push(text(`${{GLib.uuid_string_random()}} ${{'x'.repeat(i % 3 ? 100 : 30000)}}`));
                    const pin = i % 5 === 0;
                    if (pin) entries.at(-1).favorite = true;
                    entries = entries.filter((e, n) => e.isFavorite() || n > entries.length - 30);
                    await store.write(entries, {{ onlyAdded: !pin }});
                    if (pin) print('pinned');
                }}''')
        os.makedirs(f'{folder}/s')
        pins = 0
        for attempt in range(20):
            process = subprocess.Popen(['gjs', '-m', script], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            time.sleep(0.25 + attempt * 0.013)
            process.kill()
            lines = process.communicate()[0].splitlines()
            if not lines:
                continue
            problem, damaged, found = lines[0].split()
            self.assertEqual((problem, damaged), ('null', 'false'))
            self.assertGreaterEqual(int(found), pins, 'a pinned item was lost')
            pins = int(found) + lines.count('pinned')
        self.assertGreater(pins, 20)


class Install(unittest.TestCase):
    """Runs "make install" with a made-up home folder."""

    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root)
        self.target = f'{self.root}/home/.local/share/gnome-shell/extensions/{UUID}'
        os.makedirs(os.path.dirname(self.target))

    def copy_source(self, folder):
        shutil.copytree('/src', folder, ignore=shutil.ignore_patterns('.git', '.scratch', 'output'))
        return folder

    def files(self, folder):
        # What make builds may be added, but nothing may disappear
        return {os.path.relpath(os.path.join(d, f), folder) for d, _, files in os.walk(folder) for f in files}

    def install(self, source):
        return subprocess.run(['make', '-C', source, 'install'], text=True, capture_output=True, timeout=30,
                              env={**os.environ, 'HOME': f'{self.root}/home'})

    def test_replaces_the_installed_files(self):
        os.makedirs(f'{self.target}/lib')
        open(f'{self.target}/lib/deleted-long-ago.js', 'w').close()
        done = self.install(self.copy_source(f'{self.root}/src'))
        self.assertEqual(done.returncode, 0, done.stderr)
        files = self.files(self.target)
        self.assertNotIn('lib/deleted-long-ago.js', files)
        self.assertLessEqual({'extension.js', 'metadata.json', 'LICENSE', 'schemas/gschemas.compiled',
                              'locale/de/LC_MESSAGES/clipboard-cards.mo'}, files)
        self.assertFalse([f for f in files if f.startswith(('tests/', 'tools/'))])

    def test_keeps_the_source_when_the_installed_folder_links_to_it(self):
        source = self.copy_source(f'{self.root}/src')
        os.symlink(source, self.target)
        before = self.files(source)
        done = self.install(source)
        self.assertFalse(before - self.files(source), 'source files were deleted')
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn('nothing to copy', done.stdout)

    def test_keeps_a_source_inside_the_extensions_folder(self):
        source = self.copy_source(self.target)
        before = self.files(source)
        done = self.install(source)
        self.assertTrue(os.path.isdir(source))
        self.assertFalse(before - self.files(source), 'source files were deleted')
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_stops_when_the_installed_folder_links_somewhere_else(self):
        other = f'{self.root}/other'
        os.makedirs(other)
        open(f'{other}/precious.js', 'w').close()
        os.symlink(other, self.target)
        done = self.install(self.copy_source(f'{self.root}/src'))
        self.assertEqual(os.listdir(other), ['precious.js'])
        self.assertNotEqual(done.returncode, 0)
        self.assertIn('is a link', done.stderr)


class Package(unittest.TestCase):
    """What "make bundle" builds for the extension store."""
    CODE = {'extension.js', 'prefs.js'} | {
        os.path.relpath(path, '/src') for path in glob.glob('/src/ui/*.js') + glob.glob('/src/lib/*.js')}

    def imported(self, path, found=None):
        """The file itself and every file of the extension that it needs."""
        found = set() if found is None else found
        if path not in found:
            found.add(path)
            with open(f'/src/{path}') as f:
                for name in re.findall(r"from '(\.[^']+)'", f.read()):
                    self.imported(os.path.normpath(os.path.join(os.path.dirname(path), name)), found)
        return found

    def libraries(self, path):
        names = set()
        for file in self.imported(path):
            with open(f'/src/{file}') as f:
                names |= set(re.findall(r"from 'gi://(\w+)", f.read()))
        return names

    def test_contains_exactly_the_extension(self):
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root)
        source = shutil.copytree('/src', f'{root}/src', ignore=shutil.ignore_patterns('.git', '.scratch', 'output', '*.zip', '*.mo'))
        # The image has no zip
        os.makedirs(f'{root}/bin')
        with open(f'{root}/bin/zip', 'w') as f:
            f.write('#!/usr/bin/env python3\nimport sys, zipfile\nwith zipfile.ZipFile(sys.argv[2], "w") as z:\n'
                    '    for name in sys.argv[3:]: z.write(name)\n')
        os.chmod(f.name, 0o755)
        subprocess.run(['make', '-C', source, 'bundle'], check=True, stdout=subprocess.DEVNULL,
                       env={**os.environ, 'PATH': f'{root}/bin:{os.environ["PATH"]}'})
        with zipfile.ZipFile(f'{source}/bundle.zip') as package:
            packed = sorted(package.namelist())
        translations = {os.path.relpath(path, '/src')[:-2] + 'mo' for path in glob.glob('/src/locale/*/LC_MESSAGES/*.po')}
        self.assertGreater(len(translations), 20)
        self.assertEqual(packed, sorted(self.CODE | translations | {
            'metadata.json', 'stylesheet.css', 'LICENSE', f'schemas/{SCHEMA}.gschema.xml'}))

    def test_follows_the_store_rules(self):
        """https://gjs.guide/extensions/review-guidelines/review-guidelines.html"""
        with open('/src/metadata.json') as f:
            metadata = json.load(f)
        self.assertEqual(metadata['uuid'], UUID)
        self.assertNotIn('version', metadata)  # set by the store
        self.assertIn('clipboard', metadata['description'])
        self.assertIn('Yotam Bar-On', metadata['description'])
        with open('/src/LICENSE') as f:
            self.assertIn('Yotam Bar-On', f.read())

        # The two processes: GNOME Shell must not load GTK, and the settings window must not load the shell
        self.assertFalse(self.libraries('extension.js') & {'Gtk', 'Gdk', 'Adw'})
        self.assertFalse(self.libraries('prefs.js') & {'Clutter', 'Meta', 'St', 'Shell'})
        self.assertEqual(self.imported('extension.js') | self.imported('prefs.js'), self.CODE, 'unused files')

        for path in self.CODE:
            with open(f'/src/{path}') as f:
                code = f.read()
            self.assertNotRegex(code, r"\bimports\.|gi://(ByteArray|Lang|Mainloop)|\beval\(|_sync\(|run_dispose", path)

        # Shortcuts that use the clipboard must not be set by default
        with open(f'/src/schemas/{SCHEMA}.gschema.xml') as f:
            shortcuts = re.findall(r'<key name="(clipboard-cards-[\w-]+)" type="as">\s*<default>(.*?)</default>', f.read())
        self.assertEqual(len(shortcuts), 5)
        self.assertEqual({default for _, default in shortcuts}, {'[]'})


class Network(unittest.TestCase):
    """Which of the computer's addresses the phone is sent to."""
    HEADER = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n'
    WIFI = 'wlp2s0\t00000000\tFE01A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n'
    CABLE = 'enp3s0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\t0\t0\t0\n'
    WIFI_NETWORK = 'wlp2s0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0\n'
    DOCKER = 'docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0\n'
    VPN = 'tun0\t00000000\t0100080A\t0003\t0\t0\t50\t00000000\t0\t0\t0\n'
    VPN_HALF = 'tun0\t00000000\t0100080A\t0003\t0\t0\t0\t00000080\t0\t0\t0\n'

    def run_js(self, code):
        path = f'{HOME}/network-test.js'
        with open(path, 'w') as f:
            f.write(f'import * as Lan from "file://{EXT_DIR}/lib/lanAddress.js";\nprint(JSON.stringify({code}));\n')
        result = subprocess.run(['gjs', '-m', path], text=True, capture_output=True, timeout=10)
        self.assertEqual(result.stderr, '')
        return json.loads(result.stdout)

    def routes(self, *lines):
        return self.run_js(f'Lan.parseDefaultRoutes({json.dumps(self.HEADER + "".join(lines))})')

    def test_only_default_routes_with_a_gateway_count(self):
        self.assertEqual(self.routes(self.DOCKER, self.WIFI_NETWORK, self.VPN_HALF, self.WIFI),
                         [{'name': 'wlp2s0', 'gateway': '192.168.1.254', 'metric': 600}])

    def test_preferred_network_comes_first(self):
        self.assertEqual([r['name'] for r in self.routes(self.WIFI, self.VPN, self.CABLE)], ['tun0', 'enp3s0', 'wlp2s0'])

    def test_no_network(self):
        self.assertEqual(self.routes(), [])
        self.assertEqual(self.run_js('Lan.parseDefaultRoutes("")'), [])

    def test_vpn_is_skipped(self):
        routes = json.dumps(self.HEADER + self.VPN + self.WIFI)
        picked = self.run_js(f'Lan.chooseRoutes({routes}, name => name !== "tun0").map(r => r.name)')
        self.assertEqual(picked, ['wlp2s0'])

    def test_finds_the_address_of_this_computer(self):
        own = subprocess.run(['python3', '-c', 'import socket; s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM);'
                              's.connect(("192.0.2.1", 9)); print(s.getsockname()[0])'],
                             capture_output=True, text=True, check=True).stdout.strip()
        self.assertEqual(self.run_js('await Lan.findLanAddress()'), own)


class Sharing(Base):
    def share(self, text):
        """Click the QR button and return the address encoded in the QR code."""
        self.copy(text)
        self.click(text, 'qrBtn')
        return self.scan()

    def scan(self):
        wait(lambda: shell.js('T.dialogs().length'), 'QR dialog')
        time.sleep(0.4)  # opening animation
        shell.screenshot('scan')
        return subprocess.run(['zbarimg', '-q', '--raw', f'{OUTPUT}/scan.png'],
                              capture_output=True, text=True, check=True).stdout.strip()

    def test_phone_can_read_shared_text(self):
        text = 'see https://example.com/?a=1&b=<script>'
        url = self.share(text)
        time.sleep(0.5)
        shell.screenshot('qr-dialog')
        status, page = http(url)
        self.assertEqual(status, 200)
        self.assertIn(html.escape(text), page)

    def test_phone_can_send_text(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        text = 'from phone: ਸਤ 50% + more & more = ok'
        with open(f'{OUTPUT}/page-receive.html', 'w') as f:
            f.write(http(url)[1])
        self.assertEqual(http(url, {'text': text})[0], 204)
        wait(lambda: self.clipboard() == text, 'text on the clipboard')

    def test_text_is_only_accepted_when_receiving(self):
        url = self.share('shared')
        self.assertEqual(http(url, {'text': 'planted'})[0], 405)
        time.sleep(0.3)
        self.assertEqual(self.clipboard(), 'shared')
        self.press('Close')
        wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close')
        shell.js('T.ind._sharing.receive(); 0')
        self.assertEqual(http(self.scan(), {'other': 'x'})[0], 400)

    def dialog_text(self):
        return shell.js('(() => { const all = a => a.get_children().flatMap(c => c.mapped ? [c, ...all(c)] : []);'
                        'return T.dialogs().slice(0, 1).flatMap(all).map(a => a.text ?? a.label ?? "").filter(t => t).join("\\n"); })()')

    def test_dialog_shows_what_the_phone_sent_even_in_private_mode(self):
        shell.js('T.ind.togglePrivateMode(); T.ind._sharing.receive(); 0')
        url = self.scan()
        self.assertEqual(http(url, {'text': 'rm -rf <b>x</b>\nsecond line'})[0], 204)
        wait(lambda: 'rm -rf <b>x</b>\nsecond line' in self.dialog_text(), 'received text in the dialog')
        self.assertNotIn(url, self.dialog_text())
        time.sleep(0.3)
        shell.screenshot('received')
        self.assertEqual(self.history(), [])

    def test_one_text_at_a_time(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        self.assertEqual(http(url, {'text': 'first'})[0], 204)
        self.assertEqual(http(url, {'text': 'planted'})[0], 409)
        time.sleep(0.3)
        self.assertEqual(self.clipboard(), 'first')
        self.press('Receive another')
        self.assertEqual(self.scan(), url)
        self.assertEqual(http(url, {'text': 'second'})[0], 204)
        wait(lambda: self.clipboard() == 'second', 'second text')
        self.press('Done')
        wait(lambda: not server_up(url), 'server to stop', 3)

    def test_long_received_text_fits_on_the_screen(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        self.assertEqual(http(url, {'text': 'word ' * 20000 + 'a\n' * 5000})[0], 204)
        wait(lambda: 'word' in self.dialog_text(), 'received text in the dialog')
        time.sleep(0.3)
        width, height = shell.js('(() => { const [w, h] = T.dialogs()[0].dialogLayout._dialog.get_transformed_size(); return [w, h]; })()')
        self.assertLess(width, 700)
        self.assertLess(height, 600)

    def test_link_is_opened_directly(self):
        for text, link in (('https://example.com/a?b=%20&c=ਸ#d', 'https://example.com/a?b=%20&c=%E0%A8%B8#d'), (' http://example.com\n', 'http://example.com'),
                           ('www.example.com/x', 'https://www.example.com/x')):
            with self.subTest(text):
                self.assertEqual(self.share(text), link)
                self.assertFalse(shell.js('T.ind._sharing.textServer.isRunning()'))
                self.press('Close')
                wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close')

    def test_other_text_is_not_taken_for_a_link(self):
        for text in ('https://example.com and more', 'https://', 'www.', 'javascript:alert(1)',
                     'https://example.com/\u3000see', 'https://example.com/' + 'x' * 300):
            with self.subTest(text):
                url = self.share(text)
                self.assertRegex(url, r'^http://[\d.]+:')
                self.assertIn(html.escape(text), http(url)[1])
                self.press('Close')
                wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close')

    def test_link_can_be_shown_as_text_page(self):
        self.share('https://example.com/login')
        shell.screenshot('link')
        self.press('Show as text page')
        wait(lambda: shell.js('T.ind._sharing.textServer.isRunning()'), 'server to start')
        url = self.scan()
        self.assertIn('https://example.com/login</textarea>', http(url)[1])
        self.press('Close')
        wait(lambda: not server_up(url), 'server to stop', 3)

    def test_closing_while_the_text_page_starts_leaves_no_server(self):
        self.share('https://example.com/login')
        shell.js('T.press("Show as text page"); T.dialogs()[0].close(); 0')
        time.sleep(0.6)
        self.assertFalse(shell.js('T.ind._sharing.textServer.isRunning()'))

    def test_short_text_without_a_network_is_in_the_code_itself(self):
        shell.js('T.ind._sharing.textServer.start = async () => null; 0')
        text = 'wifi: ' + 'ਸ' * 80
        self.assertEqual(self.share(text), text)
        self.press('Close')
        wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close')
        self.copy('x' * 301)
        self.click('x' * 301, 'qrBtn')
        wait(lambda: 'Cannot connect' in self.dialog_text(), 'explanation')

    def test_no_network_is_explained_in_private_mode_too(self):
        shell.js('T.ind._sharing.textServer.start = async () => null; T.ind.togglePrivateMode(); T.ind._sharing.receive(); 0')
        wait(lambda: 'Cannot connect' in self.dialog_text(), 'explanation')
        self.press('Close')
        wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close')

    def test_no_network_is_explained_when_asking_for_the_text_page(self):
        shell.js('T.ind._sharing.textServer.start = async () => null; 0')
        self.share('https://example.com')
        self.press('Show as text page')
        wait(lambda: 'Cannot connect' in self.dialog_text(), 'explanation')

    def test_short_text_with_many_lines_fits_on_the_screen(self):
        shell.js('T.ind._sharing.textServer.start = async () => null; 0')
        text = 'a\n' * 140 + 'end'
        self.assertEqual(self.share(text), text)
        self.assertLess(shell.js('T.dialogs()[0].dialogLayout._dialog.get_transformed_size()[1]'), 700)

    def test_keyboard_works_after_text_was_received(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        self.assertEqual(http(url, {'text': 'one'})[0], 204)
        wait(lambda: 'one' in self.dialog_text(), 'received text')
        shell.js('T.key(T.Clutter.KEY_Return); 0')
        wait(lambda: not shell.js('T.dialogs().length'), 'Enter to choose Done', 3)

    def test_escape_works_after_asking_for_another_text(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        self.assertEqual(http(url, {'text': 'one'})[0], 204)
        self.press('Receive another')
        time.sleep(0.2)
        shell.js('T.key(T.Clutter.KEY_Escape); 0')
        wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close', 3)

    def test_two_quick_clicks_show_a_working_code(self):
        shell.js('T.ind._sharing.receive(); T.ind._sharing.receive(); 0')
        self.assertEqual(http(self.scan())[0], 200)

    def test_nothing_is_left_when_the_dialog_cannot_open(self):
        shell.js_async('''import("resource:///org/gnome/shell/ui/modalDialog.js").then(m => {
            const original = m.ModalDialog.prototype.pushModal;
            m.ModalDialog.prototype.pushModal = () => false;
            return T.ind._sharing.receive().then(() => { m.ModalDialog.prototype.pushModal = original; return 0; });
        })''')
        self.assertFalse(shell.js('T.ind._sharing.textServer.isRunning()'))
        shell.js('T.ind._sharing.receive(); 0')
        self.assertEqual(http(self.scan())[0], 200)

    def test_first_line_break_is_shared(self):
        # Browsers drop a line break right after <textarea>
        self.assertIn('>\n\nindented</textarea>', http(self.share('\nindented'))[1])

    def test_only_reachable_at_the_shown_address(self):
        url = urllib.parse.urlsplit(self.share('x'))
        self.assertTrue(server_up(url.geturl()))
        self.assertFalse(server_up(f'http://127.0.0.1:{url.port}{url.path}'))

    def upload(self, url, headers, chunks):
        """Send a request piece by piece. Returns the status, or None if the connection was closed."""
        address = urllib.parse.urlsplit(url)
        with socket.create_connection((address.hostname, address.port), timeout=5) as connection:
            head = [f'POST {address.path} HTTP/1.1', f'Host: {address.netloc}', 'Connection: close', *headers]
            try:
                connection.sendall('\r\n'.join([*head, '', '']).encode())
                for chunk in chunks:
                    connection.sendall(chunk)
                answer = connection.recv(100).decode()
                return int(answer.split()[1]) if answer else None
            except (BrokenPipeError, ConnectionResetError):
                return None

    def test_large_uploads_are_refused(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        self.copy('before')
        megabyte = b'text=' + b'x' * (1024 * 1024 - 5)
        status = self.upload(url, [f'Content-Length: {20 * len(megabyte)}'], [megabyte] * 20)
        self.assertEqual(status, 413)  # sent once the whole upload was read and dropped
        chunk = f'{len(megabyte):x}\r\n'.encode() + megabyte + b'\r\n'
        status = self.upload(url, ['Transfer-Encoding: chunked'], [chunk] * 20 + [b'0\r\n\r\n'])
        self.assertIn(status, (413, None))
        time.sleep(0.3)
        self.assertEqual(self.clipboard(), 'before')
        # Still works afterwards, for a text just below the limit
        text = 'y' * 1000000
        self.assertEqual(http(url, {'text': text})[0], 204)
        wait(lambda: self.clipboard() == text, 'text on the clipboard')

    def send_image(self, url, data):
        """The status of sending it like the page on the phone does"""
        request = urllib.request.Request(url, data, {'Content-Type': 'image/png'})
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status
        except urllib.error.HTTPError as e:
            return e.code

    def test_phone_can_get_an_image(self):
        self.copy_image(300, 200)
        self.open_menu()
        self.point_at('T.items()[0]')
        self.point_at('T.items()[0].qrBtn', click=True)
        url = self.scan()
        with open(f'{OUTPUT}/page-image.html', 'w') as f:
            f.write(http(url)[1])
        address = re.search(r'<img [^>]*src="([^"]+)"', http(url)[1])[1]
        with urllib.request.urlopen(urllib.parse.urljoin(url, address), timeout=3) as response:
            self.assertEqual(response.read(), make_png(300, 200))
            self.assertEqual(response.headers['Content-Type'], 'image/png')
            self.assertEqual(response.headers['Cache-Control'], 'no-store')
            self.assertIn('sandbox', response.headers['Content-Security-Policy'])
        # Only with the scanned address, and only while sharing
        self.assertEqual(http(urllib.parse.urljoin(url, '/image'))[0], 404)
        self.assertEqual(self.send_image(url, make_png()), 405)
        self.press('Close')
        wait(lambda: not server_up(url), 'server to stop', 3)
        self.copy('text')
        self.click('text', 'qrBtn')
        self.assertEqual(http(self.scan() + '/image')[0], 404)

    def test_phone_can_send_an_image(self):
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        self.assertEqual(self.send_image(url, make_png(640, 480)), 204)
        self.assertEqual(self.send_image(url, make_png()), 409)
        self.assertEqual(http(url, {'text': 'planted'})[0], 409)
        wait(lambda: 'Image received from phone' in self.dialog_text(), 'image in the dialog')
        time.sleep(0.3)
        shell.screenshot('received-image')
        wait(lambda: len(self.history()) == 1, 'image to be recorded')
        self.assertEqual(shell.js('T.items()[0].entry.checksum'), hashlib.sha256(make_png(640, 480)).hexdigest())
        self.press('Receive another')
        self.assertEqual(http(self.scan(), {'text': 'and a text'})[0], 204)
        wait(lambda: self.clipboard() == 'and a text', 'text on the clipboard')

    def test_only_complete_images_of_a_normal_size_are_accepted(self):
        self.copy('before')
        shell.js('T.ind._sharing.receive(); 0')
        url = self.scan()
        good = make_png(200, 200)
        bomb = good[:16] + struct.pack('>II', 60000, 60000) + good[24:]
        for bad in (b'', b'x', b'<svg xmlns="http://www.w3.org/2000/svg"/>', good[:len(good) // 2], bomb):
            self.assertEqual(self.send_image(url, bad), 400, bad[:30])
        self.assertEqual(self.upload(url, ['Content-Type: image/png', f'Content-Length: {21 * 1024 * 1024}'],
                                     [b'x' * 1024 * 1024] * 21), 413)
        time.sleep(0.3)
        self.assertEqual(self.clipboard(), 'before')
        # Images may be larger than texts
        noise = os.urandom(3 * 1024 * 1024)
        rows = b''.join(b'\0' + noise[i:i + 3072] for i in range(0, len(noise), 3072))
        chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
        large = (good[:8] + chunk(b'IHDR', struct.pack('>IIBBBBB', 1024, 1024, 8, 2, 0, 0, 0))
                 + chunk(b'IDAT', zlib.compress(rows, 0)) + chunk(b'IEND', b''))
        self.assertEqual(self.send_image(url, large), 204)
        wait(lambda: len(self.history()) == 2, 'image to be recorded')

    def test_other_requests_are_refused(self):
        url = self.share('x')
        for method in ('PUT', 'DELETE', 'OPTIONS'):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=3)
            self.assertEqual(caught.exception.code, 405, method)

    def test_page_is_not_stored_and_runs_only_its_own_code(self):
        with urllib.request.urlopen(self.share('x'), timeout=3) as response:
            headers, page = response.headers, response.read().decode()
        with open(f'{OUTPUT}/page.html', 'w') as f:
            f.write(page)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(headers['Referrer-Policy'], 'no-referrer')
        policy = headers['Content-Security-Policy']
        self.assertIn("default-src 'none'", policy)
        nonces = re.findall(r"'nonce-(\w{10,})'", policy)
        self.assertEqual(len(nonces), 2)
        self.assertEqual(re.findall(r'<(?:script|style)([^>]*)>', page), [f' nonce="{nonces[0]}"'] * 2)

    def test_close_button_stops_the_server(self):
        url = self.share('x')
        self.assertTrue(server_up(url))
        self.press('Close')
        wait(lambda: not server_up(url), 'server to stop', 3)

    def test_escape_closes_the_dialog_and_stops_the_server(self):
        url = self.share('x')
        time.sleep(0.5)
        shell.js('T.key(T.Clutter.KEY_Escape); 0')
        wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close', 3)
        wait(lambda: not server_up(url), 'server to stop', 3)

    def test_sharing_again_after_the_dialog_was_closed_by_something_else(self):
        self.share('x')
        shell.js('T.dialogs()[0].close(); 0')
        wait(lambda: not shell.js('T.dialogs().length'), 'dialog to close')
        self.click('x', 'qrBtn')
        self.assertIn('x</textarea>', http(self.scan())[1])

    def test_disabling_the_extension_stops_the_server(self):
        url = self.share('x')
        shell.js('T.server = T.ind._sharing.textServer; 0')
        shell.disable()
        try:
            wait(lambda: not server_up(url), 'server to stop', 3)
        finally:
            shell.js('T.server.stop(); 0')

    def test_shared_text_needs_the_scanned_address(self):
        url = self.share('private note')
        host = urllib.parse.urlsplit(url).netloc
        _, page = http(f'http://{host}/')
        self.assertFalse('private note' in page, 'anyone on the network can read it without scanning the QR code')


if __name__ == '__main__':
    unittest.main(testRunner=unittest.TextTestRunner(stream=sys.stdout, verbosity=2))
