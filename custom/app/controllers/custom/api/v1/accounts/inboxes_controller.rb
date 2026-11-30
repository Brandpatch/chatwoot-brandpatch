# frozen_string_literal: true

module Custom
  module Api
    module V1
      module Accounts
        module InboxesController
          def get_channel_attributes(channel_type)
            attrs = super
            if channel_type == 'Channel::TwilioSms' && @inbox&.channel&.medium == 'sms'
              attrs += [:ring_timeout_seconds, :max_wait_seconds, :voice_language_menu_enabled, :voice_caller_id, :voice_ai_percent]
            elsif channel_type == 'Channel::TwilioSms' && @inbox&.channel&.medium == 'whatsapp'
              # Enterprise only opens voice_enabled and the API key to SMS inboxes. No caller id: WhatsApp cannot dial out from a +1 sender.
              attrs += [:voice_enabled, :api_key_sid, :api_key_secret, :ring_timeout_seconds, :max_wait_seconds, :voice_language_menu_enabled,
                        :voice_ai_percent]
            end
            attrs
          end

          def create_voice_channel
            unless Current.account.feature_enabled?('channel_voice') ||
                   Current.account.feature_enabled?('channel_voice_brandpatch')
              raise Pundit::NotAuthorizedError
            end

            voice_params = params.require(:channel).permit(
              :phone_number, :provider,
              provider_config: [:account_sid, :auth_token, :api_key_sid, :api_key_secret]
            )
            config = voice_params[:provider_config] || {}

            Current.account.twilio_sms.create!(
              phone_number: voice_params[:phone_number],
              account_sid: config[:account_sid],
              auth_token: config[:auth_token],
              api_key_sid: config[:api_key_sid],
              api_key_secret: config[:api_key_secret],
              medium: :sms,
              voice_enabled: true
            )
          end
        end
      end
    end
  end
end
