// A small app with a text field. Whatever is in the field is written to a file.
import Gtk from 'gi://Gtk?version=4.0';
import GLib from 'gi://GLib';

const app = new Gtk.Application({ application_id: 'test.TypingWindow' });
app.connect('activate', () => {
    const entry = new Gtk.Entry();
    entry.connect('changed', () => GLib.file_set_contents(ARGV[0], entry.text));
    const window = new Gtk.ApplicationWindow({ application: app, title: 'Typing window', child: entry });
    window.present();
    entry.grab_focus();
});
app.run([]);
