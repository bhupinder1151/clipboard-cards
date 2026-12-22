// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { qrcodegen } from '../lib/qrcodegen.js';

// Bytes. Longer ones make small squares, which are hard to scan.
const MAX_DIRECT_SIZE = 300;

const NON_ASCII = /[^\x00-\x7f]+/;

export function fitsInQRCode(text) {
    return new TextEncoder().encode(text).length <= MAX_DIRECT_SIZE;
}

/** The web address, if the text is nothing but one that fits in a QR code. Otherwise null. */
export function findLink(text) {
    let link = text.trim();
    if (/\s/.test(link)) return null;
    if (/^www\.[^\s.]+\.[^\s.]/i.test(link)) link = `https://${link}`;
    link = link.replace(new RegExp(NON_ASCII, 'g'), encodeURIComponent);
    return /^https?:\/\/[^\s\/]\S*$/i.test(link) && fitsInQRCode(link) ? link : null;
}

/**
 * A picture of the QR code for a text
 * @param {number} size - In pixels, including the border
 */
export function createQRCode(text, size) {
    const { QrCode, QrSegment } = qrcodegen;
    const segments = QrSegment.makeSegments(text);
    // Say that it is UTF-8 (number 26). Some scanners take it for Japanese otherwise.
    if (NON_ASCII.test(text)) segments.unshift(QrSegment.makeEci(26));
    const code = QrCode.encodeSegments(segments, QrCode.Ecc.MEDIUM);

    // Scanners need a light border, normally four modules wide. Whole pixels keep the edges sharp.
    const { scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
    const moduleSize = Math.max(1, Math.floor(size * scaleFactor / (code.size + 8)));
    const actualSize = moduleSize * (code.size + 8);

    const area = new St.DrawingArea({
        width: actualSize,
        height: actualSize,
        x_align: Clutter.ActorAlign.CENTER,
        accessible_name: _('QR code')
    });
    area.connect('repaint', () => {
        const context = area.get_context();
        context.setSourceRGB(1, 1, 1);
        context.paint();
        context.setSourceRGB(0, 0, 0);
        context.setAntialias(Cairo.Antialias.NONE);
        for (let y = 0; y < code.size; y++) {
            for (let x = 0; x < code.size; x++) {
                if (code.getModule(x, y))
                    context.rectangle((x + 4) * moduleSize, (y + 4) * moduleSize, moduleSize, moduleSize);
            }
        }
        context.fill();
        context.$dispose();
    });
    return area;
}
