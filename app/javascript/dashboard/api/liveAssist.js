import ApiClient from './ApiClient';

class LiveAssistAPI extends ApiClient {
  constructor() {
    // Singular resource: the token says who is asking, so there is no id.
    super('live_assist', { accountScoped: true, custom: true });
  }
}

export default new LiveAssistAPI();
