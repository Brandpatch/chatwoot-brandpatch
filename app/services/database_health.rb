# A cold PostgreSQL adapter can report active? == false until its first query.
# Probe the same pool Rails uses, without returning a cached success.
class DatabaseHealth
  def self.available?
    ActiveRecord::Base.connection_pool.with_connection do |connection|
      connection.uncached { connection.select_value('SELECT 1', 'Database health') == 1 }
    end
  rescue ActiveRecord::ActiveRecordError, PG::Error
    false
  end
end
