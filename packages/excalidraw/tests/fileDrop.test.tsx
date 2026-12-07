import React from "react";
import { vi } from "vitest";

import { MIME_TYPES, resolvablePromise } from "@excalidraw/common";

import type { FileId } from "@excalidraw/element/types";

import { handleExcalidrawFileDrop } from "../../../excalidraw-app/excalidrawZ/load+save";
import * as blob from "../data/blob";
import { serializeAsJSON, serializeLibraryAsJSON } from "../data/json";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { mockMultipleHTMLImageElements } from "./helpers/mocks";
import { Keyboard } from "./helpers/ui";
import { act, fireEvent, render, waitFor } from "./test-utils";
import { GlobalTestState } from "./test-utils";

const { h } = window;

// jsdom has no DragEvent constructor. MouseEvent supplies the coordinates and
// modifier keys, and the data store models files being protected until drop.
const drag = (
  target: Element,
  type: string,
  {
    files = [],
    types = ["Files"],
    simulated = false,
    ...init
  }: MouseEventInit & {
    files?: File[];
    types?: string[];
    simulated?: boolean;
  } = {},
) => {
  const event = new target.ownerDocument.defaultView!.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 200,
    clientY: 200,
    ...init,
  });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      dropEffect: "none",
      types,
      files: type === "drop" ? files : [],
      items: files.map((file) => ({
        kind: "file",
        type: file.type,
        getAsFile: () => (type === "drop" ? file : null),
      })),
    },
  });
  if (simulated) {
    Object.defineProperty(event, "simulated", { value: true });
  }
  fireEvent(target, event);
  return event as MouseEvent & { dataTransfer: { dropEffect: string } };
};

const overlay = () =>
  GlobalTestState.renderResult.container.querySelector(".file-drop-overlay");

const sceneFile = (name = "scene.excalidraw", type: string = MIME_TYPES.json) =>
  new h.app.ownerWindow.File(
    [
      serializeAsJSON(
        [API.createElement({ type: "ellipse", id: "existing" })],
        { ...h.state, viewBackgroundColor: "#ff0000" },
        {},
        "local",
      ),
    ],
    name,
    { type },
  );

describe("file drop overlay", () => {
  it("ignores text and library-item drags, and stays visible across child boundaries", async () => {
    await render(<Excalidraw />);
    const canvas = GlobalTestState.interactiveCanvas;
    const container = canvas.closest(".excalidraw")!;

    for (const type of [MIME_TYPES.text, MIME_TYPES.excalidrawlibIds]) {
      drag(canvas, "dragenter", { types: [type] });
      expect(overlay()).toBeNull();
    }

    drag(container, "dragenter");
    expect(overlay()?.textContent).toContain("Drop to replace content");
    drag(canvas, "dragenter");
    drag(container, "dragleave");
    expect(overlay()).not.toBeNull();
    drag(canvas, "dragleave");
    expect(overlay()).toBeNull();
  });

  it("updates when Shift changes through drag events or keyboard events", async () => {
    await render(<Excalidraw />);
    const canvas = GlobalTestState.interactiveCanvas;
    drag(canvas, "dragenter", { shiftKey: true });
    expect(overlay()?.textContent).toContain("Drop to add to canvas");

    drag(canvas, "dragover", { shiftKey: false });
    expect(overlay()?.textContent).toContain("Drop to replace content");
    fireEvent.keyDown(h.app.ownerDocument, { key: "Shift", shiftKey: true });
    expect(overlay()?.textContent).toContain(
      "Your existing content will be kept",
    );
    fireEvent.keyUp(h.app.ownerDocument, { key: "Shift", shiftKey: false });
    expect(overlay()?.textContent).toContain("Drop to replace content");
  });

  it.each(["drop", "dragend", "Escape", "blur"])(
    "clears on %s and can show again for the next drag",
    async (type) => {
      await render(<Excalidraw />);
      const canvas = GlobalTestState.interactiveCanvas;
      drag(canvas, "dragenter");
      expect(overlay()).not.toBeNull();

      if (type === "Escape") {
        fireEvent.keyDown(h.app.ownerDocument, { key: "Escape" });
      } else if (type === "blur") {
        fireEvent.blur(h.app.ownerWindow);
      } else {
        drag(h.app.ownerDocument.body, type);
      }
      expect(overlay()).toBeNull();
      drag(canvas, "dragenter");
      expect(overlay()).not.toBeNull();
      drag(canvas, "dragleave");
      expect(overlay()).toBeNull();
    },
  );

  it.each([
    { types: [MIME_TYPES.jpg] },
    { types: [MIME_TYPES.webp] },
    { types: [MIME_TYPES.gif] },
    { types: [MIME_TYPES.png] },
    { types: [MIME_TYPES.svg] },
    { types: ["image/tiff"] },
    { types: [MIME_TYPES.png, MIME_TYPES.svg] },
    { types: [MIME_TYPES.json, MIME_TYPES.jpg] },
  ])("keeps the canvas visible for image drags: $types", async ({ types }) => {
    await render(<Excalidraw />);
    const canvas = GlobalTestState.interactiveCanvas;
    const files = types.map(
      (type) => new h.app.ownerWindow.File([], "file", { type }),
    );

    drag(canvas, "dragenter", { files });
    expect(overlay()).toBeNull();
    drag(canvas, "dragover", { files, shiftKey: true });
    fireEvent.keyDown(h.app.ownerDocument, { key: "Shift", shiftKey: true });
    expect(overlay()).toBeNull();
    fireEvent.keyUp(h.app.ownerDocument, { key: "Shift", shiftKey: false });
    drag(canvas, "dragleave", { files });

    // A later scene drag must still show the overlay.
    drag(canvas, "dragenter");
    expect(overlay()?.textContent).toContain("Drop to replace content");
  });

  it("describes library imports without reading protected files", async () => {
    await render(<Excalidraw />);
    const file = new h.app.ownerWindow.File([], "file", {
      type: MIME_TYPES.excalidrawlib,
    });
    drag(GlobalTestState.interactiveCanvas, "dragenter", { files: [file] });
    expect(overlay()?.textContent).toContain("Drop to import library");
  });

  it("mentions libraries when the file type is unknown, as for OS-dragged .excalidraw(lib) files", async () => {
    await render(<Excalidraw />);
    const canvas = GlobalTestState.interactiveCanvas;
    const untyped = new h.app.ownerWindow.File([], "file", { type: "" });
    drag(canvas, "dragenter", { files: [untyped] });
    expect(overlay()?.textContent).toContain("Drop to replace content");
    expect(overlay()?.textContent).toContain("Library files will append");
    drag(canvas, "dragleave");

    const json = new h.app.ownerWindow.File([], "file", {
      type: MIME_TYPES.json,
    });
    drag(canvas, "dragenter", { files: [json] });
    expect(overlay()?.textContent).toContain("Drop to replace content");
    expect(overlay()?.textContent).not.toContain("Library files");
  });

  it.each([
    { interaction: false as const },
    { ui: false as const },
    { viewModeEnabled: true },
  ])("respects disabled interaction/UI: %j", async (props) => {
    await render(<Excalidraw {...props} />);
    drag(GlobalTestState.interactiveCanvas, "dragenter");
    expect(overlay()).toBeNull();
  });
});

describe("dropping scenes", () => {
  beforeEach(async () => {
    await render(
      <Excalidraw
        handleKeyboardGlobally
        initialData={{
          elements: [API.createElement({ type: "rectangle", id: "existing" })],
          appState: { viewBackgroundColor: "#ffffff" },
        }}
      />,
    );
  });

  it("replaces the scene by default, removes the overlay, and toasts how to undo", async () => {
    const original = h.elements[0];
    drag(GlobalTestState.interactiveCanvas, "dragenter");
    drag(GlobalTestState.interactiveCanvas, "drop", { files: [sceneFile()] });
    expect(overlay()).toBeNull();
    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "ellipse" }),
      ]);
      expect(h.state.viewBackgroundColor).toBe("#ff0000");
    });
    expect(h.state.toast?.message).toMatch(/^Content replaced\. .+Z to undo$/);

    await waitFor(() => expect(API.getUndoStack()).toHaveLength(1));
    Keyboard.undo();
    expect(h.app.scene.getNonDeletedElements()).toEqual([
      expect.objectContaining({ id: original.id, type: "rectangle" }),
    ]);
    expect(h.state.viewBackgroundColor).toBe("#ffffff");
  });

  it("toasts how to undo when a scene embedded in an image replaces the scene", async () => {
    const file = await API.loadFile("./fixtures/smiley_embedded_v2.png");
    drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });
    await waitFor(() =>
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "text", text: "😀" }),
      ]),
    );
    expect(h.state.toast?.message).toMatch(/^Content replaced\./);
  });

  it("Shift-drop keeps existing content and settings, remaps IDs, and can be undone", async () => {
    const original = h.elements[0];
    drag(GlobalTestState.interactiveCanvas, "dragenter");
    drag(GlobalTestState.interactiveCanvas, "drop", {
      files: [sceneFile()],
      shiftKey: true,
    });
    expect(overlay()).toBeNull();
    await waitFor(() => expect(h.elements).toHaveLength(2));
    expect(h.state.toast).toBeNull();
    expect(h.elements[0]).toEqual(original);
    expect(h.elements[1].id).not.toBe(original.id);
    expect(h.elements[1]).toMatchObject({ type: "ellipse", x: 150, y: 150 });
    expect(h.state.viewBackgroundColor).toBe("#ffffff");
    expect(h.state.selectedElementIds).toEqual({ [h.elements[1].id]: true });

    await waitFor(() => expect(API.getUndoStack()).toHaveLength(1));
    Keyboard.undo();
    expect(h.app.scene.getNonDeletedElements()).toEqual([original]);
    Keyboard.redo();
    expect(h.app.scene.getNonDeletedElements()).toHaveLength(2);
  });

  it.each(["png", "svg"])(
    "Shift-drop adds the scene embedded in a %s",
    async (ext) => {
      const file = await API.loadFile(`./fixtures/smiley_embedded_v2.${ext}`);
      drag(GlobalTestState.interactiveCanvas, "drop", {
        files: [file],
        shiftKey: true,
      });
      await waitFor(() => expect(h.elements).toHaveLength(2));
      expect(h.elements[0].id).toBe("existing");
      expect(h.elements[1]).toMatchObject({ type: "text", text: "😀" });
    },
  );
});

describe("dropping files in the native host", () => {
  const postMessage = vi.fn();
  const correlatedMessages = () =>
    postMessage.mock.calls
      .map(([message]) => message)
      .filter(({ data }) => typeof data?.dropId === "string");
  const lifecycleMessages = () =>
    correlatedMessages().filter(({ event }) => event.startsWith("onFileDrop"));
  const enableNotifications = (enabled = true) =>
    window.excalidrawZHelper!.setNativeFileDropNotificationsEnabled!(enabled);
  const cancelDrop = (dropId: string) =>
    window.excalidrawZHelper!.cancelNativeFileDrop!(dropId);

  beforeEach(async () => {
    postMessage.mockReset();
    vi.stubGlobal("__excalidrawZNativeSceneStorage", true);
    vi.stubGlobal("webkit", {
      messageHandlers: { excalidrawZ: { postMessage } },
    });
    vi.stubGlobal("excalidrawZHelper", {
      ...window.excalidrawZHelper,
      currentFileId: "current-file",
      handleExcalidrawFileDrop,
    });
    await render(
      <Excalidraw
        initialData={{
          elements: [API.createElement({ type: "rectangle", id: "existing" })],
          appState: { viewBackgroundColor: "#ffffff" },
        }}
      />,
    );
  });

  afterEach(() => {
    enableNotifications(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    { name: "scene.EXCALIDRAW", type: "", shiftKey: false },
    { name: "scene.excalidraw", type: MIME_TYPES.json, shiftKey: true },
    { name: "scene.json", type: MIME_TYPES.json, shiftKey: false },
  ])(
    "forwards $name to the host (Shift: $shiftKey) without touching the canvas",
    async ({ name, type, shiftKey }) => {
      const canvas = GlobalTestState.interactiveCanvas;
      const file = sceneFile(name, type);
      const original = h.elements[0];

      drag(canvas, "dragenter", { files: [file], shiftKey });
      const dragOver = drag(canvas, "dragover", { files: [file], shiftKey });
      expect(dragOver.dataTransfer.dropEffect).toBe("copy");
      expect(overlay()).toBeNull();
      drag(canvas, "drop", { files: [file], shiftKey });

      await waitFor(() =>
        expect(postMessage).toHaveBeenCalledWith({
          event: "onDropExcalidrawFile",
          data: {
            fileName: name,
            fileSize: file.size,
            dataString: expect.any(String),
          },
        }),
      );
      const drops = postMessage.mock.calls
        .map(([message]) => message)
        .filter((message) => message.event === "onDropExcalidrawFile");
      expect(drops).toHaveLength(1);
      expect(lifecycleMessages()).toHaveLength(0);
      expect(JSON.parse(drops[0].data.dataString)).toMatchObject({
        type: "excalidraw",
        elements: [expect.objectContaining({ type: "ellipse" })],
        appState: { viewBackgroundColor: "#ff0000" },
      });
      expect(h.elements).toEqual([original]);
      expect(h.state.viewBackgroundColor).toBe("#ffffff");
      expect(h.state.toast).toBeNull();
      expect(API.getUndoStack()).toHaveLength(0);
      expect(window.excalidrawZHelper?.currentFileId).toBe("current-file");
    },
  );

  it("notifies the host before reading a dropped file and correlates the handoff", async () => {
    expect(enableNotifications()).toEqual({ enabled: true });
    const file = sceneFile();
    const readText = vi.spyOn(
      h.app.ownerWindow.FileReader.prototype,
      "readAsText",
    );

    drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });

    const [start] = lifecycleMessages();
    expect(start).toEqual({
      event: "onFileDropStarted",
      data: {
        dropId: expect.any(String),
        files: [
          { fileName: file.name, fileSize: file.size, mimeType: file.type },
        ],
        sceneX: expect.any(Number),
        sceneY: expect.any(Number),
      },
    });
    const startIndex = postMessage.mock.calls.findIndex(
      ([message]) => message === start,
    );
    expect(postMessage.mock.invocationCallOrder[startIndex]).toBeLessThan(
      readText.mock.invocationCallOrder[0],
    );
    expect(lifecycleMessages()).toHaveLength(1);

    const { dropId } = start.data;
    await waitFor(() => expect(lifecycleMessages()).toHaveLength(2));
    expect(correlatedMessages()).toEqual([
      start,
      {
        event: "onDropExcalidrawFile",
        data: {
          fileName: file.name,
          fileSize: file.size,
          dataString: expect.stringContaining('"type": "excalidraw"'),
          dropId,
        },
      },
      { event: "onFileDropFinished", data: { dropId, status: "forwarded" } },
    ]);
    expect(cancelDrop(dropId)).toEqual({ cancelled: false });
  });

  it.each([
    ["document.pdf", MIME_TYPES.pdf, "%PDF-1.7", "onDropPDF"],
    [
      "library.excalidrawlib",
      MIME_TYPES.excalidrawlib,
      serializeLibraryAsJSON([]),
      "onLoadLibrary",
    ],
  ])(
    "correlates lifecycle notifications for %s",
    async (name, type, contents, event) => {
      enableNotifications();
      const file = new h.app.ownerWindow.File([contents], name, { type });
      drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });

      const [start] = lifecycleMessages();
      const { dropId, sceneX, sceneY } = start.data;
      await waitFor(() => expect(lifecycleMessages()).toHaveLength(2));
      expect(correlatedMessages()[1]).toEqual({
        event,
        data: expect.objectContaining(
          event === "onDropPDF"
            ? {
                dropId,
                sceneX,
                sceneY,
                base64Data: h.app.ownerWindow.btoa(contents),
              }
            : { dropId, type: "excalidrawlib", libraryItems: [] },
        ),
      });
      expect(lifecycleMessages()[1]).toEqual({
        event: "onFileDropFinished",
        data: { dropId, status: "forwarded" },
      });
    },
  );

  it.each([
    ["scene.excalidraw", MIME_TYPES.excalidraw, "readAsText"],
    ["document.pdf", MIME_TYPES.pdf, "readAsDataURL"],
    ["library.excalidrawlib", MIME_TYPES.excalidrawlib, "readAsText"],
  ] as const)(
    "cancels reading %s before sending its data to the host",
    async (name, type, method) => {
      enableNotifications();
      const file = new h.app.ownerWindow.File(["contents"], name, { type });
      const readerPrototype = h.app.ownerWindow.FileReader.prototype;
      const read = vi
        .spyOn(readerPrototype, method)
        .mockImplementation(() => undefined);
      const abort = vi.spyOn(readerPrototype, "abort");
      drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });

      const [start] = lifecycleMessages();
      const { dropId } = start.data;
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await act(async () => {
        expect(cancelDrop(dropId)).toEqual({ cancelled: true });
      });
      expect(abort).toHaveBeenCalledTimes(1);
      expect(cancelDrop(dropId)).toEqual({ cancelled: false });
      expect(correlatedMessages()).toEqual([
        start,
        { event: "onFileDropFinished", data: { dropId, status: "cancelled" } },
      ]);
      expect(h.state.errorMessage).toBeNull();
    },
  );

  it("routes an image with embedded scene data to image insertion", async () => {
    enableNotifications();
    const file = await API.loadFile("./fixtures/smiley_embedded_v2.png");
    const original = h.elements[0];
    const fileId = "dropped-image" as FileId;
    vi.spyOn(blob, "generateIdFromFile").mockResolvedValue(fileId);
    vi.spyOn(blob, "resizeImageFile").mockResolvedValue(file);
    mockMultipleHTMLImageElements([[100, 100]]);

    drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });

    await waitFor(() => expect(lifecycleMessages()).toHaveLength(2));
    expect(h.elements).toEqual([
      original,
      expect.objectContaining({ type: "image", fileId }),
    ]);
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: "onDropExcalidrawFile" }),
    );
    const [start, end] = lifecycleMessages();
    expect(end).toEqual({
      event: "onFileDropFinished",
      data: { dropId: start.data.dropId, status: "handled" },
    });
    Keyboard.undo();
    expect(h.app.scene.getNonDeletedElements()).toEqual([original]);
  });

  it("cancels a pending image drop without leaving elements or undo entries", async () => {
    enableNotifications();
    const file = await API.loadFile("./fixtures/smiley_embedded_v2.png");
    const original = h.elements[0];
    const pendingId = resolvablePromise<FileId>();
    const generateId = vi
      .spyOn(blob, "generateIdFromFile")
      .mockReturnValue(pendingId);
    const resize = vi.spyOn(blob, "resizeImageFile");
    drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });

    const [start] = lifecycleMessages();
    await waitFor(() => expect(generateId).toHaveBeenCalled());
    expect(h.elements).toEqual([original]);
    await act(async () => {
      expect(cancelDrop(start.data.dropId)).toEqual({ cancelled: true });
      pendingId.resolve("aborted-image" as FileId);
    });
    expect(lifecycleMessages()[1]?.data.status).toBe("cancelled");
    expect(resize).not.toHaveBeenCalled();
    expect(h.elements).toEqual([original]);
    expect(API.getUndoStack()).toHaveLength(0);
    expect(h.state.errorMessage).toBeNull();
  });

  it("reports an error after a failed handoff and does not report success", async () => {
    enableNotifications();
    postMessage.mockImplementation(({ event }) => {
      if (event === "onDropExcalidrawFile") {
        throw new Error("bridge error");
      }
    });
    const original = h.elements[0];
    drag(GlobalTestState.interactiveCanvas, "drop", { files: [sceneFile()] });

    await waitFor(() => expect(lifecycleMessages()).toHaveLength(2));
    const [start, end] = lifecycleMessages();
    expect(end).toEqual({
      event: "onFileDropFinished",
      data: {
        dropId: start.data.dropId,
        status: "failed",
        message: expect.any(String),
      },
    });
    expect(h.elements).toEqual([original]);
  });

  it("does not notify the host for text or programmatic image drops", async () => {
    enableNotifications();
    const file = await API.loadFile("./fixtures/smiley_embedded_v2.png");
    const insertImages = vi
      .spyOn(h.app as any, "insertImages")
      .mockResolvedValue(1);

    drag(GlobalTestState.interactiveCanvas, "drop", {
      types: [MIME_TYPES.text],
    });
    drag(GlobalTestState.interactiveCanvas, "drop", {
      files: [file],
      simulated: true,
    });

    await waitFor(() => expect(insertImages).toHaveBeenCalled());
    expect(lifecycleMessages()).toHaveLength(0);
  });

  it("does not replace the scene when forwarding to the host fails", async () => {
    vi.stubGlobal("webkit", undefined);
    const original = h.elements[0];
    drag(GlobalTestState.interactiveCanvas, "drop", { files: [sceneFile()] });

    await waitFor(() => expect(h.state.errorMessage).toBeTruthy());
    expect(h.elements).toEqual([original]);
    expect(h.state.isLoading).toBe(false);
  });
});

describe("dropping a scene with a custom font", () => {
  it("resolves the font", async () => {
    const resolve = vi.fn(async () => ({
      fontFaces: [{ uri: "https://example.com/font.woff2" }] as const,
      metadata: {
        metrics: {
          unitsPerEm: 1000,
          ascender: 800,
          descender: -200,
          lineHeight: 1.2,
        },
      },
    }));
    await render(
      <Excalidraw
        handleKeyboardGlobally
        fontProviders={{ "test.drop": { resolve, availableFonts: [] } }}
      />,
    );
    const file = new h.app.ownerWindow.File(
      [
        serializeAsJSON(
          [
            API.createElement({
              type: "text",
              text: "a",
              fontFamily: "test.drop:Font",
            }),
          ],
          h.state,
          {},
          "local",
        ),
      ],
      "scene.excalidraw",
      { type: MIME_TYPES.json },
    );

    drag(GlobalTestState.interactiveCanvas, "drop", { files: [file] });

    await waitFor(() => expect(resolve).toHaveBeenCalledWith("Font"));
  });
});

describe("ignoring drops", () => {
  it.each([
    ["in view mode", { viewModeEnabled: true }],
    ["when non-interactive", { interaction: false as const }],
  ])(
    "%s, cancels the browser default and changes nothing",
    async (_, props) => {
      await render(
        <Excalidraw
          {...props}
          initialData={{
            elements: [
              API.createElement({ type: "rectangle", id: "existing" }),
            ],
            appState: { viewBackgroundColor: "#ffffff" },
          }}
        />,
      );
      const canvas = GlobalTestState.interactiveCanvas;
      const original = h.elements[0];

      drag(canvas, "dragenter");
      const dragOver = drag(canvas, "dragover");
      expect(dragOver.defaultPrevented).toBe(true);
      expect(dragOver.dataTransfer.dropEffect).toBe("none");
      expect(overlay()).toBeNull();

      const drop = drag(canvas, "drop", { files: [sceneFile()] });
      expect(drop.defaultPrevented).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(h.elements).toEqual([original]);
      expect(h.state.viewBackgroundColor).toBe("#ffffff");
    },
  );
});

it("cancels file drags over a modal so the browser doesn't open the file", async () => {
  await render(<Excalidraw />);
  act(() => h.app.setState({ openDialog: { name: "help" } }));
  const modal = await waitFor(() => {
    const modal = document.querySelector(".excalidraw-modal-container .Modal");
    expect(modal).not.toBeNull();
    return modal!;
  });
  expect(GlobalTestState.interactiveCanvas.closest(".excalidraw")).not.toBe(
    modal.closest(".excalidraw"),
  );

  const dragOver = drag(modal, "dragover");
  expect(dragOver.defaultPrevented).toBe(true);
  expect(dragOver.dataTransfer.dropEffect).toBe("none");
  expect(drag(modal, "drop").defaultPrevented).toBe(true);

  // text can still be dropped natively, e.g. into a modal's inputs
  expect(
    drag(modal, "dragover", { types: [MIME_TYPES.text] }).defaultPrevented,
  ).toBe(false);
});
