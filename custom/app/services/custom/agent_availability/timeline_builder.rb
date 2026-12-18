# frozen_string_literal: true

module Custom
  module AgentAvailability
    # Turns stored spans into a continuous timeline over [since, until]: each
    # agent's spans are clipped to the window, gaps are filled as unknown, and
    # durations are totalled per state. When the window reaches the current
    # moment it is cut at now, so the current day only shows elapsed time.
    class TimelineBuilder
      UNKNOWN = 'unknown'
      STATES = (Custom::AgentAvailabilitySpan::STATES + [UNKNOWN]).freeze

      pattr_initialize [:account!, :from!, :to!, { utc_offset: 0, agent_id: nil }]

      def perform
        from_ts = from.to_i
        to_ts = horizon_ts

        {
          since: from_ts,
          until: to_ts,
          utc_offset: utc_offset,
          agents: agents_for(from_ts, to_ts)
        }
      end

      private

      def horizon_ts
        horizon = [to, Time.current].min
        horizon = from if horizon < from
        horizon.to_i
      end

      def agents_for(from_ts, to_ts)
        records = account_users
        spans = spans_by_user(records.map(&:user_id), from_ts, to_ts)
        records.map do |account_user|
          user = account_user.user
          segments = segments_for(spans[user.id], from_ts, to_ts)
          {
            id: user.id,
            name: user.available_name,
            email: user.email,
            avatar_url: user.avatar_url,
            spans: segments,
            totals: totals_for(segments)
          }
        end
      end

      def account_users
        scope = account.account_users.joins(:user).includes(:user).order('users.name', 'account_users.id')
        scope = scope.where(user_id: agent_id) if agent_id.present?
        records = scope.to_a
        raise ActiveRecord::RecordNotFound if agent_id.present? && records.empty?

        records
      end

      def spans_by_user(user_ids, from_ts, to_ts)
        return {} if user_ids.empty? || to_ts <= from_ts

        from = Time.zone.at(from_ts)
        to = Time.zone.at(to_ts)
        Custom::AgentAvailabilitySpan
          .where(account_id: account.id, user_id: user_ids)
          .where('started_at < ?', to)
          .where('(ended_at IS NULL OR ended_at > ?)', from)
          .order(:user_id, :started_at, :id)
          .group_by(&:user_id)
      end

      def segments_for(spans, from_ts, to_ts)
        return [] if to_ts <= from_ts

        cursor = from_ts
        segments = []
        Array(spans).each do |span|
          start_ts = [span.started_at.to_i, from_ts].max
          end_ts = [span.ended_at ? span.ended_at.to_i : to_ts, to_ts].min
          next if end_ts <= start_ts

          if start_ts > cursor
            segments << segment(UNKNOWN, cursor, start_ts)
            cursor = start_ts
          end
          next if end_ts <= cursor

          segments << segment(span.state, cursor, end_ts)
          cursor = end_ts
          break if cursor >= to_ts
        end
        segments << segment(UNKNOWN, cursor, to_ts) if cursor < to_ts
        segments
      end

      def segment(state, started_at, ended_at)
        {
          state: state,
          started_at: started_at,
          ended_at: ended_at,
          duration_seconds: ended_at - started_at
        }
      end

      def totals_for(segments)
        totals = STATES.index_with(0)
        segments.each { |segment| totals[segment[:state]] += segment[:duration_seconds] }
        totals
      end
    end
  end
end
