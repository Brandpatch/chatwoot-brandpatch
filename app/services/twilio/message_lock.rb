# frozen_string_literal: true

# Live intake and reconciliation share the inbox/SID lock. Separate photos
# have different SIDs, so WhatsApp intake also locks the sender before looking
# up the contact and conversation. Hold both locks until the insert commits.
class Twilio::MessageLock
  def self.synchronize(inbox, sid, whatsapp_sources: [], rcs_source: nil, &)
    return yield if sid.blank? && whatsapp_sources.empty? && rcs_source.nil?

    Message.transaction do
      lock!("twilio:#{inbox.id}:#{sid}") if sid.present?
      # Acquire overlapping phone and BSUID aliases in a consistent order.
      whatsapp_sources.sort.each do |source|
        lock!("twilio-whatsapp:#{inbox.account_id}:#{inbox.id}:#{Digest::SHA256.hexdigest(source)}")
      end
      lock!("twilio-rcs:#{inbox.account_id}:#{Digest::SHA256.hexdigest(rcs_source)}") if rcs_source
      Message.uncached(&)
    end
  end

  def self.lock!(key)
    connection = Message.connection
    connection.execute("SELECT pg_advisory_xact_lock(hashtextextended(#{connection.quote(key)}, 0))")
  end
  private_class_method :lock!
end
