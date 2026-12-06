#!/usr/bin/env python3
"""PNET Studio console bridge (EVE-NG and PNETLab 4.x).

Gives Studio a text console (WebSocket <-> telnet) so it can draw node output
itself, with highlighting, instead of Guacamole's pictures. Python 3 standard
library only. Listens on 127.0.0.1; Apache proxies /studio/ws/ to it.

    GET /studio/ws/health                       -> 200 "ok"
    WS  /studio/ws/console?node=<id>[&lab=<path>]

Every connection is checked with the platform's own API, using the browser's
session cookie: the node must exist, be visible to that user and be running.
Only then does the bridge open 127.0.0.1:<that node's console port>. The
browser never names a port or host. The Origin header must match the Host
header (no cross-site use of the cookie).
"""
import argparse
import asyncio
import base64
import hashlib
import json
import re
import ssl
import struct
import sys
import urllib.parse
import urllib.request

GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_FRAME = 1 << 20
IAC, DONT, DO, WONT, WILL, SB, SE = 255, 254, 253, 252, 251, 250, 240
ECHO, SGA, TTYPE, NAWS = 1, 3, 24, 31

ARGS = None
ACTIVE = 0


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------- authorization through the platform API ----------------

def api_get(path, cookie, host):
    """GET a local API path as the browser's user. Tries http, then https."""
    last = None
    for base in ARGS.api.split(","):
        req = urllib.request.Request(base + path, headers={"Cookie": cookie, "Host": host,
                                                           "X-Requested-With": "XMLHttpRequest", "Accept": "application/json"})
        ctx = ssl._create_unverified_context() if base.startswith("https") else None  # loopback only
        try:
            with urllib.request.urlopen(req, timeout=8, context=ctx) as r:
                return json.loads(r.read().decode("utf-8", "replace"))
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404, 412):
                raise PermissionError("not allowed (%d)" % e.code)
            last = e
        except Exception as e:  # noqa: BLE001 - try the other scheme
            last = e
    raise ConnectionError("platform API unreachable: %s" % last)


def console_port(query, cookie, host):
    node = query.get("node", [""])[0]
    if not re.fullmatch(r"\d{1,5}", node):
        raise PermissionError("bad node id")
    nid = int(node)
    if ARGS.flavor == "eve":
        lab = query.get("lab", [""])[0]
        if not re.fullmatch(r"/[^\x00]{1,512}\.unl", lab) or "/../" in lab or lab.startswith("/.."):
            raise PermissionError("bad lab path")
        auth = api_get("/api/auth", cookie, host).get("data") or {}
        tenant = int(auth.get("tenant") or 0)
        q = urllib.parse.quote(lab)
        n = (api_get("/api/labs%s/nodes/%d" % (q, nid), cookie, host).get("data")) or {}
        if int(n.get("status") or 0) < 2:
            raise PermissionError("node is not running")
        m = re.match(r"telnet://[^:/]+:(\d+)", str(n.get("url") or ""))
        port = int(m.group(1)) if m else 32768 + 128 * tenant + nid  # EVE's console port rule
    else:  # PNETLab 4.x: the user's current lab session
        topo = (api_get("/api/labs/session/topology", cookie, host).get("data")) or {}
        n = (topo.get("nodes") or {}).get(str(nid))
        if not n:
            raise PermissionError("node is not in your open lab")
        if int(n.get("status") or 0) < 2:
            raise PermissionError("node is not running")
        port = int(n.get("port") or 0)
    if not 1024 <= port <= 65535:
        raise PermissionError("node has no telnet console")
    return port


# ---------------- websocket ----------------

async def read_frame(reader):
    h = await reader.readexactly(2)
    fin, op = h[0] & 0x80, h[0] & 0x0F
    masked, ln = h[1] & 0x80, h[1] & 0x7F
    if ln == 126:
        ln = struct.unpack("!H", await reader.readexactly(2))[0]
    elif ln == 127:
        ln = struct.unpack("!Q", await reader.readexactly(8))[0]
    if ln > MAX_FRAME or not masked:
        raise ValueError("bad frame")
    mask = await reader.readexactly(4)
    data = bytearray(await reader.readexactly(ln))
    for i in range(ln):
        data[i] ^= mask[i & 3]
    return fin, op, bytes(data)


def frame(op, data):
    n = len(data)
    head = bytes([0x80 | op])
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + struct.pack("!H", n)
    else:
        head += bytes([127]) + struct.pack("!Q", n)
    return head + data


# ---------------- telnet ----------------

class Telnet:
    def __init__(self, writer):
        self.w = writer
        self.cols, self.rows = 120, 32
        self.naws = False
        self.state = 0
        self.cmd = 0
        self.sb = bytearray()

    def send_naws(self):
        if self.naws:
            sz = struct.pack("!HH", self.cols, self.rows).replace(b"\xff", b"\xff\xff")
            self.w.write(bytes([IAC, SB, NAWS]) + sz + bytes([IAC, SE]))

    def resize(self, cols, rows):
        self.cols, self.rows = max(20, min(500, cols)), max(5, min(300, rows))
        self.send_naws()

    def feed(self, data):
        """Strip telnet commands from device output, answer negotiation."""
        out = bytearray()
        for b in data:
            if self.state == 0:
                if b == IAC:
                    self.state = 1
                else:
                    out.append(b)
            elif self.state == 1:
                if b == IAC:
                    out.append(IAC); self.state = 0
                elif b in (DO, DONT, WILL, WONT):
                    self.cmd = b; self.state = 2
                elif b == SB:
                    self.sb = bytearray(); self.state = 3
                else:
                    self.state = 0
            elif self.state == 2:
                self.answer(self.cmd, b); self.state = 0
            elif self.state == 3:
                if b == IAC:
                    self.state = 4
                else:
                    self.sb.append(b)
            elif self.state == 4:
                if b == SE:
                    if self.sb[:2] == bytes([TTYPE, 1]):
                        self.w.write(bytes([IAC, SB, TTYPE, 0]) + b"XTERM-256COLOR" + bytes([IAC, SE]))
                    self.state = 0
                else:
                    self.sb.append(b); self.state = 3
        return bytes(out)

    def answer(self, cmd, opt):
        if cmd == DO:
            if opt == NAWS:
                self.w.write(bytes([IAC, WILL, NAWS])); self.naws = True; self.send_naws()
            elif opt in (TTYPE, SGA):
                self.w.write(bytes([IAC, WILL, opt]))
            else:
                self.w.write(bytes([IAC, WONT, opt]))
        elif cmd == WILL:
            self.w.write(bytes([IAC, DO if opt in (ECHO, SGA) else DONT, opt]))
        elif cmd == DONT and opt == NAWS:
            self.naws = False


# ---------------- connection ----------------

async def handle(reader, writer):
    global ACTIVE
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
    except Exception:  # noqa: BLE001
        writer.close(); return
    lines = head.decode("latin-1").split("\r\n")
    try:
        method, target, _ = lines[0].split(" ", 2)
    except ValueError:
        writer.close(); return
    hdr = {}
    for l in lines[1:]:
        if ":" in l:
            k, v = l.split(":", 1)
            hdr[k.strip().lower()] = v.strip()
    url = urllib.parse.urlsplit(target)

    def http(code, text):
        body = text.encode()
        writer.write(("HTTP/1.1 %s\r\nContent-Type: text/plain\r\nContent-Length: %d\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n" % (code, len(body))).encode() + body)

    if method == "GET" and url.path.endswith("/ws/health"):
        http("200 OK", "ok"); await writer.drain(); writer.close(); return
    if not (url.path.endswith("/ws/console") and hdr.get("upgrade", "").lower() == "websocket" and "sec-websocket-key" in hdr):
        http("404 Not Found", "not found"); await writer.drain(); writer.close(); return

    host = hdr.get("x-forwarded-host", hdr.get("host", "")).split(",")[0].strip()
    origin = hdr.get("origin", "")
    if not origin or urllib.parse.urlsplit(origin).netloc != host:
        http("403 Forbidden", "origin mismatch"); await writer.drain(); writer.close(); return
    if ACTIVE >= ARGS.max_sessions:
        http("503 Service Unavailable", "too many consoles"); await writer.drain(); writer.close(); return

    query = urllib.parse.parse_qs(url.query)
    try:
        port = await asyncio.get_event_loop().run_in_executor(None, console_port, query, hdr.get("cookie", ""), host)
        t_reader, t_writer = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", port), 5)
    except PermissionError as e:
        http("403 Forbidden", str(e)); await writer.drain(); writer.close(); return
    except Exception as e:  # noqa: BLE001
        log("console failed:", e)
        http("502 Bad Gateway", "cannot reach the node console"); await writer.drain(); writer.close(); return

    accept = base64.b64encode(hashlib.sha1(hdr["sec-websocket-key"].encode() + GUID).digest()).decode()
    writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n" % accept).encode())
    await writer.drain()
    ACTIVE += 1
    tel = Telnet(t_writer)
    try:
        cols, rows = int(query.get("cols", ["120"])[0]), int(query.get("rows", ["32"])[0])
        tel.resize(cols, rows)
    except ValueError:
        pass

    async def from_node():
        while True:
            data = await t_reader.read(65536)
            if not data:
                break
            out = tel.feed(data)
            await t_writer.drain()
            if out:
                writer.write(frame(2, out)); await writer.drain()

    async def from_browser():
        buf = b""
        while True:
            fin, op, data = await read_frame(reader)
            if op == 8:
                break
            if op == 9:
                writer.write(frame(10, data)); await writer.drain(); continue
            if op in (0, 1, 2):
                buf += data
                if not fin:
                    continue
                msg, buf = buf, b""
                if op == 1 or msg[:1] == b"{":
                    try:
                        j = json.loads(msg)
                        if j.get("type") == "resize":
                            tel.resize(int(j.get("cols", 0)), int(j.get("rows", 0))); await t_writer.drain()
                            continue
                    except (ValueError, TypeError):
                        pass
                t_writer.write(msg.replace(b"\xff", b"\xff\xff")); await t_writer.drain()

    tasks = [asyncio.ensure_future(from_node()), asyncio.ensure_future(from_browser())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks:
            t.cancel()
        ACTIVE -= 1
        for w in (t_writer, writer):
            try:
                if w is writer:
                    w.write(frame(8, b""))
                w.close()
            except Exception:  # noqa: BLE001
                pass


def main():
    # Python 3.6+ (PNETLab 4.x ships Ubuntu 18.04).
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    loop.run_until_complete(asyncio.start_server(handle, "127.0.0.1", ARGS.port, limit=65536))
    log("studio-bridge (%s) on 127.0.0.1:%d" % (ARGS.flavor, ARGS.port))
    loop.run_forever()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--flavor", choices=["eve", "4"], required=True)
    ap.add_argument("--port", type=int, default=47380)
    ap.add_argument("--max-sessions", type=int, default=64)
    ap.add_argument("--api", default="http://127.0.0.1,https://127.0.0.1", help="local web server base URLs (testing)")
    ARGS = ap.parse_args()
    main()
