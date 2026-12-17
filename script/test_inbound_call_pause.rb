# frozen_string_literal: true

# Run with ruby script/test_inbound_call_pause.rb. Use the real controller,
# account concern and router with isolated time and in-memory account rows.
abort 'Run outside Rails' if defined?(Rails)
require 'minitest/autorun'

class Time
  class << self
    attr_accessor :current
    def zone = self
  end
end

class Integer
  def seconds = self
end

class Object
  def present? = !nil?
  def blank? = nil?
end

module ActiveSupport
  module Concern
    def included(*) = nil
  end
end

module ActiveModel
  module Type
    class Boolean
      def cast(value) = value == true
    end
  end
end

module Api
  module V1
    module Accounts
      class BaseController
        def self.before_action(name) = @guard = name
        def self.guard = @guard
        def render(json:) = json
        def head(status) = status
        attr_accessor :params
      end
    end
  end
end

class Current
  class << self
    attr_accessor :account
  end
end

require_relative '../custom/app/models/custom/concerns/account'
require_relative '../custom/app/controllers/custom/api/v1/accounts/inbound_call_pause_controller'
require_relative '../custom/app/services/custom/voice/call_router'

class InboundCallPauseTest < Minitest::Test
  Controller = Custom::Api::V1::Accounts::InboundCallPauseController
  Params = Class.new(Hash) { alias_method :require, :fetch }
  Inbox = Struct.new(:account)

  class Account
    include Custom::Concerns::Account
    attr_reader :settings

    def initialize(row)
      @row = row
      @settings = @row.dup
    end

    # ActiveRecord reloads the locked record before the block runs.
    def with_lock
      @settings = @row.dup
      yield
    end

    def update!(settings:)
      @row.replace(settings)
      @settings = settings
    end
  end

  def setup
    Time.current = Time.utc(2026, 12, 16, 12)
    @row = { 'other_setting' => 42 }
    Current.account = Account.new(@row)
    @controller = Controller.new
  end

  def patch(**attrs)
    @controller.params = Params[attrs]
    @controller.update
  end

  def test_legacy_pause_stays_manual_until_resumed
    @row['brandpatch_inbound_calls_paused_at'] = Time.current.to_i - 86_400
    original = @row.dup
    response = patch(paused: true, duration_minutes: 15)
    assert response[:paused]
    assert_nil response[:paused_until]
    assert_equal original, @row
    refute patch(paused: false)[:paused]
    assert_equal({ 'other_setting' => 42 }, @row)
  end

  def test_each_duration_expires_at_the_deadline_even_without_a_write_or_worker
    router = Custom::Voice::CallRouter.new(inbox: Inbox.new(Current.account))
    def router.eligible_agents = [:available]
    def router.round_robin_pick(agents) = agents.first

    [15, 30, 60].each do |minutes|
      start = Time.current.to_i
      expected = { paused: true, paused_at: start, paused_until: start + minutes * 60, seconds_remaining: minutes * 60 }
      assert_equal expected, patch(paused: true, duration_minutes: minutes)
      stored = @row.dup
      Time.current += minutes * 60 - 1
      assert_nil router.send(:next_agent)
      assert_equal 1, @controller.show[:seconds_remaining]
      Time.current += 1
      assert_equal :available, router.send(:next_agent)
      assert_equal({ paused: false, paused_at: nil, paused_until: nil, seconds_remaining: nil }, @controller.show)
      assert_equal stored, @row
    end

    patch(paused: true)
    Time.current += 86_400
    assert @controller.show[:paused]
    assert_nil @controller.show[:paused_until]
  end

  def test_stale_pause_cannot_extend_or_remove_a_deadline
    stale = Account.new(@row)
    original = patch(paused: true, duration_minutes: 15)
    Time.current += 120
    Current.account = stale
    assert_equal original[:paused_until], patch(paused: true, duration_minutes: 60)[:paused_until]
    assert_equal original[:paused_until], patch(paused: true)[:paused_until]
    refute patch(paused: false, expected_paused_at: original[:paused_at])[:paused]
    assert_equal({ 'other_setting' => 42 }, @row)
  end

  def test_old_tab_cannot_resume_a_different_pause
    previous = patch(paused: true, duration_minutes: 15)
    Time.current += 901
    replacement = patch(paused: true)
    assert_equal replacement, patch(paused: false, expected_paused_at: previous[:paused_at])
    refute patch(paused: false, expected_paused_at: replacement[:paused_at])[:paused]
  end

  def test_only_approved_durations_and_required_state_reach_the_writer
    assert_equal :check_admin_authorization?, Controller.guard
    [nil, '', 0, 1, -15, 15.5, '30m', 'manual', 999, [15]].each do |duration|
      assert_equal :unprocessable_entity, patch(paused: true, duration_minutes: duration)
    end
    assert_raises(KeyError) { patch(duration_minutes: 15) }
    assert_equal({ 'other_setting' => 42 }, @row)
  end
end
