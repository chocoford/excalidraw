import { MIME_TYPES } from "@excalidraw/common";

import { blobToArrayBuffer } from "../../packages/excalidraw/data/arrayBuffer";
import {
  loadSceneOrLibraryFromBlob,
  normalizeFile,
} from "../../packages/excalidraw/data/blob";

import { sendMessage } from "./message";
import { getRelativeFiles } from "./indexdb+";
import { getReferencedFiles } from "./referencedFiles";
import { cancelNativePasteRequests } from "./nativePaste";
import { deferAutosavesForFileLoad } from "./saveStream";

export {
  requestCurrentFileSaveStream,
  cancelCurrentFileSaveStream,
} from "./saveStream";

const getAPI = () => window.excalidrawZHelper?._api;

const DEFAULT_LOAD_TIMEOUT_MS = 30000;

const getLoadContentSummary = (content) => ({
  elementCount: content?.elements?.length ?? 0,
  fileCount: Object.keys(content?.files ?? {}).length,
  appStateKeyCount:
    content?.appState && typeof content.appState === "object"
      ? Object.keys(content.appState).length
      : 0,
});

const createLoadRequestId = () =>
  `excalidrawz-load-${Date.now()}-${Math.random().toString(36).slice(2)}`;

let latestFileLoadRequestId = null;
const fileLoadRequests = new Map();

const createFileLoadError = (status, message, requestId, fileId) => {
  const error = new Error(message);
  error.name = "ExcalidrawZFileLoadError";
  error.code = `EXCALIDRAWZ_FILE_LOAD_${status.toUpperCase()}`;
  error.status = status;
  error.requestId = requestId;
  error.fileId = fileId;
  return error;
};

const registerFileLoadRequest = ({ requestId, fileId, startedAt }) => {
  if (typeof requestId !== "string" || !requestId.trim()) {
    throw new Error("loadFileBuffer: requestId is required");
  }

  const normalizedRequestId = requestId.trim();
  const previousRequest = fileLoadRequests.get(latestFileLoadRequestId);
  previousRequest?.cancel(
    "superseded",
    `load superseded by request ${normalizedRequestId}`,
  );

  latestFileLoadRequestId = normalizedRequestId;

  let rejectCancellation;
  const cancellationPromise = new Promise((_, reject) => {
    rejectCancellation = reject;
  });
  // The promise is normally consumed through `wait()`. Keep it handled during
  // synchronous stages as well so superseding cannot produce a console-level
  // unhandled rejection.
  cancellationPromise.catch(() => {});

  const request = {
    requestId: normalizedRequestId,
    fileId,
    startedAt,
    stage: "read-file",
    settled: false,
    error: null,
    timer: null,
    isCurrent: () =>
      latestFileLoadRequestId === normalizedRequestId && !request.settled,
    wait: (promise) => Promise.race([promise, cancellationPromise]),
    assertCurrent: () => {
      if (request.isCurrent()) {
        return;
      }
      if (request.error) {
        throw request.error;
      }
      const error = createFileLoadError(
        "superseded",
        `load request ${normalizedRequestId} is no longer current`,
        normalizedRequestId,
        fileId,
      );
      request.cancel("superseded", error.message);
      throw error;
    },
    cancel: (status, message) => {
      if (request.settled) {
        return request.error;
      }
      request.settled = true;
      request.error = createFileLoadError(
        status,
        message,
        normalizedRequestId,
        fileId,
      );
      clearTimeout(request.timer);
      fileLoadRequests.delete(normalizedRequestId);
      rejectCancellation(request.error);
      return request.error;
    },
    fail: (error) => {
      if (request.settled) {
        return request.error || error;
      }
      request.settled = true;
      request.error =
        error?.name === "ExcalidrawZFileLoadError"
          ? error
          : createFileLoadError(
              "error",
              error?.message || String(error),
              normalizedRequestId,
              fileId,
            );
      clearTimeout(request.timer);
      fileLoadRequests.delete(normalizedRequestId);
      return request.error;
    },
    succeed: (elementCount) => {
      request.assertCurrent();
      request.settled = true;
      clearTimeout(request.timer);
      fileLoadRequests.delete(normalizedRequestId);
      return {
        requestId: normalizedRequestId,
        fileId,
        elementCount,
        durationMs: Date.now() - startedAt,
      };
    },
  };

  request.timer = setTimeout(() => {
    request.cancel("timeout", `load timed out during ${request.stage}`);
  }, DEFAULT_LOAD_TIMEOUT_MS);

  fileLoadRequests.set(normalizedRequestId, request);
  return request;
};

const waitForSceneChange = (api, timeoutMs = DEFAULT_LOAD_TIMEOUT_MS) => {
  return new Promise((resolve, reject) => {
    if (!api || typeof api.onChange !== "function") {
      reject(new Error("excalidrawAPI not ready"));
      return;
    }

    let unsubscribe = null;
    const timer = setTimeout(() => {
      unsubscribe?.();
      reject(
        new Error("load timed out — file may be invalid, rejected, or empty"),
      );
    }, timeoutMs);

    unsubscribe = api.onChange((elements) => {
      clearTimeout(timer);
      unsubscribe?.();
      resolve(elements);
    });
  });
};

const loadSerializedFile = async ({
  readSerializedData,
  source,
  fileId,
  requestId,
}) => {
  const startedAt = Date.now();
  const request = registerFileLoadRequest({ requestId, fileId, startedAt });
  deferAutosavesForFileLoad();
  cancelNativePasteRequests();
  const helper = window.excalidrawZHelper;
  const endStateChangeSuppression = helper?._beginStateChangeSuppression?.();

  try {
    const api = helper?._api;
    if (!api?._excalidrawZ?.applyFileScene) {
      throw new Error(`${source}: ExcalidrawZ file API not ready`);
    }

    const { dataString, byteLength } = readSerializedData();
    let content;
    try {
      content = JSON.parse(dataString);
    } catch (error) {
      throw new Error(`${source}: invalid JSON — ${error.message}`);
    }

    console.info(source, {
      ...(byteLength == null ? {} : { byteLength }),
      requestId: request.requestId,
      fileId,
      ...getLoadContentSummary(content),
    });
    request.assertCurrent();

    // Reloading the active file preserves the live camera, not a potentially
    // stale localStorage snapshot.
    if (fileId && helper.currentFileId === fileId) {
      const appState = api.getAppState();
      content.appState = {
        ...content.appState,
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
        zoom: appState.zoom,
      };
    }

    request.stage = "read-referenced-files";
    const relativeFiles = await request.wait(
      getRelativeFiles(content.elements || []),
    );
    request.assertCurrent();
    content.files = { ...content.files, ...relativeFiles };

    request.stage = "normalize-file";
    const blob = new Blob([JSON.stringify(content)], {
      type: MIME_TYPES.excalidraw,
    });
    let file = new File([blob], "file.excalidraw", {
      type: MIME_TYPES.excalidraw,
    });

    file = await request.wait(normalizeFile(file));
    request.assertCurrent();

    request.stage = "restore-scene";
    const restored = await request.wait(
      loadSceneOrLibraryFromBlob(
        file,
        api.getAppState(),
        api.getSceneElementsIncludingDeleted(),
        null,
      ),
    );
    request.assertCurrent();

    if (restored.type === MIME_TYPES.excalidrawlib) {
      window.excalidrawZHelper?.onLoadLibrary?.(restored.data);
      throw createFileLoadError(
        "library",
        "Loaded file is an Excalidraw library",
        request.requestId,
        fileId,
      );
    }
    if (restored.type !== MIME_TYPES.excalidraw) {
      throw new Error(`${source}: invalid Excalidraw file`);
    }

    // No await after this guard: applying the scene and changing its identity
    // must finish in the same commit, before any later load can supersede it.
    request.assertCurrent();
    const { elementCount } = api._excalidrawZ.applyFileScene(
      restored.data,
      () => {
        if (fileId !== undefined) {
          helper.currentFileId = fileId;
        }
      },
    );
    return request.succeed(elementCount);
  } catch (error) {
    throw request.fail(error);
  } finally {
    endStateChangeSuppression?.();
  }
};

/**
 * Load a serialized Excalidraw file directly through the imperative API.
 *
 * @param {number[] | ArrayBuffer | Uint8Array} buffer
 * @param {string} fileId
 * @param {string} requestId
 * @returns {Promise<{
 *   requestId: string,
 *   fileId: string,
 *   elementCount: number,
 *   durationMs: number,
 * }>}
 */
export const loadFileBuffer = async (buffer, fileId, requestId) =>
  loadSerializedFile({
    source: "loadFileBuffer",
    fileId,
    requestId,
    readSerializedData: () => {
      const bytes = new Uint8Array(buffer);
      return {
        dataString: new TextDecoder("utf-8").decode(bytes),
        byteLength: bytes.byteLength,
      };
    },
  });

/**
 * @param {string} dataString
 * @returns {Promise<{
 *   requestId: string,
 *   fileId: undefined,
 *   elementCount: number,
 *   durationMs: number,
 * }>}
 */
export const loadFileString = async (dataString) =>
  loadSerializedFile({
    source: "loadFileString",
    fileId: undefined,
    requestId: createLoadRequestId(),
    readSerializedData: () => ({ dataString }),
  });

/**
 * @param {File} file
 * @returns {Promise<object>} Kept for internal compatibility.
 */
export const loadFile = async (file) => {
  const buffer = await file.arrayBuffer();
  return loadFileBuffer(buffer, undefined, createLoadRequestId());
};

/**
 * @param {number[]} buffer
 * @param {string} type  e.g. "png", "jpeg"
 * @returns {Promise<{ elementCount: number, durationMs: number }>}
 */
export const loadImageBuffer = async (buffer, type) => {
  const startedAt = Date.now();
  const typedArray = new Uint8Array(buffer);
  const blob = new Blob([typedArray], { type: `image/${type}` });
  const file = new File([blob], `image.${type}`, { type: `image/${type}` });
  return loadImage(file, { startedAt });
};

/**
 * @param {File} image
 * @param {{ startedAt?: number }} [meta]
 * @returns {Promise<{ elementCount: number, durationMs: number }>}
 */
export const loadImage = async (image, meta = {}) => {
  const startedAt = meta.startedAt || Date.now();
  const node = document.querySelector(".excalidraw-container");
  if (!node) {
    throw new Error("loadImage: .excalidraw-container not found");
  }

  const api = getAPI();
  const waitPromise = api ? waitForSceneChange(api) : null;

  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(image);

  const { x: clientX, y: clientY } = (() => {
    const rect = node.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  })();
  const fakeDropEvent = new DragEvent("drop", {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  fakeDropEvent.simulated = true;
  Object.defineProperty(fakeDropEvent, "dataTransfer", {
    value: dataTransfer,
  });
  node.dispatchEvent(fakeDropEvent);

  if (waitPromise) {
    const elements = await waitPromise;
    return {
      elementCount: elements.length,
      durationMs: Date.now() - startedAt,
    };
  }
  console.warn("[loadImage] excalidrawAPI not ready, completion not awaited");
  return { elementCount: 0, durationMs: 0 };
};

/**
 * Snapshot the current scene as a serialized .excalidraw payload.
 *
 * Reads from live appState (no localStorage round-trip). Returns the
 * serialized JSON string directly — host should `await` this via
 * callAsyncJavaScript.
 *
 * @returns {Promise<{ dataString: string, elementCount: number }>}
 * @throws if excalidrawAPI is not ready
 */
export const saveFile = async () => {
  const api = getAPI();
  if (!api) {
    throw new Error("saveFile: excalidrawAPI not ready");
  }
  const elements = api.getSceneElementsIncludingDeleted();
  const appState = api.getAppState();
  const dataString = JSON.stringify({ elements, appState });
  // Backwards-compat broadcast — hosts subscribed to `saveFileDone` keep
  // working without switching to the Promise return value.
  sendMessage({ event: "saveFileDone", data: dataString });
  return { dataString, elementCount: elements.length };
};

/**
 * Snapshot the live scene + its referenced files into a full document payload.
 *
 * Use this when the host needs guaranteed up-to-date data. `onStateChanged`
 * only sends a lightweight dirty notification; this API intentionally carries
 * the heavier scene/files payload and should be called at controlled moments
 * such as save, app backgrounding, document switching, or after editor idle.
 *
 * @returns {Promise<{
 *   revision: number | null,
 *   elements: readonly any[],
 *   appState: any,
 *   files: { [id: string]: any },
 * }>}
 * @throws if excalidrawAPI is not ready
 */
export const getCurrentFileSnapshot = async () => {
  const api = getAPI();
  if (!api) {
    throw new Error("getCurrentFileSnapshot: excalidrawAPI not ready");
  }
  const elements = api.getSceneElementsIncludingDeleted();
  const appState = api.getAppState();
  const files = await getReferencedFiles(api, elements);
  return {
    revision: window.excalidrawZHelper?.lastStateChangeRevision ?? null,
    elements,
    appState,
    files,
  };
};

/**
 * Import a library item (e.g. .excalidrawlib JSON).
 *
 * Uses the imperative `updateLibrary` API directly — cleaner and properly
 * awaitable, vs the previous synthetic-drop hack.
 *
 * @param {object} json  Parsed .excalidrawlib payload
 * @param {{ merge?: boolean }} [opts]
 * @returns {Promise<{ itemCount: number }>}
 * @throws if excalidrawAPI is not ready or the library data is invalid
 */
export const loadLibraryItem = async (json, opts = {}) => {
  const api = getAPI();
  if (!api?.updateLibrary) {
    throw new Error("loadLibraryItem: excalidrawAPI not ready");
  }
  const { merge = true } = opts;
  const items = await api.updateLibrary({
    libraryItems: json,
    merge,
    openLibraryMenu: false,
  });
  return { itemCount: items.length };
};

/** @param {string} [dropId] */
export const onLoadLibrary = (libraryData, dropId) =>
  sendMessage({
    event: "onLoadLibrary",
    data: dropId ? { ...libraryData, dropId } : libraryData,
  });

/**
 * @param {File} file
 * @param {import("./nativeFileDrop").NativeFileDrop} [drop]
 */
export const handleExcalidrawFileDrop = async (file, drop) => {
  const dataString = await (drop
    ? drop.readText(file)
    : typeof file.text === "function"
    ? file.text()
    : blobToArrayBuffer(file).then((bytes) => new TextDecoder().decode(bytes)));
  drop?.signal.throwIfAborted();
  const sent = sendMessage({
    event: "onDropExcalidrawFile",
    data: {
      fileName: file.name,
      fileSize: file.size,
      dataString,
      ...(drop ? { dropId: drop.dropId } : {}),
    },
  });
  if (!sent) {
    throw new Error("Could not deliver dropped scene to the native host");
  }
};
