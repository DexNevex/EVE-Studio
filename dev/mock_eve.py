"""Mock EVE-NG server for trying Studio locally (development only).

    python3 dev/mock_eve.py          # then open http://localhost:8767/studio/
    PORT=9000 python3 dev/mock_eve.py

With the console bridge running beside it, text consoles work too:
    python3 deploy/bridge/studio-bridge.py --flavor eve --api http://127.0.0.1:8767
Running nodes answer telnet on 32768 + node id with a fake IOS CLI.

Answers the EVE-NG REST calls Studio makes (/api/auth, /api/folders/...,
/api/labs/<path>/nodes/...) from a small synthetic lab kept in memory, and
serves the app with FLAVOR = 'eve'. Any username and password sign in.
"""
import json
import os
import re
import socket
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = {"user": None, "lab": None}

FOLDERS = {"/": ["Labs"], "/Labs": []}


def eth(n, net=None):
    return [{"name": "e0/%d" % i, "network_id": (net or {}).get(i, 0)} for i in range(n)]


def lab_template():
    return {
        "info": {"id": "a1", "name": "OSPF Basics", "version": "1", "author": "studio", "description": "Two routers and a switch.", "body": ""},
        "nodes": {
            1: {"id": 1, "name": "R1", "template": "iol", "type": "iol", "image": "i86bi-l3.bin", "icon": "Router.png", "console": "telnet",
                "status": 0, "left": 200, "top": 160, "ram": 1024, "cpu": 1, "ethernet": 4, "ifs": eth(4, {0: 1, 1: 3})},
            2: {"id": 2, "name": "R2", "template": "iol", "type": "iol", "image": "i86bi-l3.bin", "icon": "Router.png", "console": "telnet",
                "status": 2, "left": 480, "top": 160, "ram": 1024, "cpu": 1, "ethernet": 4, "ifs": eth(4, {0: 1, 1: 2})},
            3: {"id": 3, "name": "FW1", "template": "fortinet", "type": "qemu", "image": "fortinet-7.2", "icon": "Firewall.png", "console": "vnc",
                "status": 2, "left": 340, "top": 360, "ram": 2048, "cpu": 2, "ethernet": 4, "ifs": eth(4, {0: 2})},
        },
        "networks": {
            1: {"id": 1, "name": "Net-R1R2", "type": "bridge", "left": 340, "top": 160, "visibility": 0, "icon": "lan.png"},
            2: {"id": 2, "name": "LAN", "type": "bridge", "left": 480, "top": 360, "visibility": 1, "icon": "lan.png"},
            3: {"id": 3, "name": "Internet", "type": "pnet1", "left": 100, "top": 360, "visibility": 1, "icon": "cloud.png"},
        },
        "texts": {},
    }


LABS = {"/OSPF Basics.unl": lab_template(), "/Labs/Empty.unl": {"info": {"name": "Empty", "version": "1", "description": ""}, "nodes": {}, "networks": {}, "texts": {}}}

TEMPLATES = {"iol": "Cisco IOL", "fortinet": "Fortinet FortiGate", "vpcs": "Virtual PC (VPCS)", "linux": "Linux"}


def ok(data=None, message="", code=200):
    return {"code": code, "status": "success", "message": message, "data": data}


def node_out(n):
    out = {k: v for k, v in n.items() if k != "ifs"}
    out["url"] = "/html5/#/client/%d?token=mock" % n["id"] if STATE.get("html5") else "telnet://127.0.0.1:%d" % (32768 + n["id"])
    return out


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("%s\n" % (fmt % args))

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_body(self, body, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return {}

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PUT(self):
        self.route("PUT")

    def do_DELETE(self):
        self.route("DELETE")

    def route(self, method):
        p = unquote(urlparse(self.path).path)
        if p.startswith("/studio/ws/"):
            return self.tunnel()
        if method == "GET" and p in ("/", ""):
            self.send_response(302)
            self.send_header("Location", "/studio/")
            self.end_headers()
            return
        if method == "GET" and p.startswith("/studio/"):
            return self.static(p[len("/studio/"):] or "index.html")
        if method == "GET" and p.startswith("/html5/"):
            return self.send_body(
                b'<body style="margin:0;background:#000;color:#9f9;font:14px monospace;padding:12px">EVE Guacamole console (mock)<br>R1#<pre id=out></pre>'
                b'<script>window.__keys=[];var out=document.getElementById("out");'
                b'var client={sendKeyEvent:function(p,k){window.__keys.push([p,k]);if(p){out.textContent+=k===0xFF0D?"\\n":(k<0x10000?String.fromCharCode(k):"")}}};'
                b'window.angular={element:function(){return{injector:function(){return{get:function(){return{getManagedClients:function(){return{a:{client:client}}}}}}}}}};'
                b'</script></body>', "text/html")
        if p.startswith("/images/icons/"):
            return self.send_body(b'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="6" fill="#4a7"/></svg>', "image/svg+xml")
        if p == "/api/auth/login" and method == "POST":
            b = self.body()
            STATE["user"] = b.get("username") or "admin"
            STATE["html5"] = str(b.get("html5")) == "1"
            return self.send_json(ok(message="User logged in (90013)."))
        if not STATE["user"]:
            return self.send_json({"code": 412, "status": "unauthorized", "message": "User is not authenticated or session timed out (90001)."}, 412)
        self.api(method, p)

    def tunnel(self):
        """Pass /studio/ws/ through to the console bridge, like Apache does."""
        try:
            up = socket.create_connection(("127.0.0.1", 47380), timeout=3)
        except OSError:
            return self.send_error(503)
        head = "%s %s HTTP/1.1\r\n" % (self.command, self.path)
        for k, v in self.headers.items():
            head += "%s: %s\r\n" % (k, v)
        head += "X-Forwarded-Host: %s\r\n\r\n" % self.headers.get("Host", "")
        up.sendall(head.encode("latin-1"))
        up.settimeout(None)
        down = self.connection

        def pipe(a, b):
            try:
                while True:
                    d = a.recv(65536)
                    if not d:
                        break
                    b.sendall(d)
            except OSError:
                pass
            for x in (a, b):
                try:
                    x.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
        t = threading.Thread(target=pipe, args=(up, down), daemon=True)
        t.start()
        pipe(down, up)
        t.join()
        self.close_connection = True

    def static(self, rel):
        full = os.path.normpath(os.path.join(ROOT, rel))
        if not full.startswith(ROOT + os.sep) or not os.path.isfile(full):
            return self.send_error(404)
        data = open(full, "rb").read()
        if rel == "js/flavor.js":
            data = re.sub(rb"FLAVOR = '[^']*'", b"FLAVOR = 'eve'", data)
        ext = os.path.splitext(full)[1]
        self.send_body(data, {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}.get(ext, "application/octet-stream"))

    def api(self, method, p):
        if p == "/api/auth":
            return self.send_json(ok({"username": STATE["user"], "role": "admin", "tenant": "0", "lab": STATE["lab"], "html5": "1" if STATE.get("html5") else "0", "folder": "/"}))
        if p == "/api/auth/logout":
            STATE["user"] = None
            return self.send_json(ok(message="User logged out (90019)."))
        if p == "/api/status":
            return self.send_json(ok({"version": "6.2.0-4-Community", "cpu": 12, "mem": 48, "disk": 63}))
        if p == "/api/list/templates/":
            return self.send_json(ok(TEMPLATES))
        if p.startswith("/api/list/templates/"):
            key = p.rsplit("/", 1)[1]
            return self.send_json(ok({"description": TEMPLATES.get(key, key), "options": {
                "template": {"value": key}, "type": {"value": "iol" if key == "iol" else "qemu"},
                "name": {"value": key.upper()[:2]}, "image": {"value": key + "-1", "options": {key + "-1": key + "-1"}},
                "icon": {"value": "Router.png"}, "ram": {"value": 1024}, "cpu": {"value": 1}, "ethernet": {"value": 4}, "console": {"value": "telnet"}}}))
        if p == "/api/list/networks":
            return self.send_json(ok({"bridge": "bridge", "pnet0": "Management(Cloud0)", "pnet1": "Cloud1"}))
        if p.startswith("/api/folders"):
            return self.folders(method, p[len("/api/folders"):].rstrip("/") or "/")
        if p == "/api/labs" and method == "POST":
            b = self.body()
            if b.get("source"):
                src = LABS.get(b["source"])
                if not src:
                    return self.send_json({"code": 404, "status": "fail", "message": "Lab not found"}, 404)
                LABS[b["source"].rsplit("/", 1)[0] + "/" + b["name"] + ".unl"] = json.loads(json.dumps(src))
            else:
                folder = b.get("path", "/").rstrip("/")
                LABS[folder + "/" + b["name"] + ".unl"] = {"info": {"name": b["name"], "version": "1", "description": ""}, "nodes": {}, "networks": {}, "texts": {}}
            return self.send_json(ok(message="Lab has been created (60019)."))
        m = re.match(r"^/api/labs(/.+?\.unl)(/.*)?$", p)
        if not m:
            return self.send_json({"code": 404, "status": "fail", "message": "Not found"}, 404)
        path, rest = m.group(1), m.group(2) or ""
        lab = LABS.get(path)
        if lab is None:
            return self.send_json({"code": 404, "status": "fail", "message": "Lab does not exist (60000)."}, 404)
        self.lab(method, path, lab, rest)

    def folders(self, method, path):
        if method == "GET":
            if path not in FOLDERS:
                return self.send_json({"code": 404, "status": "fail", "message": "Folder does not exist (60008)."}, 404)
            base = "" if path == "/" else path
            folders = ([{"name": "..", "path": path.rsplit("/", 1)[0] or "/"}] if path != "/" else []) + [{"name": f, "path": base + "/" + f} for f in FOLDERS[path]]
            labs = [{"file": k.rsplit("/", 1)[1], "path": k, "mtime": "01 Dec 2026 10:00", "umtime": 1796100000} for k in LABS if (k.rsplit("/", 1)[0] or "/") == path]
            return self.send_json(ok({"folders": folders, "labs": labs}))
        if method == "POST":
            b = self.body()
            parent = b.get("path", "/").rstrip("/") or "/"
            FOLDERS.setdefault(parent, []).append(b["name"])
            FOLDERS[("" if parent == "/" else parent) + "/" + b["name"]] = []
            return self.send_json(ok(message="Folder has been created (60014)."))
        if method == "DELETE":
            parent, name = path.rsplit("/", 1)
            FOLDERS.get(parent or "/", []).remove(name)
            FOLDERS.pop(path, None)
            return self.send_json(ok(message="Folder has been deleted (60020)."))
        return self.send_json(ok())

    def lab(self, method, path, lab, rest):
        nodes, nets, texts = lab["nodes"], lab["networks"], lab["texts"]
        b = self.body() if method in ("POST", "PUT") else {}
        if rest == "":
            if method == "GET":
                STATE["lab"] = path
                return self.send_json(ok(dict(lab["info"], filename=path.rsplit("/", 1)[1])))
            if method == "DELETE":
                del LABS[path]
                return self.send_json(ok(message="Lab has been deleted (60022)."))
            if method == "PUT":
                if b.get("name"):
                    LABS[path.rsplit("/", 1)[0] + "/" + b["name"] + ".unl"] = LABS.pop(path)
                    lab["info"]["name"] = b["name"]
                return self.send_json(ok(message="Lab has been saved (60023)."))
        if rest == "/move" and method == "PUT":
            LABS[b["path"].rstrip("/") + "/" + path.rsplit("/", 1)[1]] = LABS.pop(path)
            return self.send_json(ok(message="Lab has been moved (60035)."))
        if rest == "/nodes":
            if method == "GET":
                return self.send_json(ok({str(k): node_out(n) for k, n in nodes.items()}))
            if method == "POST":
                ids = []
                for i in range(int(b.get("count", 1) or 1)):
                    nid = max(nodes or {0: 0}) + 1
                    nodes[nid] = {"id": nid, "name": b.get("name", "N") + (str(i + 1) if int(b.get("count", 1) or 1) > 1 else ""),
                                  "template": b.get("template"), "type": b.get("type"), "image": b.get("image"), "icon": b.get("icon", "Router.png"),
                                  "console": b.get("console", "telnet"), "status": 0, "left": int(b.get("left", 0)) + 60 * i, "top": int(b.get("top", 0)),
                                  "ram": b.get("ram"), "cpu": b.get("cpu"), "ethernet": int(b.get("ethernet", 4)), "ifs": eth(int(b.get("ethernet", 4)))}
                    ids.append(nid)
                return self.send_json(ok({"id": ids[0] if len(ids) == 1 else ids}, "Lab has been saved (60023)."), 201)
        if rest in ("/nodes/start", "/nodes/stop", "/nodes/wipe"):
            for n in nodes.values():
                if rest.endswith("start"):
                    n["status"] = 2
                elif rest.endswith("stop"):
                    n["status"] = 0
            return self.send_json(ok(message="Nodes done (80057)."))
        m = re.match(r"^/nodes/(\d+)(/.*)?$", rest)
        if m:
            nid, sub = int(m.group(1)), m.group(2) or ""
            n = nodes.get(nid)
            if not n:
                return self.send_json({"code": 404, "status": "fail", "message": "Node does not exist (20024)."}, 404)
            if sub == "" and method == "GET":
                return self.send_json(ok(node_out(n)))
            if sub == "" and method == "PUT":
                for k in ("name", "left", "top", "ram", "cpu", "ethernet", "image", "icon"):
                    if k in b:
                        n[k] = b[k]
                return self.send_json(ok(message="Lab has been saved (60023)."), 201)
            if sub == "" and method == "DELETE":
                del nodes[nid]
                return self.send_json(ok(message="Lab has been saved (60023)."))
            if sub == "/start":
                n["status"] = 2
            elif sub == "/stop":
                n["status"] = 0
            elif sub == "/interfaces" and method == "GET":
                return self.send_json(ok({"id": nid, "sort": "iol", "ethernet": n["ifs"], "serial": []}))
            elif sub == "/interfaces" and method == "PUT":
                for k, v in b.items():
                    i = int(k)
                    if i < len(n["ifs"]):
                        n["ifs"][i]["network_id"] = int(v) if str(v).isdigit() else 0
                # EVE drops hidden networks that lost their last member.
                used = {i["network_id"] for x in nodes.values() for i in x["ifs"]}
                for k in [k for k, v in nets.items() if v["visibility"] == 0 and k not in used]:
                    del nets[k]
                return self.send_json(ok(message="Lab has been saved (60023)."), 201)
            return self.send_json(ok(message="Done"))
        if rest == "/networks":
            if method == "GET":
                return self.send_json(ok({str(k): dict(v, count=0) for k, v in nets.items()}))
            if method == "POST":
                nid = max(nets or {0: 0}) + 1
                nets[nid] = {"id": nid, "name": b.get("name", "Net"), "type": b.get("type", "bridge"), "left": int(b.get("left", 0)),
                             "top": int(b.get("top", 0)), "visibility": int(b.get("visibility", 1)), "icon": "lan.png"}
                return self.send_json(ok({"id": nid}, "Network has been added to the lab (20033)."), 201)
        m = re.match(r"^/networks/(\d+)$", rest)
        if m:
            nid = int(m.group(1))
            if method == "DELETE":
                nets.pop(nid, None)
                for n in nodes.values():
                    for i in n["ifs"]:
                        if i["network_id"] == nid:
                            i["network_id"] = 0
                return self.send_json(ok(message="Network has been deleted (60023)."))
            if method == "PUT" and nid in nets:
                for k in ("name", "left", "top"):
                    if k in b:
                        nets[nid][k] = b[k]
                return self.send_json(ok(message="Lab has been saved (60023)."), 201)
        if rest == "/textobjects":
            if method == "GET":
                return self.send_json(ok({str(k): v for k, v in texts.items()}))
            if method == "POST":
                tid = max(texts or {0: 0}) + 1
                texts[tid] = dict(b, id=tid)
                return self.send_json(ok({"id": tid}), 201)
        m = re.match(r"^/textobjects/(\d+)$", rest)
        if m:
            tid = int(m.group(1))
            if method == "DELETE":
                texts.pop(tid, None)
            elif method == "PUT" and tid in texts:
                texts[tid].update(b)
            return self.send_json(ok(message="Lab has been saved (60023)."))
        return self.send_json({"code": 404, "status": "fail", "message": "Not found (%s %s)" % (method, rest)}, 404)


SHOW = {
    "show ip int br": """Interface              IP-Address      OK? Method Status                Protocol
Ethernet0/0            10.0.12.1       YES NVRAM  up                    up
Ethernet0/1            10.0.13.1       YES NVRAM  up                    up
Ethernet0/2            unassigned      YES NVRAM  administratively down down
Ethernet0/3            unassigned      YES NVRAM  down                  down
Loopback0              1.1.1.1         YES NVRAM  up                    up""",
    "show ip route": """Codes: L - local, C - connected, S - static, O - OSPF
Gateway of last resort is not set
      10.0.0.0/8 is variably subnetted, 4 subnets, 2 masks
C        10.0.12.0/24 is directly connected, Ethernet0/0
L        10.0.12.1/32 is directly connected, Ethernet0/0
O        10.0.23.0/24 [110/20] via 10.0.12.2, 00:04:11, Ethernet0/0
O IA     192.168.50.0/24 [110/30] via 10.0.12.2, 00:04:11, Ethernet0/0""",
    "show log": """*Dec  6 10:01:12.331: %LINK-3-UPDOWN: Interface Ethernet0/3, changed state to down
*Dec  6 10:01:13.331: %LINEPROTO-5-UPDOWN: Line protocol on Interface Ethernet0/3, changed state to down
*Dec  6 10:02:40.118: %OSPF-5-ADJCHG: Process 1, Nbr 2.2.2.2 on Ethernet0/0 from LOADING to FULL, Loading Done
*Dec  6 10:03:02.020: %SYS-4-CONFIG_RESOLVE_FAILURE: System config parse from (tftp://255.255.255.255/network-confg) failed""",
    "show mac address-table": """Vlan    Mac Address       Type        Ports
   1    aabb.cc00.0110    DYNAMIC     Et0/0
   1    00:50:79:66:68:01 DYNAMIC     Et0/1""",
}


def fake_cli(conn, name):
    IAC, WILL, DO = 255, 251, 253
    conn.sendall(bytes([IAC, WILL, 1, IAC, WILL, 3, IAC, DO, 31]))
    conn.sendall(("\r\n%s#" % name).encode())
    line = b""
    try:
        while True:
            d = conn.recv(1024)
            if not d:
                return
            # drop telnet negotiation (IAC SB ... IAC SE, IAC <cmd> <opt>)
            d = re.sub(rb"\xff\xfa.*?\xff\xf0|\xff[\xfb-\xfe].|\xff.", b"", d, flags=re.S)
            i = 0
            while i < len(d):
                b = d[i]
                if b in (13, 10):
                    if b == 10 and not line:
                        i += 1
                        continue
                    cmd = line.decode(errors="replace").strip()
                    out = SHOW.get(cmd)
                    if out is None and cmd:
                        out = "% Invalid input detected at '^' marker."
                    if cmd == "conf t":
                        name += "(config)"
                        out = "Enter configuration commands, one per line.  End with CNTL/Z."
                    if cmd == "end":
                        name = name.replace("(config)", "")
                        out = None
                    conn.sendall(b"\r\n" + ((out.replace("\n", "\r\n") + "\r\n").encode() if out else b"") + ("%s#" % name).encode())
                    line = b""
                elif b in (8, 127):
                    if line:
                        line = line[:-1]
                        conn.sendall(b"\b \b")
                elif 32 <= b < 127:
                    line += bytes([b])
                    conn.sendall(bytes([b]))
                i += 1
    except OSError:
        pass


def telnet_servers():
    for lab in LABS.values():
        for n in lab["nodes"].values():
            port = 32768 + n["id"]

            def serve(port=port, name=n["name"]):
                s = socket.socket()
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    s.bind(("127.0.0.1", port))
                except OSError:
                    return
                s.listen()
                while True:
                    c, _ = s.accept()
                    threading.Thread(target=fake_cli, args=(c, name), daemon=True).start()
            threading.Thread(target=serve, daemon=True).start()
        break


if __name__ == "__main__":
    telnet_servers()
    port = int(os.environ.get("PORT", "8767"))
    print("Mock EVE-NG: http://localhost:%d/studio/" % port)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
