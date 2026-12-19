# Only loaded by test_worker.py. No gems, sockets, host environment or real time.
require 'socket'
module TestLibraries
  def require(name)
    return false if %w[pg sidekiq/api].include?(name)

    super
  end
end
Object.prepend(TestLibraries)
SCENARIO = ENV.fetch('SCENARIO')
$elapsed = 0
at_exit { puts "elapsed=#{$elapsed}" }

def sleep(seconds)
  $elapsed += seconds
end

def Process.clock_gettime(*)
  $elapsed
end

def Time.now
  Time.at(1000 + $elapsed)
end

module Sidekiq
  def self.configure_client
    yield Struct.new(:redis).new
  end

  class ProcessSet
    def self.new(*)
      beat = 1000 + ($elapsed / 5 * 5)
      beat = 1000 if SCENARIO == 'stale'
      beat = [beat, 1005].min if SCENARIO == 'lost-heartbeat'
      queues = YAML.safe_load(ERB.new(File.read('config/sidekiq.yml')).result, permitted_classes: [Symbol]).fetch(:queues)
      queues.delete('low') if SCENARIO == 'missing-queue'
      busy = %w[busy lost-heartbeat].include?(SCENARIO) ? 1 : 0
      busy = 10 if SCENARIO == 'saturated' || (SCENARIO == 'drain' && $elapsed < 15)
      host = SCENARIO == 'other-container' ? 'not-the-worker' : Socket.gethostname
      pid = SCENARIO == 'other-pid' ? 7 : 1
      [{ 'hostname' => host, 'pid' => pid, 'beat' => beat, 'busy' => busy,
         'quiet' => %w[quiet drain].include?(SCENARIO), 'queues' => queues, 'concurrency' => 10 }]
    end
  end

  class Queue < Struct.new(:name)
    def size
      return 11 if name == 'high' && SCENARIO == 'deep'
      return 1 if name == 'default' && SCENARIO == 'short-queue'

      0
    end

    def latency
      return 3 if name == 'low' && (SCENARIO == 'lagging' || (SCENARIO == 'backlog' && $elapsed < 15))

      0
    end
  end
end

module PG
  def self.connect(options)
    abort 'Expected a bounded read-only query' unless options[:options].include?('default_transaction_read_only=on') &&
                                                    options[:options].include?('statement_timeout=1500')
    raise 'private database detail' if SCENARIO == 'db-error'

    yield self
  end

  def self.exec(sql)
    abort 'Expected aggregate query' unless sql.start_with?('SELECT CASE') && sql.include?('FROM calls')

    self
  end

  def self.getvalue(*)
    return 'recent' if SCENARIO == 'ringing' || (SCENARIO == 'handoff' && $elapsed < 15)
    return 'ongoing' if SCENARIO == 'established'

    'clear'
  end
end
