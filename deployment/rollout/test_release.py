"""Exercise the deploy state machine against a simulated Docker host. No network or daemon."""

from contextlib import ExitStack, redirect_stdout
from io import StringIO
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import release


SITE = '''upstream backend {
  zone upstreams 64K;
  server 127.0.0.1:3000;
  keepalive 32;
}
server {
    proxy_pass http://backend;
}
'''
SHA = 'b' * 40
IDS = {name: f'{i:064x}' for i, name in enumerate(['rails', 'sidekiq', 'rails_green', 'sidekiq_green'], 1)}


class RolloutTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        directory = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.site = directory / 'available'
        self.site.write_text(SITE)
        link = directory / 'enabled'
        link.symlink_to(self.site)
        stack.enter_context(patch.object(release, 'SITE', link))
        stack.enter_context(patch.object(release, 'run', self.run_command))
        stack.enter_context(patch.dict(os.environ))
        stack.enter_context(redirect_stdout(StringIO()))
        self.elapsed = 0
        stack.enter_context(patch.object(release.time, 'sleep', self.sleep))
        stack.enter_context(patch.object(release.time, 'monotonic', lambda: self.elapsed))
        self.live = 3000
        self.revisions = {3000: 'legacy'}
        self.running = {'rails', 'sidekiq'}
        self.fault = None
        self.hits = 0
        self.events = []

    def sleep(self, seconds):
        self.elapsed += seconds

    def run_command(self, *args, stdin=None, **kwargs):
        if args[0] == 'curl':
            direct = args[-1].startswith('http:')
            port = int(args[-1].split(':')[-1].split('/')[0]) if direct else self.live
            self.assertIn(release.SLOTS[port][0], self.running, 'traffic sent to a stopped web')
            value = self.revisions[port]
            if not direct and port == 3001:
                self.hits += 1
            header = '' if value == 'legacy' else f'X-Chatwoot-Release: {value}\n'
            body = '{"queue_services":"ok", "data_services":"ok"}'
            if port == 3001:
                if self.fault == 'redis' or (self.fault in ('late', 'rollback') and self.hits > 2):
                    body = body.replace('ok', 'failing', 1)
                elif self.fault == 'postgres':
                    body = body.replace('data_services":"ok', 'data_services":"failing')
                elif self.fault == 'wrong-release':
                    header = ''
                elif self.fault == 'boot':
                    raise subprocess.CalledProcessError(7, args)
            return f'HTTP/1.1 200 OK\n{header}\n{body}'
        if args[0] == 'sudo':
            command = args[2]
            if command == 'mktemp':
                return str(self.site.with_suffix('.tmp'))
            if command == 'tee':
                Path(args[3]).write_text(stdin)
            if command == 'mv':
                Path(args[-2]).replace(args[-1])
            if command == 'systemctl':
                target = release.upstream(self.site.read_text())
                self.events.append(('switch', target))
                if target == 3000 and self.fault == 'rollback':
                    raise RuntimeError('proxy rollback failed')
                if target == 3001:
                    if self.fault == 'reload':
                        raise RuntimeError('reload failed')
                    if self.fault == 'stale':
                        return ''
                self.assertIn(release.SLOTS[target][0], self.running)
                self.live = target
            return ''
        self.assertEqual(args[0], 'docker')
        action = args[1]
        if action == 'run':
            return 'wrong' if self.fault == 'image' else SHA
        if action == 'compose':
            command = args[8]
            service = args[-1]
            if command == 'ps':
                return IDS[service] if '-a' in args or service in self.running else ''
            self.assertIn('--no-deps', args)
            if command == 'run':
                self.assertEqual(service, 'db:migrate')
                self.assertTrue(set(release.SLOTS[self.live]) <= self.running)
                self.events.append(('migrate', self.live))
                if self.fault == 'migration':
                    raise RuntimeError('migration failed')
            elif command == 'up':
                self.assertNotIn(service, self.running)
                if service.startswith('rails'):
                    self.running.add(service)
                    port = 3001 if service == 'rails_green' else 3000
                    if self.fault == 'partial':
                        raise RuntimeError('Compose interrupted after startup')
                    self.revisions[port] = SHA + '/' + os.environ['CHATWOOT_RELEASE']
                else:
                    self.assertIn('--no-start', args)
            else:
                self.fail(str(args))
            return ''
        service = next(name for name, identifier in IDS.items() if identifier in args)
        self.events.append((action, service))
        if action == 'exec':
            self.assertIn(service, self.running)
            if (self.fault == 'drain' and args[-1] == 'drained') or (self.fault == 'worker' and service == 'sidekiq_green'):
                raise RuntimeError('worker check failed')
        elif action == 'stop':
            self.assertNotEqual(service, release.SLOTS[self.live][0], 'stopped the active web')
            self.running.discard(service)
        elif action in ('start', 'restart'):
            self.running.add(service)
            self.assertFalse({'sidekiq', 'sidekiq_green'} <= self.running, 'two active workers')
        else:
            self.assertIn(action, ['kill', 'update'])
        return ''

    def deploy(self, version='123-1'):
        release.deploy('example.test', 'docker-compose.yaml', 'registry@digest', SHA, version)

    def test_consecutive_deploys_even_with_same_commit(self):
        self.deploy()
        self.assertEqual(self.live, 3001)
        self.assertGreaterEqual(self.elapsed, 90)
        self.assertEqual(self.running, {'rails_green', 'sidekiq_green'})
        self.assertLess(self.events.index(('switch', 3001)), self.events.index(('stop', 'rails')))
        self.deploy('123-2')
        self.assertEqual(self.running, {'rails', 'sidekiq'})
        self.assertEqual(self.live, 3000)
        self.assertEqual(self.site.read_text(), SITE)

    def test_faults_leave_the_previous_release_serving(self):
        for fault in ('image', 'migration', 'partial', 'boot', 'redis', 'postgres', 'wrong-release',
                      'drain', 'worker', 'reload', 'stale', 'late'):
            with self.subTest(fault=fault):
                self.fault = fault
                self.events.clear()
                self.hits = 0
                with self.assertRaises(RuntimeError):
                    self.deploy()
                self.assertEqual(self.site.read_text(), SITE)
                self.assertEqual(self.running, {'rails', 'sidekiq'})
                self.assertEqual(self.live, 3000)
                if fault in ('image', 'migration', 'partial', 'boot', 'redis', 'postgres', 'wrong-release'):
                    self.assertNotIn(('kill', 'sidekiq'), self.events)
                if fault in ('reload', 'stale', 'late'):
                    self.assertIn(('switch', 3000), self.events)

    def test_failed_proxy_rollback_still_recovers_worker_and_keeps_both_web_slots(self):
        self.fault = 'rollback'
        with self.assertRaisesRegex(RuntimeError, 'proxy rollback failed'):
            self.deploy()
        self.assertEqual(self.running, {'rails', 'rails_green', 'sidekiq'})
        self.assertEqual(self.live, 3001)
        self.assertIn(('restart', 'sidekiq'), self.events)

    def test_refuses_configuration_drift(self):
        self.site.write_text(SITE.replace('keepalive 32;', 'server 127.0.0.1:3001;'))
        with self.assertRaises(RuntimeError):
            self.deploy()
        self.assertEqual(self.events, [])
