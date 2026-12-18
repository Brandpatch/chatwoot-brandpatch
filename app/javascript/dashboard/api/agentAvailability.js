/* global axios */
import ApiClient from './ApiClient';

class AgentAvailabilityAPI extends ApiClient {
  constructor() {
    super('agent_availability', { accountScoped: true, custom: true });
  }

  get(params = {}) {
    return axios.get(this.url, { params });
  }
}

export default new AgentAvailabilityAPI();
