import { MIME_TYPES } from "@excalidraw/common";

import { isSupportedImageFile } from "@excalidraw/excalidraw/data/blob";

import type {
  ClipboardData,
  ParsedDataTransferFile,
} from "@excalidraw/excalidraw/clipboard";

type OwnerWindow = NonNullable<Document["defaultView"]>;
type PasteContext = {
  scope: object;
  ownerWindow: OwnerWindow;
  types: string[];
  fileId: string | undefined;
  revision: number;
  scopeRevision: number;
};

type PasteResult =
  | { status: "unhandled" | "cancelled" }
  | { status: "error"; message: string }
  | { status: "success"; files: ParsedDataTransferFile[] };

type PasteRequest = {
  context: PasteContext;
  requestId: string;
  timer?: number;
  resolve: (result: PasteResult) => void;
};

export const NATIVE_PASTE_TIMEOUT_MS = 15000;

let enabled = false;
let revision = 0;
let nextRequestId = 0;
const scopeRevisions = new WeakMap<object, number>();
const requests = new Map<string, PasteRequest>();

export const isNativePasteCurrent = (context: PasteContext) =>
  enabled &&
  context.revision === revision &&
  context.scopeRevision === (scopeRevisions.get(context.scope) ?? 0) &&
  context.fileId === context.ownerWindow.excalidrawZHelper?.currentFileId;

const settle = (request: PasteRequest, result: PasteResult) => {
  requests.delete(request.requestId);
  request.context.ownerWindow.clearTimeout(request.timer);
  request.resolve(result);
};

export const cancelNativePasteRequests = (scope?: object) => {
  if (scope) {
    scopeRevisions.set(scope, (scopeRevisions.get(scope) ?? 0) + 1);
  } else {
    revision += 1;
  }
  for (const request of requests.values()) {
    if (!scope || request.context.scope === scope) {
      settle(request, { status: "cancelled" });
    }
  }
};

export const setNativePasteEnabled = (value: boolean) => {
  enabled = value === true;
  if (!enabled) {
    cancelNativePasteRequests();
  }
  return { enabled };
};

// Capture protected clipboard metadata and document identity before any await.
export const captureNativePasteContext = (
  scope: object,
  ownerDocument: Document,
  event: ClipboardEvent | null,
): PasteContext | null => {
  if (!enabled || !event) {
    return null;
  }
  cancelNativePasteRequests(scope);
  const ownerWindow = ownerDocument.defaultView;
  if (
    !(ownerWindow as any)?.webkit?.messageHandlers?.excalidrawZ?.postMessage
  ) {
    return null;
  }
  return {
    scope,
    ownerWindow: ownerWindow!,
    types: Array.from(event.clipboardData?.types ?? []),
    fileId: ownerWindow!.excalidrawZHelper?.currentFileId,
    revision,
    scopeRevision: scopeRevisions.get(scope) ?? 0,
  };
};

export const preflightNativePaste = async (
  context: PasteContext,
  data: ClipboardData,
  files: ParsedDataTransferFile[],
  isPlainPaste: boolean,
): Promise<PasteResult> => {
  if (!isNativePasteCurrent(context)) {
    return { status: "cancelled" };
  }
  if (isPlainPaste || data.errorMessage || data.elements) {
    return { status: "unhandled" };
  }

  const unsupportedImage = files.some(
    ({ file }) =>
      !isSupportedImageFile(file) &&
      (file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name)),
  );
  const emptyFiles =
    context.types.includes("Files") &&
    files.length === 0 &&
    !data.text &&
    !data.mixedContent?.length;
  if (!unsupportedImage && !emptyFiles) {
    return { status: "unhandled" };
  }

  const { ownerWindow } = context;
  const requestId =
    ownerWindow.crypto.randomUUID?.() ??
    `native-paste-${Date.now()}-${++nextRequestId}`;
  const promise = new Promise<PasteResult>((resolve) => {
    const request: PasteRequest = { context, requestId, resolve };
    requests.set(requestId, request);
    request.timer = ownerWindow.setTimeout(() => {
      settle(request, {
        status: "error",
        message: "Native clipboard image conversion timed out.",
      });
    }, NATIVE_PASTE_TIMEOUT_MS);

    try {
      (ownerWindow as any).webkit.messageHandlers.excalidrawZ.postMessage({
        event: "requestNativePaste",
        data: {
          requestId,
          reason: unsupportedImage ? "unsupported-image" : "empty-files",
          types: context.types,
          files: files.map(({ file }) => ({
            name: file.name,
            mimeType: file.type,
            size: file.size,
          })),
        },
      });
    } catch {
      settle(request, {
        status: "error",
        message: "Could not request native clipboard image conversion.",
      });
    }
  });

  const result = await promise;
  return isNativePasteCurrent(context) ? result : { status: "cancelled" };
};

const decodePNG = (
  image: Extract<
    ExcalidrawZNativePasteCompletion,
    { status: "success" }
  >["images"][number],
  ownerWindow: OwnerWindow,
): ParsedDataTransferFile => {
  const prefix = "data:image/png;base64,";
  if (
    image?.mimeType !== MIME_TYPES.png ||
    typeof image.dataURL !== "string" ||
    !image.dataURL.startsWith(prefix)
  ) {
    throw new Error("Native paste must return base64 image/png data URLs.");
  }
  const binary = ownerWindow.atob(image.dataURL.slice(prefix.length));
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((byte, index) => binary.charCodeAt(index) === byte)) {
    throw new Error("Native paste returned invalid PNG data.");
  }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return {
    kind: "file",
    type: MIME_TYPES.png,
    file: new ownerWindow.File([bytes], image.name || "clipboard.png", {
      type: MIME_TYPES.png,
    }),
    fileHandle: null,
  };
};

export const completeNativePaste = (
  result: ExcalidrawZNativePasteCompletion,
) => {
  const request = requests.get(result?.requestId);
  if (!request) {
    return { accepted: false, reason: "request-not-found" };
  }
  if (!isNativePasteCurrent(request.context)) {
    settle(request, { status: "cancelled" });
    return { accepted: false, reason: "request-expired" };
  }
  try {
    if (result.status === "unhandled") {
      settle(request, { status: "unhandled" });
    } else if (result.status === "error") {
      if (typeof result.message !== "string") {
        throw new Error("Invalid native paste error message.");
      }
      settle(request, {
        status: "error",
        message: result.message || "Native clipboard image conversion failed.",
      });
    } else if (
      result.status === "success" &&
      Array.isArray(result.images) &&
      result.images.length > 0
    ) {
      const files = result.images.map((image) =>
        decodePNG(image, request.context.ownerWindow),
      );
      settle(request, { status: "success", files });
    } else {
      throw new Error("Invalid native paste result.");
    }
    return { accepted: true };
  } catch (error) {
    settle(request, { status: "error", message: String(error) });
    return { accepted: false, reason: "invalid-result" };
  }
};
