"""Fake upload service for the recovery test: freezes two uploads, drops some connections, and
deduplicates by photo id exactly like the real service (a retry finds the stored copy)."""
import json, sys, threading, time, random
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
lock = threading.Lock()
S = {"stored": {}, "registered": {}, "register_calls": {}, "upload_calls": {}, "frozen": 0, "dropped": 0, "freeze": 2, "drop_rate": 0.08, "offline": False, "throttle_bps": 0, "order": []}
random.seed(7)
class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*"); self.send_header("Access-Control-Allow-Methods", "*"); self.send_header("Access-Control-Allow-Headers", "*")
    def reply(self, obj, code=200):
        body = json.dumps(obj).encode(); self.send_response(code); self.cors(); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_OPTIONS(self): self.send_response(204); self.cors(); self.send_header("Content-Length", "0"); self.end_headers()
    def do_GET(self):
        with lock: self.reply({k: (v if not isinstance(v, dict) else len(v)) for k, v in S.items()} | {"dup_registered": sum(1 for v in S["register_calls"].values() if v > 1), "scopes": sorted(set(S["registered"].values())), "max_upload_calls": max(S["upload_calls"].values() or [0])})
    def do_POST(self):
        u = urlparse(self.path); q = parse_qs(u.query); pid = q.get("id", [""])[0]
        n = int(self.headers.get("Content-Length") or 0)
        if n: self.rfile.read(n)
        if u.path == "/reset":
            with lock:
                for k in ("stored", "registered", "register_calls", "upload_calls"): S[k] = {}
                S.update({"frozen": 0, "dropped": 0, "order": []})
            return self.reply({"ok": True})
        if u.path == "/config":
            with lock: S.update({k: json.loads(v[0]) for k, v in q.items()})
            return self.reply({"ok": True})
        if S["offline"]: self.connection.close(); return
        if u.path == "/prepare":
            with lock: return self.reply({"already_stored": pid in S["stored"]})
        if u.path == "/register":
            with lock:
                if pid not in S["stored"]: return self.reply({"error": "missing"}, 400)
                S["register_calls"][pid] = S["register_calls"].get(pid, 0) + 1
                if pid not in S["registered"]: S["order"].append(pid)
                S["registered"].setdefault(pid, q.get("scope", [""])[0])
                return self.reply({"id": "row-" + pid})
        self.reply({"error": "?"}, 404)
    def do_PUT(self):
        u = urlparse(self.path); pid = parse_qs(u.query).get("id", [""])[0]
        n = int(self.headers.get("Content-Length") or 0)
        if u.path == "/slow":
            got = 0
            while got < n:
                chunk = self.rfile.read(min(262144, n - got)); got += len(chunk); time.sleep(0.25)
            return self.reply({"ok": True})
        with lock:
            S["upload_calls"][pid] = S["upload_calls"].get(pid, 0) + 1
            freeze = S["frozen"] < S["freeze"]
            if freeze: S["frozen"] += 1
            drop = (not freeze) and random.random() < S["drop_rate"]
            if drop: S["dropped"] += 1
        if S["offline"] or drop: self.connection.close(); return
        if freeze:
            time.sleep(600); return
        got = 0
        while got < n:
            bps = S["throttle_bps"]
            chunk = self.rfile.read(min(16384 if bps else 1048576, n - got))
            if not chunk: return
            got += len(chunk)
            if bps: time.sleep(len(chunk) / bps)
        with lock: S["stored"][pid] = n
        self.reply({"Key": pid})
ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
