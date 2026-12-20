# frozen_string_literal: true

# Standalone offline contract test. Run with ruby script/test_ai_drop_return.rb.
# Do not load Rails, credentials, workers or a Twilio client.
abort 'Run in an isolated process' if defined?(Rails)
require 'minitest/autorun'
require 'openssl'
require 'ostruct'
require 'time'
require 'yaml'

ENV['VOICE_AI_SHARED_SECRET'] = 'offline-fixture'
ENV['AI_DROP_RETURN_SCOPE'] = 'all'
ENV.delete('AI_VOICE_CALLBACK_INBOX_IDS')
class Time
  def self.current = Time.utc(2025, 1, 1, 12)
  def self.zone = self
end

class Integer
  def seconds = self
end

class NilClass
  def present? = false
end

class ApplicationJob
  def self.queue_as(*) = nil
  def self.set(wait:) = OpenStruct.new.tap { |job| job.define_singleton_method(:perform_later) { |id| [wait, id] } }
end

class ApplicationController
  def self.skip_before_action(*) = nil
  def self.before_action(*) = nil
  def self.delegate(*) = nil
end

module I18n
  LOCALES = %w[en es].to_h do |lang|
    [lang, YAML.load_file(File.expand_path("../config/locales/#{lang}.yml", __dir__), aliases: true).fetch(lang)]
  end

  def self.t(key, locale:, default: nil) = LOCALES.fetch(locale.to_s).dig(*key.split('.')) || default
end

module Twilio
  module REST
    TwilioError = Class.new(StandardError)
    RestError = Class.new(TwilioError)
  end
end

module ActiveModel
  module Type
    class Boolean
      def cast(value) = value == true
    end
  end
end

# Restrict the memory-backed query double to the filters the policy uses.
class Rows < Array
  def where(condition = nil, binds = nil, **attributes)
    if condition == Custom::Voice::AiHandoffRecovery::RECONTACT_SQL
      return Rows.new(select do |row|
        !row.private && (row.message_type == binds[:incoming] ||
          (row.message_type == binds[:outgoing] && row.sender_type == 'User' && binds[:accepted].include?(row.status) && !row.automated))
      end)
    end

    return self if attributes.empty?

    Rows.new(select { |row| attributes.all? { |k, v| Array === v ? v.include?(row[k]) : v === row[k] } })
  end

  def not(id:) = Rows.new(reject { |row| Array(id).include?(row.id) })
  def active = Rows.new(reject(&:terminal?))
  def chat = where(private: false)
  def exists?(condition = nil) = condition ? any?(&:opt_out) : any?
end

module Custom
  class Call < OpenStruct
    TERMINAL_STATUSES = %w[completed no_answer failed rejected].freeze

    class << self
      attr_accessor :rows

      def find_by(**attrs) = rows.where(**attrs).first
      def where(**attrs) = rows.where(**attrs)
    end

    def with_lock(&block) = mutex.synchronize(&block)
    def update!(**attrs) = attrs.each { |key, value| self[key] = value }
    def terminal? = %w[completed no_answer failed].include?(status)
    def ringing? = status == 'ringing'
    def merge_ai!(attributes) = meta.fetch('ai').merge!(attributes.transform_keys(&:to_s))
    def verified_agent_join? = joined
    def ai_status = meta.dig('ai', 'status')
    def ai_resultado = meta.dig('ai', 'resultado')
    def voice_call_event_payload(_event, **attrs) = self.notification = attrs
    def broadcast_voice_call_event(*) = nil
  end

  module CallRingAttempt
    def self.exists?(**attrs) = Call.rows.first.ring && (!attrs[:outcome] || Call.rows.first.ring == attrs[:outcome])
  end

  module Voice
    class CallRouter
      DialerUnavailable = Class.new(StandardError)
      def initialize(inbox:) = @inbox = inbox
      def follow_up_agent = @inbox.follow_up_agent
      def reserve_for_dialer!
        raise DialerUnavailable if @inbox.unavailable

        yield OpenStruct.new(id: 50, pubsub_token: 'offline')
      end
    end

    class DialerAgentJoinTimeoutJob < ApplicationJob; end

    class OutboundCallBuilder
      def self.perform!(account:, inbox:, user:, contact:, conversation:, dialer:)
        raise IOError if inbox.uncertain

        call = Call.new(id: 2, account_id: account.id, inbox: inbox, inbox_id: inbox.id, conversation_id: conversation.id,
                        contact: contact, contact_id: contact.id, status: 'ringing', outgoing?: true, provider_call_id: 'dialer-1',
                        accepted_by_agent: user, accepted_by_agent_id: user.id, dialer: dialer, mutex: Mutex.new, message_id: 20)
        Call.rows << call
        call
      end
    end

    module CallStatus
      class Manager
        def initialize(call:) = @call = call
        def process_status_update(status) = @call.status = status
      end
    end

    module Provider
      module Twilio
        class Adapter
          def initialize(channel) = @channel = channel
          def initiate_dialer_call(to:, **)
            @channel.targets << to
            @channel.during_create&.call
            raise IOError if @channel.timeout

            { caller_id: @channel.phone_number, call_sid: 'fake' }
          end
        end

        class ConferenceService
          def initialize(call:) = @call = call
          def end_conference
            raise 'network inside transaction' if @call.mutex.owned?

            @call.closed = true
            @call.closed_sid = @call.dialer['customer_call_sid']
          end
        end
      end
    end
  end
end

module ActionCable
  def self.server = self
  def self.broadcast(*) = nil
end

class Message
  class << self
    attr_accessor :rows
    def where(**attrs) = rows.where(**attrs)
    def message_types = { 'incoming' => 0, 'outgoing' => 1 }
    def statuses = { 'sent' => 0, 'delivered' => 1, 'read' => 2, 'failed' => 3 }
  end
end

class Contact
  class << self
    attr_accessor :rows
    def where(**attrs) = rows.where(**attrs)
  end
end

class ReportingEvent
  def self.exists?(**) = Custom::Call.rows.first.resolved
end

module Conversations
  class AssignmentService
    def initialize(conversation:, assignee_id:)
      @conversation = conversation
      @assignee_id = assignee_id
    end

    def perform
      raise IOError if @conversation.assignment_failed

      @conversation.assignments << @assignee_id
      @conversation.assignee_id = @assignee_id
      OpenStruct.new(id: @assignee_id)
    end
  end
end

module Messages
  class MessageBuilder
    def initialize(_, conversation, attrs)
      raise unless attrs[:private]

      @conversation = conversation
      @content = attrs[:content]
    end

    def perform
      @conversation.notes << @content
      OpenStruct.new(id: @conversation.notes.length)
    end
  end
end

class Module
  def pattr_initialize(*) = define_method(:initialize) { |call:| define_singleton_method(:call) { call } }
end

require_relative '../custom/app/jobs/custom/voice/ai_drop_return_job'
require_relative '../custom/app/services/custom/voice/ai_drop_return'
require_relative '../custom/app/services/custom/voice/ai_handoff_follow_up'
require_relative '../custom/app/services/custom/voice/ai_handoff_recovery'
require_relative '../custom/app/services/custom/voice/dialer_call_builder'
require_relative '../custom/app/services/custom/voice/dialer_customer_leg'
require_relative '../custom/app/services/custom/voice/caller_presence'
require_relative '../custom/app/controllers/custom/twilio/voice_controller'

class AiDropReturnTest < Minitest::Test
  Policy = Custom::Voice::AiDropReturn
  Call = Custom::Call
  Number = '+12025550199'

  def setup
    @account = OpenStruct.new(id: 9, flags: %w[auto_dialer_brandpatch ai_drop_return_brandpatch], locale: :en)
    @account.define_singleton_method(:feature_enabled?) { |flag| flags.include?(flag) }
    @leg = OpenStruct.new(status: 'completed', direction: 'inbound', from: Number, to: '+12025550123', end_time: Time.current - 40)
    @channel = OpenStruct.new(sms?: true, voice_enabled?: true, inbound_calls_enabled?: true, phone_number: @leg.to, targets: [])
    client = Object.new
    leg = @leg
    client.define_singleton_method(:calls) { |_| OpenStruct.new(fetch: leg) }
    @channel.client = client
    @inbox = OpenStruct.new(id: 3, account_id: 9, channel: @channel, channel_type: 'Channel::TwilioSms')
    @thread = OpenStruct.new(id: 4, contact_id: 5, account_id: 9, inbox_id: 3, open?: true,
                             contact_inbox: OpenStruct.new(source_id: Number), notes: [], assignments: [])
    @thread.define_singleton_method(:with_lock) { |&block| block.call }
    @contact = OpenStruct.new(id: 5, phone_number: Number, account_id: 9, conversations: OpenStruct.new, custom_attributes: {})
    Contact.rows = Rows.new([@contact])
    @contact.conversations.define_singleton_method(:select) { |_| [4, 40] }
    @ai = { 'status' => 'ended', 'resultado' => 'colgo_cliente', 'report_received_at' => (Time.current - 40).iso8601 }
    @source = Call.new(id: 1, provider_call_id: 'CA1', status: 'completed', incoming?: true, twilio?: true, account: @account,
                       account_id: 9, inbox_id: 3, inbox: @inbox, contact_id: 5, contact: @contact, conversation_id: 4, conversation: @thread,
                       created_at: Time.current - 180, ended_at: Time.current.to_i - 40, meta: { 'ai' => @ai }, mutex: Mutex.new, message_id: 10)
    Call.rows = Rows.new([@source])
    Message.rows = Rows.new
    @report = { 'callSid' => 'CA1', 'canal' => 'normal', 'resultado' => 'colgo_cliente',
                'codigo' => 'caller_hung_up', 'devolucion' => Policy::CONSENT }
    @ai['return_binding'] = Policy.inbound_binding(@source, Number)
    @ai['return_review'] = Policy.review_for(@source, @report)
    @workflow = Policy.new(@source)
  end

  def with_trial
    @account.flags << 'ai_voice_callback_brandpatch'
    ENV['AI_VOICE_CALLBACK_INBOX_IDS'] = '3'
    ENV['AI_DROP_RETURN_SCOPE'] = Policy.trial_scope(@source, expected_number: Number, issued_at: Time.current.to_i - 200)
    @ai.delete('return_binding')
    @ai['return_binding'] = Policy.inbound_binding(@source, Number)
    @ai['return_trial'] = Policy.trial_start
    @ai['return_voice_selected'] = true
    yield
  ensure
    ENV['AI_DROP_RETURN_SCOPE'] = 'all'
    ENV.delete('AI_VOICE_CALLBACK_INBOX_IDS')
  end

  def test_trial_only_allows_the_same_caller_contact_account_and_phone_line
    with_trial do
      assert_nil Policy.trial_scope(@source, expected_number: '+12025550155')
      refute_includes ENV['AI_DROP_RETURN_SCOPE'], Number
      refute_nil @ai['return_binding']
      assert Policy.enabled?(@source)
      assert_nil Policy.inbound_binding(@source, '+12025550155')
      { contact_id: 6, account_id: 10, inbox_id: 4, created_at: Time.current - 201 }.each do |attribute, value|
        previous = @source[attribute]
        @source[attribute] = value
        refute Policy.enabled?(@source)
        @source[attribute] = previous
      end
      @channel.phone_number = '+12025550166'
      refute Policy.enabled?(@source)
      @channel.phone_number = @leg.to
      @contact.phone_number = '+12025550155'
      refute Policy.enabled?(@source)
    end
  end

  def test_trial_is_ai_only_even_when_the_team_is_available
    with_trial do
      assert_equal 'ai_requested', Policy.review_for(@source, @report.merge('devolucionIA' => true))
      assert_nil Policy.review_for(@source, @report)
      transfer = @report.merge('resultado' => 'traspasada', 'codigo' => 'handoff', 'devolucionIA' => true)
      assert_nil Policy.review_for(@source, transfer)
      assert_nil Policy.review_for(@source, transfer.except('devolucion'))
      assert_nil @workflow.eligible_number
      @workflow.perform
      assert_equal 1, Call.rows.size
      assert_empty @channel.targets
    end
  end

  def test_trial_rechecks_expiry_switches_and_worker_scope
    with_trial do
      valid = ENV['AI_DROP_RETURN_SCOPE']
      @ai['return_review'] = 'ai_requested'
      assert_equal Number, @workflow.eligible_number(review: 'ai_requested')
      expired = Policy.trial_scope(@source, expected_number: Number, issued_at: Time.current.to_i - 3600)
      future = Policy.trial_scope(@source, expected_number: Number, issued_at: Time.current.to_i + 1)
      rotated = Policy.trial_scope(@source, expected_number: Number, issued_at: Time.current.to_i - 190)
      [nil, '', 'ALL', 'all', 'trial', valid + '0', expired, future, rotated].each do |scope|
        ENV['AI_DROP_RETURN_SCOPE'] = scope
        assert_nil @workflow.eligible_number(review: 'ai_requested')
      end
      ENV['AI_DROP_RETURN_SCOPE'] = valid
      @account.flags.delete('ai_voice_callback_brandpatch')
      refute Policy.enabled?(@source)
    end
  end

  def test_missing_scope_cannot_enable_the_human_dialer
    ENV.delete('AI_DROP_RETURN_SCOPE')
    refute Policy.enabled?(@source)
    @workflow.perform
    assert_equal 1, Call.rows.size
  ensure
    ENV['AI_DROP_RETURN_SCOPE'] = 'all'
  end

  def test_signed_report_contract
    assert_equal 'requested', @ai['return_review']
    assert_equal [35, 1], Custom::Voice::AiDropReturnJob.schedule(@source)
    [nil, 'yes', {}, Policy::CONSENT.merge('intentos' => 2), Policy::CONSENT.merge('intentos' => 1.0),
     Policy::CONSENT.merge('phone' => Number), Policy::CONSENT.merge('consentimiento' => 'implicito')].each do |bad|
      assert_nil Policy.review_for(@source, @report.merge('devolucion' => bad))
    end
    { 'callSid' => 'other', 'canal' => 'whatsapp', 'resultado' => 'resuelta', 'motivo' => 'no_llamar', 'codigo' => 'hangup' }.each do |key, value|
      assert_nil Policy.review_for(@source, @report.merge(key => value))
    end
    refute_includes @ai.to_s, Number
    @source.status = 'ringing'
    assert_nil Custom::Voice::AiDropReturnJob.schedule(@source)
  end

  def test_ai_requires_an_enabled_inbox_at_admission
    ENV['AI_VOICE_CALLBACK_INBOX_IDS'] = '3'
    refute Policy.voice_selected?(@source)
    @account.flags << 'ai_voice_callback_brandpatch'
    ENV['AI_VOICE_CALLBACK_INBOX_IDS'] = '13, 30, bad'
    refute Policy.voice_selected?(@source)
    ENV['AI_VOICE_CALLBACK_INBOX_IDS'] = '13, 3, 30'
    assert Policy.voice_selected?(@source)
    assert_equal 'requested', Policy.review_for(@source, @report.merge('devolucionIA' => true)), 'enabling AI mid-call cannot upgrade a request'
  ensure
    ENV.delete('AI_VOICE_CALLBACK_INBOX_IDS')
  end

  def test_ai_requires_a_direct_request_and_a_signed_capable_report
    capable = @report.merge('devolucionIA' => true)
    @ai['return_voice_selected'] = true
    assert_equal 'ai_requested', Policy.review_for(@source, capable)
    assert_nil Policy.review_for(@source, capable.except('devolucion'))
    assert_nil Policy.review_for(@source, capable.merge('devolucion' => Policy::CONSENT.merge('intentos' => 2)))
    assert_nil Policy.review_for(@source, capable.merge('motivo' => 'no_llamar'))
    assert_equal 'requested', Policy.review_for(@source, @report)
    [nil, false, 1, 'true'].each do |invalid|
      assert_equal 'requested', Policy.review_for(@source, capable.merge('devolucionIA' => invalid))
    end
    human = capable.merge('resultado' => 'traspasada', 'codigo' => 'handoff')
    assert_equal 'requested', Policy.review_for(@source, human)
    assert_equal 'requested', Policy.review_for(@source, capable.merge('motivo' => 'hablar_con_una_persona'))
  end

  def test_destination_binding_survives_a_pause_but_rejects_either_number_changing
    binding = @ai['return_binding']
    @account.flags.clear
    assert_nil Policy.inbound_binding(@source, Number)
    assert_equal binding, Policy.number_binding(@source, Number)
    refute_equal binding, Policy.number_binding(@source, '+12025550177')
    @channel.phone_number = '+12025550188'
    refute_equal binding, Policy.number_binding(@source, Number)
  end

  def test_a_callback_cannot_authorize_another_even_after_routing_to_the_inbound_agent_queue
    @source.meta['ai_callback_source_id'] = 42
    @ai['return_voice_selected'] = true
    assert_nil Policy.inbound_binding(@source, Number)
    assert_nil Policy.review_for(@source, @report.merge('devolucionIA' => true))
    @ai['return_review'] = 'ai_requested'
    @workflow.perform
    assert_empty @channel.targets
    assert_equal 1, Call.rows.length
    refute @source.meta.key?('return_claimed_at')
  end

  def test_concurrent_report_and_terminal_jobs_reserve_once_then_join_dials_once
    4.times.map { Thread.new { @workflow.perform } }.each(&:value)
    assert_equal 2, Call.rows.length
    assert_empty @channel.targets
    outbound = Call.rows.last
    assert_equal outbound.id, @source.meta['return_call_id']
    3.times { Custom::Voice::DialerCustomerLeg.new(call: outbound).dial! }
    assert_equal [Number], @channel.targets
    outbound.status = 'completed'
    @workflow.perform
    assert_equal 2, Call.rows.length
  end

  def test_transfer_reconciles_against_final_outcome
    @account.locale = :es
    @report.merge!('resultado' => 'traspasada', 'codigo' => 'handoff')
    @ai.merge!('status' => 'transferred', 'resultado' => 'traspasada', 'return_review' => Policy.review_for(@source, @report))
    @source.status = 'no_answer'
    @workflow.perform
    assert_equal 2, Call.rows.length
    assert_equal I18n.t('conversations.voice.ai_drop_return', locale: :es, default: I18n.t('conversations.voice.ai_drop_return', locale: :en)),
                 Call.rows.last.notification[:note]
    assert_empty @channel.targets
  end

  def test_agent_exit_while_creating_the_leg_ends_the_actual_sid_and_refuses_late_customer_join
    @workflow.perform
    outbound = Call.rows.last
    controller = Custom::Twilio::VoiceController.new
    controller.define_singleton_method(:twilio_from) { Number }
    refute controller.send(:joining_a_dead_call?, outbound)
    @channel.during_create = lambda do
      refute outbound.mutex.owned?
      refute @source.mutex.owned?
      assert_nil outbound.dialer['customer_call_sid']
      outbound.status = 'no_answer'
      Custom::Voice::Provider::Twilio::ConferenceService.new(call: outbound).end_conference
      assert_nil outbound.closed_sid
    end
    2.times { Custom::Voice::DialerCustomerLeg.new(call: outbound).dial! }
    assert_equal [Number], @channel.targets
    assert_equal 'fake', outbound.closed_sid
    assert controller.send(:joining_a_dead_call?, outbound)
  end

  def test_stale_conference_event_cannot_undo_the_claim_or_lose_the_customer_sid
    @workflow.perform
    outbound = Call.rows.last
    stale = outbound.dup
    leg = Custom::Voice::DialerCustomerLeg.new(call: outbound)
    leg.dial!
    sid = +'CF1'
    def sid.blank? = false
    # Like ActiveRecord, with_lock reloads the current row. A write without
    # that reload would persist the old awaiting_agent metadata.
    stale.define_singleton_method(:with_lock) do |&block|
      super() do
        self.dialer = outbound.dialer
        self.meta = { 'dialer' => dialer }
        block.call
      end
    end
    controller = Custom::Twilio::VoiceController.new
    controller.send(:persist_twilio_conference_sid!, stale, sid)
    assert_equal sid, stale.twilio_conference_sid
    assert_equal 'dialing', stale.dialer['phase']
    assert_equal 'fake', stale.dialer['customer_call_sid']
    stale.meta = {}
    Custom::Voice::CallerPresence.new(call: stale).record_join!
    assert_equal 'fake', stale.meta.dig('dialer', 'customer_call_sid')
    assert Policy.record_status(outbound, 'no_answer') { outbound.mutex.owned? }
    outbound.status = 'no_answer'
    refute Policy.record_status(outbound, 'in_progress') { flunk 'a late status revived a closed callback' }
  end

  def test_source_claim_survives_a_replayed_awaiting_agent_snapshot
    @workflow.perform
    outbound = Call.rows.last
    stale = outbound.dialer.dup
    leg = Custom::Voice::DialerCustomerLeg.new(call: outbound)
    leg.dial!
    outbound.dialer = stale
    leg.dial!
    assert_equal [Number], @channel.targets
    assert_equal 'dialing', outbound.dialer['phase']
    refute outbound.closed
  end

  def run_review
    Custom::Voice::AiDropReturnJob.new.perform(@source.id)
  end

  def missed_transfer
    @report.merge!('resultado' => 'traspasada', 'codigo' => 'handoff', 'motivo' => 'sin_respuesta_en_kb', 'devolucion' => nil)
    @ai.merge!('status' => 'transferred', 'resultado' => 'traspasada', 'motivo' => @report['motivo'],
               'return_review' => Policy.review_for(@source, @report))
    @source.meta['queued_at'] = @source.ended_at - 37
    @inbox.follow_up_agent = OpenStruct.new(id: 44)
  end

  def test_unstaffed_transfer_without_permission_stays_in_staff_review_without_an_agent
    @account.locale = :es
    @report.merge!('resultado' => 'traspasada', 'codigo' => 'handoff', 'devolucion' => nil)
    @ai.merge!('status' => 'transferred', 'resultado' => 'traspasada', 'return_review' => Policy.review_for(@source, @report))
    @source.status = 'no_answer'
    2.times { run_review }
    assert_equal Time.current.to_i, @ai['staff_review_at']
    assert_empty @thread.assignments
    assert_equal 1, @thread.notes.length
    assert_equal I18n.t('conversations.voice.ai_missed_handoff', locale: :es, default: I18n.t('conversations.voice.ai_missed_handoff', locale: :en)),
                 @thread.notes.first
    assert_equal 1, Call.rows.length
  end

  def test_pause_announcement_stays_ineligible_after_resuming_even_with_prior_permission
    @report.merge!('resultado' => 'traspasada', 'codigo' => 'handoff')
    @ai.merge!('status' => 'transferred', 'resultado' => 'traspasada', 'return_review' => Policy.review_for(@source, @report),
               'pause_offered_at' => (Time.current - 60).iso8601)
    @source.status = 'no_answer'
    assert_equal 'requested', @ai['return_review']
    refute @account.brandpatch_inbound_calls_paused?
    @workflow.perform
    assert_equal 1, Call.rows.length
    assert_empty @thread.notes
    assert_empty @channel.targets
  end

  def test_ambiguous_completed_transfer_cannot_dial_even_with_a_request
    @report.merge!('resultado' => 'traspasada', 'codigo' => 'handoff')
    @ai.merge!('status' => 'transferred', 'resultado' => 'traspasada', 'return_review' => Policy.review_for(@source, @report))
    @source.status = 'completed'
    assert_nil @workflow.eligible_number
    2.times { run_review }
    assert_equal Time.current.to_i, @ai['staff_review_at']
    assert_equal 1, @thread.notes.length
    assert_equal 1, Call.rows.length
    assert_empty @channel.targets
  end

  def test_missed_transfer_37_seconds_one_private_review_and_owner_across_competing_jobs
    missed_transfer
    8.times.map { Thread.new { run_review } }.each(&:value)
    assert_equal 'unconfirmed', @ai['handoff_outcome']
    assert_equal 37, @ai['handoff_wait_seconds']
    assert_equal 1, @ai['handoff_note_id']
    assert_equal Time.current.to_i, @ai['staff_review_at']
    assert_equal [44], @thread.assignments
    assert_equal 44, @source.meta['follow_up_agent_id']
    assert_equal 1, @thread.notes.size
    assert_equal 1, Call.rows.size
    assert_empty @channel.targets
    refute @source.meta.key?('return_claimed_at')
  end

  def test_redial_or_staff_response_preempts_recovery_even_after_private_note
    missed_transfer
    Custom::Voice::AiHandoffFollowUp.new(@source).perform
    Call.rows << Call.new(id: 6, account_id: 9, contact_id: 5, created_at: Time.current - 12, status: 'completed')
    run_review
    assert_nil @ai['staff_review_at']
    assert_empty @thread.assignments
    Call.rows.pop
    Message.rows << OpenStruct.new(id: 11, account_id: 9, conversation_id: 40, private: false, message_type: 1,
                                   sender_type: 'User', status: 0, created_at: Time.current - 2)
    run_review
    assert_nil @ai['staff_review_at']
    assert_empty @thread.assignments
    assert_equal 1, @thread.notes.size
    assert_empty @channel.targets
  end

  def test_staff_recovery_waits_for_late_signed_review_and_preserves_existing_owner
    missed_transfer
    @thread.assignee_id = 32
    @ai.delete('return_review')
    run_review
    assert_nil @ai['staff_review_at']
    @ai['return_review'] = Policy.review_for(@source, @report)
    2.times { run_review }
    assert_equal Time.current.to_i, @ai['staff_review_at']
    assert_equal 32, @thread.assignee_id
    assert_empty @thread.assignments
    assert_equal 1, @thread.notes.size
    assert_empty @channel.targets
  end

  def test_replay_after_assignment_failure_keeps_original_review_and_never_calls
    missed_transfer
    @thread.assignment_failed = true
    assert_raises(IOError) { run_review }
    assert_nil @ai['staff_review_at']
    @thread.assignment_failed = false
    2.times { run_review }
    assert_equal [44], @thread.assignments
    assert_equal 1, @thread.notes.size
    assert_equal Time.current.to_i, @ai['staff_review_at']
    assert_empty @channel.targets
  end

  def test_delayed_review_survives_the_callback_deadline_without_authorizing_a_dial
    %w[note requested].each do |review|
      setup
      missed_transfer
      @source.status = 'no_answer'
      @source.created_at -= 7200
      @source.ended_at -= 7200
      @ai['return_review'] = review
      @ai['report_received_at'] = (Time.current - 7200).iso8601
      2.times { run_review }
      assert_equal [44], @thread.assignments
      assert_equal Time.current.to_i, @ai['staff_review_at']
      assert_nil @workflow.eligible_number
      assert_equal 1, Call.rows.size
      assert_empty @channel.targets
    end
  end

  def test_staff_review_ignores_failed_or_automated_sends_but_the_dialer_still_stops
    missed_transfer
    @source.status = 'no_answer'
    Message.rows << OpenStruct.new(id: 11, account_id: 9, conversation_id: 40, private: false, message_type: 1,
                                   sender_type: 'User', status: 3, created_at: Time.current - 2)
    Message.rows << OpenStruct.new(id: 12, account_id: 9, conversation_id: 40, private: false, message_type: 1,
                                   sender_type: 'User', status: 0, automated: true, created_at: Time.current - 2)
    @ai['return_review'] = 'requested'
    assert_nil @workflow.eligible_number
    run_review
    assert_equal [44], @thread.assignments
    assert_nil @source.meta['return_claimed_at']
    assert_empty @channel.targets
  end

  def test_staff_recovery_excludes_joined_invalid_and_cancelled_handoffs
    [
      -> { @source.update!(joined: true, accepted_by_agent_id: 7, accepted_broadcast_at: @source.ended_at - 2) },
      -> { @source.ring = 'answered' }, -> { @source.accepted_by_agent_id = 8 },
      -> { @source.resolved = true }, -> { @thread[:open?] = false }, -> { @thread.assignee_agent_bot_id = 12 },
      -> { @source.ended_at += 15 }, -> { @ai['report_received_at'] = 'bad' }, -> { @source.meta['return_claimed_at'] = Time.current.to_i },
      -> { @source.meta['return_call_id'] = 55 }, -> { @source.meta['ai_callback_source_id'] = 23 },
      -> { @source.status = 'failed' }, -> { @ai['motivo'] = 'no_llamar' }, -> { @thread.contact_inbox.source_id = '+12025550123' },
      -> { @contact.custom_attributes['no_llamar'] = true }, -> { @contact[:blocked?] = true }, -> { @ai.delete('return_binding') },
      -> { @account[:brandpatch_inbound_calls_paused?] = true }, -> { @account.flags.clear },
      -> { @ai['pause_offered_at'] = (Time.current - 60).iso8601 },
      -> { Contact.rows << OpenStruct.new(id: 55, account_id: 9, phone_number: Number) }
    ].each_with_index do |change, index|
      setup
      missed_transfer
      change.call
      run_review
      assert_nil @ai['staff_review_at'], "scenario #{index}"
      assert_empty @thread.assignments
      assert_empty @channel.targets
      assert_equal 1, Call.rows.size
    end
  end

  def test_no_answer_with_permission_can_reserve_only_one_staff_callback_instead_of_a_queue_entry
    missed_transfer
    @source.status = 'no_answer'
    @ai['return_review'] = Policy.review_for(@source, @report.merge('devolucion' => Policy::CONSENT))
    5.times.map { Thread.new { run_review } }.each(&:value)
    assert_nil @ai['staff_review_at']
    assert_empty @thread.assignments
    assert_equal 2, Call.rows.size
    outbound = Call.rows.last
    3.times { Custom::Voice::DialerCustomerLeg.new(call: outbound).dial! }
    assert_equal [Number], @channel.targets
  end

  def test_phone_collision_blocks_only_within_this_account_and_is_rechecked_at_join
    duplicate = OpenStruct.new(id: 52, account_id: 9, phone_number: Number)
    Contact.rows << duplicate
    @workflow.perform
    assert_equal 1, Call.rows.length
    refute @source.meta.key?('return_claimed_at')

    duplicate.account_id = 10
    @workflow.perform
    assert_equal 2, Call.rows.length
    Contact.rows << OpenStruct.new(id: 53, account_id: 9, phone_number: Number)
    outbound = Call.rows.last
    Custom::Voice::DialerCustomerLeg.new(call: outbound).dial!
    assert_equal 'return_suppressed', outbound.dialer['end_reason']
    assert_empty @channel.targets
  end

  def test_unsafe_states_fail_closed_initially_and_on_agent_join
    changes = [
      -> { @account.flags.clear }, -> { @account.flags.delete('auto_dialer_brandpatch') },
      -> { @account.flags.delete('ai_drop_return_brandpatch') }, -> { @account[:brandpatch_inbound_calls_paused?] = true },
      -> { @channel[:training?] = true }, -> { @channel[:sms?] = false }, -> { @channel[:voice_enabled?] = false },
      -> { @thread[:open?] = false }, -> { @contact[:blocked?] = true }, -> { @contact.custom_attributes['do_not_call'] = true },
      -> { @source.resolved = true }, -> { @source.started_at = Time.current - 80 }, -> { @source.end_reason = 'agent_hangup' },
      -> { @thread.contact_inbox.source_id = @contact.phone_number = '+12025550188' },
      -> { @source.accepted_by_agent_id = 99 }, -> { @source.ring = 'answered' }, -> { @source.status = 'in_progress' },
      -> { @source.ended_at -= 300 }, -> { @source.ended_at += 25 }, -> { @ai['report_received_at'] = 'bad' },
      -> { @ai['motivo'] = 'no_llamar' }, -> { @ai['resultado'] = 'resuelta' }, -> { @ai.delete('return_binding') },
      -> { @ai['pause_offered_at'] = (Time.current - 60).iso8601 },
      -> { Call.rows << Call.new(id: 3, account_id: 9, contact_id: 5, created_at: Time.current - 200, status: 'ringing') },
      -> { Call.rows << Call.new(id: 3, account_id: 9, contact_id: 5, created_at: Time.current - 3, status: 'completed') },
      -> { Call.rows << Call.new(id: 3, account_id: 9, contact_id: 5, created_at: Time.current - 200, status: 'completed', opt_out: true) },
      -> { Message.rows << OpenStruct.new(id: 30, account_id: 9, conversation_id: 40, private: false, created_at: Time.current - 2) },
      -> { Message.rows << OpenStruct.new(id: 31, account_id: 9, conversation_id: 40, private: true, sender_type: 'AgentBot', opt_out: true) }
    ]
    changes.each_with_index do |change, i|
      setup
      change.call
      assert_nil @workflow.eligible_number, "before reservation #{i}"
      setup
      @workflow.perform
      outbound = Call.rows.last
      change.call
      Custom::Voice::DialerCustomerLeg.new(call: outbound).dial!
      assert_empty @channel.targets, "at join #{i}"
      assert outbound.closed
    end
  end

  def test_provider_mismatch_or_active_leg_never_reserves_an_agent
    { direction: 'outbound', from: '+12025550188', to: '+12025550181', status: 'in-progress', end_time: nil }.each do |field, value|
      setup
      @leg[field] = value
      @workflow.perform
      assert_equal 1, Call.rows.length
    end
    setup
    @channel.client.define_singleton_method(:calls) { |_| raise Twilio::REST::TwilioError }
    @workflow.perform
    assert_equal 1, Call.rows.length
  end

  def test_delayed_join_or_unlinked_outbound_is_suppressed
    invalid = [->(call) { call.dialer['requested_at'] -= 16 }, ->(call) { call.contact_id += 1 }, ->(_) { @source.meta.delete('return_call_id') }]
    invalid.each do |edit|
      setup
      @workflow.perform
      outbound = Call.rows.last
      edit.call(outbound)
      Custom::Voice::DialerCustomerLeg.new(call: outbound).dial!
      assert_empty @channel.targets
      assert_equal 'failed', outbound.status
    end
  end

  def test_existing_lead_path_ignores_api_metadata
    lead = Call.new(id: 3, inbox: @inbox, status: 'ringing', contact: @contact, provider_call_id: 'dialer-3', mutex: Mutex.new,
                    dialer: { 'phase' => 'awaiting_agent', 'metadata' => { 'return_source_id' => @source.id } })
    2.times { Custom::Voice::DialerCustomerLeg.new(call: lead).dial! }
    assert_equal [Number], @channel.targets
    refute @source.meta.key?('return_claimed_at')
  end

  def test_existing_lead_with_a_cleared_phone_still_uses_the_ordinary_provider_path
    @contact.phone_number = nil
    lead = Call.new(id: 3, inbox: @inbox, status: 'ringing', contact: @contact, provider_call_id: 'dialer-3', mutex: Mutex.new,
                    dialer: { 'phase' => 'awaiting_agent' })
    Custom::Voice::DialerCustomerLeg.new(call: lead).dial!
    assert_equal [nil], @channel.targets
    assert_equal 'dialing', lead.dialer['phase']
    refute lead.dialer.key?('end_reason')
  end

  def test_unknown_create_result_and_unknown_provider_response_never_repeat
    @inbox.uncertain = true
    assert_raises(IOError) { @workflow.perform }
    @inbox.uncertain = false
    @workflow.perform
    assert_equal 1, Call.rows.length
    setup
    @workflow.perform
    @channel.timeout = true
    leg = Custom::Voice::DialerCustomerLeg.new(call: Call.rows.last)
    assert_raises(IOError) { leg.dial! }
    leg.dial!
    assert_equal [Number], @channel.targets
  end

  def test_unavailable_agent_leaves_context_without_a_second_attempt
    @account.locale = :es
    @inbox.unavailable = true
    @workflow.perform
    @inbox.unavailable = false
    @workflow.perform
    assert_equal 1, @thread.notes.length
    assert_equal I18n.t('conversations.voice.ai_return_unavailable', locale: :es, default: I18n.t('conversations.voice.ai_return_unavailable', locale: :en)),
                 @thread.notes.first
    assert_equal 1, Call.rows.length
  end

  def test_late_ai_report_survives_terminal_status_and_first_close_wins
    @source.status = 'ringing'
    @source.define_singleton_method(:with_lock) do |&commit|
      mutex.synchronize do
        self.meta = meta.merge('ai' => meta.fetch('ai').merge('return_review' => 'requested'))
        commit.call
      end
    end
    @ai.delete('return_review')
    assert Policy.record_status(@source, 'completed') {
      assert @source.mutex.owned?
      @source.update!(status: 'completed', meta: @source.meta.merge('ended_at' => Time.current.to_i))
    }
    assert_equal 'requested', @source.meta.dig('ai', 'return_review')
    refute Policy.record_status(@source, 'no_answer') { flunk 'second close' }
    ordinary = Call.new(meta: {})
    assert Policy.record_status(ordinary, 'completed') { true }
  end
end
