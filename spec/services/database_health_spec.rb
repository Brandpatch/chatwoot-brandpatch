require 'rails_helper'

RSpec.describe DatabaseHealth do
  describe '.available?' do
    it 'opens a cold PostgreSQL adapter and checks the database on every probe' do
      # Keep the test transaction on the regular connection intact.
      model = stub_const('IsolatedHealthRecord', Class.new(ActiveRecord::Base))
      model.abstract_class = true
      model.establish_connection(ActiveRecord::Base.connection_db_config)
      pool = model.connection_pool
      allow(ActiveRecord::Base).to receive(:connection_pool).and_return(pool)
      pool.with_connection do |connection|
        connection.disconnect!
        expect(connection.active?).to be(false)
        expect(described_class.available?).to be(true)
        expect(connection.active?).to be(true)
        expect(connection).to receive(:uncached).and_call_original
        expect(described_class.available?).to be(true)
      end
    ensure
      model&.remove_connection
    end

    it 'reports a pool timeout as unavailable' do
      allow(ActiveRecord::Base.connection_pool).to receive(:with_connection).and_raise(ActiveRecord::ConnectionTimeoutError)
      expect(described_class.available?).to be(false)
    end

    [ActiveRecord::StatementInvalid, PG::ConnectionBad].each do |error|
      it "fails closed on #{error}" do
        ActiveRecord::Base.connection_pool.with_connection do |connection|
          allow(connection).to receive(:select_value).with('SELECT 1', 'Database health').and_raise(error)
          expect(described_class.available?).to be(false)
        end
      end
    end
  end
end
