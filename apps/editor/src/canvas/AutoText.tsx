import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { htmlToText, textToHtml } from '@quizby/schema';

interface Props {
  /** Moodle HTML */
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  /** one line: Enter doesn't add a line break (onKeyDown decides what it does) */
  single?: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
}

/**
 * A text field that grows with its text, edits plain text and stores Moodle HTML. It keeps what the
 * teacher typed locally (spaces and line breaks at the end survive) and only takes a new value from
 * outside when it really differs, as after undo.
 */
export const AutoText = forwardRef<HTMLTextAreaElement, Props>(function AutoText({ value, onChange, single, onKeyDown, ...rest }, fwd) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(fwd, () => ref.current!);
  const [text, setText] = useState(() => htmlToText(value));
  useEffect(() => {
    if (textToHtml(text) !== value) setText(htmlToText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  return (
    <textarea
      {...rest}
      ref={ref}
      rows={1}
      value={text}
      onChange={(e) => {
        const next = single ? e.target.value.replace(/\n/g, ' ') : e.target.value;
        setText(next);
        onChange(textToHtml(next));
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (single && e.key === 'Enter' && !e.defaultPrevented) e.preventDefault();
      }}
    />
  );
});
