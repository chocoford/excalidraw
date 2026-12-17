import { createHash } from "node:crypto";

import { vi } from "vitest";

import { loadFileBuffer } from "./load+save";
import {
  cancelCurrentFileSaveStream,
  requestCurrentFileSaveStream,
} from "./saveStream";

const createSubscription = () => {
  const listeners = new Set();
  return {
    listeners,
    add: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fire: () => [...listeners].forEach((listener) => listener()),
  };
};

const start = (options = {}) =>
  requestCurrentFileSaveStream({
    streamId: "autosave",
    deferWhileDrawing: true,
    ...options,
  });

describe("interruptible autosave stream", () => {
  let helper;
  let elements;
  let appState;
  let files;
  let pointerDown;
  let sceneUpdate;
  let messages;

  beforeEach(() => {
    vi.useFakeTimers();
    // Force a fixed budget so tests can dispatch input between individual slices.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now++);
    vi.stubGlobal("crypto", {
      subtle: {
        digest: async (_, bytes) =>
          new Uint8Array(createHash("sha256").update(bytes).digest()).buffer,
      },
    });
    pointerDown = createSubscription();
    sceneUpdate = createSubscription();
    elements = [];
    files = {};
    appState = { cursorButton: "up", theme: "light" };
    helper = {
      currentFileId: "file-1",
      lastStateChangeRevision: 42,
      _api: {
        getSceneElementsIncludingDeleted: () => elements,
        getFiles: () => files,
        getAppState: () => appState,
        onPointerDown: pointerDown.add,
        _excalidrawZ: {
          onSceneUpdate: sceneUpdate.add,
          applyFileScene: vi.fn(),
        },
      },
    };
    messages = [];
    vi.stubGlobal("excalidrawZHelper", helper);
    vi.stubGlobal("webkit", {
      messageHandlers: {
        excalidrawZ: { postMessage: (message) => messages.push(message) },
      },
    });
  });

  afterEach(() => {
    cancelCurrentFileSaveStream("autosave");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const assertDeferred = () => {
    expect(messages.filter(({ event }) => event.endsWith("Failed"))).toEqual([
      {
        event: "currentFileSaveStreamFailed",
        data: expect.objectContaining({
          streamId: "autosave",
          code: "autosaveDeferred",
        }),
      },
    ]);
    expect(messages.some(({ event }) => event.endsWith("Finished"))).toBe(
      false,
    );
    expect(pointerDown.listeners.size).toBe(0);
    expect(sceneUpdate.listeners.size).toBe(0);
  };

  it("yields while serializing, then stops before visiting the rest of the scene on pointerdown", async () => {
    let serialized = 0;
    elements = Array.from({ length: 200 }, (_, id) => ({
      toJSON: () => {
        serialized++;
        return { id };
      },
    }));
    expect(start()).toEqual({ supported: true });
    expect(serialized).toBe(0);
    await vi.advanceTimersToNextTimerAsync();
    expect(serialized).toBeGreaterThan(0);
    expect(serialized).toBeLessThan(elements.length);
    const partial = serialized;
    pointerDown.fire();
    await vi.runAllTimersAsync();
    expect(serialized).toBe(partial);
    expect(messages).toHaveLength(1);
    assertDeferred();
  });

  it("streams the same document bytes, including large strokes, media, and split Unicode pairs", async () => {
    const dataURL = `data:image/png;base64,${"A".repeat(
      16_362,
    )}\u{1f308}\\\n${"B".repeat(20_000)}`;
    const file = {
      id: "image",
      mimeType: "image/png",
      dataURL,
      unused: undefined,
    };
    files = { image: file };
    elements = [
      { id: "a", type: "image", fileId: "image" },
      {
        id: "b",
        points: Array.from({ length: 1200 }, (_, i) => [i, 0.25]),
        pressures: Array(1200).fill(0.5),
      },
      { id: "c", text: `${"x".repeat(16_375)}\u{1f308}` },
    ];
    start({ chunkSize: 1024 });
    await vi.runAllTimersAsync();

    const chunks = messages.filter(({ event }) => event.endsWith("Chunk"));
    expect(chunks.length).toBeGreaterThan(1);
    const bytes = Buffer.concat(
      chunks.map(({ data }, index) => {
        expect(data.index).toBe(index);
        return Buffer.from(data.base64, "base64");
      }),
    );
    expect(bytes.toString()).toBe(
      JSON.stringify({ elements, appState, files }),
    );
    expect(messages[0]).toMatchObject({
      event: "currentFileSaveStreamStarted",
      data: { totalBytes: bytes.length, revision: 42 },
    });
    expect(messages.at(-1)).toMatchObject({
      event: "currentFileSaveStreamFinished",
      data: {
        totalBytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
    });
    expect(cancelCurrentFileSaveStream("autosave")).toEqual({
      cancelled: false,
    });
    expect(sceneUpdate.listeners.size).toBe(0);
  });

  it.each(["scene update", "file identity change", "explicit cancellation"])(
    "discards an in-flight stream after %s",
    async (action) => {
      elements = [{ text: "x".repeat(8192) }];
      start({ chunkSize: 1024 });
      while (
        !messages.some(({ event }) => event.endsWith("Chunk")) &&
        vi.getTimerCount()
      ) {
        await vi.advanceTimersToNextTimerAsync();
      }
      expect(messages.at(-1)?.event).toBe("currentFileSaveStreamChunk");
      const count = messages.length;

      if (action === "scene update") {
        sceneUpdate.fire();
      } else if (action === "file identity change") {
        helper.currentFileId = "another-file";
      } else {
        expect(cancelCurrentFileSaveStream("unknown")).toEqual({
          cancelled: false,
        });
        expect(cancelCurrentFileSaveStream("autosave")).toEqual({
          cancelled: true,
        });
        expect(cancelCurrentFileSaveStream("autosave")).toEqual({
          cancelled: false,
        });
      }

      await vi.runAllTimersAsync();
      expect(messages).toHaveLength(count + 1);
      assertDeferred();
    },
  );

  it("defers at the start of a file load, even before the file identity changes", async () => {
    start();
    const failedLoad = loadFileBuffer(
      new TextEncoder().encode("{"),
      "file-2",
      "load-1",
    );
    expect(helper.currentFileId).toBe("file-1");
    assertDeferred();
    await expect(failedLoad).rejects.toThrow("invalid JSON");
    await vi.runAllTimersAsync();
    expect(messages).toHaveLength(1);
  });

  it("does not read the scene if a stroke is already in progress", async () => {
    const readElements = vi.spyOn(
      helper._api,
      "getSceneElementsIncludingDeleted",
    );
    appState.cursorButton = "down";
    start();
    await vi.runAllTimersAsync();
    expect(readElements).not.toHaveBeenCalled();
    assertDeferred();
  });

  it("does not defer or subscribe during manual save", async () => {
    appState.cursorButton = "down";
    start({ streamId: "manual", deferWhileDrawing: false });
    expect(pointerDown.listeners.size).toBe(0);
    sceneUpdate.fire();
    expect(cancelCurrentFileSaveStream("manual")).toEqual({ cancelled: false });
    await vi.runAllTimersAsync();
    expect(messages.at(-1)).toMatchObject({
      event: "currentFileSaveStreamFinished",
      data: { streamId: "manual" },
    });
  });
});
