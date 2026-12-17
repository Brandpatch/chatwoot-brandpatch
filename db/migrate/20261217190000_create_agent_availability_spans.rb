# frozen_string_literal: true

class CreateAgentAvailabilitySpans < ActiveRecord::Migration[7.1]
  def change
    create_table :agent_availability_spans do |t|
      t.references :account, null: false, foreign_key: true, index: false
      t.references :user, null: false, foreign_key: true, index: false
      t.string :state, null: false
      t.datetime :started_at, null: false
      t.datetime :ended_at

      t.timestamps
    end

    # One open span per agent per account. Closed spans are history and may repeat.
    add_index :agent_availability_spans, [:account_id, :user_id], unique: true,
                                                                 where: 'ended_at IS NULL',
                                                                 name: 'index_aas_one_open_per_agent'
    # Team timeline (whole account) and per-agent detail queries.
    add_index :agent_availability_spans, [:account_id, :user_id, :started_at], name: 'index_aas_on_account_user_started_at'
    add_index :agent_availability_spans, [:account_id, :started_at], name: 'index_aas_on_account_started_at'

    reversible do |dir|
      dir.up do
        # [brandpatch] Record from deploy time onward. Agents start with an open
        # offline span; no presence history exists before this point.
        now = connection.quote(Time.current)
        execute <<~SQL.squish
          INSERT INTO agent_availability_spans (account_id, user_id, state, started_at, created_at, updated_at)
          SELECT account_id, user_id, 'offline', #{now}, #{now}, #{now}
          FROM account_users
        SQL
      end
    end
  end
end
