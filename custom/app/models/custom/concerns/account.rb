# frozen_string_literal: true

module Custom
  module Concerns
    module Account
      extend ActiveSupport::Concern

      # [brandpatch] Account-wide pause for inbound calling.
      #
      # Customer service stops taking calls during their weekly meeting. They did
      # it by unassigning every agent from every inbox: 544 agent-inbox pairs
      # across 15 inboxes. That also took them off messaging, which is the one
      # thing they asked to keep, because voice rides on the SMS inboxes —
      # `Compinche` carried 122.927 messages alongside 37.505 calls over 30 days.
      #
      # Availability cannot express it either: one per-account status shared by
      # calls and conversation auto-assignment, so going offline silences both.
      # The pause belongs to the voice channel, and Custom::Voice::CallRouter is
      # its only reader.
      #
      # It lives in this concern and NOT in a Custom::Account prepend module,
      # which is where it was first written. Defining that constant made the
      # bare `belongs_to :account` in Custom::Call and Custom::CallRingAttempt
      # resolve to the module instead of ::Account, and every inbound call died
      # on "The Account model class ... is not an ActiveRecord::Base subclass".
      # Custom::CustomRole already carried an explicit class_name: '::Account'
      # against exactly this. A concern adds no constant, so it cannot repeat it.
      BRANDPATCH_INBOUND_CALLS_PAUSED_AT = 'brandpatch_inbound_calls_paused_at'
      BRANDPATCH_INBOUND_CALLS_PAUSED_UNTIL = 'brandpatch_inbound_calls_paused_until'

      included do
        has_many :brandpatch_custom_roles, class_name: 'Custom::CustomRole', foreign_key: :account_id,
                                          inverse_of: :account, dependent: :destroy_async
        has_many :custom_calls, class_name: 'Custom::Call', dependent: :destroy_async
      end

      def brandpatch_inbound_calls_paused?
        brandpatch_inbound_calls_paused_at.present?
      end

      # A missing deadline means manual resume, including every existing pause.
      # Evaluate it on read so routing resumes even when no worker is running.
      def brandpatch_inbound_calls_paused_at(now: Time.current)
        epoch = settings.to_h[BRANDPATCH_INBOUND_CALLS_PAUSED_AT]
        return if epoch.blank?

        deadline = brandpatch_inbound_calls_paused_until
        Time.zone.at(epoch.to_i) unless deadline && deadline <= now
      end

      def brandpatch_inbound_calls_paused_until
        epoch = settings.to_h[BRANDPATCH_INBOUND_CALLS_PAUSED_UNTIL]
        Time.zone.at(epoch.to_i) if epoch.present?
      end

      # Read under the row lock so a duplicate click or another supervisor
      # cannot accidentally extend a meeting or convert it to an indefinite pause.
      def brandpatch_pause_inbound_calls!(duration_minutes: nil)
        with_lock do
          now = Time.current
          next if brandpatch_inbound_calls_paused_at(now: now)

          changes = settings.to_h.except(BRANDPATCH_INBOUND_CALLS_PAUSED_UNTIL)
          changes[BRANDPATCH_INBOUND_CALLS_PAUSED_AT] = now.to_i
          changes[BRANDPATCH_INBOUND_CALLS_PAUSED_UNTIL] = now.to_i + duration_minutes * 60 if duration_minutes
          update!(settings: changes)
        end
      end

      def brandpatch_resume_inbound_calls!(expected_paused_at: nil)
        with_lock do
          started = settings.to_h[BRANDPATCH_INBOUND_CALLS_PAUSED_AT]
          next unless started
          next if expected_paused_at && expected_paused_at.to_s != started.to_s

          update!(settings: settings.except(BRANDPATCH_INBOUND_CALLS_PAUSED_AT, BRANDPATCH_INBOUND_CALLS_PAUSED_UNTIL))
        end
      end
    end
  end
end
