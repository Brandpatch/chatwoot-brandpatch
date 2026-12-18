import camelcaseKeys from 'camelcase-keys';
import AgentAvailabilityAPI from 'dashboard/api/agentAvailability';
import { throwErrorMessage } from 'dashboard/store/utils/api';
import { defineStore } from 'pinia';

export const useAgentAvailabilityStore = defineStore('agentAvailability', {
  state: () => ({
    agents: [],
    since: null,
    until: null,
    utcOffset: null,
    uiFlags: { isFetching: false },
    fetchRequestToken: 0,
  }),

  actions: {
    // Moving between days or agents can leave an older request in flight.
    // The token makes sure only the newest response writes to the store.
    async fetchTimeline({ since, until, utcOffset, agentId } = {}) {
      this.uiFlags.isFetching = true;
      this.fetchRequestToken += 1;
      const requestToken = this.fetchRequestToken;

      try {
        const { data } = await AgentAvailabilityAPI.get({
          since,
          until,
          utc_offset: utcOffset ?? -new Date().getTimezoneOffset(),
          ...(agentId ? { agent_id: agentId } : {}),
        });
        if (this.fetchRequestToken !== requestToken) return this.agents;
        const payload = camelcaseKeys(data, { deep: true });
        this.since = payload.since ?? null;
        this.until = payload.until ?? null;
        this.utcOffset = payload.utcOffset ?? null;
        this.agents = payload.agents ?? [];
        return this.agents;
      } catch (error) {
        if (this.fetchRequestToken !== requestToken) return this.agents;
        // Drop the previous figures so they aren't read as the new day's data.
        this.agents = [];
        this.since = null;
        this.until = null;
        this.utcOffset = null;
        return throwErrorMessage(error);
      } finally {
        if (this.fetchRequestToken === requestToken) {
          this.uiFlags.isFetching = false;
        }
      }
    },

    resetTimeline() {
      this.fetchRequestToken += 1;
      this.agents = [];
      this.since = null;
      this.until = null;
      this.utcOffset = null;
      this.uiFlags.isFetching = false;
    },
  },
});
