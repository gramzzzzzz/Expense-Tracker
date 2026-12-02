"""Test-only stand-in for Authelia: forwards to the app, but while a flag file exists every request
except its own login page gets a 302 to /__login?rd=<path>, like an expired Authelia session.
Usage: python fake_authelia.py <listen port> <app port> <flag file>"""
import sys, os, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, quote

PORT, APP, FLAG = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
opener = urllib.request.build_opener(NoRedirect)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, body=b"", headers=()):
        self.send_response(code)
        for k, v in headers: self.send_header(k, v)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def handle_any(self):
        u = urlparse(self.path)
        if u.path == "/__login":
            if "go" in parse_qs(u.query):
                if os.path.exists(FLAG): os.remove(FLAG)
                return self._send(302, headers=[("Location", parse_qs(u.query).get("rd", ["/"])[0])])
            rd = parse_qs(u.query).get("rd", ["/"])[0]
            return self._send(200, f'<html><body><h1>Fake Authelia sign-in</h1><a id="go" href="/__login?go=1&rd={quote(rd)}">Sign in</a></body></html>'.encode(), [("Content-Type", "text/html")])
        if os.path.exists(FLAG):
            with open(FLAG + ".log", "a") as f: f.write(self.command + " " + self.path + "\n")
            # like Authelia, the sign-in page lives on another origin (here localhost instead of 127.0.0.1)
            return self._send(302, headers=[("Location", f"http://localhost:{PORT}/__login?rd=" + quote(f"http://127.0.0.1:{PORT}{self.path}", safe=""))])
        n = int(self.headers.get("Content-Length") or 0)
        data = self.rfile.read(n) if n else None
        req = urllib.request.Request(f"http://127.0.0.1:{APP}{self.path}", data=data, method=self.command,
                                     headers={k: v for k, v in self.headers.items() if k.lower() not in ("host", "content-length")})
        try: r = opener.open(req)
        except urllib.error.HTTPError as e: r = e
        body = r.read()
        self._send(r.status if hasattr(r, "status") else r.code, body, [(k, v) for k, v in r.headers.items() if k.lower() not in ("content-length", "transfer-encoding", "connection")])
    do_GET = do_POST = do_PUT = do_DELETE = handle_any

ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
