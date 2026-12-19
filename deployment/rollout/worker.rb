# Run inside the worker container. Read the same Redis as this EC2 installation,
# without starting another Rails application on a memory-constrained host.
require 'erb'
require 'sidekiq/api'
require 'socket'
require 'yaml'

# This check only runs on the still-serving incumbent, never during rollback.
module CutoverWindow
  PRIORITIES = %w[critical high medium default low].freeze
  PREFER_IDLE = 20
  DEADLINE = 75

  # One read-only aggregate across the worker's entire installation. Protect
  # recent rings (including AI waits) and newly connected/updated calls. A
  # missed terminal callback can leave a stale ring indefinitely, so follow
  # ReconcileStuckCallsJob's 15-minute threshold for the hard hold.
  CALLS = <<~SQL.freeze
    SELECT CASE
      WHEN bool_or(updated_at >= (now() AT TIME ZONE 'UTC') -
        CASE WHEN status = 'ringing' THEN interval '15 minutes' ELSE interval '45 seconds' END)
        THEN 'recent'
      WHEN count(*) > 0 THEN 'ongoing'
      ELSE 'clear'
    END
    FROM calls WHERE status IN ('ringing', 'in_progress')
  SQL

  def self.voice
    require 'pg'
    options = { connect_timeout: 2, options: '-c default_transaction_read_only=on -c statement_timeout=1500 -c lock_timeout=250' }
    # Match the production Compose worker's config/database.yml.
    args = []
    if ENV['DATABASE_URL'].to_s.empty?
      options.merge!(host: ENV.fetch('POSTGRES_HOST'), port: ENV.fetch('POSTGRES_PORT', '5432'),
                     dbname: ENV.fetch('POSTGRES_DATABASE', 'chatwoot_production'),
                     user: ENV.fetch('POSTGRES_USERNAME', 'chatwoot_prod'), password: ENV.fetch('POSTGRES_PASSWORD'))
    else
      args << ENV.fetch('DATABASE_URL')
    end
    PG.connect(*args, options) { |db| db.exec(CALLS).getvalue(0, 0) }
  rescue StandardError => e
    abort "Cannot verify call activity (#{e.class})"
  end

  def self.available?(process, elapsed)
    capacity = Integer(process['concurrency'])
    busy = Integer(process['busy'])
    queues = PRIORITIES.map { |name| Sidekiq::Queue.new(name) }
    depth = queues.sum(&:size)
    lag = queues.map(&:latency).max
    calls = voice
    warn format('Cutover check: busy=%d/%d priority_depth=%d max_lag=%.2fs calls=%s', busy, capacity, depth, lag, calls)
    return false unless %w[clear ongoing].include?(calls) && busy.between?(0, capacity - 1) && lag.between?(0, 2)

    # Prefer complete quiet, but don't starve steady, healthy traffic.
    return true if busy.zero? && depth.zero? && lag.zero? && calls == 'clear'

    elapsed >= PREFER_IDLE && depth <= capacity
  end
end

abort 'Expected the local Redis deployment' unless ENV['REDIS_SENTINELS'].to_s.empty?
Sidekiq.configure_client do |config|
  options = { url: ENV.fetch('REDIS_URL'), network_timeout: 2 }
  options[:password] = ENV.fetch('REDIS_PASSWORD') unless ENV['REDIS_PASSWORD'].to_s.empty?
  config.redis = options
end

queues = YAML.safe_load(ERB.new(File.read('config/sidekiq.yml')).result, permitted_classes: [Symbol]).fetch(:queues)
mode = ARGV.fetch(0)
window = mode == 'window'
limit = window ? CutoverWindow::DEADLINE : 120
started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
last_beat = Time.now.to_f

# Wait for a *new* heartbeat from PID 1 of this container. A stale process entry
# left by an earlier restart must never satisfy the gate.
loop do
  elapsed = Process.clock_gettime(Process::CLOCK_MONOTONIC) - started
  abort(window ? 'No safe Sidekiq cutover window' : 'No matching Sidekiq heartbeat') if elapsed >= limit

  processes = Sidekiq::ProcessSet.new(false).select do |process|
    process['hostname'] == Socket.gethostname && process['pid'] == 1 && process['beat'].to_f > last_beat
  end
  if processes.one?
    process = processes.first
    quiet = process['quiet'].to_s == 'true'
    exit 0 if mode == 'drained' && quiet && process['busy'].zero?
    if (mode == 'ready' || window) && !quiet && (queues - process['queues']).empty?
      exit 0 if mode == 'ready'

      last_beat = process['beat'].to_f
      exit 0 if CutoverWindow.available?(process, elapsed) &&
                (Time.now.to_f - last_beat).between?(0, 8) &&
                Process.clock_gettime(Process::CLOCK_MONOTONIC) - started < limit
    end
  end

  sleep 1
end
