import { describe, expect, it } from 'vitest';
import { needsResolutionMacro } from '../alejandroResolution';

const note = {
  id: 10,
  conversation_id: 4,
  inbox_id: 25,
  created_at: Math.floor(Date.now() / 1000),
  sender: { id: 2, type: 'agent_bot' },
  content: '[BOT]\nHandoff',
  status: 'sent',
  private: true,
  message_type: 1,
};
const reply = {
  ...note,
  id: 11,
  sender: { id: 7, type: 'user' },
  content: 'Reply',
  private: false,
};
const macro = {
  ...reply,
  id: 12,
  private: true,
  content: '[Alejandro:v1:guidance] Example',
};
const chat = {
  id: 4,
  inbox_id: 25,
  account_id: 2,
  status: 'open',
  calls_count: 0,
  messages: [note, reply],
};
const call = {
  direction: 'incoming',
  ai_handoff_joined: true,
  ai_resultado: 'traspasada',
  accepted_by_agent_id: 7,
};
const phone = (changes = {}, inbox = 17) => ({
  ...chat,
  inbox_id: inbox,
  calls_count: 1,
  messages: [
    {
      ...reply,
      content_type: 'voice_call',
      inbox_id: inbox,
      message_type: 0,
      sender: { id: 5, type: 'contact' },
      call: { ...call, ...changes },
    },
  ],
});

describe('Alejandro resolution macro reminder', () => {
  it.each([10, 25, 26])(
    'only prompts the public responder in inbox %i',
    inbox => {
      const thread = {
        ...chat,
        inbox_id: inbox,
        messages: chat.messages.map(m => ({ ...m, inbox_id: inbox })),
      };
      expect(needsResolutionMacro(thread, 2, 7)).toBe(true);
      expect(needsResolutionMacro(thread, 2, 8)).toBe(false);
    }
  );

  it('suppresses old, closed and other account threads', () => {
    expect(needsResolutionMacro(chat, 3, 7)).toBe(false);
    expect(needsResolutionMacro({ ...chat, account_id: 3 }, 2, 7)).toBe(false);
    expect(needsResolutionMacro({ ...chat, status: 'resolved' }, 2, 7)).toBe(
      false
    );
    expect(
      needsResolutionMacro(
        { ...chat, messages: [{ ...note, created_at: 1 }, reply] },
        2,
        7
      )
    ).toBe(false);
  });

  it.each(
    [
      [reply],
      [note],
      [note, { ...reply, id: 9 }],
      [note, { ...reply, status: 'failed' }],
      [note, { ...reply, private: true }],
      [note, { ...reply, conversation_id: 44 }],
      [note, { ...reply, content_attributes: { automation_rule_id: 1 } }],
      [note, reply, macro],
      [note, reply, { ...macro, sender: { type: 'user', id: 12 } }],
      [note, reply, { ...reply, id: 13, sender: { type: 'user', id: 8 } }],
      [note, { ...note, id: 9 }, reply],
      [{ ...note, sender: { id: 2, type: 'contact' } }, reply],
      [{ ...note, sender: { id: 22, type: 'agent_bot' } }, reply],
      [{ ...note, private: false }, reply],
      [{ ...note, content: 'Other note' }, reply],
      [{ ...note, status: 'failed' }, reply],
    ].map(messages => ({ messages }))
  )('withholds ambiguous or marked chat %#', ({ messages }) => {
    expect(needsResolutionMacro({ ...chat, messages }, 2, 7)).toBe(false);
  });

  it.each([17, 26])(
    'requires a verified join by this user in inbox %i',
    inbox => {
      const thread = phone({}, inbox);
      expect(needsResolutionMacro(thread, 2, 7)).toBe(true);
      expect(needsResolutionMacro(thread, 2, 8)).toBe(false);
      expect(needsResolutionMacro({ ...thread, calls_count: 2 }, 2, 7)).toBe(
        false
      );
      thread.messages.push({ ...macro, inbox_id: inbox });
      expect(needsResolutionMacro(thread, 2, 7)).toBe(false);
    }
  );

  it.each([
    { ai_resultado: 'sin_confirmar' },
    { ai_handoff_joined: undefined },
    { accepted_by_agent_id: null },
    { direction: 'outgoing' },
  ])('rejects unverified phone evidence %#', changes => {
    expect(needsResolutionMacro(phone(changes), 2, 7)).toBe(false);
  });

  it('requires a server-confirmed first call on new websocket threads without a count', () => {
    const thread = phone();
    delete thread.calls_count;
    expect(needsResolutionMacro(thread, 2, 7)).toBe(false);
    thread.messages[0].call.ai_handoff_first_call = true;
    expect(needsResolutionMacro(thread, 2, 7)).toBe(true);
    thread.calls_count = 2;
    expect(needsResolutionMacro(thread, 2, 7)).toBe(false);
  });

  it('does not mix a bot chat with a call in a shared inbox', () => {
    const thread = phone({}, 26);
    thread.messages.push({ ...note, inbox_id: 26 });
    expect(needsResolutionMacro(thread, 2, 7)).toBe(false);
  });
});
