import { useEffect, useRef } from 'react';
import { choiceForKey, isTextEditable } from '../lib/keys.ts';
import type { Choice } from '../lib/keys.ts';

/**
 * Document-level keydown listener. Calls onChoice for 1, 2 and T outside text fields.
 * Ignores key repeat, defaultPrevented events and ctrl/meta/alt combinations.
 */
export function useChoiceKeys(onChoice: (choice: Choice) => void): void {
  const handlerRef = useRef(onChoice);
  handlerRef.current = onChoice;

  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const editable = isTextEditable(document.activeElement) || isTextEditable(event.target as Element | null);
      const choice = choiceForKey(event.key, editable);
      if (choice !== null) handlerRef.current(choice);
    };
    document.addEventListener('keydown', listener);
    return () => {
      document.removeEventListener('keydown', listener);
    };
  }, []);
}
