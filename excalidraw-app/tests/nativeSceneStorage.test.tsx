import { vi } from "vitest";
import * as common from "@excalidraw/common";
import { getDefaultAppState } from "@excalidraw/excalidraw/appState";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import {
  act,
  fireEvent,
  render,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";

import type { FileId } from "@excalidraw/element/types";
import type { BinaryFileData, DataURL } from "@excalidraw/excalidraw/types";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import * as sceneData from "../data";
import { LocalData } from "../data/LocalData";
import * as tabSync from "../data/tabSync";

const { h } = window;
const backgroundColor = "#ffeeaa";
const createRectangle = () =>
  API.createElement({ type: "rectangle", width: 60, height: 40 });

const changeFragment = (hash: string) =>
  act(async () => {
    const oldURL = window.location.href;
    window.history.replaceState(null, "", hash);
    window.dispatchEvent(
      new HashChangeEvent("hashchange", {
        oldURL,
        newURL: window.location.href,
      }),
    );
  });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  delete window.__excalidrawZNativeSceneStorage;
  window.history.replaceState(null, "", "/");
  LocalData.discardPendingSave();
  LocalData.fileStorage.reset();
  vi.restoreAllMocks();
});

it.each([true, false])(
  "restores browser preferences with native scene storage %s",
  async (nativeSceneStorage) => {
    window.__excalidrawZNativeSceneStorage = nativeSceneStorage;
    const storedElement = createRectangle();
    const pruneFiles = vi.spyOn(LocalData.fileStorage, "clearObsoleteFiles");
    await render(<ExcalidrawApp />, {
      localStorageData: {
        elements: [storedElement],
        appState: { viewBackgroundColor: backgroundColor },
      },
    });

    expect(h.state.viewBackgroundColor).toBe(backgroundColor);
    expect(h.elements.map(({ id }) => id)).toEqual(
      nativeSceneStorage ? [] : [storedElement.id],
    );
    if (nativeSceneStorage) {
      expect(pruneFiles).not.toHaveBeenCalled();
    } else {
      expect(pruneFiles).toHaveBeenCalledWith({ currentFileIds: [] });
    }
  },
);

it.each([true, false])(
  "handles newer browser scene versions on focus with native scene storage %s",
  async (nativeSceneStorage) => {
    window.__excalidrawZNativeSceneStorage = nativeSceneStorage;
    await render(<ExcalidrawApp />);
    const liveElement = createRectangle();
    const storedElement = createRectangle();
    API.setElements([liveElement]);
    LocalData.discardPendingSave();
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([storedElement]),
    );
    localStorage.setItem(STORAGE_KEYS.VERSION_DATA_STATE, "9999999999999");

    vi.spyOn(common, "isTestEnv").mockReturnValue(false);
    const checkVersion = vi.spyOn(tabSync, "isBrowserStorageStateNewer");
    await act(async () => {
      window.dispatchEvent(new FocusEvent("focus"));
      await waitFor(() =>
        expect(checkVersion).toHaveBeenCalledWith(STORAGE_KEYS.VERSION_FILES),
      );
    });

    expect(
      checkVersion.mock.calls.flat().includes(STORAGE_KEYS.VERSION_DATA_STATE),
    ).toBe(!nativeSceneStorage);
    expect(h.elements.map(({ id }) => id)).toEqual([
      nativeSceneStorage ? liveElement.id : storedElement.id,
    ]);
  },
);

it("ignores unrelated hash changes and preserves the live scene and viewport", async () => {
  window.__excalidrawZNativeSceneStorage = true;
  await render(<ExcalidrawApp />);
  const element = createRectangle();
  API.updateScene({ elements: [element], appState: { scrollX: 123 } });

  await changeFragment("#ordinary-anchor");

  expect(h.elements.map(({ id }) => id)).toEqual([element.id]);
  expect(h.state.scrollX).toBe(123);
  expect(h.state.isLoading).toBe(false);
});

it("loads an explicit scene link and keeps the live scene if the next import fails", async () => {
  window.__excalidrawZNativeSceneStorage = true;
  const { getByRole } = await render(<ExcalidrawApp />);
  const element = createRectangle();
  const importScene = vi.spyOn(sceneData, "importFromBackend");
  importScene.mockResolvedValueOnce({ elements: [element] });

  await changeFragment("#json=scene,key");

  expect(importScene).toHaveBeenCalledWith("scene", "key");
  expect(h.elements.map(({ id }) => id)).toEqual([element.id]);

  importScene.mockResolvedValueOnce({});
  await changeFragment("#json=missing,key");
  await act(async () => {
    fireEvent.click(getByRole("button", { name: "Replace my content" }));
  });

  expect(importScene).toHaveBeenCalledWith("missing", "key");
  expect(h.elements.map(({ id }) => id)).toEqual([element.id]);
  expect(h.state.isLoading).toBe(false);
});

it("keeps saving app state and media without rewriting browser scene data", async () => {
  window.__excalidrawZNativeSceneStorage = true;
  const key = STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS;
  const versionKey = STORAGE_KEYS.VERSION_DATA_STATE;
  localStorage.setItem(key, JSON.stringify([createRectangle()]));
  const legacyScene = localStorage.getItem(key);
  localStorage.setItem(versionKey, "123");
  const fileId = "native-scene-storage-image" as FileId;
  const image = API.createElement({ type: "image", fileId });
  const file: BinaryFileData = {
    id: fileId,
    mimeType: "image/png",
    dataURL: "data:image/png;base64,AA==" as DataURL,
    created: 1,
  };

  await new Promise<void>((resolve) => {
    LocalData.save(
      [image],
      {
        ...getDefaultAppState(),
        width: 800,
        height: 600,
        offsetLeft: 0,
        offsetTop: 0,
        viewBackgroundColor: backgroundColor,
      },
      { [fileId]: file },
      resolve,
    );
    LocalData.flushSave();
  });

  expect(localStorage.getItem(key)).toBe(legacyScene);
  expect(localStorage.getItem(versionKey)).toBe("123");
  expect(
    JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE)!),
  ).toMatchObject({ viewBackgroundColor: backgroundColor });
  expect((await LocalData.fileStorage.getFiles([fileId])).loadedFiles).toEqual([
    expect.objectContaining(file),
  ]);
});
