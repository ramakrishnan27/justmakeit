import { filledIconPaths, iconPaths } from './icons';

/** An icon, hidden from assistive technology: the link or button beside it carries the words. */
export function Icon({ name, filled = false }: { name: string; filled?: boolean }) {
  return (
    <svg className={filled ? 'icon icon-filled' : 'icon'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {(filled ? filledIconPaths(name) : iconPaths(name)).map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
