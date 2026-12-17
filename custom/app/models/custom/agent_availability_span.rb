# frozen_string_literal: true

module Custom
  class AgentAvailabilitySpan < ApplicationRecord
    self.table_name = 'agent_availability_spans'

    STATES = %w[available busy offline].freeze

    belongs_to :account, class_name: '::Account'
    belongs_to :user, class_name: '::User'

    validates :state, presence: true, inclusion: { in: STATES }
    validates :started_at, presence: true
    validate :ended_at_not_before_started_at

    scope :open, -> { where(ended_at: nil) }

    private

    def ended_at_not_before_started_at
      return if ended_at.blank? || started_at.blank?
      return if ended_at >= started_at

      errors.add(:ended_at, 'must be greater than or equal to started_at')
    end
  end
end
