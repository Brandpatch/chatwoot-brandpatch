# frozen_string_literal: true

class CustomExceptions::CallWithAi < CustomExceptions::Base
  # Nothing to fill in, so it can be raised by name.
  def initialize(data = {})
    super
  end

  def message
    I18n.t('errors.voice.call_with_ai')
  end

  def http_status
    409
  end
end
