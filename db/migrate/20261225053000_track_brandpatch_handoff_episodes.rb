# frozen_string_literal: true

class TrackBrandpatchHandoffEpisodes < ActiveRecord::Migration[7.1]
  def change
    # The reporting event intentionally records only the first handoff ever.
    # Keep the latest handoff and ownership boundary local to the conversation.
    change_table :conversations, bulk: true do |t|
      t.datetime :brandpatch_bot_handoff_at
      t.datetime :brandpatch_assignment_changed_at
    end
  end
end
