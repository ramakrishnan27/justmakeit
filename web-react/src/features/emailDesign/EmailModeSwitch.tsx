import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { StudioIcon } from '@/features/admin/designStudio/studioIcons';
import type { CanvasEmail } from './useCanvasEmail';

/**
 * The choice of two on an email: write it as text, or design it on the canvas. A drawn email stays a drawing (its message is one
 * picture, so there is no text to go back to); a drawing that was changed and not saved is asked about before it is dropped.
 */
export function EmailModeSwitch({ design, disabled }: { design: CanvasEmail; disabled: boolean }) {
  const [asking, setAsking] = useState(false);
  const { mode } = design;

  function chooseText() {
    if (mode === 'text') {
      return;
    }
    if (design.changed) {
      setAsking(true);
    } else {
      design.setMode('text');
    }
  }

  const check = (
    <span className="mode-check" aria-hidden="true">
      ✓
    </span>
  );

  return (
    <>
      <div className="tabs mode-switch" role="group" aria-label="How to make this email">
        <button className="tab" type="button" aria-pressed={mode === 'text'} disabled={disabled || design.drawn} onClick={chooseText}
          title={design.drawn ? 'A drawn email stays a drawing. Start a new email to write text.' : undefined}>
          {mode === 'text' ? check : null}
          Write text
        </button>
        <button className="tab" type="button" aria-pressed={mode === 'canvas'} disabled={disabled} onClick={() => design.setMode('canvas')}>
          {mode === 'canvas' ? check : null}
          Design on canvas
        </button>
      </div>
      {asking ? (
        <ConfirmDialog
          title="Drop the drawing?"
          confirmLabel="Write text instead"
          cancelLabel="Keep drawing"
          danger
          busy={false}
          error={null}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            design.setMode('text');
          }}
        >
          <p>What you drew has not been saved. If you go back to text it is lost.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** What choosing the canvas costs, said while the drawing is new (a saved drawing has been told). */
export function CanvasEmailNote({ design }: { design: CanvasEmail }) {
  if (design.mode !== 'canvas' || design.drawn) {
    return null;
  }
  return (
    <p className="composer-note small">
      <StudioIcon name="info" />
      <span>
        A designed email is sent as one picture: its words cannot be selected, and the links in it are not tracked. Saving replaces any text written here.
      </span>
    </p>
  );
}
