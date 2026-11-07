import {
  MIME_TYPES,
  randomId,
  reseed,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";

import type { FileId } from "@excalidraw/element/types";

import * as blobModule from "../data/blob";
import * as filesystemModule from "../data/filesystem";
import { Excalidraw } from "../index";
import { createPasteEvent } from "../clipboard";
import { t } from "../i18n";

import {
  completeNativePaste,
  setNativePasteEnabled,
} from "../../../excalidraw-app/excalidrawZ/nativePaste";
import { clearCanvas } from "../../../excalidraw-app/excalidrawZ/clearCanvas";

import { API } from "./helpers/api";
import { mockMultipleHTMLImageElements } from "./helpers/mocks";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { GlobalTestState, render, waitFor } from "./test-utils";
import {
  DEER_IMAGE_DIMENSIONS,
  SMILEY_IMAGE_DIMENSIONS,
} from "./fixtures/constants";
import { INITIALIZED_IMAGE_PROPS } from "./helpers/constants";

import type { ExcalidrawProps } from "../types";

const { h } = window;

export const setupImageTest = async (
  sizes: { width: number; height: number }[],
  props?: ExcalidrawProps,
) => {
  await render(
    <Excalidraw autoFocus={true} handleKeyboardGlobally={true} {...props} />,
  );

  h.state.height = 1000;

  mockMultipleHTMLImageElements(sizes.map((size) => [size.width, size.height]));
};

describe("resizeImageFile", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the original file when it already fits the max dimensions", async () => {
    mockMultipleHTMLImageElements([[100, 100]]);

    const imageFile = new File([new Uint8Array([1, 2, 3])], "image.png", {
      type: MIME_TYPES.png,
    });

    await expect(
      blobModule.resizeImageFile(imageFile, { maxWidthOrHeight: 200 }),
    ).resolves.toBe(imageFile);
  });
});

describe("image insertion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();

    reseed(7);

    const generateIdSpy = vi.spyOn(blobModule, "generateIdFromFile");
    const resizeFileSpy = vi.spyOn(blobModule, "resizeImageFile");

    generateIdSpy.mockImplementation(() =>
      Promise.resolve(randomId() as FileId),
    );
    resizeFileSpy.mockImplementation((file: File) => Promise.resolve(file));

    Object.assign(document, {
      elementFromPoint: () => GlobalTestState.canvas,
    });
  });

  const setup = () =>
    setupImageTest([DEER_IMAGE_DIMENSIONS, SMILEY_IMAGE_DIMENSIONS]);

  const assert = async () => {
    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({
          ...INITIALIZED_IMAGE_PROPS,
          ...DEER_IMAGE_DIMENSIONS,
        }),
        expect.objectContaining({
          ...INITIALIZED_IMAGE_PROPS,
          ...SMILEY_IMAGE_DIMENSIONS,
        }),
      ]);
    });
    // Not placed on top of each other
    const dimensionsSet = new Set(h.elements.map((el) => `${el.x}-${el.y}`));
    expect(dimensionsSet.size).toEqual(h.elements.length);
  };

  it("should eventually initialize all dropped images", async () => {
    await setup();

    const files = await Promise.all([
      API.loadFile("./fixtures/deer.png"),
      API.loadFile("./fixtures/smiley.png"),
    ]);
    await API.drop(files.map((file) => ({ kind: "file", file })));

    await assert();
  });

  it("should eventually initialize all pasted images", async () => {
    await setup();

    document.dispatchEvent(
      createPasteEvent({
        files: await Promise.all([
          API.loadFile("./fixtures/deer.png"),
          API.loadFile("./fixtures/smiley.png"),
        ]),
      }),
    );

    await assert();
  });

  it("should eventually initialize all images added through image tool", async () => {
    await setup();

    const fileOpenSpy = vi.spyOn(filesystemModule, "fileOpen");
    fileOpenSpy.mockImplementation(
      async () =>
        await Promise.all([
          API.loadFile("./fixtures/deer.png"),
          API.loadFile("./fixtures/smiley.png"),
        ]),
    );
    UI.clickExtraTool("image");

    await assert();
  });

  it("passes host-configured max image dimensions to the resize helper", async () => {
    await setupImageTest([DEER_IMAGE_DIMENSIONS], {
      imageOptions: { maxWidthOrHeight: 2048 },
    });

    await API.drop([
      { kind: "file", file: await API.loadFile("./fixtures/deer.png") },
    ]);

    await waitFor(() => {
      expect(blobModule.resizeImageFile).toHaveBeenCalledWith(
        expect.any(File),
        { maxWidthOrHeight: 2048 },
      );
    });
  });

  it("enforces host-configured max image file size", async () => {
    await setupImageTest([DEER_IMAGE_DIMENSIONS], {
      imageOptions: { maxFileSizeBytes: 1024 * 1024 },
    });

    await API.drop([
      {
        kind: "file",
        file: new File([new Uint8Array(2 * 1024 * 1024)], "image.png", {
          type: MIME_TYPES.png,
        }),
      },
    ]);

    await waitFor(() => {
      expect(h.state.errorMessage).toBe(
        "File is too big. Maximum allowed size is 1MB.",
      );
    });
  });

  describe("native image paste preflight", () => {
    let previousHelper: Window["excalidrawZHelper"];
    let postMessage: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      previousHelper = window.excalidrawZHelper;
      window.excalidrawZHelper = {
        ...previousHelper,
        currentFileId: "paste-test-file",
      } as NonNullable<Window["excalidrawZHelper"]>;
      postMessage = vi.fn();
      (window as any).webkit = {
        messageHandlers: { excalidrawZ: { postMessage } },
      };
      setNativePasteEnabled(true);
    });

    afterEach(() => {
      setNativePasteEnabled(false);
      window.excalidrawZHelper = previousHelper;
      delete (window as any).webkit;
    });

    const getRequest = () =>
      postMessage.mock.calls
        .map(([message]) => message)
        .find((message) => message.event === "requestNativePaste")?.data;

    const paste = (file?: File) => {
      const event = createPasteEvent({ files: file ? [file] : [] });
      Object.defineProperty(event.clipboardData, "types", { value: ["Files"] });
      document.dispatchEvent(event);
    };

    const pngResult = async (requestId: string) => ({
      requestId,
      status: "success" as const,
      images: [
        {
          mimeType: MIME_TYPES.png,
          dataURL: await blobModule.getDataURL(
            await API.loadFile("./fixtures/deer.png"),
          ),
        },
      ],
    });

    // The scoped renderer also creates an image for the pending placeholder.
    const setupNativeImageTest = () =>
      setupImageTest([DEER_IMAGE_DIMENSIONS, DEER_IMAGE_DIMENSIONS]);

    it.each(["empty-files", "unsupported-image"])(
      "inserts the native PNG once for %s and supports one-step undo",
      async (reason) => {
        await setupNativeImageTest();
        paste(
          reason === "unsupported-image"
            ? new File(["heic"], "capture.heic", { type: "image/heic" })
            : undefined,
        );
        await waitFor(() => expect(getRequest()?.reason).toBe(reason));
        expect(h.app.api.getSceneElements()).toEqual([]);
        const result = await pngResult(getRequest().requestId);
        expect(completeNativePaste(result)).toEqual({ accepted: true });
        expect(completeNativePaste(result).accepted).toBe(false);
        await waitFor(() => {
          expect(h.app.api.getSceneElements()).toEqual([
            expect.objectContaining({
              type: "image",
              ...DEER_IMAGE_DIMENSIONS,
            }),
          ]);
          expect(Object.values(h.app.files)).toEqual([
            expect.objectContaining({ mimeType: MIME_TYPES.png }),
          ]);
          expect(h.state.errorMessage).toBeNull();
        });
        Keyboard.undo();
        await waitFor(() => expect(h.app.api.getSceneElements()).toEqual([]));
        Keyboard.redo();
        await waitFor(() =>
          expect(h.app.api.getSceneElements()).toHaveLength(1),
        );
      },
    );

    it("retains the original scene position while the pointer and camera move", async () => {
      await setupNativeImageTest();
      const mouse = new Pointer("mouse");
      mouse.moveTo(240, 260);
      const position = viewportCoordsToSceneCoords(
        { clientX: 240, clientY: 260 },
        h.state,
      );
      paste();
      await waitFor(() => expect(getRequest()).toBeDefined());
      mouse.moveTo(800, 900);
      API.setAppState({ scrollX: 600, scrollY: 500 });
      completeNativePaste(await pngResult(getRequest().requestId));
      await waitFor(() => {
        const [image] = h.app.api.getSceneElements();
        expect(image).toMatchObject({
          type: "image",
          fileId: expect.any(String),
          ...DEER_IMAGE_DIMENSIONS,
        });
        expect(image.x + image.width / 2).toBeCloseTo(position.x);
        expect(image.y + image.height / 2).toBeCloseTo(position.y);
      });
    });

    it("falls back to the original unsupported-type error when native declines", async () => {
      await setupImageTest([]);
      paste(new File(["heic"], "capture.heic", { type: "image/heic" }));
      await waitFor(() => expect(getRequest()).toBeDefined());
      completeNativePaste({
        requestId: getRequest().requestId,
        status: "unhandled",
      });
      await waitFor(() => {
        expect(h.state.errorMessage).toBe(t("errors.unsupportedFileType"));
        expect(h.app.api.getSceneElements()).toEqual([]);
      });
    });

    it("shows native conversion failure without inserting or retrying", async () => {
      await setupImageTest([]);
      paste();
      await waitFor(() => expect(getRequest()).toBeDefined());
      completeNativePaste({
        requestId: getRequest().requestId,
        status: "error",
        message: "Native conversion failed",
      });
      await waitFor(() =>
        expect(h.state.errorMessage).toBe("Native conversion failed"),
      );
      expect(h.app.api.getSceneElements()).toEqual([]);
      expect(
        postMessage.mock.calls.filter(
          ([message]) => message.event === "requestNativePaste",
        ),
      ).toHaveLength(1);
    });

    it.each(["reset", "clear", "file-id"])(
      "ignores a result after %s",
      async (action) => {
        await setupImageTest([DEER_IMAGE_DIMENSIONS]);
        paste();
        await waitFor(() => expect(getRequest()).toBeDefined());
        const result = await pngResult(getRequest().requestId);
        if (action === "reset") {
          h.app.api.resetScene();
        }
        if (action === "clear") {
          (window.excalidrawZHelper as any)._api = h.app.api;
          await clearCanvas({ clearHistory: true });
        }
        if (action === "file-id") {
          window.excalidrawZHelper!.currentFileId = "other-file";
        }
        expect(completeNativePaste(result).accepted).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(h.app.api.getSceneElements()).toEqual([]);
        expect(h.state.errorMessage).toBeNull();
      },
    );

    it("does not ask native for supported PNG or ordinary text paste", async () => {
      await setupImageTest([DEER_IMAGE_DIMENSIONS]);
      paste(await API.loadFile("./fixtures/deer.png"));
      await waitFor(() => expect(h.app.api.getSceneElements()).toHaveLength(1));
      document.dispatchEvent(
        createPasteEvent({ types: { "text/plain": "Hello" } }),
      );
      await waitFor(() => expect(h.app.api.getSceneElements()).toHaveLength(2));
      expect(getRequest()).toBeUndefined();
    });
  });
});
