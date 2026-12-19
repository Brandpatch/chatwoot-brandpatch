"""Run the exact stdin worker script with synthetic heartbeats, queues and calls."""

import os
from pathlib import Path
import subprocess
import unittest

import release


ROOT = Path(__file__).resolve().parents[2]
FIXTURE = Path(__file__).with_name('worker_fixture.rb').resolve()


class WorkerTest(unittest.TestCase):
    def check(self, scenario, *, mode='window', at=5, success=True):
        result = subprocess.run(
            ['ruby', '-r', str(FIXTURE), '-', mode], input=release.HEARTBEAT, cwd=ROOT,
            env={'PATH': os.environ['PATH'], 'SCENARIO': scenario, 'POSTGRES_HOST': 'unused',
                 'POSTGRES_PASSWORD': 'unused', 'REDIS_URL': 'unused'},
            text=True, capture_output=True, timeout=5,
        )
        self.assertEqual(result.returncode, 0 if success else 1, result.stderr)
        self.assertEqual(result.stdout.strip(), f'elapsed={at}', result.stderr)
        return result.stderr

    def test_idle_passes_first_new_heartbeat(self):
        self.assertIn('busy=0/10 priority_depth=0 max_lag=0.00s calls=clear', self.check('idle'))

    def test_uninterrupted_normal_traffic_eventually_passes(self):
        for scenario in ('busy', 'short-queue', 'established'):
            with self.subTest(scenario=scenario):
                self.check(scenario, at=20)

    def test_wait_for_recent_calls_and_backlog_to_clear(self):
        for scenario in ('handoff', 'backlog'):
            with self.subTest(scenario=scenario):
                self.check(scenario, at=15)

    def test_bounded_refusal_when_saturated_ringing_lagging_or_unhealthy(self):
        for scenario in ('ringing', 'saturated', 'deep', 'lagging', 'stale', 'quiet', 'missing-queue',
                         'lost-heartbeat', 'other-container', 'other-pid'):
            with self.subTest(scenario=scenario):
                self.assertIn('No safe Sidekiq cutover window', self.check(scenario, at=75, success=False))

    def test_database_failure_blocks_cutover_without_leaking_details(self):
        output = self.check('db-error', success=False)
        self.assertIn('Cannot verify call activity', output)
        self.assertNotIn('private database detail', output)

    def test_rollback_and_drain_do_not_depend_on_call_or_queue_inspection(self):
        self.check('db-error', mode='ready')
        self.check('drain', mode='drained', at=15)
