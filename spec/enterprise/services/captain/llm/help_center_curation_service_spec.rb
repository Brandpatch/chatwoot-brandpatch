require 'rails_helper'

RSpec.describe Captain::Llm::HelpCenterCurationService do
  let(:account) { create(:account) }
  let(:service) { described_class.new(account: account, links: [{ url: 'https://example.com/help', title: 'Help' }]) }

  it 'leaves the model to the onboarding content feature' do
    expect(service).to receive(:make_api_call) do |args|
      expect(args).to include(feature: 'onboarding_content_generation')
      expect(args).not_to have_key(:model)
      { message: nil }
    end

    expect(service.perform[:message]).to eq(categories: [], articles: [])
  end
end
