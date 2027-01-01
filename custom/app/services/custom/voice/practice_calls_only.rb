# frozen_string_literal: true

# A Training inbox only calls practice customers, which are computers.
# Prepended to the two builders of outgoing calls: ours, which every button and
# the dialer use, and the Enterprise one, whose endpoint still dials for whoever
# has an API key. The voice AI's callback goes through neither, and already
# leaves the Training inboxes out (Custom::Voice::AiDropReturn.enabled?).
module Custom::Voice::PracticeCallsOnly
  # Put by hand on the contact: see "Bandeja Training" in custom/README.md.
  PRACTICE_LABEL = 'practice-customer'

  def perform!
    raise CustomExceptions::NotPracticeCustomer if inbox.channel.training? && contact.label_list.exclude?(PRACTICE_LABEL)

    super
  end
end
