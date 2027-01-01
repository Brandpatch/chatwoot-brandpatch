# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Llm::Models do
  describe '.providers' do
    it 'loads provider metadata from the config' do
      expect(described_class.providers).to include(
        'openai' => include('display_name' => 'OpenAI')
      )
    end
  end

  describe '.features' do
    it 'keeps every feature default in the allowed model list' do
      described_class.features.each do |feature_key, config|
        expect(config['models']).to include(config['default']), "#{feature_key} default model must be allowed"
      end
    end

    it 'references existing models from every feature' do
      described_class.features.each do |feature_key, config|
        missing_models = config['models'].reject { |model_name| described_class.models.key?(model_name) }

        expect(missing_models).to be_empty, "#{feature_key} references missing models: #{missing_models.join(', ')}"
      end
    end

    it 'routes each FAQ operation independently' do
      expect(described_class.default_model_for('document_faq_generation')).to eq('gpt-6-luna')
      expect(described_class.default_model_for('conversation_faq_generation')).to eq('gpt-5.2')
      expect(described_class.default_model_for('conversation_faq_matching')).to eq('gpt-6-luna')
    end

    it 'offers only supported OpenAI models for conversation completion' do
      expect(described_class.models_for('conversation_completion')).to eq(
        %w[gpt-6-luna gpt-5.1 gpt-5.2]
      )
    end
  end

  describe '.models' do
    it 'offers no model that OpenAI has closed or is about to close' do
      closed_models = Migration::ReplaceRetiredCaptainModelsJob::RETIRED_MODELS.keys

      expect(described_class.models.keys & closed_models).to be_empty
      expect(closed_models).not_to include(LlmConstants::DEFAULT_MODEL)
    end

    it 'has every default text model in the RubyLLM registry' do
      registry = JSON.parse(Rails.root.join('config/llm_models.json').read).pluck('id')
      text_models = described_class.features.except('audio_transcription').values.pluck('default').uniq

      expect(text_models - registry).to be_empty
    end

    it 'references existing providers from every model' do
      missing_providers = described_class.models.filter_map do |model_name, config|
        provider = config['provider']
        next if described_class.providers.key?(provider)

        "#{model_name}: #{provider}"
      end

      expect(missing_providers).to be_empty
    end
  end

  describe '.reasoning_effort_for' do
    it 'keeps reasoning off for GPT-6 Luna and sends nothing for models without the setting' do
      expect(described_class.reasoning_effort_for('gpt-6-luna')).to eq('none')
      expect(described_class.reasoning_effort_for('gpt-5.2')).to be_nil
      expect(described_class.reasoning_effort_for('custom-openai-model')).to be_nil
    end
  end

  describe '.feature_config' do
    it 'returns model metadata for a feature' do
      config = described_class.feature_config('editor')

      expect(config[:default]).to eq('gpt-6-luna')
      expect(config[:models].first).to include(
        id: 'gpt-6-luna',
        display_name: 'GPT-6 Luna',
        provider: 'openai',
        credit_multiplier: 1
      )
    end
  end
end
