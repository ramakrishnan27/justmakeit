// The sidebar icons. Each is a few strokes on a 24 by 24 grid. The names are the ones the server accepts (MenuIcons on
// the server); a test keeps the two lists equal. A name this client has no drawing for is shown as the plain circle, so
// a newer server never leaves a gap.

const shapes: Record<string, readonly string[]> = {
  home: ['M3 11.5 12 4l9 7.5', 'M5 10v10h14V10', 'M10 20v-6h4v6'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  shield: ['M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z', 'm9 12 2 2 4-4'],
  users: ['M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20', 'M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.3', 'M15.5 4.2a3.5 3.5 0 0 1 0 6.6'],
  mail: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'm3 7 9 6 9-6'],
  chart: ['M5 20v-8', 'M12 20V5', 'M19 20v-5'],
  settings: ['M4 7h9', 'M17 7h3', 'M13 5v4h4V5z', 'M4 17h3', 'M11 17h9', 'M7 15v4h4v-4z'],
  list: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  edit: ['M5 19l1-4L17 4l3 3L9 18z', 'M14 7l3 3'],
  image: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M9 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'm4 17 5-5 4 4 3-3 4 4'],
  sparkles: ['M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z', 'M19 15v4', 'M17 17h4', 'M5 17v3', 'M3.5 18.5h3'],
  calendar: ['M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  contact: ['M7 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M4 8h4', 'M4 16h4', 'M12.5 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M9 17a3.5 3.5 0 0 1 7 0'],
  circle: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z'],
};

// The solid versions, for the sidebar. A hole (the window of a picture, the tick of a shield) is part of the same path as
// the shape around it and is cut out by the even-odd fill rule.
const solids: Record<string, readonly string[]> = {
  home: ['M12 3 2 11.5h3V21h5v-6h4v6h5v-9.5h3z'],
  folder: ['M3 6a2 2 0 0 1 2-2h4.5l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  menu: ['M3 5h18v3H3z', 'M3 10.5h18v3H3z', 'M3 16h18v3H3z'],
  shield: ['M12 2 4 5.5V11c0 5 3.4 9 8 11 4.6-2 8-6 8-11V5.5zM10.9 15.5 7.5 12 9 10.6l1.9 1.9L15 8.4l1.5 1.5z'],
  users: ['M9 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M2 20v-1.5C2 15.9 4.5 14 7 14h4c2.5 0 5 1.9 5 4.5V20z', 'M15 4a4 4 0 0 1 0 8 6 6 0 0 0 0-8z', 'M16 14c3 0 6 1.9 6 4.5V20h-4.5v-1.5c0-1.8-.5-3.3-1.5-4.5z'],
  mail: ['M3 5h18a1 1 0 0 1 1 1v.4l-10 6.1L2 6.4V6a1 1 0 0 1 1-1z', 'm2 8.7 10 6.1 10-6.1V18a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z'],
  chart: ['M3 12h4v9H3z', 'M10 3h4v18h-4z', 'M17 14h4v7h-4z'],
  settings: ['M3 6h9v2H3z', 'M18 6h3v2h-3z', 'M13 4h4v6h-4z', 'M3 16h3v2H3z', 'M12 16h9v2h-9z', 'M7 14h4v6H7z'],
  list: ['M8 4.8h13v2.4H8z', 'M8 10.8h13v2.4H8z', 'M8 16.8h13v2.4H8z', 'M4 4.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z', 'M4 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z', 'M4 16.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z'],
  edit: ['m3 21 1.2-5L15 5.2 18.8 9 8 19.8z', 'M16.2 4 18 2.2a1.5 1.5 0 0 1 2.1 0l1.7 1.7a1.5 1.5 0 0 1 0 2.1L20 7.8z'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 6.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 18h14v-3l-4-4-4 4-2-2-4 4z'],
  sparkles: ['m12 2 2 6 6 2-6 2-2 6-2-6-6-2 6-2z', 'm18.5 14 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z', 'm5 16 .8 2.2 2.2.8-2.2.8L5 22l-.8-2.2L2 19l2.2-.8z'],
  calendar: ['M7 2h2v3H7z', 'M15 2h2v3h-2z', 'M5 4h14a2 2 0 0 1 2 2v3H3V6a2 2 0 0 1 2-2z', 'M3 10.5h18V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  contact: ['M7 2h11a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-3H3v-2h2V9H3V7h2V4a2 2 0 0 1 2-2zM12.5 6.5a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5zM8 18h9c0-2.5-2-4.5-4.5-4.5S8 15.5 8 18z'],
  circle: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z'],
};

/** Every icon this client can draw. */
export const iconNames: readonly string[] = Object.keys(shapes);

/** The strokes of an icon, as SVG path data. */
export function iconPaths(name: string): readonly string[] {
  return shapes[resolveIcon(name)] ?? [];
}

/** The solid shapes of an icon, as SVG path data. */
export function filledIconPaths(name: string): readonly string[] {
  return solids[resolveIcon(name)] ?? [];
}

/** The icon to draw for a name from the server: the name itself when it is known, otherwise the circle. */
export function resolveIcon(name: unknown): string {
  return typeof name === 'string' && Object.hasOwn(shapes, name) ? name : 'circle';
}
