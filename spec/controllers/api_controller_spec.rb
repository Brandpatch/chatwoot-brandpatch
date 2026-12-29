require 'rails_helper'

RSpec.describe 'API Base', type: :request do
  describe 'request to api base url' do
    it 'returns api version' do
      get '/api/'
      expect(response).to have_http_status(:success)
      expect(response.body).to include(Chatwoot.config[:version])
      expect(response.body).to include('queue_services')
      expect(response.parsed_body['data_services']).to eq('ok')
    end

    it 'reports a failed probe and keeps the queue result' do
      allow(DatabaseHealth).to receive(:available?).and_return(false)
      get '/api'
      expect(response).to have_http_status(:success)
      expect(response.parsed_body).to include('data_services' => 'failing', 'queue_services' => 'ok')
    end
  end
end
