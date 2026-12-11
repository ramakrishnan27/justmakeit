import { useEffect, useState, type ReactNode } from 'react';

/** A card with a heading that opens and closes it. Open to begin with. */
export function CollapsibleCard({
  title,
  titleId,
  className,
  reveal,
  children,
}: {
  title: string;
  titleId: string;
  className?: string;
  /** Opens the card again each time this becomes a new value that is not null: something inside it needs to be seen. */
  reveal?: object | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (reveal) {
      setOpen(true);
    }
  }, [reveal]);

  return (
    <details
      className={className ? `composer-section ${className}` : 'composer-section'}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      aria-labelledby={titleId}
    >
      <summary>
        <h2 id={titleId}>{title}</h2>
      </summary>
      <div className="composer-section-body">{children}</div>
    </details>
  );
}
