// The small line drawings of the studio's own buttons. The sidebar's icons (components/icons) are a separate list with its own
// contract with the server, so these are kept apart.

const PATHS = {
  templates: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  elements: 'M12 3l5 8H7zM4 14h6v6H4zM17 14a3 3 0 1 0 0.01 0z',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  uploads: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  background: 'M4 4h16v16H4zM4 15l5-5 4 4 3-3 4 4',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6',
  redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  align: 'M4 4v16M8 7h12M8 12h7M8 17h10',
  'text-left': 'M4 6h16M4 10h10M4 14h16M4 18h10',
  'text-center': 'M4 6h16M7 10h10M4 14h16M7 18h10',
  'text-right': 'M4 6h16M10 10h10M4 14h16M10 18h10',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  resize: 'M4 20L20 4M14 4h6v6M10 20H4v-6',
  type: 'M6 6h12M12 6v12M9 18h6',
  info: 'M12 3a9 9 0 1 0 0.01 0zM12 11v6M12 7.5v0.5',
} as const;

export type StudioIconName = keyof typeof PATHS;

export function StudioIcon({ name }: { name: StudioIconName }) {
  return (
    <svg
      className="studio-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
