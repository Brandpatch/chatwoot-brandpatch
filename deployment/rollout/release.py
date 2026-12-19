#!/usr/bin/env python3
"""Roll one existing Chatwoot Compose project on Ubuntu. Run from a fresh release directory."""

import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

SITE = Path('/etc/nginx/sites-enabled/chatwoot')
IMAGE = 'ghcr.io/brandpatch/chatwoot-brandpatch'
HEARTBEAT = Path(__file__).with_name('worker.rb').read_text()
TARGETS = {
    'Development': ('chat-dev.mybrandpatch.com', 'docker-compose.yaml'),
    'Production': ('chat.mybrandpatch.com', 'docker-compose.production.yaml'),
}
SLOTS = {3000: ('rails', 'sidekiq'), 3001: ('rails_green', 'sidekiq_green')}


def run(*args, stdin=None, timeout=60, env=None):
    # Keep command diagnostics on the host. Never echo .env, login input or application logs to Actions.
    with open('operations.log', 'a') as log:
        result = subprocess.run(args, input=stdin, text=True, stdout=subprocess.PIPE, stderr=log,
                                check=True, timeout=timeout, env=env)
    return result.stdout.strip()


def wait_for(check, seconds, description):
    deadline = time.monotonic() + seconds
    while not check():
        if time.monotonic() >= deadline:
            raise RuntimeError(f'Timed out waiting for {description}')
        time.sleep(2)


def upstream(site):
    blocks = re.findall(r'(?m)^\s*upstream\s+backend\s*\{([^{}]*)\}', site)
    if len(blocks) != 1 or not re.search(r'(?m)^\s*proxy_pass\s+http://backend\s*;', site):
        raise RuntimeError('Unexpected Chatwoot vhost')
    block = blocks[0]
    lines = [line.strip() for line in block.splitlines() if line.strip()]
    if len(lines) != 3 or lines[0] != 'zone upstreams 64K;' or lines[2] != 'keepalive 32;':
        raise RuntimeError('Unexpected backend directives')
    match = re.fullmatch(r'server 127\.0\.0\.1:(300[01]);', lines[1])
    if not match or site.count(lines[1]) != 1:
        raise RuntimeError('Expected one loopback Chatwoot backend')
    return int(match[1])


def switch(site, before, after):
    # Resolve the sites-enabled symlink first. Stage the new bytes on the same filesystem.
    staged = run('sudo', '-n', 'mktemp', f'{site}.release.XXXXXXXX')
    try:
        run('sudo', '-n', 'cp', '--preserve=all', str(site), staged)
        run('sudo', '-n', 'tee', staged, stdin=after)
        if site.read_text() != before:
            raise RuntimeError('Nginx changed during release. Refusing to overwrite it.')
        run('sudo', '-n', 'mv', '-T', staged, str(site))
    finally:
        run('sudo', '-n', 'rm', '-f', staged)

    run('sudo', '-n', 'nginx', '-t')
    run('sudo', '-n', 'systemctl', 'reload', 'nginx')


def probe(host, port=None):
    # The local TLS check still validates SNI and the certificate. Never follow redirects.
    if port:
        options = ('-H', f'Host: {host}', '-H', 'X-Forwarded-Proto: https', f'http://127.0.0.1:{port}/api')
    else:
        options = ('--resolve', f'{host}:443:127.0.0.1', f'https://{host}/api')
    try:
        raw = run('curl', '-fsS', '--http1.1', '--noproxy', '*', '--max-time', '4', '-D', '-', *options)
        headers, body = raw.split('\n\n', 1)
        status = json.loads(body)
        if not headers.startswith('HTTP/1.1 200 ') or not isinstance(status, dict):
            return None
        if status.get('queue_services') != 'ok' or status.get('data_services') != 'ok':
            return None
        release = re.search(r'(?im)^x-chatwoot-release: *([^\n]+)$', headers)
        return release[1].strip() if release else 'legacy'
    except (ValueError, subprocess.CalledProcessError):
        return None


def probe_incumbent(host, port=None):
    # Retry only an unhealthy preflight. A healthy response identifies the
    # release immediately, even when it disagrees with the other endpoint.
    result = probe(host, port)
    if result is not None:
        return result
    print(f'Incumbent {port or "HTTPS"} probe unhealthy. Retrying once in 2 seconds.')
    time.sleep(2)
    return probe(host, port)


def worker_check(container, mode):
    run('docker', 'exec', '-i', container, 'bundle', 'exec', 'ruby', '-', mode,
        stdin=HEARTBEAT, timeout=90 if mode == 'window' else 150)


def stop(container):
    # A manually stopped "always" container could otherwise resume alongside the new worker at reboot.
    run('docker', 'update', '--restart=no', container)
    run('docker', 'stop', '--time', '75', container, timeout=90)


def pull(image, actor):
    with tempfile.TemporaryDirectory() as config:
        env = dict(os.environ, DOCKER_CONFIG=config)
        run('docker', 'login', 'ghcr.io', '-u', actor, '--password-stdin', stdin=sys.stdin.read(), env=env)
        run('docker', 'pull', image, env=env, timeout=600)


def deploy(host, manifest, image, commit, release):
    site = SITE.resolve(strict=True)
    original = site.read_text()
    active = upstream(original)
    target = 3001 if active == 3000 else 3000
    changed = original.replace(f'server 127.0.0.1:{active};', f'server 127.0.0.1:{target};')
    expected = f'{commit}/{release}'
    web, worker = SLOTS[target]
    old_web, old_worker = SLOTS[active]
    os.environ.update(CHATWOOT_IMAGE=image, CHATWOOT_RELEASE=release)

    def compose(*args, timeout=90):
        return run('docker', 'compose', '-p', 'chatwoot', '-f', manifest, '--profile', 'rollout', *args, timeout=timeout)

    def running(service):
        return compose('ps', '--status', 'running', '-q', service)

    def create(service, mode):
        compose('up', mode, '--no-deps', '--force-recreate', '--pull', 'never', service)
        container = compose('ps', '-a', '-q', service)
        if not re.fullmatch('[a-f0-9]{12,64}', container):
            raise RuntimeError(f'Expected one {service} container')
        return container

    print(f'Checking incumbent on {active} and preparing {target}')
    previous = probe_incumbent(host, active)
    incumbent, consumer = running(old_web), running(old_worker)
    if not previous or probe_incumbent(host) != previous or running(web) or running(worker):
        raise RuntimeError('Expected a healthy incumbent and idle alternate slot')
    if not all(re.fullmatch('[a-f0-9]{12,64}', cid) for cid in (incumbent, consumer)):
        raise RuntimeError('Expected a single active Rails and Sidekiq container')
    run('sudo', '-n', 'nginx', '-t')
    worker_check(consumer, 'ready')
    if run('docker', 'run', '--rm', '--entrypoint', 'cat', image, '/app/.git_sha') != commit:
        raise RuntimeError('Pulled image does not match the triggering Git commit')

    print('Migrating while current web and worker continue serving')
    compose('run', '--rm', '--no-deps', '--pull', 'never', '-T', '--entrypoint', 'bundle', web, 'exec', 'rails', 'db:migrate', timeout=600)
    candidate = replacement = None
    handoff = starting = switching = False
    try:
        candidate = create(web, '-d')
        wait_for(lambda: probe(host, target) == expected, 180, 'new Rails, Postgres and Redis')
        replacement = create(worker, '--no-start')
        print('Waiting for a safe worker handoff while the incumbent continues serving')
        waiting = time.monotonic()
        worker_check(consumer, 'window')
        print(f'Worker handoff window found after {time.monotonic() - waiting:.1f}s')
        # The worker check can wait for traffic. Verify both web paths again
        # before interrupting job intake, without retrying a failed probe.
        if probe(host, target) != expected or probe(host) != previous:
            raise RuntimeError('Application failed readiness before worker handoff')

        print('Draining existing Sidekiq before starting its replacement')
        cutover = time.monotonic()
        handoff = True
        run('docker', 'kill', '--signal=TSTP', consumer)
        worker_check(consumer, 'drained')
        print(f'Sidekiq drained at TSTP+{time.monotonic() - cutover:.1f}s')
        stop(consumer)
        print(f'Sidekiq stopped at TSTP+{time.monotonic() - cutover:.1f}s')
        starting = True
        run('docker', 'start', replacement)
        worker_check(replacement, 'ready')
        print(f'Replacement heartbeat verified at TSTP+{time.monotonic() - cutover:.1f}s')
        if probe(host, target) != expected:
            raise RuntimeError('New Rails failed readiness before reload')

        print('Reloading Nginx and checking the live release over HTTPS')
        switching = True
        switch(site, original, changed)
        wait_for(lambda: probe(host) == expected, 20, 'HTTPS cutover')
        # Give existing requests on the old Nginx workers time to complete.
        for _ in range(30):
            time.sleep(3)
            if probe(host) != expected:
                raise RuntimeError('Live release failed during drain')
        worker_check(replacement, 'ready')
        if probe(host) != expected:
            raise RuntimeError('Live release failed final verification')
    except BaseException:
        print('Release failed. Restoring the incumbent.')
        # A failed proxy rollback must not strand the only worker in quiet
        # mode. Leave both web processes running if proxy ownership is unclear.
        try:
            if switching:
                if site.read_text() == changed:
                    switch(site, changed, original)
                elif site.read_text() != original:
                    raise RuntimeError('Unexpected Nginx edit. Preserving both slots for manual recovery.')
        finally:
            if starting:
                stop(replacement)
            if handoff:
                run('docker', 'update', '--restart=always', consumer)
                run('docker', 'restart', '--time', '75', consumer, timeout=90)
                worker_check(consumer, 'ready')
        # Compose can report failure after starting the web container. It was
        # idle at preflight, so recover its ID within this project's slot.
        candidate = candidate or running(web)
        if candidate:
            wait_for(lambda: probe(host) == previous, 30, 'previous HTTPS release')
            if switching:
                time.sleep(90)
            if site.read_text() != original or probe(host) != previous:
                raise RuntimeError('Cannot verify proxy rollback. Preserving both web slots.')
            stop(candidate)
        raise

    # No automatic rollback once the old web has begun stopping.
    stop(incumbent)
    print(f'Active on {target}: {expected} ({image})')


def main(environment, digest, commit, actor):
    host, manifest = TARGETS[environment]
    release = Path.cwd().name
    if not (re.fullmatch(r'sha256:[0-9a-f]{64}', digest) and re.fullmatch(r'[0-9a-f]{40}', commit)
            and re.fullmatch(r'[0-9]+-[0-9]+', release)):
        raise ValueError('Invalid release identity')
    image = f'{IMAGE}@{digest}'
    root = Path.cwd().parent.parent
    with (root / '.rollout.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Path('.env').symlink_to((root / '.env').resolve(strict=True))
        print(f'Pulling {image}')
        pull(image, actor)
        deploy(host, manifest, image, commit, release)


if __name__ == '__main__':
    main(*sys.argv[1:])
