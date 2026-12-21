// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

// Finds the address at which a phone on the same network can reach this computer.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const ROUTE_UP = 1;

// Reserved for documentation, so nobody has it. It leads out through the usual network.
const ANY_ADDRESS = '192.0.2.1';

function readRoutes() {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path('/proc/net/route').load_contents_async(null, (file, result) => {
            try {
                resolve(new TextDecoder().decode(file.load_contents_finish(result)[1]));
            }
            catch (e) {
                reject(e);
            }
        });
    });
}

/* From the kernel's notation, which is hexadecimal and starts with the last part */
function parseAddress(hex) {
    return hex.match(/../g).reverse().map(part => parseInt(part, 16)).join('.');
}

/**
 * The networks that lead to the internet, the preferred one first.
 * @param {string} text - Contents of /proc/net/route
 */
export function parseDefaultRoutes(text) {
    return text.split('\n').slice(1)
        .map(line => line.trim().split(/\s+/))
        .filter(fields => fields.length >= 8)
        .filter(([, destination, gateway, flags, , , , mask]) => (parseInt(flags, 16) & ROUTE_UP) &&
            parseInt(destination, 16) === 0 && parseInt(mask, 16) === 0 && parseInt(gateway, 16) !== 0)
        .map(([name, , gateway, , , , metric]) => ({ name, gateway: parseAddress(gateway), metric: Number(metric) }))
        .sort((a, b) => a.metric - b.metric);
}

/* Wi-Fi and cable have a device behind them. VPNs, Docker and virtual machines do not. */
function isHardware(name) {
    return GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS);
}

export function chooseRoutes(text, isUsable = isHardware) {
    return parseDefaultRoutes(text).filter(({ name }) => isUsable(name));
}

/* Our own address on the network that leads to the given one. Nothing is sent. */
function getOwnAddressTowards(address) {
    const socket = Gio.Socket.new(Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM, Gio.SocketProtocol.UDP);
    try {
        socket.connect(Gio.InetSocketAddress.new_from_string(address, 9), null);
        return socket.get_local_address().address.to_string();
    }
    catch {
        return null; // Not connected to such a network
    }
    finally {
        socket.close();
    }
}

/** @returns {Promise<string|null>} Null without a network */
export async function findLanAddress() {
    const routes = chooseRoutes(await readRoutes());
    for (const address of [...routes.map(({ gateway }) => gateway), ANY_ADDRESS]) {
        const own = getOwnAddressTowards(address);
        if (own) return own;
    }
    return null;
}
