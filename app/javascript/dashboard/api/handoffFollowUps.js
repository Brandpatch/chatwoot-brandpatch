/* global axios */
export default {
  get(accountId, signal) {
    return axios.get(
      `/custom/api/v1/accounts/${accountId}/handoff_follow_ups`,
      {
        signal,
        timeout: 30000,
      }
    );
  },
};
