# frozen_string_literal: true

class Custom::Twilio::RecoverEventsJob < ApplicationJob
  queue_as :scheduled_jobs

  IncompleteScan = Class.new(StandardError)
  # A new overlapping scan runs in five minutes. Avoid an unbounded retry
  # backlog when the line is consistently busier than the page budget.
  discard_on IncompleteScan do |_job, error|
    Rails.logger.error("TWILIO_RECOVERY #{error.message}")
    Rails.error.report(error)
  end

  def perform
    mode = ENV.fetch('TWILIO_RECOVERY_MODE', nil)
    return unless %w[preview repair].include?(mode)

    account = ENV['TWILIO_RECOVERY_ACCOUNT_ID'].to_s
    ids = ENV['TWILIO_RECOVERY_INBOX_IDS'].to_s.split(',', -1)
    raise IncompleteScan, 'invalid account or inbox list' unless ids.size.between?(1, 8) && [account, *ids].all? { |id| id.match?(/\A[1-9]\d*\z/) }

    recover(account, ids.uniq, mode)
  end

  private

  def recover(account, ids, mode)
    incomplete = ids.select do |id|
      inbox = ::Inbox.find_by!(id: id, account_id: account, channel_type: 'Channel::TwilioSms')
      report = Custom::Twilio::EventRecovery.new(inbox, repair: mode == 'repair').perform
      Rails.logger.info("TWILIO_RECOVERY #{report.to_json}")
      !report[:complete]
    rescue StandardError => e
      # Provider exceptions can contain phone numbers and request URLs.
      Rails.logger.error("TWILIO_RECOVERY inbox=#{id} error=#{e.class.name}")
      true
    end
    raise IncompleteScan, "incomplete inboxes=#{incomplete.join(',')}" if incomplete.any?
  end
end
