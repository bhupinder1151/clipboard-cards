// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';
import St from 'gi://St';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { findLanAddress } from './lanAddress.js';
import { qrcodegen } from './lib/qrcodegen.js';

// Default port for the text server (using unique high port to avoid conflicts)
const DEFAULT_PORT = 47531;

// Bytes. Longer ones make small squares, which are hard to scan.
const MAX_DIRECT_SIZE = 300;

const NON_ASCII = /[^\x00-\x7f]+/;

const MAX_UPLOAD_SIZE = 1024 * 1024;

/* GLib's own random functions are not meant for secrets */
function readRandomBytes(count) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path('/dev/urandom').read_async(GLib.PRIORITY_DEFAULT, null, (file, opened) => {
            try {
                const stream = file.read_finish(opened);
                stream.read_bytes_async(count, GLib.PRIORITY_DEFAULT, null, (_stream, result) => {
                    try {
                        const bytes = stream.read_bytes_finish(result).get_data();
                        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                        if (bytes.length !== count) throw new Error('not enough random data');
                        resolve(bytes);
                    }
                    catch (e) {
                        reject(e);
                    }
                });
            }
            catch (e) {
                reject(e);
            }
        });
    });
}

/**
 * Simple HTTP server to serve clipboard text for QR code scanning
 * and receive text from phone
 */
export class TextServer {
    #server = null;
    #text = '';
    #port = DEFAULT_PORT;
    #onTextReceived = null;
    #receiveOnly = false;
    #token = '';
    #nonce = '';
    #hasReceived = false;

    /**
     * Start serving the given text
     * @param {string} text - Text to serve (can be empty for receive-only mode)
     * @param {Function} onTextReceived - Callback when text is received from phone
     * @param {boolean} receiveOnly - If true, only show "Send to Laptop" section
     * @returns {Promise<string|null>} - URL to access the text, or null on failure
     */
    async start(text, onTextReceived = null, receiveOnly = false) {
        const [token, nonce, address] = await Promise.all([
            this.#createToken(), this.#createToken(), findLanAddress()]);
        if (!address) {
            console.warn('Not connected to a network that a phone could be on');
            return null;
        }
        if (this.#server) {
            this.stop();
        }

        this.#text = text || '';
        this.#onTextReceived = onTextReceived;
        this.#receiveOnly = receiveOnly;
        this.#token = token;
        this.#nonce = nonce;
        this.#hasReceived = false;
        this.#server = new Soup.Server();

        // Early handlers run before the body arrives. Once one has set a status, the normal one is skipped.
        this.#server.add_early_handler(null, (_server, msg, path) => this.#checkRequest(msg, path));
        this.#server.add_handler(null, (_server, msg) => {
            if (msg.get_method() === 'POST') this.#handlePost(msg);
            else this.#serveHtmlPage(msg);
        });

        // Try to find an available port
        for (let port = DEFAULT_PORT; port < DEFAULT_PORT + 20; port++) {
            try {
                this.#server.listen(Gio.InetSocketAddress.new_from_string(address, port), 0);
                this.#port = port;
                break;
            } catch (e) {
                if (port === DEFAULT_PORT + 19) {
                    console.error('Failed to start server on any port');
                    this.stop();
                    return null;
                }
            }
        }

        return `http://${address}:${this.#port}/${this.#token}`;
    }

    #checkRequest(msg, path) {
        const refuse = status => {
            msg.get_request_body().set_accumulate(false);
            msg.set_status(status, null);
        };

        // Only whoever has the full address (from the QR code) may read or send text
        if (path !== `/${this.#token}`) return refuse(404);

        // While sharing, the page has nothing to send with, so a POST would come from someone else
        const method = msg.get_method();
        if (method !== 'GET' && !(method === 'POST' && this.#receiveOnly)) return refuse(405);

        // One text at a time: the next one waits until the user asks for it
        if (method === 'POST' && this.#hasReceived) return refuse(409);

        if (msg.get_request_headers().get_content_length() > MAX_UPLOAD_SIZE) return refuse(413);

        // The length may be missing, so count as well
        let received = 0;
        msg.connect('got-chunk', (_msg, chunk) => {
            received += chunk.get_size();
            if (received <= MAX_UPLOAD_SIZE) return;
            msg.get_request_body().set_accumulate(false);
            msg.get_socket()?.close();
        });
    }

    // Short and without look-alike characters, because the address can be typed by hand
    async #createToken() {
        const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
        const bytes = await readRandomBytes(10);
        return Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
    }

    /** Accept one more text */
    receiveAnother() {
        this.#hasReceived = false;
    }

    #handlePost(msg) {
        // Two uploads may have started at the same time
        if (this.#hasReceived) {
            msg.set_status(409, null);
            return;
        }

        const text = this.#parseForm(new TextDecoder().decode(msg.get_request_body().flatten().get_data()));
        if (!text) {
            msg.set_status(400, null);
            return;
        }

        this.#hasReceived = true;
        this.#onTextReceived?.(text);
        msg.set_status(204, null);
    }

    /* The "text" field of a form. URLSearchParams does not exist in GJS. */
    #parseForm(form) {
        const field = form.split('&').find(pair => pair.startsWith('text='));
        try {
            return decodeURIComponent((field ?? '').slice('text='.length).replace(/\+/g, ' '));
        }
        catch {
            return ''; // Not correctly encoded
        }
    }

    #serveHtmlPage(msg) {
        const titleStr = _('Clipboard Indicator Plus');
        const subtitleStr = _('Share clipboard between devices');
        const fromLaptopStr = _('From Laptop');
        const toLaptopStr = _('Send to Laptop');
        const typeHereStr = _('Type or paste text here...');
        const hintStr = _('Connected to same WiFi network');
        const strings = {
            copy: _('Copy Text'),
            copied: _('Copied!'),
            send: _('Send to Laptop'),
            sending: _('Sending...'),
            sent: _('Sent!'),
            received: _('Press “Receive another” on your computer first'),
            tooLong: _('The text is too long'),
            failed: _('Sending failed. Is the QR code still shown on your computer?')
        };

        // Show "From Laptop" card only if we have text AND not in receive-only mode
        const showFromLaptop = !this.#receiveOnly && this.#text && this.#text.length > 0;

        const html = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${titleStr}</title>
    <style nonce="${this.#nonce}">
        :root {
            --bg: #f5f5f7;
            --card-bg: #ffffff;
            --text: #1a1a1a;
            --text-secondary: #6b7280;
            --text-tertiary: #9ca3af;
            --textarea-bg: #f9fafb;
            --primary: #2563eb;
            --primary-hover: #1d4ed8;
            --success: #22c55e;
            --shadow: 0 1px 3px rgba(0,0,0,0.08);
            --radius: 16px;
            --radius-sm: 8px;
            --radius-btn: 10px;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { 
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            padding: 24px 16px;
            background: var(--bg);
            min-height: 100vh;
        }
        .header { margin-bottom: 20px; }
        .header h1 { font-size: 28px; font-weight: 700; color: var(--text); margin-bottom: 4px; }
        .header p { font-size: 15px; color: var(--text-secondary); }
        .card { background: var(--card-bg); border-radius: var(--radius); padding: 20px; box-shadow: var(--shadow); margin-bottom: 16px; }
        .card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
        .card-title { font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; }
        .badge { background: var(--success); color: white; font-size: 12px; font-weight: 500; padding: 4px 10px; border-radius: 6px; }
        .textarea {
            width: 100%;
            min-height: 120px;
            border: none;
            background: var(--textarea-bg);
            font-size: 16px;
            line-height: 1.6;
            color: #374151;
            resize: none;
            outline: none;
            font-family: inherit;
            padding: 12px;
            border-radius: var(--radius-sm);
        }
        .textarea:read-only { color: #6b7280; }
        .btn-container { display: flex; justify-content: flex-end; margin-top: 16px; }
        .btn {
            background: var(--primary);
            color: white;
            border: none;
            padding: 12px 20px;
            border-radius: var(--radius-btn);
            cursor: pointer;
            font-size: 15px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 8px;
            transition: background 0.2s, transform 0.1s;
        }
        .btn:hover { background: var(--primary-hover); }
        .btn:active { transform: scale(0.98); }
        .btn.success { background: var(--success); }
        .btn:disabled { opacity: 0.7; cursor: not-allowed; }
        .btn svg { width: 18px; height: 18px; }
        .hint { font-size: 12px; color: var(--text-tertiary); margin-top: 16px; text-align: center; }
        .status { padding: 12px; border-radius: var(--radius-sm); margin-top: 12px; text-align: center; display: none; }
        .status.success { background: #dcfce7; color: #166534; display: block; }
        .status.error { background: #fee2e2; color: #991b1b; display: block; }
    </style>
</head>
<body>
    <div class="header">
        <h1>${titleStr}</h1>
        <p>${subtitleStr}</p>
    </div>
    
    ${showFromLaptop ? `
    <div class="card">
        <div class="card-header">
            <span class="card-title">${fromLaptopStr}</span>
            <span class="badge">📥</span>
        </div>
        <textarea class="textarea" id="laptopText" readonly>
${this.#escapeHtml(this.#text)}</textarea>
        <div class="btn-container">
            <button class="btn" id="copyBtn">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
                </svg>
                ${strings.copy}
            </button>
        </div>
    </div>
    ` : ''}
    
    ${this.#receiveOnly ? `
    <div class="card">
        <div class="card-header">
            <span class="card-title">${toLaptopStr}</span>
            <span class="badge">📤</span>
        </div>
        <textarea class="textarea" id="phoneText" placeholder="${typeHereStr}"></textarea>
        <div id="status" class="status"></div>
        <div class="btn-container">
            <button class="btn" id="sendBtn">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/>
                </svg>
                ${strings.send}
            </button>
        </div>
    </div>
    ` : ''}
    
    <p class="hint">✓ ${hintStr}</p>
    
    <script nonce="${this.#nonce}">
        const strings = ${JSON.stringify(strings).replace(/</g, '\\u003c')};
        const copyBtn = document.getElementById('copyBtn');
        const sendBtn = document.getElementById('sendBtn');
        const laptopText = document.getElementById('laptopText');
        const phoneText = document.getElementById('phoneText');
        const status = document.getElementById('status');
        
        const icons = {
            copy: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>',
            check: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>',
            send: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>'
        };
        
        if (copyBtn) {
            copyBtn.addEventListener('click', async () => {
                laptopText.select();
                laptopText.setSelectionRange(0, laptopText.value.length);
                let copied = true;
                try {
                    await navigator.clipboard.writeText(laptopText.value);
                } catch { copied = document.execCommand('copy'); }
                if (!copied) return; // The text stays selected, to copy it by hand
                copyBtn.innerHTML = icons.check + ' ' + strings.copied;
                copyBtn.classList.add('success');
                setTimeout(() => {
                    copyBtn.innerHTML = icons.copy + ' ' + strings.copy;
                    copyBtn.classList.remove('success');
                }, 2000);
            });
            
            // Auto-resize laptopText textarea on load
            function autoResizeLaptopText() {
                laptopText.style.height = 'auto';
                const newHeight = Math.max(120, Math.min(laptopText.scrollHeight, window.innerHeight * 0.5));
                laptopText.style.height = newHeight + 'px';
            }
            window.addEventListener('load', () => setTimeout(autoResizeLaptopText, 100));
            window.addEventListener('resize', autoResizeLaptopText);
        }
        
        if (sendBtn && phoneText) {
            sendBtn.addEventListener('click', async () => {
                const text = phoneText.value;
                if (!text.trim()) return;
                
                sendBtn.disabled = true;
                sendBtn.innerHTML = icons.send + ' ' + strings.sending;
                status.className = 'status';
                status.textContent = '';
                
                try {
                    const body = 'text=' + encodeURIComponent(text);
                    // Check here too, because the browser may not wait for the answer
                    if (body.length > ${MAX_UPLOAD_SIZE}) throw new Error(strings.tooLong);
                    const response = await fetch(window.location.href, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body
                    });
                    if (!response.ok) {
                        throw new Error({ 409: strings.received, 413: strings.tooLong }[response.status] ?? strings.failed);
                    }

                    status.className = 'status success';
                    status.textContent = strings.sent;
                    sendBtn.innerHTML = icons.check + ' ' + strings.sent;
                    sendBtn.classList.add('success');
                    phoneText.value = '';
                    setTimeout(() => {
                        sendBtn.innerHTML = icons.send + ' ' + strings.send;
                        sendBtn.classList.remove('success');
                        sendBtn.disabled = false;
                    }, 2000);
                } catch (e) {
                    status.className = 'status error';
                    status.textContent = e instanceof TypeError ? strings.failed : e.message; // TypeError: no answer
                    sendBtn.innerHTML = icons.send + ' ' + strings.send;
                    sendBtn.disabled = false;
                }
            });
            
            // Auto-resize phoneText textarea as user types
            function autoResizePhoneText() {
                phoneText.style.height = 'auto';
                const newHeight = Math.max(120, Math.min(phoneText.scrollHeight, window.innerHeight * 0.4));
                phoneText.style.height = newHeight + 'px';
            }
            phoneText.addEventListener('input', autoResizePhoneText);
        }
    </script>
</body>
</html>`;

        msg.set_status(200, null);
        const headers = msg.get_response_headers();
        headers.append('Content-Type', 'text/html; charset=utf-8');
        headers.append('Cache-Control', 'no-store');
        headers.append('Referrer-Policy', 'no-referrer');
        headers.append('Content-Security-Policy', "default-src 'none'; connect-src 'self'; base-uri 'none'; " +
            `form-action 'none'; script-src 'nonce-${this.#nonce}'; style-src 'nonce-${this.#nonce}'`);
        msg.get_response_body().append(html);
    }

    /**
     * Stop the server
     */
    stop() {
        if (this.#server) {
            this.#server.disconnect();
            this.#server = null;
        }
        this.#onTextReceived = null;
    }

    /**
     * Check if server is running
     */
    isRunning() {
        return this.#server !== null;
    }

    #escapeHtml(text) {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }
}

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
