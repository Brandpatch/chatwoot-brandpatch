import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { useAlert } from 'dashboard/composables';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistAdviceStore } from 'dashboard/stores/liveAssistAdvice';
import LiveAssistAdviceDialog from '../LiveAssistAdviceDialog.vue';
import LiveAssistAdviceNotice from '../LiveAssistAdviceNotice.vue';
import { byTestId, makeAdvice, makeAssist, stubs } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));
vi.mock('dashboard/composables', () => ({ useAlert: vi.fn() }));
vi.mock('dashboard/api/liveAssist', () => ({
  default: { saveAdvice: vi.fn() },
}));

withFullI18n();

describe('the advice of the supervisors', () => {
  let assist;
  let store;
  let wrapper;

  const show = (component, props = {}) => {
    wrapper = mount(component, {
      props,
      attachTo: document.body,
      global: { stubs },
    });
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    setActivePinia(createPinia());
    assist = makeAssist();
    state.assist = assist;
    store = useLiveAssistAdviceStore();
    HTMLDialogElement.prototype.showModal ??= () => {};
    HTMLDialogElement.prototype.close ??= () => {};
  });
  afterEach(() => {
    wrapper.unmount();
    vi.useRealTimers();
  });

  describe('the line that says it', () => {
    it('says who wrote the only one, or how many there are', async () => {
      show(LiveAssistAdviceNotice);
      expect(wrapper.text()).toBe('');

      store.items = [makeAdvice('one'), makeAdvice('two', { readAt: 1 })];
      await flushPromises();
      expect(wrapper.text()).toContain('1 new piece of advice from Marta');

      store.items = [makeAdvice('one'), makeAdvice('two')];
      await flushPromises();
      expect(wrapper.text()).toContain('You have 2 new pieces of advice');
    });

    it('waits while a customer does, and during a call', async () => {
      const calls = useCallsStore();
      store.items = [makeAdvice('one')];
      assist.clocks.value = [{ state: 'running' }];
      show(LiveAssistAdviceNotice);
      expect(wrapper.text()).not.toBe('');

      const isSaid = async change => {
        change();
        await flushPromises();
        return wrapper.text() !== '';
      };
      const clock = clockState => () => {
        assist.clocks.value = [{ state: 'running' }, { state: clockState }];
      };
      const call = isActive => () => {
        assist.clocks.value = [];
        calls.calls = [{ callSid: 'CA1', isActive }];
      };
      expect(await isSaid(clock('soon'))).toBe(false);
      expect(await isSaid(clock('late'))).toBe(false);
      expect(await isSaid(clock('running'))).toBe(true);
      expect(await isSaid(call(false))).toBe(false);
      expect(await isSaid(call(true))).toBe(false);
    });

    it('leaves its room empty meanwhile where it is asked to', async () => {
      const isInvisible = () => wrapper.find('.invisible').exists();
      store.items = [makeAdvice('one')];
      show(LiveAssistAdviceNotice, { keepsPlace: true });
      expect(isInvisible()).toBe(false);

      assist.clocks.value = [{ state: 'soon' }];
      await flushPromises();
      expect(isInvisible()).toBe(true);
      expect(wrapper.text()).toContain('1 new piece of advice from Marta');

      store.items = [];
      await flushPromises();
      expect(wrapper.text()).toBe('');
    });

    it('does not open for a click that was for what was there before', async () => {
      show(LiveAssistAdviceNotice);
      store.items = [makeAdvice('one')];
      await flushPromises();
      await wrapper.find('button').trigger('click');
      expect(store.isOpen).toBe(false);

      vi.advanceTimersByTime(500);
      await wrapper.find('button').trigger('click');
      expect(store.isOpen).toBe(true);
      expect(wrapper.emitted('leave')).toHaveLength(1);
    });
  });

  describe('the dialog', () => {
    const list = () => wrapper.findAll(byTestId('advice'));
    const texts = () =>
      list().map(one => one.text().match(/Text of ([a-z]+)/)[1]);
    const save = one => one.find(byTestId('advice-save'));
    const reply = one => one.find(byTestId('advice-reply'));
    const line = one => one.find('input');
    const open = async (...items) => {
      store.items = items;
      show(LiveAssistAdviceDialog);
      store.isOpen = true;
      await flushPromises();
      vi.advanceTimersByTime(500);
    };
    const press = async button => {
      await button.trigger('click');
      await flushPromises();
      vi.advanceTimersByTime(500);
    };
    // As the service does it.
    const answers = () =>
      LiveAssistAPI.saveAdvice.mockImplementation(async ({ id, answer }) => {
        const item = store.items.find(one => one.id === id);
        return { ...item, readAt: 1, answer: answer ?? item.answer };
      });

    it('has the new ones first, and the keyboard in it', async () => {
      await open(
        makeAdvice('read', { readAt: 1 }),
        makeAdvice('new', { text: 'Text of new\nSecond line' })
      );
      expect(texts()).toEqual(['new', 'read']);
      expect(document.activeElement).toBe(wrapper.find('ul').element);
      const [one] = list();
      expect(one.text()).toContain('About: About new');
      expect(one.text()).toContain('Marta');
      expect(one.text()).toContain('Second line');
    });

    it('leaves in its place the one that is read', async () => {
      answers();
      await open(makeAdvice('one'), makeAdvice('two'));
      expect(save(list()[0]).text()).toBe('Got it');
      save(list()[0]).element.focus();
      await press(save(list()[0]));

      expect(LiveAssistAPI.saveAdvice).toHaveBeenCalledWith({ id: 'one' });
      expect(texts()).toEqual(['one', 'two']);
      expect(reply(list()[0]).text()).toBe('Answer');
      expect(document.activeElement).toBe(reply(list()[0]).element);
      expect(useAlert).not.toHaveBeenCalled();
    });

    it('sends what is written with the same button, or with Enter', async () => {
      answers();
      await open(makeAdvice('one'), makeAdvice('two'));
      const [one, two] = list();
      await line(one).trigger('keydown.enter');
      expect(LiveAssistAPI.saveAdvice).not.toHaveBeenCalled();

      await line(one).setValue('  Yes ');
      expect(save(one).text()).toBe('Send');
      await line(one).trigger('keydown.enter');
      await flushPromises();
      expect(LiveAssistAPI.saveAdvice).toHaveBeenCalledWith({
        id: 'one',
        answer: 'Yes',
      });
      expect(one.text()).toContain('You answered: Yes');
      expect(useAlert).toHaveBeenCalledWith('Answer sent');

      vi.advanceTimersByTime(500);
      await line(two).setValue('No');
      await press(save(two));
      expect(two.text()).toContain('You answered: No');
    });

    it('takes the next one right away, but not twice the same', async () => {
      answers();
      await open(makeAdvice('one'), makeAdvice('two'));
      const [one, two] = list();
      await save(one).trigger('click');
      await flushPromises();
      await reply(one).trigger('click');
      expect(line(one).exists()).toBe(false);

      await save(two).trigger('click');
      expect(LiveAssistAPI.saveAdvice).toHaveBeenLastCalledWith({ id: 'two' });
    });

    it('sends once however many times it is pressed', async () => {
      await open(makeAdvice('one'), makeAdvice('two'));
      let release;
      LiveAssistAPI.saveAdvice.mockReturnValue(
        new Promise((_resolve, reject) => {
          release = () => reject(Object.assign(new Error(), { status: 404 }));
        })
      );
      await line(list()[0]).setValue('Yes');
      await save(list()[0]).trigger('click');
      await save(list()[0]).trigger('click');
      expect(LiveAssistAPI.saveAdvice).toHaveBeenCalledOnce();

      // Closed and open again, it is still on its way.
      store.isOpen = false;
      await flushPromises();
      store.isOpen = true;
      await flushPromises();
      vi.advanceTimersByTime(500);
      expect(line(list()[0]).element.readOnly).toBe(true);
      expect(save(list()[0]).attributes('aria-disabled')).toBe('true');
      await save(list()[0]).trigger('click');
      expect(LiveAssistAPI.saveAdvice).toHaveBeenCalledOnce();

      // The second one is in its place now, and nobody has read it.
      release();
      await flushPromises();
      await save(list()[0]).trigger('click');
      expect(texts()).toEqual(['two']);
      expect(LiveAssistAPI.saveAdvice).toHaveBeenCalledOnce();
    });

    it('changes the answer of one that is read', async () => {
      answers();
      await open(makeAdvice('one', { readAt: 1, answer: 'Yes' }));
      const [one] = list();
      expect(line(one).exists()).toBe(false);
      expect(reply(one).text()).toBe('Change answer');

      await press(reply(one));
      expect(document.activeElement).toBe(line(one).element);
      expect(line(one).element.value).toBe('Yes');
      await line(one).setValue('');
      expect(save(one).attributes('disabled')).toBeDefined();

      await line(one).setValue('No');
      await press(save(one));
      expect(one.text()).toContain('You answered: No');
      expect(line(one).exists()).toBe(false);
    });

    it('keeps what is written when it closes', async () => {
      await open(makeAdvice('one'));
      await line(list()[0]).setValue('Half an ans');
      wrapper.findComponent({ name: 'Dialog' }).vm.close();
      await flushPromises();
      expect(store.isOpen).toBe(false);
      expect(list()).toHaveLength(0);

      store.isOpen = true;
      await flushPromises();
      expect(line(list()[0]).element.value).toBe('Half an ans');
    });

    it('goes out of the way of a call, and so does the keyboard', async () => {
      const calls = useCallsStore();
      calls.calls = [{ callSid: 'CA1', isActive: true }];
      await open(makeAdvice('one'));
      await line(list()[0]).setValue('Half an ans');
      calls.calls = [];
      await flushPromises();
      expect(store.isOpen).toBe(true);

      // The browser gives the focus back to the button that opened it.
      const opener = document.createElement('button');
      document.body.append(opener);
      vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(() =>
        opener.focus()
      );
      calls.addCall({ callSid: 'CA2' });
      await flushPromises();
      expect(store.isOpen).toBe(false);
      expect(store.drafts).toEqual({ one: 'Half an ans' });
      expect(document.activeElement).toBe(document.body);
      opener.remove();
    });

    it('says how much fits', async () => {
      await open(makeAdvice('one'));
      const [one] = list();
      expect(line(one).attributes('maxlength')).toBe('200');
      await line(one).setValue('a'.repeat(199));
      expect(one.text()).not.toContain('200 characters');
      await line(one).setValue('a'.repeat(200));
      expect(one.text()).toContain('200 characters at most');
    });

    it('says that it was not saved, and keeps the text', async () => {
      LiveAssistAPI.saveAdvice.mockRejectedValue(new Error('Network'));
      await open(makeAdvice('one'));
      await line(list()[0]).setValue('Yes');
      await press(save(list()[0]));
      expect(useAlert).toHaveBeenCalledWith("Couldn't save it. Try again.");
      expect(line(list()[0]).element.value).toBe('Yes');

      answers();
      await press(save(list()[0]));
      expect(list()[0].text()).toContain('You answered: Yes');
    });

    it('says that one was withdrawn, and closes without any left', async () => {
      LiveAssistAPI.saveAdvice.mockRejectedValue({ status: 404 });
      await open(makeAdvice('one'), makeAdvice('two'));
      save(list()[0]).element.focus();
      await press(save(list()[0]));
      expect(useAlert).toHaveBeenCalledWith(
        'Your manager has withdrawn this advice.'
      );
      expect(texts()).toEqual(['two']);
      expect(document.activeElement).toBe(wrapper.find('ul').element);

      await press(save(list()[0]));
      expect(store.isOpen).toBe(false);
    });

    it('goes to the conversation, when it is known', async () => {
      await open(
        makeAdvice('one', { kind: 'call', conversation: 50 }),
        makeAdvice('two', { conversation: null })
      );
      const link = one => one.find(byTestId('advice-conversation'));
      expect(link(list()[1]).exists()).toBe(false);
      expect(link(list()[0]).text()).toBe('Open call #50');

      await press(link(list()[0]));
      expect(assist.goTo).toHaveBeenCalledWith(50);
      expect(assist.uncoverReply).toHaveBeenCalled();
      expect(store.isOpen).toBe(false);
    });
  });
});
