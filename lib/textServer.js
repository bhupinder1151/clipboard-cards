// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { findLanAddress } from './lanAddress.js';
import { countPngPixels, loadPixbuf } from './pixbuf.js';

// Default port for the text server (using unique high port to avoid conflicts)
const DEFAULT_PORT = 47531;

const MAX_TEXT_SIZE = 1024 * 1024;
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_PIXELS = 16 * 1000 * 1000; // They take four bytes each while the image is checked

// The page shrinks larger images. Phone screenshots stay as they are, and photos get below the limits.
const PAGE_IMAGE_LENGTH = 3200;
const PAGE_IMAGE_SIZE = 8 * 1024 * 1024;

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
 * Simple HTTP server to serve a text or image for QR code scanning
 * and receive one from the phone
 */
export class TextServer {
    #server = null;
    #entry = null;
    #port = DEFAULT_PORT;
    #onReceived = null;
    #token = '';
    #nonce = '';
    #hasReceived = false;

    /**
     * Start serving an entry, or waiting for something from the phone
     * @param {ClipboardEntry|null} entry - Without one, the page has a form to send with
     * @param {Function} onReceived - Gets { text }, or { image, pixbuf } with the bytes of a PNG file
     * @returns {Promise<string|null>} - URL of the page, or null on failure
     */
    async start(entry, onReceived) {
        const [token, nonce, address] = await Promise.all([
            this.#createToken(), this.#createToken(), findLanAddress()]);
        if (!address) {
            console.warn('Not connected to a network that a phone could be on');
            return null;
        }
        if (this.#server) {
            this.stop();
        }

        this.#entry = entry;
        this.#onReceived = onReceived;
        this.#token = token;
        this.#nonce = nonce;
        this.#hasReceived = false;
        this.#server = new Soup.Server();

        // Early handlers run before the body arrives. Once one has set a status, the normal one is skipped.
        this.#server.add_early_handler(null, (_server, msg, path) => this.#checkRequest(msg, path));
        this.#server.add_handler(null, (_server, msg, path) => {
            if (msg.get_method() === 'POST') this.#handlePost(msg);
            else if (path === this.#imagePath) this.#serveImage(msg);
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

    /** Where the image is, if one is shared */
    get #imagePath() {
        return this.#entry?.isImage() ? `/${this.#token}/image` : null;
    }

    #isImageUpload(msg) {
        return msg.get_request_headers().get_content_type()[0] === 'image/png';
    }

    #checkRequest(msg, path) {
        const refuse = status => {
            msg.get_request_body().set_accumulate(false);
            msg.set_status(status, null);
        };

        // Only whoever has the full address (from the QR code) may read or send anything
        if (path !== `/${this.#token}` && path !== this.#imagePath) return refuse(404);

        // While sharing, the page has nothing to send with, so a POST would come from someone else
        const method = msg.get_method();
        if (method !== 'GET' && !(method === 'POST' && !this.#entry)) return refuse(405);

        // One thing at a time: the next one waits until the user asks for it
        if (method === 'POST' && this.#hasReceived) return refuse(409);

        const maxSize = this.#isImageUpload(msg) ? MAX_IMAGE_SIZE : MAX_TEXT_SIZE;
        if (msg.get_request_headers().get_content_length() > maxSize) return refuse(413);

        // The length may be missing, so count as well
        let received = 0;
        msg.connect('got-chunk', (_msg, chunk) => {
            received += chunk.get_size();
            if (received <= maxSize) return;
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

    /** Accept one more text or image */
    receiveAnother() {
        this.#hasReceived = false;
    }

    #handlePost(msg) {
        // Two uploads may have started at the same time
        if (this.#hasReceived) {
            msg.set_status(409, null);
            return;
        }

        if (this.#isImageUpload(msg)) {
            this.#receiveImage(msg);
            return;
        }

        const text = this.#parseForm(new TextDecoder().decode(msg.get_request_body().flatten().get_data()));
        if (!text) {
            msg.set_status(400, null);
            return;
        }

        this.#hasReceived = true;
        this.#onReceived({ text });
        msg.set_status(204, null);
    }

    /* Answers only when it is certain that this is an image */
    async #receiveImage(msg) {
        this.#hasReceived = true; // Nothing else may come in meanwhile
        const server = this.#server;
        let isGone = false;
        msg.connect('finished', () => (isGone = true));
        msg.pause();

        const image = msg.get_request_body().flatten();
        let pixbuf = null;
        try {
            const pixels = countPngPixels(image.get_data());
            if (pixels > 0 && pixels <= MAX_PIXELS) pixbuf = await loadPixbuf(image);
        }
        catch (e) {
            console.warn(`The phone sent a damaged image: ${e.message}`);
        }
        if (this.#server !== server) return; // The dialog was closed

        if (pixbuf) this.#onReceived({ image, pixbuf });
        else this.#hasReceived = false;
        if (isGone) return;
        msg.set_status(pixbuf ? 204 : 400, null);
        msg.unpause();
    }

    #serveImage(msg) {
        msg.set_status(200, null);
        const headers = msg.get_response_headers();
        headers.append('Content-Type', this.#entry.mimetype());
        headers.append('Cache-Control', 'no-store');
        headers.append('X-Content-Type-Options', 'nosniff');
        // An SVG image can hold scripts
        headers.append('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        msg.get_response_body().append_bytes(this.#entry.asBytes());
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
        const titleStr = _('Clipboard Cards');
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
            choose: _('Choose a photo'),
            download: _('Download'),
            received: _('Press “Receive another” on your computer first'),
            tooLong: _('The text is too long'),
            unreadable: _('This image cannot be read'),
            failed: _('Sending failed. Is the QR code still shown on your computer?')
        };

        const imagePath = this.#imagePath;
        const imageHintStr = _('You can also touch and hold the image to copy it');
        const imageName = `clipboard.${this.#entry?.fileName?.split('.').pop()}`;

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
        .btn-container { gap: 8px; flex-wrap: wrap; }
        a.btn { text-decoration: none; }
        .btn.secondary { background: #e5e7eb; color: var(--text); }
        .image { display: block; max-width: 100%; margin: 0 auto; border-radius: var(--radius-sm); }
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
    
    ${imagePath ? `
    <div class="card">
        <div class="card-header">
            <span class="card-title">${fromLaptopStr}</span>
            <span class="badge">📥</span>
        </div>
        <img class="image" src="${imagePath}" alt="">
        <p class="hint">${imageHintStr}</p>
        <div class="btn-container">
            <a class="btn" href="${imagePath}" download="${imageName}">${strings.download}</a>
        </div>
    </div>
    ` : ''}

    ${this.#entry?.isText() ? `
    <div class="card">
        <div class="card-header">
            <span class="card-title">${fromLaptopStr}</span>
            <span class="badge">📥</span>
        </div>
        <textarea class="textarea" id="laptopText" readonly>
${this.#escapeHtml(this.#entry.getStringValue())}</textarea>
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
    
    ${!this.#entry ? `
    <div class="card">
        <div class="card-header">
            <span class="card-title">${toLaptopStr}</span>
            <span class="badge">📤</span>
        </div>
        <textarea class="textarea" id="phoneText" placeholder="${typeHereStr}"></textarea>
        <div id="status" class="status"></div>
        <input type="file" id="photo" accept="image/*" hidden>
        <div class="btn-container">
            <button class="btn secondary" id="photoBtn">${strings.choose}</button>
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
            const photo = document.getElementById('photo');
            const photoBtn = document.getElementById('photoBtn');

            /* createBody gives what to send, or throws an error with a message for the user */
            async function send(button, type, createBody, errors) {
                const label = button.innerHTML;
                sendBtn.disabled = photoBtn.disabled = true;
                button.textContent = strings.sending;
                status.className = 'status';
                status.textContent = '';
                const reset = () => {
                    button.innerHTML = label;
                    button.classList.remove('success');
                    sendBtn.disabled = photoBtn.disabled = false;
                };

                try {
                    const body = await createBody();
                    const response = await fetch(window.location.href, {
                        method: 'POST',
                        headers: { 'Content-Type': type },
                        body
                    });
                    if (!response.ok) {
                        throw new Error({ 409: strings.received, ...errors }[response.status] ?? strings.failed);
                    }

                    status.className = 'status success';
                    status.textContent = strings.sent;
                    button.innerHTML = icons.check + ' ' + strings.sent;
                    button.classList.add('success');
                    setTimeout(reset, 2000);
                    return true;
                } catch (e) {
                    status.className = 'status error';
                    status.textContent = e instanceof TypeError ? strings.failed : e.message; // TypeError: no answer
                    reset();
                    return false;
                }
            }

            sendBtn.addEventListener('click', async () => {
                if (!phoneText.value.trim()) return;
                const createBody = () => {
                    const body = 'text=' + encodeURIComponent(phoneText.value);
                    // Check here too, because the browser may not wait for the answer
                    if (body.length > ${MAX_TEXT_SIZE}) throw new Error(strings.tooLong);
                    return body;
                };
                if (await send(sendBtn, 'application/x-www-form-urlencoded', createBody, { 413: strings.tooLong }))
                    phoneText.value = '';
            });

            /* Most apps on the computer can paste PNG. Drawing it again also leaves out where a photo was taken. */
            async function createPng(file) {
                const image = new Image();
                image.src = URL.createObjectURL(file);
                try {
                    await image.decode();
                    const { naturalWidth: width, naturalHeight: height } = image;
                    let scale = Math.min(1, ${PAGE_IMAGE_LENGTH} / Math.max(width, height));
                    for (;;) {
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(width * scale));
                        canvas.height = Math.max(1, Math.round(height * scale));
                        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
                        const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
                        if (png.size <= ${PAGE_IMAGE_SIZE}) return png;
                        scale *= 0.75;
                    }
                } catch {
                    throw new Error(strings.unreadable);
                } finally {
                    URL.revokeObjectURL(image.src);
                }
            }

            photoBtn.addEventListener('click', () => photo.click());
            photo.addEventListener('change', async () => {
                const [file] = photo.files;
                if (!file) return;
                await send(photoBtn, 'image/png', () => createPng(file), { 400: strings.unreadable, 413: strings.unreadable });
                photo.value = ''; // So that the same photo can be chosen again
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
            `form-action 'none'; script-src 'nonce-${this.#nonce}'; style-src 'nonce-${this.#nonce}'; ` +
            "img-src 'self' blob:");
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
        this.#onReceived = null;
        this.#entry = null;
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
