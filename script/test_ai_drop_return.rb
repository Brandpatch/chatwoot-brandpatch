# frozen_string_literal: true

# Standalone offline contract test. Run with ruby script/test_ai_drop_return.rb.
# Do not load Rails, credentials, workers or a Twilio client.
abort 'Run in an isolated process' if defined?(Rails)
require 'minitest/autorun'
require 'json'
require 'openssl'
require 'ostruct'
require 'socket'
require 'time'
require 'timeout'
require 'yaml'

ENV['VOICE_AI_SHARED_SECRET'] = 'offline-fixture'
ENV['AI_DROP_RETURN_SCOPE'] = 'all'
ENV.delete('AI_VOICE_CALLBACK_INBOX_IDS')
class Time
  def self.current = Time.utc(2025, 1, 1, 12) + @elapsed.to_i + Thread.current[:clock_offset].to_i
  def self.advance(seconds) = @elapsed = @elapsed.to_i + seconds
  def self.zone = self
end

class Integer
  def seconds = self
  def minutes = self * 60
end

class String
  def present? = !strip.empty?
end

class NilClass
  def present? = false
end

class ApplicationJob
  def self.queue_as(*) = nil
  def self.perform_later(*) = nil
  def self.set(wait:) = OpenStruct.new.tap { |job| job.define_singleton_method(:perform_later) { |id| [wait, id] } }
end

class ApplicationController
  attr_accessor :request, :params
  def self.skip_before_action(*) = nil
  def self.before_action(name, *) = @guard = name
  def self.guard = @guard
  def head(status) = status
  def self.delegate(*) = nil
end

module ActiveSupport
  SecurityUtils = OpenSSL
end

module I18n
  LOCALES = %w[en es].to_h do |lang|
    [lang, YAML.load_file(File.expand_path("../config/locales/#{lang}.yml", __dir__), aliases: true).fetch(lang)]
  end

  def self.t(key, locale:, default: nil, **) = LOCALES.fetch(locale.to_s).dig(*key.split('.')) || default
end

module Twilio
  module REST
    TwilioError = Class.new(StandardError)
    class RestError < TwilioError
      attr_accessor :status_code
    end
  end
end

module Faraday
  TimeoutError = Class.new(StandardError)
  ConnectionFailed = Class.new(StandardError)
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
  def where(condition = nil, **attributes)
    if condition == "calls.meta #>> '{ai,callback_consent}' IS NOT NULL"
      return Rows.new(select { |row| row.meta&.dig('ai', 'callback_consent') })
    end

    return self if attributes.empty?

    Rows.new(select { |row| attributes.all? { |k, v| Array === v ? v.include?(row[k]) : v === row[k] } })
  end

  def order(created_at:, id:) = sort_by { |row| [row.created_at, row.id] }.reverse
  def not(id:) = Rows.new(reject { |row| Array(id).include?(row.id) })
  def active = Rows.new(reject(&:terminal?))
  def chat = where(private: false)
  def exists?(condition = nil)
    return any? unless condition
    return any?(&:opt_out) unless condition.first.include?('callback_consent')

    any? do |row|
      ai = row.meta&.dig('ai') || {}
      consent = ai['callback_consent'] || {}
      refusal = consent[consent['revoked_by'] ? 'caller_revoked_at' : 'revoked_at']
      row.opt_out || ai['motivo'] == 'no_llamar' || consent['do_not_call'] || (refusal && refusal >= condition.last)
    end
  end
end

# Load the real signed-report claim without loading Active Record.
class ApplicationRecord < OpenStruct
  class << self
    attr_accessor :table_name
    def store_accessor(*) = nil
    def enum(*) = nil
    def belongs_to(*) = nil
    def has_one_attached(*) = nil
    def validates(*) = nil
    def scope(*) = nil
  end
end

require_relative '../custom/app/models/custom/call'

module Custom
  class HandoffAssignmentJob
    def self.schedule(_conversation_id, _created_at, call_id:) = nil
  end

  class Call
    class << self
      attr_accessor :rows

      def uncached = yield
      def twilio = self
      def find_by(**attrs) = rows.where(**attrs).first
      def where(**attrs) = rows.where(**attrs)
    end

    def with_lock(&block) = mutex.synchronize(&block)
    def update!(**attrs) = attrs.each { |key, value| self[key] = value }
    def terminal? = %w[completed no_answer failed].include?(status)
    def ringing? = status == 'ringing'
    def ai? = !!ai_status
    def ai_status = meta.dig('ai', 'status')
    def ai_resultado = meta.dig('ai', 'resultado')
    def merge_ai!(attrs) = update!(meta: meta.merge('ai' => meta.fetch('ai').merge(attrs.transform_keys(&:to_s))))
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
    def find_by(**attrs) = rows.where(**attrs).first
    def where(**attrs) = rows.where(**attrs)
  end
end

class Contact
  class << self
    attr_accessor :rows
    def find_by(**attrs) = rows.where(**attrs).first
    def where(**attrs) = rows.where(**attrs)
  end
end

class ReportingEvent
  def self.exists?(**) = Custom::Call.rows.first.resolved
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
require_relative '../custom/app/services/custom/voice/ai_callback_consent'
require_relative '../custom/app/jobs/custom/voice/ai_report_job'
require_relative '../custom/app/services/custom/voice/ai_voice_callback'
require_relative '../custom/app/services/custom/voice/ai_handoff_follow_up'
require_relative '../custom/app/services/custom/voice/language_menu_hangup_follow_up'
require_relative '../custom/app/services/custom/voice/dialer_call_builder'
require_relative '../custom/app/services/custom/voice/dialer_customer_leg'
require_relative '../custom/app/services/custom/voice/caller_presence'
require_relative '../custom/app/controllers/custom/twilio/voice_controller'
require_relative '../custom/app/controllers/custom/voice_ai/reports_controller'

# Keep the real policy, claim and SID binding. Isolate the two boundaries
# that would otherwise contact a provider or create a Rails message.
class Custom::Voice::AiVoiceCallback
  private

  def create_leg(number)
    raise 'dial inside transaction' if source.mutex.owned?

    channel.targets << number
    OpenStruct.new(sid: 'CA' + '8' * 32)
  end

  def create_call!(sid)
    outbound = Custom::Call.new(id: 98, provider_call_id: sid, mutex: Mutex.new, status: 'ringing', account_id: source.account_id,
                                inbox_id: source.inbox_id, contact_id: source.contact_id, conversation_id: source.conversation_id,
                                meta: { 'ai_callback_source_id' => source.id, 'ai' => {} }, created_at: Time.current)
    Custom::Call.rows << outbound
    source.update!(meta: source.meta.merge('return_call_id' => outbound.id))
    outbound
  end
end

class AiDropReturnTest < Minitest::Test
  Policy = Custom::Voice::AiDropReturn
  Consent = Custom::Voice::AiCallbackConsent
  ReviewJob = Custom::Voice::AiDropReturnJob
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
                             contact_inbox: OpenStruct.new(source_id: Number), notes: [])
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

  def with_voice
    @source.provider_call_id = 'CA' + '1' * 32
    @report.merge!('callSid' => @source.provider_call_id, 'devolucionIA' => true)
    @account.flags << 'ai_voice_callback_brandpatch'
    ENV['AI_VOICE_CALLBACK_INBOX_IDS'] = '3'
    ENV['VOICE_AI_STREAM_URL'] = 'wss://fixture.example/stream'
    @channel.define_singleton_method(:ai_takes?) { |_| true }
    @ai['return_binding'] = Policy.inbound_binding(@source, Number)
    @ai['return_voice_selected'] = true
    @ai['return_review'] = Policy.review_for(@source, @report)
    yield
  ensure
    ENV.delete('AI_VOICE_CALLBACK_INBOX_IDS')
    ENV.delete('VOICE_AI_STREAM_URL')
  end

  def run_review
    Custom::Voice::AiDropReturnJob.new.perform(@source.id)
  end

  def prepare_grant
    @recording = Call.new(@source.to_h.merge(id: 9, created_at: Time.current - 460, ended_at: Time.current.to_i - 380, mutex: Mutex.new,
                                            brandpatch_ai_recording: OpenStruct.new(attached?: true, blob: OpenStruct.new(id: 90)),
                                            provider_call_id: 'CA' + '9' * 32,
                                            meta: { 'ai' => { 'segundos' => 80 } }))
    @recording.meta['ai']['return_binding'] = Policy.inbound_binding(@recording, @contact.phone_number)
    Call.rows << @recording
    @grant = Consent.new(@recording)
    @authorization = { admin_id: 5, scope: Consent::SCOPE, recording_second: 45, expires_at: Time.current.to_i + 600 }
    @standing = @report.except('devolucion', 'devolucionIA').merge('devolucionPrevia' => true)
    @verifier = Consent.new(@source)
  end

  def attest
    Thread.current[:clock_offset] = -360
    assert @grant.record!(**@authorization)
  ensure
    Thread.current[:clock_offset] = nil
  end

  def process_standing
    @ai.delete('return_review')
    @ai['return_consent_id'] = @verifier.active_id
    attributes = Custom::Voice::AiReportJob.new.send(:ai_attributes, @source, @standing)
    @source.merge_ai!(attributes)
    @ai = @source.meta['ai']
    assert_equal 'ai_requested', @ai['return_review']
    assert @ai['return_saved']
  end

  def test_standing_consent_cannot_be_inferred_or_applied_to_an_older_call
    with_voice do
      prepare_grant
      @contact.custom_attributes['callback_consent'] = true
      assert_nil @verifier.active_id
      assert_nil Policy.review_for(@source, @standing)
      refute @grant.record!(**@authorization.merge(scope: 'si_se_corta'))
      [nil, '1', -1, 80, 1.0].each { |offset| refute @grant.record!(**@authorization.merge(recording_second: offset)) }
      [nil, '121', Time.current.to_i, Time.current.to_i + Consent::MAX_SECONDS].each do |deadline|
        refute @grant.record!(**@authorization.merge(expires_at: deadline))
      end
      @recording.brandpatch_ai_recording[:attached?] = false
      refute @grant.record!(**@authorization)
      @recording.brandpatch_ai_recording[:attached?] = true
      assert @grant.record!(**@authorization)
      assert_nil @verifier.active_id
      @ai['return_consent_id'] = @recording.id
      assert_nil Policy.review_for(@source, @standing)
    end
  end

  def test_only_a_bound_recorded_permission_and_unambiguous_signed_interruption_dial_once
    with_voice do
      prepare_grant
      attest
      assert_nil Policy.review_for(@source, @standing), 'cannot add permission after stream admission'
      process_standing
      assert_equal @recording.id, @ai['return_consent_id']
      assert_nil @verifier.stream_token(Number, '+12025550127')
      assert_nil @verifier.stream_token('+12025550126', @leg.to)
      plaintext = "return-opt-in:#{@source.provider_call_id}:#{Number}:#{@leg.to}"
      assert_equal OpenSSL::HMAC.hexdigest('SHA256', 'offline-fixture', plaintext), @verifier.stream_token(Number, @leg.to)
      { 'devolucion' => Policy::CONSENT, 'devolucionIA' => true, 'motivo' => 'no_llamar', 'revocarDevolucion' => true,
        'canal' => 'whatsapp', 'revisionInterrupcion' => true, 'devolucionPrevia' => 'true', 'codigo' => 'hangup' }.each do |key, value|
        assert_nil Policy.review_for(@source, @standing.merge(key => value))
      end
      assert_nil Policy.review_for(@source, @standing.except('devolucionPrevia'))
      assert_nil Policy.review_for(@source, @standing.merge('resultado' => 'traspasada', 'codigo' => 'handoff'))
      10.times.map { Thread.new { run_review } }.each(&:value)
      assert_equal [Number], @channel.targets
      assert_equal 98, @source.meta['return_call_id']
    end
  end

  def test_stream_failure_can_recover_after_an_automatic_fallback_only_if_staff_never_joined
    with_voice do
      prepare_grant
      attest
      process_standing
      @ai.merge!('status' => 'failed', 'returned_at' => (Time.current - 44).iso8601)
      @source.status = 'no_answer'
      assert_nil @workflow.eligible_number(review: 'ai_requested'), 'requires final review'
      @ai['handoff_outcome'] = 'unconfirmed'
      [[:ring, 'answered'], [:accepted_by_agent_id, 30], [:started_at, Time.current - 45]].each do |key, value|
        @source[key] = value
        assert_nil @workflow.eligible_number(review: 'ai_requested')
        @source[key] = nil
      end
      { 'handoff_outcome' => 'connected', 'return_saved' => false, 'codigo' => 'handoff', 'resultado' => 'traspasada',
        'motivo' => 'hablar_con_una_persona', 'pause_offered_at' => (Time.current - 43).iso8601 }.each do |key, value|
        previous = @ai[key]
        @ai[key] = value
        assert_nil @workflow.eligible_number(review: 'ai_requested'), key
        @ai[key] = previous
      end
      @leg.status = 'in-progress'
      assert_equal [15, 1], run_review
      assert_empty @channel.targets
      @leg.status = 'completed'
      Time.advance(15)
      2.times { run_review }
      assert_equal [Number], @channel.targets
    end
  end

  def test_saved_consent_can_expire_or_be_revoked_before_the_return_or_while_ringing
    with_voice do
      prepare_grant
      attest
      process_standing
      assert_equal Number, @workflow.eligible_number(review: 'ai_requested')
      @recording.brandpatch_ai_recording[:attached?] = false
      assert_nil @workflow.eligible_number(review: 'ai_requested')
      @recording.brandpatch_ai_recording[:attached?] = true
      @recording.brandpatch_ai_recording.blob.id = 91
      assert_nil @verifier.active_id
      @recording.brandpatch_ai_recording.blob.id = 90
      @contact.custom_attributes['no_llamar'] = true
      assert_nil @verifier.stream_token(Number, @leg.to)
      @contact.custom_attributes.delete('no_llamar')
      @account[:brandpatch_inbound_calls_paused?] = true
      assert_nil @verifier.stream_token(Number, @leg.to)
      @account[:brandpatch_inbound_calls_paused?] = false
      Thread.current[:clock_offset] = 601
      assert_nil @verifier.active_id
      Thread.current[:clock_offset] = nil
      assert @grant.revoke!(admin_id: 5)
      refute @grant.record!(**@authorization), 'cannot replay old permission'
      assert_nil Policy.review_for(@source, @standing)
      assert_nil @workflow.eligible_number(review: 'ai_requested')
      run_review
      assert_empty @channel.targets
    ensure
      Thread.current[:clock_offset] = nil
    end
  end

  def test_standing_permission_is_bound_to_customer_service_line_and_evidence_call
    with_voice do
      prepare_grant
      attest
      process_standing
      [[:account_id, 11], [:inbox_id, 4], [:contact_id, 12], [:provider_call_id, 'CA' + '7' * 32],
       [:incoming?, false], [:twilio?, false]].each do |attribute, value|
        previous = @recording[attribute]
        @recording[attribute] = value
        assert_nil @verifier.active_id
        assert_nil Policy.review_for(@source, @standing)
        @recording[attribute] = previous
      end
      @channel.phone_number = '+12025550165'
      assert_nil @verifier.active_id
      @channel.phone_number = @leg.to
      @contact.phone_number = '+12025550166'
      assert_nil @verifier.active_id
      @contact.phone_number = Number
      @recording.meta['ai_callback_source_id'] = 42
      assert_nil @verifier.active_id
      @recording.meta.delete('ai_callback_source_id')
      assert @verifier.current?
    end
  end

  def test_standing_withdrawal_does_not_invalidate_a_separate_one_call_request_or_reenroll_the_caller
    with_voice do
      prepare_grant
      attest
      @ai['return_consent_id'] = @verifier.active_id
      assert @grant.revoke!(admin_id: 5)
      assert_nil Policy.review_for(@source, @standing)
      attributes = Custom::Voice::AiReportJob.new.send(:ai_attributes, @source, @report)
      assert_equal 'ai_requested', attributes['return_review']
      refute attributes.key?('return_saved')
      @source.merge_ai!(attributes)
      2.times { run_review }
      assert_equal [Number], @channel.targets
      assert_nil @verifier.active_id
    end
  end

  def test_late_signed_refusal_survives_replay_and_stale_report_processing
    @ai.delete('report_received_at')
    assert @source.claim_ai_report!('colgo_cliente')
    received = @source.meta.dig('ai', 'report_received_at')
    at = Time.current.to_i
    refute @source.claim_ai_report!('resuelta', revoke_callback: true)
    Time.advance(1)
    refute @source.claim_ai_report!('resuelta', revoke_callback: true)
    assert_equal received, @source.meta.dig('ai', 'report_received_at')
    assert_equal 'colgo_cliente', @source.ai_resultado
    assert_equal at, @source.meta.dig('ai', 'callback_consent', 'revoked_at')
    refute @source.claim_ai_report!('error', do_not_call: true)
    attrs = Custom::Voice::AiReportJob.new.send(:ai_attributes, @source, @report.merge('motivo' => nil))
    refute attrs.key?('return_review')
    @source.merge_ai!(attrs)
    assert @source.meta.dig('ai', 'callback_consent', 'do_not_call')
    run_review
    refute @source.meta.key?('return_claimed_at')
    assert_empty @channel.targets
  end

  def receive_report(report, signed: true)
    controller = Custom::VoiceAi::ReportsController.new
    body = JSON.generate(report)
    digest = OpenSSL::HMAC.hexdigest('SHA256', 'offline-fixture', body)
    headers = signed ? { 'X-Voice-Signature' => "sha256=#{digest}" } : {}
    controller.request = OpenStruct.new(raw_post: body, headers: headers)
    controller.send(controller.class.guard) || controller.create
  end

  def test_signed_permanent_refusal_keeps_the_primary_reason_and_applies_to_future_inboxes
    ['hablar_con_una_persona', 'reembolso', nil].each do |reason|
      setup
      @ai.delete('report_received_at')
      @ai.delete('return_review')
      report = @report.except('devolucion').merge('revocarDevolucion' => true, 'noLlamarPermanente' => true, 'motivo' => reason)
      assert_equal :unauthorized, receive_report(report, signed: false)
      refute @source.meta.dig('ai', 'callback_consent')
      assert_equal :accepted, receive_report(report)
      assert @source.meta.dig('ai', 'callback_consent', 'do_not_call')
      job = Custom::Voice::AiReportJob.new
      @source.merge_ai!(job.send(:ai_attributes, @source, report))
      assert @source.meta.dig('ai', 'motivo') == reason
      job.send(:add_note!, @source, report)
      assert_includes @thread.notes.last, I18n.t('conversations.voice.ai_report.no_callback', locale: :en)
      @source.inbox_id = 30
      assert Policy.opted_out?(@contact, since: Time.current + 86_400)
    end
  end

  def test_permanent_signal_requires_the_normal_channel_and_both_booleans_unless_the_reason_is_no_llamar
    report = @report.merge('revocarDevolucion' => true, 'noLlamarPermanente' => true)
    [{ 'canal' => 'whatsapp' }, { 'revocarDevolucion' => 'true' }, { 'noLlamarPermanente' => 'true' }].each do |change|
      setup
      assert_equal :ok, receive_report(report.merge(change))
      refute Policy.opted_out?(@contact, since: Time.current + 86_400)
    end
    assert_equal :ok, receive_report(@report.merge('motivo' => 'no_llamar'))
    assert Policy.opted_out?(@contact, since: Time.current + 86_400)
  end

  def test_corrected_report_replaces_callback_advice_once_in_the_original_private_notes
    @ai.merge!('report_note_id' => 10, 'return_unavailable_note_id' => 11)
    ["AI result.\nCall the customer.", 'The caller requested a callback.'].each_with_index do |content, index|
      note = OpenStruct.new(id: 10 + index, conversation_id: 4, account_id: 9, private: true, content: content, writes: 0)
      note.define_singleton_method(:update!) { |content:| self.content = content; self.writes += 1 }
      Message.rows << note
    end
    refusal = @report.except('devolucion').merge('revocarDevolucion' => true)
    2.times { assert_equal :ok, receive_report(refusal) }
    assert_equal [1, 1], Message.rows.map(&:writes)
    assert_equal ['AI result.', I18n.t('conversations.voice.ai_report.no_callback', locale: :en)], Message.rows.map(&:content)
    assert_empty @thread.notes
  end

  def test_signed_withdrawal_on_an_older_call_vetoes_pending_requests_across_inboxes
    with_voice do
      prepare_grant
      attest
      process_standing
      old = Call.new(@source.to_h.merge(id: 19, inbox_id: 8, created_at: Time.current - 800, meta: { 'ai' => {} }))
      Call.rows << old
      assert @verifier.current?
      assert old.claim_ai_report!('resuelta', revoke_callback: true)
      refute @verifier.current?
      @ai.delete('return_saved')
      assert_nil @workflow.eligible_number(review: 'ai_requested')
      run_review
      assert_empty @channel.targets
      old.account_id = 10
      assert_equal Number, @workflow.eligible_number(review: 'ai_requested')
    end
  end

  def test_new_contact_opt_out_beats_the_loaded_association_when_an_agent_joins
    @workflow.perform
    outbound = Call.rows.last
    Contact.rows[0] = OpenStruct.new(@contact.to_h.merge(custom_attributes: { 'no_llamar' => true }))
    Custom::Voice::DialerCustomerLeg.new(call: outbound).dial!
    assert_equal 'return_suppressed', outbound.dialer['end_reason']
    assert_empty @channel.targets
  end

  def test_a_new_explicit_request_after_withdrawal_still_respects_a_do_not_call_instruction
    prior = Call.new(@source.to_h.merge(id: 9, created_at: Time.current - 800,
                                       meta: { 'ai' => { 'callback_consent' => { 'revoked_at' => @source.created_at.to_i - 1 } } }))
    Call.rows << prior
    assert_equal Number, @workflow.eligible_number
    prior.meta['ai']['motivo'] = 'no_llamar'
    assert_nil @workflow.eligible_number
  end

  def test_caller_withdraws_a_one_time_request_while_ringing
    with_voice do
      run_review
      outbound = Call.rows.last
      assert_equal [Number], @channel.targets
      refute @source.claim_ai_report!('colgo_cliente', revoke_callback: true)
      payload = { CallStatus: 'in-progress', CallSid: outbound.provider_call_id, AnsweredBy: 'human', To: Number }
      assert_nil Custom::Voice::AiVoiceCallback.new(@source).answer!(payload)
      assert_equal 'no_answer', outbound.status
      refute outbound.ai?
    end
  end

  def test_staff_are_not_advised_to_call_after_a_chat_refusal
    @inbox.define_singleton_method(:unavailable) do
      Message.rows << OpenStruct.new(id: 42, account_id: 9, conversation_id: 40, private: true, sender_type: 'AgentBot', opt_out: true)
      true
    end
    @workflow.perform
    assert_empty @thread.notes
    job = Custom::Voice::AiReportJob.new
    job.send(:add_note!, @source, @report.merge('resumen' => 'Call the customer back'))
    assert_includes @thread.notes.pop, I18n.t('conversations.voice.ai_report.no_callback', locale: :en)
    @thread.assigned_entity = OpenStruct.new(blank?: false)
    @source.meta = {}
    @source.routing_deferred = true
    @account.locale = :es
    Custom::Voice::LanguageMenuHangupFollowUp.new(call: @source).perform
    assert_equal [I18n.t('conversations.voice.language_menu_hangup_no_callback', locale: :en)], @thread.notes
  end

  def test_rejects_an_earlier_recording_after_withdrawal_even_if_an_admin_submits_it_later
    with_voice do
      prepare_grant
      attest
      assert @grant.revoke!(admin_id: 5)
      @ai['segundos'] = 120
      @source.brandpatch_ai_recording = OpenStruct.new(attached?: true, blob: OpenStruct.new(id: 91))
      refute @verifier.record!(**@authorization)
      assert_nil @verifier.active_id
    end
  end

  def test_revocation_during_provider_read_prevents_dial_without_spending_a_claim
    with_voice do
      prepare_grant
      attest
      process_standing
      grant = @grant
      leg = @leg
      @channel.client.define_singleton_method(:calls) do |_|
        grant.revoke!(admin_id: 5)
        OpenStruct.new(fetch: leg)
      end
      2.times { run_review }
      assert_nil @source.meta['return_claimed_at']
      assert_empty @channel.targets
    end
  end

  def test_saved_permission_expiring_or_revoked_after_submission_prevents_pickup
    %i[expiry revocation].each do |event|
      setup
      with_voice do
        prepare_grant
        @authorization[:expires_at] = Time.current.to_i + 10
        attest
        process_standing
        run_review
        outbound = Call.rows.last
        assert_equal [Number], @channel.targets
        event == :expiry ? Time.advance(10) : @grant.revoke!(admin_id: 5)
        payload = { CallStatus: 'in-progress', CallSid: outbound.provider_call_id, AnsweredBy: 'human', To: Number }
        assert_nil Custom::Voice::AiVoiceCallback.new(@source).answer!(payload)
        assert_equal 'no_answer', outbound.status
        refute outbound.ai?
        run_review
        assert_equal [Number], @channel.targets
      end
    end
  end

  def test_rejection_on_an_outbound_return_prevents_future_use_of_the_grant
    with_voice do
      prepare_grant
      attest
      process_standing
      latest = Call.new(@source.to_h.merge(id: 12, created_at: Time.current - 10, incoming?: false, outgoing?: true,
                                          meta: { 'ai' => { 'callback_consent' => { 'revoked_at' => Time.current.to_i } } }))
      Call.rows << latest
      assert_nil @verifier.active_id
      assert_nil Policy.review_for(@source, @standing)
      run_review
      assert_empty @channel.targets
    end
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
    controller.params = { From: 'client:agent-50-account-9' }
    refute controller.send(:joining_a_dead_call?, outbound)
    controller.params = { From: @channel.phone_number, To: Number, CallSid: 'fake', dialer_sid: outbound.provider_call_id }
    assert controller.send(:joining_a_dead_call?, outbound)
    @channel.during_create = lambda do
      refute outbound.mutex.owned?
      refute @source.mutex.owned?
      assert_nil outbound.dialer['customer_call_sid']
      refute controller.send(:joining_a_dead_call?, outbound)
      outbound.status = 'no_answer'
      Custom::Voice::Provider::Twilio::ConferenceService.new(call: outbound).end_conference
      assert_nil outbound.closed_sid
    end
    2.times { Custom::Voice::DialerCustomerLeg.new(call: outbound).dial! }
    assert_equal [Number], @channel.targets
    assert_equal 'fake', outbound.closed_sid
    assert controller.send(:joining_a_dead_call?, outbound)
  end

  def test_customer_pickup_rechecks_the_claim_and_contact_without_changing_sales_or_manual_calls
    @workflow.perform
    outbound = Call.rows.last
    Custom::Voice::DialerCustomerLeg.new(call: outbound).dial!
    outbound.status = 'in_progress'
    controller = Custom::Twilio::VoiceController.new
    params = { From: @channel.phone_number, To: Number, CallSid: 'fake', dialer_sid: outbound.provider_call_id }
    { To: '+12025550100', CallSid: 'other', dialer_sid: 'other' }.each do |key, value|
      controller.params = params.merge(key => value)
      assert controller.send(:joining_a_dead_call?, outbound)
    end
    controller.params = params
    refute controller.send(:joining_a_dead_call?, outbound)
    assert_equal :ok, receive_report(@report.except('devolucion').merge('revocarDevolucion' => true))
    assert controller.send(:joining_a_dead_call?, outbound)
    assert_equal [Number], @channel.targets
    [nil, { 'phase' => 'dialing' }].each do |dialer|
      outbound.dialer = dialer
      refute controller.send(:joining_a_dead_call?, outbound)
    end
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

  def test_unstaffed_transfer_without_permission_only_leaves_a_private_note
    @account.locale = :es
    @report.merge!('resultado' => 'traspasada', 'codigo' => 'handoff', 'devolucion' => nil)
    @ai.merge!('status' => 'transferred', 'resultado' => 'traspasada', 'return_review' => Policy.review_for(@source, @report))
    @source.status = 'no_answer'
    2.times { ReviewJob.new.perform(@source.id) }
    assert_equal 1, @thread.notes.length
    assert_equal 'unconfirmed', @source.meta.dig('ai', 'handoff_outcome')
    assert_equal 1, @source.meta.dig('ai', 'handoff_note_id')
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
    2.times { ReviewJob.new.perform(@source.id) }
    assert_equal 1, @thread.notes.length
    assert_equal 'unconfirmed', @source.meta.dig('ai', 'handoff_outcome')
    refute @source.meta.key?('return_claimed_at')
    assert_equal 1, Call.rows.length
    assert_empty @channel.targets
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

  def test_transient_provider_reads_recover_with_one_shared_budget_and_one_dial
    [Timeout::Error.new, Faraday::ConnectionFailed.new, IOError.new, 408, 429, 503].each do |failure|
      setup
      failure = Twilio::REST::RestError.new.tap { |e| e.status_code = failure } if failure.is_a?(Integer)
      source = @source
      leg = @leg
      reads = 0
      @channel.client.define_singleton_method(:calls) do |_sid|
        raise 'provider read inside source lock' if source.mutex.owned?

        reads += 1
        raise failure if reads == 1

        OpenStruct.new(fetch: leg)
      end
      retries = 4.times.map { Thread.new { ReviewJob.new.perform(source.id) } }.map(&:value)
      assert_equal [[15, 1]], retries.compact
      refute source.meta.key?('return_claimed_at')
      assert_equal 1, Call.rows.length
      Time.advance(15)
      4.times.map { Thread.new { ReviewJob.new.perform(source.id) } }.each(&:value)
      assert_equal 2, reads
      assert_equal 2, Call.rows.length
      assert_equal Time.current.to_i, source.meta['return_claimed_at']
      2.times { Custom::Voice::DialerCustomerLeg.new(call: Call.rows.last).dial! }
      assert_equal [Number], @channel.targets
    end
  end

  def test_provider_still_finalizing_does_not_spend_a_dial_or_retry_unboundedly
    @leg.status = 'in-progress'
    assert_equal [15, 1], ReviewJob.new.perform(1)
    @leg.status = 'completed'
    @leg.end_time = nil
    Time.advance(15)
    assert_equal [15, 1], ReviewJob.new.perform(1)
    2.times do |attempt|
      Time.advance(15)
      @leg.end_time = Time.current - 10
      result = ReviewJob.new.perform(1)
      attempt.zero? ? assert_equal([15, 1], result) : assert_nil(result)
    end
    Time.advance(60)
    assert_nil ReviewJob.new.perform(1)
    assert_equal 4, @source.meta['return_status_checks']
    refute @source.meta.key?('return_claimed_at')
    assert_equal 1, Call.rows.length
  end

  def test_redelivery_can_recover_a_worker_lost_during_the_provider_read
    reads = 0
    leg = @leg
    @channel.client.define_singleton_method(:calls) do |_sid|
      reads += 1
      raise 'worker lost' if reads == 1

      OpenStruct.new(fetch: leg)
    end
    assert_raises(RuntimeError) { ReviewJob.new.perform(1) }
    refute @source.meta.key?('return_claimed_at')
    Time.advance(Policy::STATUS_LEASE_SECONDS - 1)
    assert_nil ReviewJob.new.perform(1)
    assert_equal 1, reads
    Time.advance(1)
    4.times.map { Thread.new { ReviewJob.new.perform(1) } }.each(&:value)
    assert_equal 2, reads
    assert_equal 2, Call.rows.length
    refute @source.meta.key?('return_status_due_at')
    assert @source.meta['return_claimed_at']
  end

  def test_late_carrier_success_cannot_overwrite_a_replacement_worker
    leg = @leg
    reads = 0
    retry_job = nil
    @channel.client.define_singleton_method(:calls) do |_sid|
      reads += 1
      if reads == 1
        Time.advance(Policy::STATUS_LEASE_SECONDS)
        retry_job = ReviewJob.new.perform(1)
      elsif reads == 2
        raise Timeout::Error
      end
      OpenStruct.new(fetch: leg)
    end
    assert_nil ReviewJob.new.perform(1)
    assert_equal [15, 1], retry_job
    assert_equal 1, Call.rows.length
    refute @source.meta.key?('return_claimed_at')
    Time.advance(15)
    ReviewJob.new.perform(1)
    assert_equal 3, reads
    assert_equal 2, Call.rows.length
  end

  def test_provider_evidence_can_expire_before_the_agent_joins
    @leg.end_time = Time.current - 298
    ReviewJob.new.perform(1)
    assert_equal 2, Call.rows.length
    Time.advance(3)
    outbound = Call.rows.last
    Custom::Voice::DialerCustomerLeg.new(call: outbound).dial!
    assert_empty @channel.targets
    assert_equal 'return_suppressed', outbound.dialer['end_reason']
  end

  def test_wrong_provider_leg_stale_status_and_permanent_errors_do_not_schedule_retries
    [{ direction: 'outbound-api' }, { from: '+12025550155' }, { to: '+12025550155' }, { status: 'failed' },
     { end_time: Time.current - 301 }, 400, 401, 403, 404].each do |failure|
      setup
      if failure.is_a?(Integer)
        @channel.client.define_singleton_method(:calls) { |_| raise Twilio::REST::RestError.new.tap { |e| e.status_code = failure } }
      else
        failure.each { |attribute, value| @leg[attribute] = value }
      end
      assert_nil ReviewJob.new.perform(1)
      Time.advance(Policy::STATUS_LEASE_SECONDS + 1)
      assert_nil ReviewJob.new.perform(1)
      assert_equal 1, @source.meta['return_status_checks']
      refute @source.meta.key?('return_claimed_at')
      refute @source.meta.key?('return_status_due_at')
      assert_equal 1, Call.rows.length
    end
  end

  def test_status_result_cannot_outlive_permission_during_read_or_retry
    [-> { @contact.custom_attributes['do_not_call'] = true }, -> { @account.flags.clear },
     -> { @ai['return_review'] = 'ai_requested' }, -> { @source.resolved = true },
     -> { @source.meta['return_dial_claimed_at'] = Time.current.to_i }, -> { Time.advance(270) }].each do |change|
      setup
      source = @source
      leg = @leg
      @channel.client.define_singleton_method(:calls) do |_sid|
        raise 'provider read inside source lock' if source.mutex.owned?

        change.call
        OpenStruct.new(fetch: leg)
      end
      assert_nil ReviewJob.new.perform(1)
      refute source.meta.key?('return_claimed_at')
      assert_equal 1, Call.rows.length
    end
    setup
    @leg.status = 'in-progress'
    assert_equal [15, 1], ReviewJob.new.perform(1)
    @contact.custom_attributes['do_not_call'] = true
    @leg.status = 'completed'
    Time.advance(15)
    assert_nil ReviewJob.new.perform(1)
    assert_equal 1, @source.meta['return_status_checks']
    refute @source.meta.key?('return_claimed_at')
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
