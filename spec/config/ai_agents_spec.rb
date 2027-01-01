require 'rails_helper'

RSpec.describe 'AI agents initializer' do
  around do |example|
    registry_file = RubyLLM.config.model_registry_file
    example.run
  ensure
    RubyLLM.config.model_registry_file = registry_file
  end

  it 'points RubyLLM at our model list before the first agent run' do
    RubyLLM.config.model_registry_file = 'models.json'

    load Rails.root.join('config/initializers/ai_agents.rb')

    expect(RubyLLM.config.model_registry_file).to eq(Rails.root.join('config/llm_models.json').to_s)
  end
end
