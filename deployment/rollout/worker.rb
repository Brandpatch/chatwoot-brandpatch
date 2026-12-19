# Run inside the worker container. Read the same Redis as this EC2 installation,
# without starting another Rails application on a memory-constrained host.
require 'erb'
require 'sidekiq/api'
require 'socket'
require 'yaml'

abort 'Expected the local Redis deployment' unless ENV['REDIS_SENTINELS'].to_s.empty?
Sidekiq.configure_client do |config|
  options = { url: ENV.fetch('REDIS_URL'), network_timeout: 2 }
  options[:password] = ENV.fetch('REDIS_PASSWORD') unless ENV['REDIS_PASSWORD'].to_s.empty?
  config.redis = options
end

queues = YAML.safe_load(ERB.new(File.read('config/sidekiq.yml')).result, permitted_classes: [Symbol]).fetch(:queues)
mode = ARGV.fetch(0)
started = Time.now.to_f

# Wait for a *new* heartbeat from PID 1 of this container. A stale process entry
# left by an earlier restart must never satisfy the gate.
loop do
  abort 'No matching Sidekiq heartbeat' if Time.now.to_f - started > 120

  processes = Sidekiq::ProcessSet.new(false).select do |process|
    process['hostname'] == Socket.gethostname && process['pid'] == 1 && process['beat'].to_f > started
  end
  if processes.one?
    process = processes.first
    quiet = process['quiet'].to_s == 'true'
    exit 0 if mode == 'drained' && quiet && process['busy'].zero?
    exit 0 if mode == 'ready' && !quiet && (queues - process['queues']).empty?
  end

  sleep 1
end
