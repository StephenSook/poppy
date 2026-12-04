// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChoiceKeys } from '../src/index.ts';
import type { Choice } from '../src/index.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function Probe({ onChoice }: { readonly onChoice: (c: Choice) => void }) {
  useChoiceKeys(onChoice);
  return (
    <div>
      <input data-testid="field" />
      <select data-testid="pick">
        <option>a</option>
      </select>
    </div>
  );
}

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

describe('useChoiceKeys', () => {
  it('calls the handler for 1, 2 and T', () => {
    const onChoice = vi.fn();
    render(<Probe onChoice={onChoice} />);
    press({ key: '1' });
    press({ key: '2' });
    press({ key: 'T' });
    expect(onChoice.mock.calls).toEqual([['left'], ['right'], ['tie']]);
  });

  it('removes the listener on unmount', () => {
    const onChoice = vi.fn();
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<Probe onChoice={onChoice} />);
    unmount();
    const added = add.mock.calls.find((c) => c[0] === 'keydown');
    const removed = remove.mock.calls.find((c) => c[0] === 'keydown');
    expect(added).toBeDefined();
    expect(removed?.[1]).toBe(added?.[1]);
    press({ key: '1' });
    expect(onChoice).not.toHaveBeenCalled();
  });

  it('ignores keys while typing in an input', () => {
    const onChoice = vi.fn();
    const { getByTestId } = render(<Probe onChoice={onChoice} />);
    const field = getByTestId('field');
    field.focus();
    press({ key: '1' }, field);
    press({ key: 't' }, field);
    expect(onChoice).not.toHaveBeenCalled();
  });

  it('ignores keys while a select has focus', () => {
    const onChoice = vi.fn();
    const { getByTestId } = render(<Probe onChoice={onChoice} />);
    const pick = getByTestId('pick');
    pick.focus();
    press({ key: '2' }, pick);
    expect(onChoice).not.toHaveBeenCalled();
  });

  it('ignores repeat, defaultPrevented and modifier combinations', () => {
    const onChoice = vi.fn();
    render(<Probe onChoice={onChoice} />);
    press({ key: '1', repeat: true });
    press({ key: '1', ctrlKey: true });
    press({ key: '1', metaKey: true });
    press({ key: '1', altKey: true });
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener('keydown', prevent, { capture: true });
    press({ key: '1' });
    document.removeEventListener('keydown', prevent, { capture: true });
    expect(onChoice).not.toHaveBeenCalled();
  });
});
