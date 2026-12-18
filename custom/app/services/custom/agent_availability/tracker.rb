# frozen_string_literal: true

module Custom
  module AgentAvailability
    # Turns availability signals (a real dashboard heartbeat, a manual
    # availability change, an agent being added or removed) into contiguous
    # agent_availability_spans rows. There is at most one open span per agent
    # and account; while the effective state does not change, heartbeats do
    # not write anything.
    #
    # Effective state:
    # - available: a heartbeat within HEARTBEAT_GRACE + manual availability online
    # - busy: a heartbeat within HEARTBEAT_GRACE + manual availability busy
    # - offline: manual availability offline, no recent heartbeat, or no membership
    class Tracker
      HEARTBEAT_GRACE = 45.seconds
      LOCK_TIMEOUT = 5.seconds

      AVAILABILITY_STATES = {
        'online' => 'available',
        'busy' => 'busy',
        'offline' => 'offline'
      }.freeze

      class << self
        # RoomChannel calls this for real dashboard heartbeats (subscribe and
        # update_presence). The heartbeat itself proves connectivity, so the
        # target state comes from the manual availability without re-reading
        # the presence key that the core just refreshed.
        def heartbeat(account_id:, user_id:, at: Time.current)
          account_user = ::AccountUser.find_by(account_id: account_id, user_id: user_id)
          return if account_user.blank?

          transition(
            account_id: account_id,
            user_id: user_id,
            state: AVAILABILITY_STATES.fetch(account_user.availability),
            at: at
          )
        end

        # Manual availability changes only make the agent available/busy while
        # the dashboard still has a recent heartbeat; otherwise the effective
        # state remains offline.
        def availability_changed(account_user, at: Time.current)
          state = if connected?(account_user.account_id, account_user.user_id, at)
                    AVAILABILITY_STATES.fetch(account_user.availability)
                  else
                    'offline'
                  end

          transition(account_id: account_user.account_id, user_id: account_user.user_id, state: state, at: at)
        end

        def account_user_created(account_user, at: Time.current)
          transition(account_id: account_user.account_id, user_id: account_user.user_id, state: 'offline', at: at)
        end

        def account_user_destroyed(account_user, at: Time.current)
          close_open_span(account_id: account_user.account_id, user_id: account_user.user_id, at: at)
        end

        # Idempotent per-agent transition serialized with a Redis lock. If the
        # open span already has the target state, nothing is written.
        def transition(account_id:, user_id:, state:, at: Time.current)
          unless Custom::AgentAvailabilitySpan::STATES.include?(state)
            raise ArgumentError, "unknown availability state: #{state.inspect}"
          end

          with_agent_lock(account_id, user_id) do
            open_span = Custom::AgentAvailabilitySpan.open.find_by(account_id: account_id, user_id: user_id)
            next if open_span&.state == state

            ActiveRecord::Base.transaction do
              open_span&.update!(ended_at: at)
              Custom::AgentAvailabilitySpan.create!(
                account_id: account_id,
                user_id: user_id,
                state: state,
                started_at: at
              )
            end
          end
        end

        def close_open_span(account_id:, user_id:, at: Time.current)
          with_agent_lock(account_id, user_id) do
            open_span = Custom::AgentAvailabilitySpan.open.find_by(account_id: account_id, user_id: user_id)
            open_span&.update!(ended_at: at)
          end
        end

        def connected?(account_id, user_id, at = Time.current)
          last_heartbeat = last_heartbeat_at(account_id, user_id)
          last_heartbeat.present? && at - last_heartbeat <= HEARTBEAT_GRACE
        end

        def last_heartbeat_at(account_id, user_id)
          score = ::Redis::Alfred.zscore(::OnlineStatusTracker.presence_key(account_id, 'User'), user_id)
          Time.zone.at(score.to_f) if score.present?
        end

        private

        def with_agent_lock(account_id, user_id, &block)
          key = "brandpatch:agent_availability:#{account_id}:#{user_id}"
          Redis::LockManager.new.with_lock(key, LOCK_TIMEOUT, &block)
        end
      end
    end
  end
end
