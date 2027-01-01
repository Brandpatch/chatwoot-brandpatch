require 'rails_helper'

RSpec.describe Enterprise::Concerns::Article do
  describe '#generate_article_search_terms' do
    let(:article) { Article.new(title: 'Returns', description: 'How to return', content: 'Send it back') }

    it 'asks the current small model with reasoning off' do
      create(:installation_config, name: 'CAPTAIN_OPEN_AI_API_KEY', value: 'test-key')
      request = stub_request(:post, 'https://api.openai.com/v1/chat/completions')
                .with(body: hash_including(model: 'gpt-6-luna', reasoning_effort: 'none'))
                .to_return(
                  status: 200,
                  body: { choices: [{ message: { content: { search_terms: ['return an item'] }.to_json } }] }.to_json,
                  headers: { 'Content-Type' => 'application/json' }
                )

      expect(article.generate_article_search_terms).to eq(['return an item'])
      expect(request).to have_been_requested
    end
  end
end
