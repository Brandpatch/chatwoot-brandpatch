# frozen_string_literal: true

# [brandpatch] RoomChannel has no prepend_mod_with extension point, so hook the
# availability tracker onto its dashboard heartbeat under to_prepare so the
# override survives reloads in development.
Rails.application.config.to_prepare do
  RoomChannel.prepend(Custom::RoomChannel)
end
