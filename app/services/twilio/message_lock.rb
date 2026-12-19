# frozen_string_literal: true

# Live intake and reconciliation can both observe a missing message. Serialize
# only that inbox/SID until the insert commits, including across Sidekiq workers.
class Twilio::MessageLock
  def self.synchronize(inbox, sid, &)
    return yield if sid.blank?

    Message.transaction do
      connection = Message.connection
      key = connection.quote("twilio:#{inbox.id}:#{sid}")
      connection.execute("SELECT pg_advisory_xact_lock(hashtextextended(#{key}, 0))")
      Message.uncached(&)
    end
  end
end
