import { THEME } from "@excalidraw/common";
import { isNonDeletedElement } from "@excalidraw/element";

import type {
  BinaryFiles,
  ExcalidrawElement,
  ExcalidrawFrameLikeElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { measureCanvasExport } from "../../packages/excalidraw/scene/export";
import {
  isPngSizeSupported,
  LARGE_PNG_PIXELS,
} from "../../packages/excalidraw/scene/tiledPng";
import { exportScene } from "../../packages/utils/src";

import { hasNativeMessageHandler, sendMessage } from "./message";
import { getReferencedFiles } from "./referencedFiles";

const MAX_CHUNK_BYTES = 256 * 1024;
const PROGRESS_INTERVAL_MS = 100;

type OwnerWindow = Window & typeof globalThis;
type PixelSize = { width: number; height: number };
type Job = { controller: AbortController; timer?: number; blob?: Blob };

export type NativePngExportRequest = {
  exportID: string;
  elements: readonly ExcalidrawElement[];
  files?: BinaryFiles | null;
  options?: {
    exportEmbedScene?: boolean;
    withBackground?: boolean;
    exportWithDarkMode?: boolean;
    exportScale?: number;
    viewBackgroundColor?: string;
    exportingFrame?: ExcalidrawFrameLikeElement | null;
    allowLargeScene?: boolean;
    mimeType?: "image/png";
  };
};

type NativePngExportMeasurementRequest = Pick<
  NativePngExportRequest,
  "elements"
> & {
  options?: Pick<
    NonNullable<NativePngExportRequest["options"]>,
    "exportScale" | "exportingFrame"
  >;
};

type FailureCode = "INVALID_OPTIONS" | "PNG_TOO_LARGE" | "EXPORT_FAILED";

class PngExportError extends Error {
  constructor(readonly code: FailureCode, message: string) {
    super(message);
  }
}

const getExportGeometry = ({
  elements,
  options,
}: NativePngExportMeasurementRequest) => {
  const { exportScale = 1, exportingFrame = null } = options ?? {};
  if (
    !Array.isArray(elements) ||
    !Number.isFinite(exportScale) ||
    exportScale <= 0
  ) {
    throw new PngExportError("INVALID_OPTIONS", "Invalid PNG export options");
  }
  return {
    elements: elements.filter(
      (element): element is NonDeletedExcalidrawElement =>
        !element.isDeleted && element.id !== exportingFrame?.id,
    ),
    scale: exportScale,
    exportingFrame:
      exportingFrame && isNonDeletedElement(exportingFrame)
        ? exportingFrame
        : null,
  };
};

const readBase64 = (ownerWindow: OwnerWindow, blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new ownerWindow.FileReader();
    reader.onload = () => resolve((reader.result as string).split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export const createNativePngExportBridge = (
  ownerWindow: OwnerWindow,
  getApi: () =>
    | Pick<ExcalidrawImperativeAPI, "getFiles" | "getAppState">
    | undefined,
) => {
  const jobs = new Map<string, Job>();
  const environment = {
    document: ownerWindow.document,
    createCanvas: () => ownerWindow.document.createElement("canvas"),
    createImage: () => new ownerWindow.Image(),
    createPath: (path: string) => new ownerWindow.Path2D(path),
  };

  const post = <T extends { exportID: string }>(event: string, data: T) =>
    sendMessage({ event, data }, ownerWindow);

  const run = async (request: NativePngExportRequest, job: Job) => {
    const { exportID } = request;
    const { signal } = job.controller;
    let size: PixelSize | undefined;
    try {
      const {
        exportEmbedScene = false,
        withBackground = true,
        exportWithDarkMode = false,
        allowLargeScene = false,
        mimeType = "image/png",
        viewBackgroundColor = getApi()?.getAppState().viewBackgroundColor,
      } = request.options ?? {};
      if (mimeType !== "image/png") {
        throw new PngExportError(
          "INVALID_OPTIONS",
          "Invalid PNG export options",
        );
      }
      const { elements, scale, exportingFrame } = getExportGeometry(request);
      const files =
        request.files ?? (await getReferencedFiles(getApi() ?? null, elements));
      signal.throwIfAborted();

      let lastProgress = -1;
      let lastReport = -Infinity;
      const reportProgress = (progress: number) => {
        signal.throwIfAborted();
        const now = ownerWindow.performance.now();
        if (
          progress > lastProgress &&
          (progress === 1 || now - lastReport >= PROGRESS_INTERVAL_MS)
        ) {
          lastProgress = progress;
          lastReport = now;
          post("nativePngExportProgress", { exportID, ...size, progress });
        }
      };
      const blob = await exportScene({
        type: "png",
        data: { elements, files, appState: { viewBackgroundColor } },
        config: {
          canvasBackgroundColor: withBackground ? viewBackgroundColor : false,
          theme: exportWithDarkMode ? THEME.DARK : THEME.LIGHT,
          exportingFrame,
          scale,
          embedScene: exportEmbedScene,
          allowLargeScene,
          signal,
          environment,
          onSize: (target) => {
            size = target;
            if (
              !isPngSizeSupported(
                target.width,
                target.height,
                scale,
                allowLargeScene,
              )
            ) {
              throw new PngExportError(
                "PNG_TOO_LARGE",
                "PNG dimensions exceed the encoder limits",
              );
            }
            reportProgress(0);
          },
          onProgress: reportProgress,
        },
      });
      if (jobs.get(exportID) !== job || signal.aborted) {
        return;
      }
      job.blob = blob;
      if (
        !post("nativePngExportFinished", {
          exportID,
          ...size,
          totalBytes: blob.size,
          mimeType: "image/png",
          maxChunkBytes: MAX_CHUNK_BYTES,
        })
      ) {
        jobs.delete(exportID);
      }
    } catch (error) {
      if (jobs.get(exportID) !== job || signal.aborted) {
        return;
      }
      jobs.delete(exportID);
      post("nativePngExportFailed", {
        exportID,
        code: error instanceof PngExportError ? error.code : "EXPORT_FAILED",
        message: error instanceof Error ? error.message : String(error),
        ...(size && {
          width: Number.isFinite(size.width) ? size.width : null,
          height: Number.isFinite(size.height) ? size.height : null,
        }),
      });
    }
  };

  ownerWindow.addEventListener("pagehide", () => {
    for (const job of jobs.values()) {
      ownerWindow.clearTimeout(job.timer);
      job.controller.abort();
    }
    jobs.clear();
  });

  return {
    async measureNativePngExport(request: NativePngExportMeasurementRequest) {
      const { elements, scale, exportingFrame } = getExportGeometry(request);
      const { width, height } = await measureCanvasExport({
        data: { elements },
        config: { scale, exportingFrame, environment },
      });
      return {
        width,
        height,
        isLarge: width * height > LARGE_PNG_PIXELS,
        canExport: isPngSizeSupported(width, height, scale, true),
      };
    },

    startNativePngExport(request: NativePngExportRequest) {
      const exportID =
        typeof request?.exportID === "string" ? request.exportID : null;
      if (!exportID?.trim()) {
        return {
          accepted: false,
          exportID,
          code: "INVALID_EXPORT_ID",
        } as const;
      }
      if (jobs.has(exportID)) {
        return {
          accepted: false,
          exportID,
          code: "DUPLICATE_EXPORT_ID",
        } as const;
      }
      if (!hasNativeMessageHandler(ownerWindow)) {
        return {
          accepted: false,
          exportID,
          code: "BRIDGE_UNAVAILABLE",
        } as const;
      }
      const job: Job = { controller: new ownerWindow.AbortController() };
      jobs.set(exportID, job);
      job.timer = ownerWindow.setTimeout(() => {
        job.timer = undefined;
        if (!job.controller.signal.aborted) {
          void run(request, job);
        }
      }, 0);
      return { accepted: true, exportID } as const;
    },

    cancelNativePngExport(exportID: string) {
      const job = jobs.get(exportID);
      if (!job || job.blob) {
        return { cancelled: false };
      }
      jobs.delete(exportID);
      ownerWindow.clearTimeout(job.timer);
      job.controller.abort();
      post("nativePngExportCancelled", { exportID });
      return { cancelled: true };
    },

    async readNativePngExportChunk(
      exportID: string,
      offset: number,
      length: number,
    ) {
      const job = jobs.get(exportID);
      const blob = job?.blob;
      if (!blob) {
        throw new Error("PNG export is not available to read");
      }
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > blob.size ||
        !Number.isSafeInteger(length) ||
        length <= 0 ||
        length > MAX_CHUNK_BYTES
      ) {
        throw new RangeError("Invalid PNG export byte range");
      }
      const chunk = blob.slice(offset, offset + length);
      const base64 = chunk.size ? await readBase64(ownerWindow, chunk) : "";
      if (jobs.get(exportID) !== job) {
        throw new Error("PNG export was released");
      }
      return { exportID, offset, length: chunk.size, base64 };
    },

    releaseNativePngExport(exportID: string) {
      return { released: !!jobs.get(exportID)?.blob && jobs.delete(exportID) };
    },
  };
};

export type NativePngExportBridge = ReturnType<
  typeof createNativePngExportBridge
>;
