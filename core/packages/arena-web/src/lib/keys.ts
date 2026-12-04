export type Choice = 'left' | 'right' | 'tie';

/**
 * Maps a key to a vote choice. Only '1', '2', 't' and 'T' choose, and only when
 * no text-editable element has focus. Modifier keys are handled by useChoiceKeys.
 */
export function choiceForKey(key: string, focusIsTextEditable: boolean): Choice | null {
  if (focusIsTextEditable) return null;
  if (key === '1') return 'left';
  if (key === '2') return 'right';
  if (key === 't' || key === 'T') return 'tie';
  return null;
}

/** True for input, textarea, select and contenteditable elements. */
export function isTextEditable(el: Element | null): boolean {
  if (el === null) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  const attr = el.getAttribute('contenteditable');
  return attr !== null && attr.toLowerCase() !== 'false';
}
