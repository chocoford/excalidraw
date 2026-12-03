import type { ExcalidrawFreeDrawElement } from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

const disabledEditors = new WeakSet<ExcalidrawImperativeAPI>();
const unsnappedStrokes = new WeakSet<ExcalidrawFreeDrawElement>();

export const setFreehandAutoCloseForEditor = (
  editor: ExcalidrawImperativeAPI,
  enabled: boolean,
): void => {
  if (enabled === false) {
    disabledEditors.add(editor);
  } else {
    disabledEditors.delete(editor);
  }
};

// Capture the setting at pointerdown, without adding it to the scene element.
export const captureFreehandAutoClose = (
  editor: ExcalidrawImperativeAPI,
  stroke: ExcalidrawFreeDrawElement,
): void => {
  if (disabledEditors.has(editor)) {
    unsnappedStrokes.add(stroke);
  }
};

export const shouldAutoCloseFreehandStroke = (
  stroke: ExcalidrawFreeDrawElement,
) => !unsnappedStrokes.has(stroke);
