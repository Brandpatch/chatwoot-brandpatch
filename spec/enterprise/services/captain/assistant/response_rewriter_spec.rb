require 'rails_helper'

RSpec.describe Captain::Assistant::ResponseRewriter do
  let(:account) { create(:account) }
  let(:assistant) { create(:captain_assistant, account: account) }
  let(:response_parts) { Captain::Assistant::ResponseParts.new([{ text: 'A long answer', citation_indexes: [] }]) }
  let(:output) { { 'reasoning' => '', 'response_parts' => [{ 'text' => 'Short', 'citation_indexes' => [] }] } }
  let(:run_result) { Agents::RunResult.new(output: nil, messages: [], context: { conversation_history: [] }) }
  let(:runner) { instance_double(Agents::AgentRunner, run: Agents::RunResult.new(output: output, messages: [], context: {})) }

  before { create(:installation_config, name: 'CAPTAIN_OPEN_AI_API_KEY', value: 'test-key') }

  it 'shortens with the assistant model and reasoning off' do
    allow(assistant).to receive(:agent_model).and_return('gpt-6-luna')
    expect(Agents::Runner).to receive(:with_agents) do |agent|
      expect(agent).to have_attributes(model: 'gpt-6-luna', temperature: 0, params: { reasoning_effort: 'none' })
      runner
    end

    result = described_class.new(assistant: assistant, attribute_provider: nil)
                            .rewrite(run_result, response_parts: response_parts, response_text_limit: 10)

    expect(result.output['response_parts'].first['text']).to eq('Short')
  end
end
