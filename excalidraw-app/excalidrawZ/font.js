import { registerNativeFontFamilies } from "@excalidraw/common";

/**
 *
 * @param {string[]} fonts
 */
export const setAvailableFonts = (fonts) => {
  registerNativeFontFamilies(fonts);
  window.excalidrawZHelper.availableFonts = fonts;
};
