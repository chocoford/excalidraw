import { MIME_TYPES } from "@excalidraw/common";
import { loadFromBlob } from "@excalidraw/excalidraw/data/blob";
import * as renderer from "@excalidraw/excalidraw/renderer/staticScene";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";

import type { BinaryFiles, DataURL, FileId } from "@excalidraw/element/types";

import * as exportUtils from "../../packages/utils/src";

import { createNativePngExportBridge } from "./nativePngExport";

const dataURL = "data:image/png;base64,iVBORw0KGgo=" as DataURL;
const fileId = "photo" as FileId;
const files: BinaryFiles = {
  [fileId]: { id: fileId, mimeType: MIME_TYPES.png, dataURL, created: 1 },
};

describe("native PNG export", () => {
  let bridge: ReturnType<typeof createNativePngExportBridge>;
  let messages: { event: string; data: Record<string, any> }[];

  beforeEach(() => {
    messages = [];
    vi.stubGlobal("webkit", {
      messageHandlers: {
        excalidrawZ: {
          postMessage: (message: typeof messages[number]) =>
            messages.push(message),
        },
      },
    });
    bridge = createNativePngExportBridge(window, () => undefined);
  });

  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const terminal = async (exportID: string) => {
    await vi.waitFor(() => {
      expect(
        messages.find(
          ({ event, data }) =>
            data.exportID === exportID &&
            /Finished|Failed|Cancelled/.test(event),
        ),
      ).toBeDefined();
    });
    return messages.find(
      ({ event, data }) =>
        data.exportID === exportID && /Finished|Failed|Cancelled/.test(event),
    )!;
  };

  it("exports a >16,384 px drawing with an image at the requested scale and reopens the streamed PNG", async () => {
    // jsdom has no decoder; the production renderer still takes the image path.
    const loadImage = vi
      .spyOn(HTMLImageElement.prototype, "src", "set")
      .mockImplementation(function (this: HTMLImageElement) {
        Object.defineProperties(this, {
          naturalWidth: { value: 1 },
          naturalHeight: { value: 1 },
        });
        queueMicrotask(() => this.dispatchEvent(new Event("load")));
      });
    const render = vi.spyOn(renderer, "renderStaticScene");
    const image = API.createElement({
      type: "image",
      id: "photo-element",
      fileId,
      status: "saved",
      x: 0,
      y: 0,
      width: 64,
      height: 48,
    });
    const shape = API.createElement({
      type: "rectangle",
      id: "far-shape",
      x: 9000,
      y: 0,
      width: 100,
      height: 20,
    });
    const measured = await bridge.measureNativePngExport({
      elements: [image, shape],
      options: { exportScale: 2 },
    });
    expect(measured).toEqual({
      width: 18240,
      height: 136,
      isLarge: false,
      canExport: true,
    });
    expect(render).not.toHaveBeenCalled();
    expect(loadImage).not.toHaveBeenCalled();
    expect(messages).toEqual([]);

    const exportID = "full-size";
    expect(
      bridge.startNativePngExport({
        exportID,
        elements: [image, shape],
        files,
        options: {
          exportScale: 2,
          withBackground: false,
          exportWithDarkMode: true,
          exportEmbedScene: true,
        },
      }),
    ).toEqual({ accepted: true, exportID });
    const finished = await terminal(exportID);
    expect(finished).toMatchObject({
      event: "nativePngExportFinished",
      data: {
        exportID,
        width: measured.width,
        height: measured.height,
        mimeType: MIME_TYPES.png,
        maxChunkBytes: 262144,
      },
    });
    const events = messages.map(({ event }) => event);
    expect(events[0]).toBe("nativePngExportProgress");
    expect(messages.at(-2)).toMatchObject({ data: { exportID, progress: 1 } });
    expect(
      render.mock.calls.some(([scene]) =>
        scene.visibleElements.some(({ id }) => id === image.id),
      ),
    ).toBe(true);
    expect(render.mock.calls[0][0].appState).toMatchObject({
      theme: "dark",
      viewBackgroundColor: "transparent",
    });

    await expect(
      bridge.readNativePngExportChunk(exportID, 0, 262145),
    ).rejects.toThrow(RangeError);
    const parts: Buffer[] = [];
    for (let offset = 0; offset < finished.data.totalBytes; ) {
      const chunk = await bridge.readNativePngExportChunk(
        exportID,
        offset,
        1024,
      );
      expect(chunk).toMatchObject({ exportID, offset });
      expect(chunk.length).toBe(
        Math.min(1024, finished.data.totalBytes - offset),
      );
      parts.push(Buffer.from(chunk.base64, "base64"));
      offset += chunk.length;
    }
    expect(parts.length).toBeGreaterThan(1);
    const bytes = Buffer.concat(parts);
    expect(bytes.length).toBe(finished.data.totalBytes);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes[25]]).toEqual(
      [18240, 136, 6],
    );
    const reopened = await loadFromBlob(
      new File([bytes], "large.excalidraw.png", { type: MIME_TYPES.png }),
      null,
      null,
    );
    expect(reopened.elements.map(({ id }) => id)).toEqual([image.id, shape.id]);
    expect(reopened.files[fileId].dataURL).toBe(dataURL);
    expect(bridge.releaseNativePngExport(exportID)).toEqual({ released: true });
    await expect(
      bridge.readNativePngExportChunk(exportID, 0, 10),
    ).rejects.toThrow("not available");
  });

  it("reports unsupported dimensions without decoding images or rendering", async () => {
    const render = vi.spyOn(renderer, "renderStaticScene");
    const loadImage = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    const exportID = "too-wide";
    const elements = [
      API.createElement({
        type: "image",
        fileId,
        status: "saved",
        width: 600000,
        height: 10,
      }),
    ];
    const measured = await bridge.measureNativePngExport({
      elements,
      options: { exportScale: 2 },
    });
    expect(measured).toEqual({
      width: 1200040,
      height: 60,
      isLarge: false,
      canExport: false,
    });
    bridge.startNativePngExport({
      exportID,
      elements,
      files,
      options: { exportScale: 2, allowLargeScene: true },
    });
    expect(await terminal(exportID)).toMatchObject({
      event: "nativePngExportFailed",
      data: {
        exportID,
        code: "PNG_TOO_LARGE",
        width: measured.width,
        height: measured.height,
      },
    });
    expect(render).not.toHaveBeenCalled();
    expect(loadImage).not.toHaveBeenCalled();
    expect(bridge.releaseNativePngExport(exportID)).toEqual({
      released: false,
    });
  });

  it.each([
    { scale: 1, width: 19020, height: 15020, isLarge: false, canExport: true },
    { scale: 2, width: 38040, height: 30040, isLarge: true, canExport: true },
    { scale: 3, width: 57060, height: 45060, isLarge: true, canExport: false },
  ])(
    "classifies output area and hard limits at $scale×",
    async ({ scale, ...expected }) => {
      await expect(
        bridge.measureNativePngExport({
          elements: [
            API.createElement({
              type: "rectangle",
              width: 19000,
              height: 15000,
            }),
            API.createElement({ type: "rectangle", x: 50000, isDeleted: true }),
          ],
          options: { exportScale: scale },
        }),
      ).resolves.toEqual(expected);
    },
  );

  it("allows confirmed large output above the unscaled area guard", async () => {
    await expect(
      bridge.measureNativePngExport({
        elements: [
          API.createElement({ type: "rectangle", width: 30000, height: 40000 }),
        ],
        options: { exportScale: 1 },
      }),
    ).resolves.toEqual({
      width: 30020,
      height: 40020,
      isLarge: true,
      canExport: true,
    });
  });

  it("keeps frame crop and selection and passes options to the shared exporter", async () => {
    const frame = API.createElement({
      type: "frame",
      width: 123.25,
      height: 67.75,
    });
    const element = API.createElement({ type: "rectangle", frameId: frame.id });
    const deleted = API.createElement({ type: "rectangle", isDeleted: true });
    const spy = vi.spyOn(exportUtils, "exportScene");
    const request = {
      elements: [frame, element, deleted],
      options: { exportingFrame: frame, exportScale: 1.5 },
    };
    const measured = await bridge.measureNativePngExport(request);
    expect(measured).toEqual({
      width: 185,
      height: 102,
      isLarge: false,
      canExport: true,
    });
    const exportID = "frame";
    bridge.startNativePngExport({ ...request, exportID, files: {} });
    expect(await terminal(exportID)).toMatchObject({
      event: "nativePngExportFinished",
      data: { width: measured.width, height: measured.height },
    });
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ elements: [element] }),
        config: expect.objectContaining({ exportingFrame: frame, scale: 1.5 }),
      }),
    );
  });

  it("cancels an active request and ignores late completion after immediate retry", async () => {
    let finishOld!: (blob: Blob) => void;
    const old = new Promise<Blob>((resolve) => {
      finishOld = resolve;
    });
    const spy = vi
      .spyOn(exportUtils, "exportScene")
      .mockImplementationOnce(() => old);
    const exportID = "retry";
    const request = {
      exportID,
      elements: [API.createElement({ type: "rectangle" })],
      files: {},
    };
    bridge.startNativePngExport(request);
    expect(bridge.startNativePngExport(request)).toMatchObject({
      accepted: false,
      code: "DUPLICATE_EXPORT_ID",
    });
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    const config = spy.mock.calls[0][0].config;
    expect(bridge.cancelNativePngExport(exportID)).toEqual({ cancelled: true });
    expect(config).toMatchObject({ signal: { aborted: true } });
    expect(bridge.startNativePngExport(request)).toEqual({
      accepted: true,
      exportID,
    });
    finishOld(new Blob(["stale"]));
    await vi.waitFor(() =>
      expect(
        messages.some(({ event }) => event === "nativePngExportFinished"),
      ).toBe(true),
    );
    expect(
      messages
        .filter(({ event }) => /Finished|Failed|Cancelled/.test(event))
        .map(({ event }) => event),
    ).toEqual(["nativePngExportCancelled", "nativePngExportFinished"]);
    expect(bridge.cancelNativePngExport(exportID)).toEqual({
      cancelled: false,
    });
    expect(await bridge.readNativePngExportChunk(exportID, 0, 8)).toMatchObject(
      { base64: "iVBORw0KGgo=" },
    );
  });
});
