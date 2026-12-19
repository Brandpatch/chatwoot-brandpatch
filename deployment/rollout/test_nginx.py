"""Optional integration test. Uses only local high ports and a private Nginx prefix."""

import concurrent.futures
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import unittest
from urllib.request import urlopen

import release


@unittest.skipUnless(shutil.which('nginx'), 'Install nginx to exercise a live reload')
class ReloadTest(unittest.TestCase):
    def test_request_spanning_two_reloads(self):
        entered, finish = threading.Event(), threading.Event()

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == '/slow':
                    entered.set()
                    finish.wait(timeout=10)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(str(self.server.server_port).encode())

            def log_message(self, *args):
                pass

        def start_backend():
            server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            return server.server_port

        blue, green = start_backend(), start_backend()
        with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as temporary:
            port = temporary.server_port

        with tempfile.TemporaryDirectory() as directory:
            Path(directory, 'logs').mkdir()
            site = Path(directory, 'nginx.conf')

            # Exercise the 64K site setting on the Ubuntu runner. Nginx
            # requires at least eight pages on large-page machines.
            zone_kb = max(64, 16 * os.sysconf('SC_PAGE_SIZE') // 1024)

            def configure(upstream):
                staged = Path(directory, 'candidate')
                staged.write_text(f'''pid logs/nginx.pid;
error_log logs/error.log;
events {{}}
http {{
  access_log off;
  client_body_temp_path client_body;
  proxy_temp_path proxy;
  fastcgi_temp_path fastcgi;
  uwsgi_temp_path uwsgi;
  scgi_temp_path scgi;
  upstream backend {{
    zone upstreams {zone_kb}K;
    server 127.0.0.1:{upstream};
    keepalive 32;
  }}
  server {{
    listen 127.0.0.1:{port};
    location / {{
      proxy_pass http://backend;
    }}
  }}
}}''')
                staged.replace(site)

            def request(path='/'):
                with urlopen(f'http://127.0.0.1:{port}{path}', timeout=5) as response:
                    return int(response.read())

            def serving():
                try:
                    return request() == blue
                except OSError:
                    return False

            configure(blue)
            proc = subprocess.Popen(['nginx', '-e', 'stderr', '-p', directory, '-c', str(site), '-g', 'daemon off;'])
            try:
                release.wait_for(serving, 5, 'local nginx')
                with concurrent.futures.ThreadPoolExecutor() as pool:
                    slow = pool.submit(request, '/slow')
                    self.assertTrue(entered.wait(3))
                    for target in [green, blue]:
                        configure(target)
                        proc.send_signal(signal.SIGHUP)
                        seen = []
                        until = time.monotonic() + 3
                        while time.monotonic() < until:
                            seen.append(request())
                            if seen[-1] == target and len(seen) >= 100:
                                break
                        self.assertEqual(seen[-1], target)
                        self.assertGreaterEqual(len(seen), 100)
                        self.assertLessEqual(set(seen), {blue, green})
                    finish.set()
                    self.assertEqual(slow.result(), blue)
            finally:
                finish.set()
                proc.terminate()
                proc.wait(timeout=5)
