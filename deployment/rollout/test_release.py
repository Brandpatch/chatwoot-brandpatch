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
        self.log = stack.enter_context(redirect_stdout(StringIO()))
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
            self.events.append((args[-1], service))
            if args[-1] == 'window':
                self.assertEqual(kwargs['timeout'], 90)
                self.assertEqual(service, release.SLOTS[self.live][1])
                self.assertNotIn(('kill', service), self.events)
                self.sleep(20)
                if self.fault == 'window':
                    raise subprocess.TimeoutExpired(args, 90)
                if self.fault == 'lost-web':
                    self.revisions[3001] = 'wrong'
            if args[-1] == 'drained':
                self.sleep(5)
            if args[-1] == 'ready':
                self.sleep(4)
            if (self.fault == 'drain' and args[-1] == 'drained') or (self.fault == 'worker' and service == 'sidekiq_green'):
                raise RuntimeError('worker check failed')
        elif action == 'stop':
            self.assertNotEqual(service, release.SLOTS[self.live][0], 'stopped the active web')
            self.running.discard(service)
            self.sleep(2)
        elif action in ('start', 'restart'):
            self.running.add(service)
            self.assertFalse({'sidekiq', 'sidekiq_green'} <= self.running, 'two active workers')
        else:
            self.assertIn(action, ['kill', 'update'])
        return ''

    def deploy(self, version='123-1'):
        release.deploy('example.test', 'docker-compose.yaml', 'registry@digest', SHA, version)

    def test_first_unhealthy_incumbent_probe_retries_once_per_endpoint(self):
        probes = []
        real_probe = release.probe

        def transient(host, port=None):
            probes.append((port, self.elapsed))
            if len(probes) in (1, 3):
                return None
            return real_probe(host, port)

        with patch.object(release, 'probe', transient):
            self.deploy()
        self.assertEqual(probes[:4], [(3000, 0), (3000, 2), (None, 2), (None, 4)])
        self.assertEqual(self.running, {'rails_green', 'sidekiq_green'})

    def test_unhealthy_or_mismatched_incumbent_aborts_before_migration(self):
        for readings in ([None, None], ['legacy', None, None], ['legacy', SHA], ['legacy', None, SHA]):
            with self.subTest(readings=readings), patch.object(release, 'probe', side_effect=readings) as probe:
                with self.assertRaisesRegex(RuntimeError, 'healthy incumbent'):
                    self.deploy()
                self.assertEqual(probe.call_count, len(readings))
                self.assertEqual(self.events, [])
                self.assertEqual(self.site.read_text(), SITE)
                self.assertEqual(self.running, {'rails', 'sidekiq'})

    def test_one_unhealthy_live_probe_still_rolls_back(self):
        real_probe = release.probe

        def transient(host, port=None):
            result = real_probe(host, port)
            return None if port is None and self.live == 3001 and self.hits == 3 else result

        with patch.object(release, 'probe', transient), self.assertRaisesRegex(RuntimeError, 'during drain'):
            self.deploy()
        self.assertEqual(self.live, 3000)
        self.assertEqual(self.running, {'rails', 'sidekiq'})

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

    def test_bounded_window_before_signal_and_timings(self):
        self.deploy()
        self.assertLess(self.events.index(('window', 'sidekiq')), self.events.index(('kill', 'sidekiq')))
        log = self.log.getvalue()
        self.assertIn('window found after 20.0s', log)
        self.assertIn('drained at TSTP+5.0s', log)
        self.assertIn('stopped at TSTP+7.0s', log)
        self.assertIn('heartbeat verified at TSTP+11.0s', log)

    def test_timeout_or_health_drift_during_window_does_not_interrupt_worker(self):
        for fault, exception in [('window', subprocess.TimeoutExpired), ('lost-web', RuntimeError)]:
            with self.subTest(fault=fault):
                self.fault = fault
                self.events.clear()
                with self.assertRaises(exception):
                    self.deploy()
                self.assertIn(('window', 'sidekiq'), self.events)
                self.assertNotIn(('kill', 'sidekiq'), self.events)
                self.assertNotIn(('restart', 'sidekiq'), self.events)
                self.assertEqual(self.running, {'rails', 'sidekiq'})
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
