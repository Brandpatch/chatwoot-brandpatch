# frozen_string_literal: true

class CustomExceptions::NotPracticeCustomer < CustomExceptions::Base
  attr_reader :message

  # The text is read here because rescue_from runs after the language of the
  # request has been put back.
  def initialize(data = {})
    @message = I18n.t('errors.voice.not_practice_customer')
    super
  end

  def http_status
    409
  end
end
