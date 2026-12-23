# frozen_string_literal: true

module Custom
  module Voice
    module Provider
      module Twilio
        class ConferenceService
          pattr_initialize [:call!]

          def ensure_conference_sid
            return call.conference_sid if call.conference_sid.present?

            call.update!(conference_sid: call.default_conference_sid)
            call.conference_sid
          end

          def mark_agent_joined(user:)
            claim_call!(user)
            call.assign_conversation_to!(user.id)
          end

          def end_conference
            end_provider_leg
            return if call.conference_sid.blank?

            client = call.inbox.channel.client
            active_conferences(client).each { |conference| complete_conference(client, conference.sid) }
          end

          private

          def active_conferences(client)
            client.conferences.list(friendly_name: call.conference_sid, status: 'in-progress')
          end

          def complete_conference(client, sid)
            client.conferences(sid).update(status: 'completed')
          rescue ::Twilio::REST::RestError => e
            # The caller can leave between the list and update. Confirm
            # teardown independently before acknowledging a missing resource.
            raise unless e.status_code.to_i == 404 && e.code.to_s == '20404' && call.terminal?
            raise unless active_conferences(client).empty?

            Rails.logger.info("VOICE_CONFERENCE_ALREADY_ENDED call=#{call.id}")
          end

          # An outbound leg the callee has not picked up yet rings outside the
          # conference, so completing the conference leaves their phone ringing.
          # Ending the call resource itself covers that as well as the legs that
          # did join. Twilio rejects the update once a leg is already finished,
          # which is the common case here since end_conference also runs on calls
          # the provider has torn down on its own.
          def end_provider_leg
            return if call.provider_leg_sid.blank?

            call.inbox.channel.client.calls(call.provider_leg_sid).update(status: 'completed')
          rescue ::Twilio::REST::RestError => e
            # A throttled or unavailable provider has not confirmed teardown.
            # Keep the queue's cleanup marker so the job can retry.
            raise if call.meta['queue_cleanup_pending'] && (e.status_code.to_i == 429 || e.status_code.to_i >= 500)

            Rails.logger.info("VOICE_END_LEG_SKIPPED: call=#{call.id} sid=#{call.provider_leg_sid} #{e.message}")
          end

          # A click that lands on a call that is already over must not leave a
          # trace: crediting the agent here also marks their ring turn answered
          # and hands them the conversation, so an agent who never spoke ends up
          # owning both. Measured in production: 13 inbound calls sat at
          # no_answer with an agent on them, and 12 of those conversations were
          # assigned to somebody who never talked. The conference webhook's own
          # claim path has always checked this; only the click path did not.
          def claim_call!(user)
            # The outbound callback is reserved for AI while the customer
            # phone is still ringing, before there is a stream to mark active.
            raise CustomExceptions::CallWithAi if call.ai_active? || (call.meta['ai_callback_source_id'] && call.routing_deferred?)

            reject_absent_caller! if Custom::Voice::CallerPresence.absent?(call)

            call.with_lock { reserve_for_join!(user) }

            # The agent's own click is the authoritative "I took this call" signal.
            # The Twilio join webhook can carry a different identity (a stale
            # browser Device, or a late join after the turn already escalated),
            # which would otherwise leave a real answer unrecorded and let the
            # turn fall through to the terminal catch-all.
            Custom::Voice::RingAttemptTracker.record_answer!(call, user.id)
          end

          def reserve_for_join!(user)
            raise CustomExceptions::CallAlreadyEnded if call.terminal?

            raise_already_accepted!(call.accepted_by_agent) if claimed_by_other_agent?(user)
            return if call.accepted_by_agent_id == user.id

            call.update!(accepted_by_agent: user)
            Custom::Voice::AgentJoinCheck.arm!(call)
          end

          # The same case Conference::Manager guards on the webhook side, caught
          # one step earlier: this click is what dials the agent's leg, so
          # refusing here keeps them out of the empty room altogether instead of
          # putting them in and pulling them back out.
          #
          # Both paths carry the check because both claim the call on their own.
          # The last time only one of them did, 13 inbound calls ended up with an
          # agent on them and 12 of those conversations were assigned to somebody
          # who never talked — see claim_call! above.
          #
          # Raised as CallAlreadyEnded because that is what happened and the
          # frontend already knows how to show it; inventing a second error for
          # the same outcome would only mean a second branch in the widget.
          def reject_absent_caller!
            Rails.logger.info("VOICE_CALLER_ABSENT_ON_CLICK: call=#{call.id} conference=#{call.conference_sid}")
            Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('no_answer')
            raise CustomExceptions::CallAlreadyEnded
          end

          def claimed_by_other_agent?(user)
            call.accepted_by_agent_id.present? && call.accepted_by_agent_id != user.id
          end

          def raise_already_accepted!(agent)
            raise CustomExceptions::CallAlreadyAccepted.new(agent_name: agent&.available_name || agent&.name)
          end
        end
      end
    end
  end
end
