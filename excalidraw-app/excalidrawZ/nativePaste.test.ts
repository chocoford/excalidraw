import { vi } from "vitest";

import { MIME_TYPES } from "@excalidraw/common";
import { createPasteEvent } from "@excalidraw/excalidraw/clipboard";
import { blobToArrayBuffer } from "@excalidraw/excalidraw/data/arrayBuffer";

import type {
  ClipboardData,
  ParsedDataTransferFile,
} from "@excalidraw/excalidraw/clipboard";

import {
  cancelNativePasteRequests,
  captureNativePasteContext,
  completeNativePaste,
  NATIVE_PASTE_TIMEOUT_MS,
  preflightNativePaste,
  setNativePasteEnabled,
} from "./nativePaste";

const png = {
  mimeType: "image/png" as const,
  dataURL: "data:image/png;base64,iVBORw0KGgo=",
};
const originalHelper = window.excalidrawZHelper;
let scope: object;
let postMessage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  scope = {};
  postMessage = vi.fn();
  (window as any).webkit = {
    messageHandlers: { excalidrawZ: { postMessage } },
  };
  window.excalidrawZHelper = {
    ...originalHelper,
    currentFileId: "file-a",
  } as NonNullable<Window["excalidrawZHelper"]>;
  setNativePasteEnabled(true);
});

afterEach(() => {
  setNativePasteEnabled(false);
  window.excalidrawZHelper = originalHelper;
  delete (window as any).webkit;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const start = ({
  file,
  data = {},
  plain = false,
}: { file?: File; data?: ClipboardData; plain?: boolean } = {}) => {
  const event = createPasteEvent({ files: file ? [file] : [] });
  Object.defineProperty(event.clipboardData, "types", { value: ["Files"] });
  const context = captureNativePasteContext(scope, document, event)!;
  const files: ParsedDataTransferFile[] = file
    ? [
        {
          kind: "file",
          type: file.type as ParsedDataTransferFile["type"],
          file,
          fileHandle: null,
        },
      ]
    : [];
  const promise = preflightNativePaste(context, data, files, plain);
  const requestId = postMessage.mock.lastCall?.[0]?.data.requestId as string;
  return { promise, requestId };
};

it("requires host opt-in and a bridge before capturing a paste", () => {
  setNativePasteEnabled(false);
  expect(
    captureNativePasteContext(scope, document, createPasteEvent({ files: [] })),
  ).toBeNull();
  setNativePasteEnabled(true);
  delete (window as any).webkit;
  expect(
    captureNativePasteContext(scope, document, createPasteEvent({ files: [] })),
  ).toBeNull();
  expect(captureNativePasteContext(scope, document, null)).toBeNull();
  expect(postMessage).not.toHaveBeenCalled();
});

it("requests empty file paste conversion and accepts the PNG exactly once", async () => {
  const { promise, requestId } = start();
  expect(postMessage).toHaveBeenCalledWith({
    event: "requestNativePaste",
    data: { requestId, reason: "empty-files", types: ["Files"], files: [] },
  });
  const result = { requestId, status: "success" as const, images: [png] };
  expect(completeNativePaste(result)).toEqual({ accepted: true });
  expect(completeNativePaste(result)).toEqual({
    accepted: false,
    reason: "request-not-found",
  });
  const response = await promise;
  expect(response.status).toBe("success");
  expect(vi.getTimerCount()).toBe(0);
  if (response.status === "success") {
    expect(response.files).toHaveLength(1);
    expect(response.files[0].file.type).toBe(MIME_TYPES.png);
    // FileReader uses the event loop rather than Vitest's fake clock.
    vi.useRealTimers();
    expect([
      ...new Uint8Array(await blobToArrayBuffer(response.files[0].file)),
    ]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  }
});

it.each([
  { name: "capture.heic", type: "image/heic" },
  { name: "CAPTURE.HEIF", type: MIME_TYPES.binary },
  { name: "image.tiff", type: "image/tiff" },
])(
  "preflights unsupported image $name without transmitting its bytes",
  async ({ name, type }) => {
    const { promise, requestId } = start({
      file: new File(["private-image"], name, { type }),
    });
    expect(postMessage.mock.lastCall?.[0].data).toEqual({
      requestId,
      reason: "unsupported-image",
      types: ["Files"],
      files: [{ name, mimeType: type, size: 13 }],
    });
    expect(JSON.stringify(postMessage.mock.calls)).not.toContain(
      "private-image",
    );
    completeNativePaste({ requestId, status: "unhandled" });
    await expect(promise).resolves.toEqual({ status: "unhandled" });
  },
);

it.each([
  { file: new File([], "image.png", { type: MIME_TYPES.png }) },
  { file: new File([], "file.pdf", { type: "application/pdf" }) },
  { data: { text: "hello" } },
  { data: { elements: [] } },
  {
    data: {
      mixedContent: [
        { type: "imageUrl" as const, value: "https://example.com/image.png" },
      ],
    },
  },
  { data: { errorMessage: "original-error" } },
  { plain: true },
])("keeps ordinary clipboard paths unchanged: %j", async (options) => {
  await expect(start(options).promise).resolves.toEqual({
    status: "unhandled",
  });
  expect(postMessage).not.toHaveBeenCalled();
});

it("preserves explicit native failure and treats timeout as failure", async () => {
  const first = start();
  completeNativePaste({
    requestId: first.requestId,
    status: "error",
    message: "Conversion failed",
  });
  await expect(first.promise).resolves.toEqual({
    status: "error",
    message: "Conversion failed",
  });

  const second = start();
  await vi.advanceTimersByTimeAsync(NATIVE_PASTE_TIMEOUT_MS);
  await expect(second.promise).resolves.toMatchObject({
    status: "error",
    message: expect.stringContaining("timed out"),
  });
  expect(
    completeNativePaste({
      requestId: second.requestId,
      status: "success",
      images: [png],
    }).accepted,
  ).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  { images: [] },
  { images: [{ ...png, mimeType: "image/heic" }] },
  { images: [{ ...png, dataURL: "data:image/png;base64,bm90LXBuZw==" }] },
  { images: [{ ...png, dataURL: "data:image/png;base64,!" }] },
  { images: [{ ...png, dataURL: "https://example.com/image.png" }] },
])(
  "rejects invalid PNG results without leaving a pending request: %j",
  async (result) => {
    const { promise, requestId } = start();
    expect(
      completeNativePaste({ requestId, status: "success", ...result } as any),
    ).toEqual({ accepted: false, reason: "invalid-result" });
    await expect(promise).resolves.toMatchObject({ status: "error" });
    expect(vi.getTimerCount()).toBe(0);
  },
);

it.each(["reset", "load", "disable", "file-id"])(
  "discards late replies after %s",
  async (action) => {
    const { promise, requestId } = start();
    if (action === "reset") {
      cancelNativePasteRequests(scope);
    }
    if (action === "load") {
      cancelNativePasteRequests();
    }
    if (action === "disable") {
      setNativePasteEnabled(false);
    }
    if (action === "file-id") {
      window.excalidrawZHelper!.currentFileId = "file-b";
    }
    expect(
      completeNativePaste({ requestId, status: "success", images: [png] })
        .accepted,
    ).toBe(false);
    await expect(promise).resolves.toEqual({ status: "cancelled" });
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("cancels an older paste when a new paste starts", async () => {
  const first = start();
  const second = start();
  await expect(first.promise).resolves.toEqual({ status: "cancelled" });
  expect(
    completeNativePaste({
      requestId: first.requestId,
      status: "success",
      images: [png],
    }).accepted,
  ).toBe(false);
  completeNativePaste({
    requestId: second.requestId,
    status: "success",
    images: [png],
  });
  await expect(second.promise).resolves.toMatchObject({ status: "success" });
});

it("discards a completed response if the document changes before resuming", async () => {
  const { promise, requestId } = start();
  expect(
    completeNativePaste({ requestId, status: "success", images: [png] })
      .accepted,
  ).toBe(true);
  cancelNativePasteRequests();
  await expect(promise).resolves.toEqual({ status: "cancelled" });
});

it("uses the owning document's bridge, not the global window's bridge", async () => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const ownerDocument = iframe.contentDocument!;
  const ownerWindow = ownerDocument.defaultView!;
  const nativePost = vi.fn();
  (ownerWindow as any).webkit = {
    messageHandlers: { excalidrawZ: { postMessage: nativePost } },
  };
  try {
    const event = createPasteEvent({ files: [] });
    Object.defineProperty(event.clipboardData, "types", { value: ["Files"] });
    const context = captureNativePasteContext(scope, ownerDocument, event)!;
    const promise = preflightNativePaste(context, {}, [], false);
    const requestId = nativePost.mock.lastCall![0].data.requestId;
    expect(postMessage).not.toHaveBeenCalled();
    completeNativePaste({ requestId, status: "success", images: [png] });
    const result = await promise;
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.files[0].file).toBeInstanceOf((ownerWindow as any).File);
    }
  } finally {
    iframe.remove();
  }
});
