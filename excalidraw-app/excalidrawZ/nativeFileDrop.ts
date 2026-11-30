import { nanoid } from "nanoid";

import type { DataURL } from "@excalidraw/excalidraw/types";

import { sendMessage } from "./message";

const enabledWindows = new WeakSet<Window>();
const activeDrops = new WeakMap<Window, Map<string, () => void>>();

export const setNativeFileDropNotificationsEnabled = (
  ownerWindow: Window,
  enabled: boolean,
) => {
  if (enabled) {
    enabledWindows.add(ownerWindow);
  } else {
    enabledWindows.delete(ownerWindow);
  }
  return { enabled };
};

export const cancelNativeFileDrop = (ownerWindow: Window, dropId: string) => {
  const cancel = activeDrops.get(ownerWindow)?.get(dropId);
  cancel?.();
  return { cancelled: !!cancel };
};

const readFile = (
  ownerWindow: Window & typeof globalThis,
  signal: AbortSignal,
  file: Blob,
  format: "text" | "dataURL",
) =>
  new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const reader = new ownerWindow.FileReader();
    const cleanup = () => signal.removeEventListener("abort", abort);
    const abort = () => {
      cleanup();
      reject(signal.reason);
      reader.abort();
    };
    reader.onload = () => {
      cleanup();
      resolve(reader.result as string);
    };
    reader.onerror = () => {
      cleanup();
      reject(reader.error);
    };
    reader.onabort = () => {
      cleanup();
      reject(
        signal.reason ??
          new ownerWindow.DOMException("File read aborted", "AbortError"),
      );
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      if (format === "text") {
        reader.readAsText(file);
      } else {
        reader.readAsDataURL(file);
      }
    } catch (error) {
      cleanup();
      reject(error);
    }
  });

export const startNativeFileDrop = (
  ownerWindow: Window & typeof globalThis,
  dataTransfer: DataTransfer | null,
  sceneX: number,
  sceneY: number,
) => {
  if (!enabledWindows.has(ownerWindow) || !dataTransfer) {
    return null;
  }

  // Read metadata while the drop event still grants access to the files.
  const droppedFiles = Array.from(dataTransfer.files ?? []);
  if (!droppedFiles.length) {
    for (const item of Array.from(dataTransfer.items ?? [])) {
      const file = item.kind === "file" ? item.getAsFile() : null;
      if (file) {
        droppedFiles.push(file);
      }
    }
  }
  const files = droppedFiles.map((file) => ({
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
  }));
  if (
    !files.length &&
    !Array.from(dataTransfer.types ?? []).includes("Files")
  ) {
    return null;
  }

  const dropId = nanoid();
  let active = activeDrops.get(ownerWindow);
  if (!active) {
    active = new Map();
    activeDrops.set(ownerWindow, active);
  }
  const controller = new ownerWindow.AbortController();
  const finish = (
    status: "handled" | "forwarded" | "ignored" | "failed" | "cancelled",
    message?: string,
  ) => {
    if (active.delete(dropId)) {
      sendMessage(
        {
          event: "onFileDropFinished",
          data: { dropId, status, ...(message ? { message } : {}) },
        },
        ownerWindow,
      );
    }
  };
  active.set(dropId, () => {
    controller.abort();
    finish("cancelled");
  });
  const sent = sendMessage(
    {
      event: "onFileDropStarted",
      data: { dropId, files, sceneX, sceneY },
    },
    ownerWindow,
  );
  if (!sent) {
    active.delete(dropId);
    return null;
  }

  return {
    dropId,
    signal: controller.signal,
    readText: (file: Blob) =>
      readFile(ownerWindow, controller.signal, file, "text"),
    readDataURL: (file: Blob) =>
      readFile(
        ownerWindow,
        controller.signal,
        file,
        "dataURL",
      ) as Promise<DataURL>,
    finish,
  };
};

export type NativeFileDrop = NonNullable<
  ReturnType<typeof startNativeFileDrop>
>;
