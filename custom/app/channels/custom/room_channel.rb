# frozen_string_literal: true

module Custom
  module RoomChannel
    # RoomChannel only chases contacts and agents through the same presence
    # hooks; the availability timeline needs the real agent heartbeat from both
    # subscribed and update_presence, ignoring contact connections.
    def subscribed
      super
      brandpatch_record_agent_heartbeat
    end

    def update_presence
      super
      brandpatch_record_agent_heartbeat
    end

    private

    def brandpatch_record_agent_heartbeat
      return unless current_user.is_a?(::User)
      return if current_account.blank?

      Custom::AgentAvailability::Tracker.heartbeat(
        account_id: current_account.id,
        user_id: current_user.id
      )
    rescue StandardError => e
      Rails.logger.error(
        "[BrandPatch][AgentAvailability] heartbeat tracking failed " \
        "account_id=#{@current_account&.id} user_id=#{@current_user&.id} #{e.class}: #{e.message}"
      )
    end
  end
end
