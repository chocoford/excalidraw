import React from "react";
import { vi } from "vitest";

import { resolvablePromise } from "@excalidraw/common";

import { loadFileBuffer } from "../../../excalidraw-app/excalidrawZ/load+save";
import { CaptureUpdateAction, Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, render, unmountComponent } from "./test-utils";

describe("ExcalidrawZ file scene loading", () => {
  const h = window.h;

  beforeEach(() => {
    unmountComponent();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("acknowledges an empty scene with RAF suspended and image hydration pending", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
      />,
    );
    const helper = {
      ...window.excalidrawZHelper,
      _api: h.app.api,
      currentFileId: "previous-file",
    };
    vi.stubGlobal("excalidrawZHelper", helper);

    const imageHydration = resolvablePromise<void>();
    const addNewImagesToImageCache = vi
      .spyOn(h.app as any, "addNewImagesToImageCache")
      .mockReturnValue(imageHydration);
    vi.spyOn(h.app.ownerWindow, "requestAnimationFrame").mockReturnValue(1);
    const commits = vi.fn();
    const unsubscribe = h.app.api.onChange((elements, appState) => {
      commits(
        helper.currentFileId,
        elements.length,
        appState.viewBackgroundColor,
      );
    });

    const buffer = new TextEncoder().encode(
      JSON.stringify({
        type: "excalidraw",
        version: 2,
        elements: [],
        appState: { viewBackgroundColor: "#e7f5ff" },
        files: {},
      }),
    );
    await act(async () => {
      await expect(
        loadFileBuffer(buffer, "next-file", "hidden-load"),
      ).resolves.toMatchObject({
        requestId: "hidden-load",
        fileId: "next-file",
        elementCount: 0,
      });
    });
    unsubscribe();

    expect(addNewImagesToImageCache).toHaveBeenCalled();
    expect(commits).toHaveBeenCalledWith("next-file", 0, "#e7f5ff");
    expect(h.elements).toEqual([]);
    expect(h.state.isLoading).toBe(false);
  });

  it("keeps the first edit undoable after switching files in quick succession", async () => {
    await render(<Excalidraw handleKeyboardGlobally />);
    vi.useFakeTimers();
    const first = API.createElement({ type: "rectangle", id: "first" });
    const second = API.createElement({ type: "ellipse", id: "second" });
    const edit = API.createElement({ type: "rectangle", id: "edit" });
    const { applyFileScene } = (h.app.api as any)._excalidrawZ;

    act(() => {
      applyFileScene(
        { elements: [first], appState: h.state, files: {} },
        vi.fn(),
      );
    });
    act(() => {
      applyFileScene(
        { elements: [second], appState: h.state, files: {} },
        vi.fn(),
      );
    });
    expect(API.getUndoStack()).toHaveLength(0);
    API.updateScene({
      elements: [...h.elements, edit],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    expect(API.getUndoStack()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(500));
    Keyboard.undo();
    expect(h.app.scene.getNonDeletedElements().map(({ id }) => id)).toEqual([
      "second",
    ]);
  });
});
