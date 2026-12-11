// The one place that reaches the canvas library (@nkyo/scenify-sdk, built on fabric.js), so that a test can replace it and the rest of
// the studio never names it. The library draws to a <canvas>: it makes no markup from text and loads nothing from another address.

import DesignCanvas, { EditorProvider, useActiveObject, useEditor, useEditorContext } from '@nkyo/scenify-sdk';

export { DesignCanvas, EditorProvider, useActiveObject, useEditor };

/** How large the canvas is shown (1 is its real size), as the library last set it, or null when it has not said. */
export function useZoomRatio(): number | null {
  const context = useEditorContext() as unknown as { zoomRatio?: unknown } | null;
  return typeof context?.zoomRatio === 'number' && Number.isFinite(context.zoomRatio) ? context.zoomRatio : null;
}

/**
 * What the studio uses of the library's editor, written down so the pieces that use it are small and a test can stand in for it. The
 * real editor has many more methods; every one here exists on it (the typings of the package are loose, `any` in most places).
 */
export interface StudioEditor {
  add: (item: unknown) => void;
  update: (options: Record<string, unknown>) => void;
  delete: () => void;
  clone: () => void;
  deselect: () => void;
  undo: () => void;
  redo: () => void;
  bringForward: () => void;
  bringToFront: () => void;
  sendBackwards: () => void;
  sendToBack: () => void;
  alignLeft: () => void;
  alignCenter: () => void;
  alignRight: () => void;
  alignTop: () => void;
  alignMiddle: () => void;
  alignBottom: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToFit: () => void;
  zoom: { zoomToFit: () => void; zoomToRatio: (ratio: number) => void };
  background: { setBackgroundColor: (color: string) => void };
  frame: { setSize: (size: { width: number; height: number }) => void };
  importFromJSON: (layout: unknown) => void;
  exportToJSON: () => Layout;
  toPNG: (options: Record<string, unknown>) => Promise<string>;
  on: (event: string, handler: (event?: unknown) => void) => void;
  off: (event: string, handler?: (event?: unknown) => void) => void;
}

/** What `exportToJSON` answers, and what the server keeps (it never reads into it). */
export interface Layout {
  name?: string;
  objects: LayoutObject[];
  background: { type: string; value: string };
  frame: { width: number; height: number };
  metadata?: unknown;
}

export interface LayoutObject {
  type: string;
  id?: string;
  name?: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

/** The properties of the selected object the toolbar reads. They are fabric's own names. */
export interface SelectedObject {
  type?: string;
  left?: number;
  top?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
  fill?: unknown;
  text?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontStyle?: string;
  underline?: boolean;
  textAlign?: string;
  _objects?: unknown[];
}
