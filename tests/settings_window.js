// Opens the extension's settings with GNOME's own code, then evaluates each line of
// JavaScript it gets on stdin and answers with a line of JSON.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Gtk from 'gi://Gtk?version=4.0';

imports.package.init({ name: 'gnome-shell', prefix: '/usr', libdir: '/usr/lib' });
Gio.Resource.load('/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource')._register();
const js = 'resource:///org/gnome/Shell/Extensions/js';
const { extensionManager } = await import(`${js}/extensionsService.js`);
const { ExtensionPrefsDialog } = await import(`${js}/extensionPrefsDialog.js`);

const [info] = Gio.DBus.session.call_sync('org.gnome.Shell', '/org/gnome/Shell', 'org.gnome.Shell.Extensions',
    'GetExtensionInfo', new imports.gi.GLib.Variant('(s)', [ARGV[0]]), null, 0, -1, null).deepUnpack();

function* descendants(widget) {
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        yield child;
        yield* descendants(child);
    }
}

Object.assign(globalThis, {
    Adw, Gdk, Gtk,
    all: type => [...descendants(globalThis.win)].filter(widget => widget instanceof type),
    row: title => globalThis.all(Adw.PreferencesRow).find(row => row.title === title),
    buttonIn: title => [...descendants(globalThis.row(title))].find(widget => widget instanceof Gtk.Button),
});

const app = new Adw.Application({ application_id: 'test.SettingsWindow' });
app.connect('activate', () => {
    globalThis.win = new ExtensionPrefsDialog(extensionManager.createExtensionObject(info));
    app.add_window(globalThis.win);
    globalThis.win.connect('loaded', () => globalThis.win.present());

    const input = new Gio.DataInputStream({ base_stream: new GioUnix.InputStream({ fd: 0 }) });
    const readLine = () => input.read_line_async(0, null, (_input, result) => {
        const [line] = input.read_line_finish_utf8(result);
        if (line === null) return app.quit();
        let answer;
        try {
            answer = { value: (0, eval)(line) ?? null };
        }
        catch (e) {
            answer = { error: String(e) };
        }
        print(JSON.stringify(answer));
        readLine();
    });
    readLine();
});
app.runAsync([]);
