"""Starts a headless GNOME Shell and controls it over D-Bus."""
import glob, json, os, shutil, subprocess, time
from gi.repository import Gio, GLib

UUID = 'clipboard-cards@bhupinder1151.github.io'
HOME = os.path.expanduser('~')
OUTPUT = f'{HOME}/output'
STATE = f'{HOME}/.local/state/{UUID}'
OLD_CACHE = f'{HOME}/.cache/clipboard-indicator-plus'
EXT_DIR = f'{HOME}/.local/share/gnome-shell/extensions/{UUID}'
SCHEMA = 'org.gnome.shell.extensions.clipboard-cards'
LOG = f'{OUTPUT}/gnome-shell.log'

PRELUDE = '''
globalThis.T = {};
(async () => {
    const ui = 'resource:///org/gnome/shell/ui/';
    T.Main = await import(ui + 'main.js');
    const { St, Clutter, GLib, Gio, Shell } = imports.gi;
    Object.assign(T, { St, Clutter, GLib, Gio, Shell });
    Object.defineProperty(T, 'ind', { get: () => T.Main.panel.statusArea.clipboardCards });
    T.items = () => T.ind.clipItemsRadioGroup;
    T.item = text => T.items().find(i => i.entry.getStringValue() === text);
    T.dialogs = () => T.Main.layoutManager.modalDialogGroup.get_children().filter(d => d.visible && d.buttonLayout);
    T.press = label => {
        for (const d of T.dialogs()) for (const b of d.buttonLayout.get_children())
            if (b.label === label) { b.emit('clicked', 0); return true; }
        return false;
    };
    T.clip = () => new Promise(r => T.St.Clipboard.get_default().get_text(T.St.ClipboardType.CLIPBOARD, (_c, t) => r(t)));
    const seat = (Clutter.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat();
    T.kbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    T.key = sym => { for (const s of [1, 0]) T.kbd.notify_keyval(GLib.get_monotonic_time(), sym, s); };
    T.mouse = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    T.move = (x, y) => T.mouse.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    T.scrollDown = () => T.mouse.notify_discrete_scroll(GLib.get_monotonic_time(), Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL);
    T.clickHere = () => { for (const s of [1, 0]) T.mouse.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, s); };
    T.shot = async path => {
        const stream = Gio.File.new_for_path(path).replace(null, false, 0, null);
        await new Promise(r => new Shell.Screenshot().screenshot(false, stream, (o, res) => { o.screenshot_finish(res); r(); }));
        stream.close(null);
    };
    T.ready = true;
})().catch(e => { T.error = String(e); });
0'''


def wait(check, what, timeout=6):
    end = time.time() + timeout
    while time.time() < end:
        value = check()
        if value:
            return value
        time.sleep(0.05)
    raise AssertionError(f'timed out waiting for: {what}')


class Shell:
    def __init__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.gsettings('org.gnome.shell', 'enabled-extensions', f"['{UUID}']")
        self.gsettings('org.gnome.shell', 'welcome-dialog-last-shown-version', "'999'")
        # The virtual mouse starts in the top left corner, which would open the overview
        self.gsettings('org.gnome.desktop.interface', 'enable-hot-corners', 'false')
        self.log = open(LOG, 'w')
        # Headless GNOME sometimes never draws its first frame when the computer is busy.
        # No test has run at that point, so start it again.
        for attempt in range(4):
            if self._start():
                break
            self.stop()
        else:
            raise AssertionError('GNOME Shell did not finish starting, see gnome-shell.log')
        self.js('T.Main.overview.hide(); 0')
        wait(lambda: not self.js('T.Main.overview.visible'), 'overview to close')
        for var in ('DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY'):
            value = self.js(f'T.GLib.getenv("{var}")')
            if value:
                os.environ[var] = value
        auth = glob.glob(os.environ['XDG_RUNTIME_DIR'] + '/.mutter-Xwaylandauth*')
        if auth:
            os.environ['XAUTHORITY'] = auth[0]
        subprocess.run(['dbus-update-activation-environment', 'WAYLAND_DISPLAY', 'DISPLAY', 'XAUTHORITY'], check=False)

    def _start(self):
        self.proc = subprocess.Popen(
            ['gnome-shell', '--headless', '--unsafe-mode', '--virtual-monitor', '1280x800'],
            stdout=self.log, stderr=subprocess.STDOUT)
        wait(self._alive, 'GNOME Shell to start', 40)
        self.js(PRELUDE)
        wait(lambda: self.js('T.ready || T.error'), 'test helpers', 10)
        assert self.js('T.ready'), self.js('T.error')
        try:
            wait(lambda: not self.js('T.Main.layoutManager._startingUp'), 'startup', 6)
            return True
        except AssertionError:
            return False

    def _alive(self):
        if self.proc.poll() is not None:
            raise AssertionError(f'GNOME Shell exited ({self.proc.returncode}), see gnome-shell.log')
        try:
            return self.js('1+1') == 2
        except GLib.Error:
            return False

    def js(self, code):
        """Evaluate JavaScript inside GNOME Shell."""
        ok, out = self.bus.call_sync(
            'org.gnome.Shell', '/org/gnome/Shell', 'org.gnome.Shell', 'Eval',
            GLib.Variant('(s)', (code,)), None, 0, 10000, None).unpack()
        if not ok:
            raise AssertionError(f'JavaScript failed: {out}\n{code}')
        return json.loads(out) if out else None

    def js_async(self, expr):
        self.js(f'T.r = null; (async () => ({expr}))()'
                '.then(v => { T.r = { v: v ?? null }; }, e => { T.r = { e: String(e) }; }); 0')
        result = wait(lambda: self.js('T.r'), expr)
        assert 'e' not in result, result
        return result['v']

    def gsettings(self, schema, key, value):
        subprocess.run(['gsettings', 'set', schema, key, value], check=True)

    def setting(self, key, value):
        subprocess.run(['gsettings', '--schemadir', f'{EXT_DIR}/schemas', 'set', SCHEMA, key, value], check=True)
        time.sleep(0.15)

    def reset_settings(self):
        subprocess.run(['gsettings', '--schemadir', f'{EXT_DIR}/schemas', 'reset-recursively', SCHEMA], check=True)

    def enable(self):
        self.js(f'T.Main.extensionManager.enableExtension("{UUID}")')
        wait(lambda: self.js('!!(T.ind && T.ind._selectionOwnerChangedId)'), 'extension to be ready')

    def disable(self):
        self.js(f'T.Main.extensionManager.disableExtension("{UUID}")')
        wait(lambda: self.js('!T.ind'), 'extension to be disabled')
        # GLib and GJS can deadlock when an unused settings object is freed while another
        # process changes a setting, as tests do next. So free it now.
        self.js('imports.system.gc(); 0')

    def reload(self):
        time.sleep(0.3)  # let pending writes finish
        self.disable()
        self.enable()

    def errors_since(self, offset):
        """Log lines that show a JavaScript error involving the extension."""
        self.log.flush()
        with open(LOG, errors='replace') as f:
            f.seek(offset)
            text = f.read()
        blocks, current = [], []
        for line in text.splitlines():
            if line.startswith((' ', '\t')) or '@' in line[:80]:
                current.append(line)
            else:
                blocks.append(current)
                current = [line]
        blocks.append(current)
        return ['\n'.join(b[:6]) for b in blocks if b and f'extensions/{UUID}/' in '\n'.join(b)
                or b and 'Clipboard Cards: ' in b[0]]

    def log_position(self):
        return os.path.getsize(LOG)

    def screenshot(self, name):
        self.js_async(f'T.shot({json.dumps(f"{OUTPUT}/{name}.png")})')

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
