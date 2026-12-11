import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { useDismiss } from '@/lib/uiHooks';
import { StudioIcon, type StudioIconName } from './studioIcons';

/**
 * A button of the toolbar that opens a small group of buttons under it. It stays open while its buttons are used (moving something
 * back and forth) and closes with Escape, a press outside, or the same button.
 */
export function ToolMenu({ label, icon, disabled, children }: { label: string; icon: StudioIconName; disabled: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open && !disabled, close, anchor, button);

  const shown = open && !disabled;
  return (
    <div className="tool-menu" ref={anchor}>
      <button
        ref={button}
        className="tool tool-icon"
        type="button"
        disabled={disabled}
        aria-label={label}
        title={disabled ? `${label}: select something on the canvas first` : label}
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <StudioIcon name={icon} />
      </button>
      {shown ? (
        <div id={id} className="tool-popover" role="group" aria-label={label}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
