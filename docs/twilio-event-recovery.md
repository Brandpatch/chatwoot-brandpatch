# Recovering missed Twilio events

The worker is off by default. It reads dedicated WhatsApp numbers and enabled voice lines. It skips training lines, events routed to configured messaging-service inboxes and muted voice intake. Nothing in this path dials, sends, downloads media, reopens conversations or dispatches bot events.

## Preview and rollout

Set `TWILIO_RECOVERY_MODE=preview`, `TWILIO_RECOVERY_ACCOUNT_ID` and `TWILIO_RECOVERY_INBOX_IDS` on the Sidekiq workers. Supply one account and one to eight comma-separated numeric inbox IDs. Apply the worker configuration through deployment and inspect `TWILIO_RECOVERY` logs. To enable writes set the mode to `repair` after verifying the preview. Unset the mode to disable. For Docker Compose, recreate the active worker through deployment after each environment change. A plain restart retains the previous environment.

Every five minutes the worker scans 30 minutes ending two minutes ago. Each stream has eight seconds and two pages of 100 records. `capped` means the page budget was used. `covered` means the provider list ended or reached records older than the window. Receipt coverage measures the original send window. Updates to older sends are best effort because Twilio orders messages by send time. Incomplete scans are reported through Rails error reporting and discarded. Check provider logs manually for gaps before assuming recovery. The next scheduled run overlaps and safely repeats completed work.

For a specific incident use a private Rails console with the authorized account, inbox and UTC end time from the report. The end must be between two minutes and 24 hours ago.

```ruby
inbox = Inbox.find_by!(account_id: account_id, id: inbox_id, channel_type: 'Channel::TwilioSms')
recovery = Custom::Twilio::EventRecovery.new(inbox, through: Time.iso8601(through))
report = recovery.perform
```

The console defaults to a read-only preview. After review, a one-off repair requires explicitly passing `repair: true` to the constructor. Inspect the result and repeat the preview.

## Triage

- `restore_text` inserts plain text with its original time and SID only for a unique, pre-existing open conversation and a matching unblocked contact. It never fires message callbacks. Refresh the thread to see the backfill. Receipts advance only for exact public outbound matches.
- `review_call`, `review_content` and `review_history` create one private review note per event on an identified thread. This covers terminal inbound calls, unsupported content and messages older than 15 minutes or in pending or snoozed threads.
- `review_no_thread` and `review_receipt` require operator review. No customer record changes. Use the inbox, UTC time and `kind` in the report. In the private console, `recovery.review_sid(kind: kind.to_sym, ref: ref)` resolves the masked reference to a unique Twilio SID for lookup in the authorized provider console. If it has aged off the pages, compare the first 12 hex characters of SHA-256 of a candidate SID from the same line and time. Keep identifiers, content and phone numbers out of logs and tickets. Check later contacts before any follow-up. Recovery never authorizes a callback or account change.
