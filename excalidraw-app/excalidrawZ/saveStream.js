import { sendMessage } from "./message";
import { getReferencedFiles } from "./referencedFiles";

const DEFAULT_CHUNK_SIZE = 65_536;
const MIN_CHUNK_SIZE = 1024;
const MAX_CHUNK_SIZE = 1024 * 1024;
const AUTOSAVE_SLICE_MS = 5;
const ENCODE_BATCH_CHARS = 16_384;
const LARGE_POINT_ARRAY = 1024;

const autosaveStreams = new Map();
const AUTOSAVE_DEFERRED = Symbol("autosaveDeferred");

const normalizeChunkSize = (chunkSize) => {
  const value = Number(chunkSize);
  if (!Number.isFinite(value) || value <= 0) {
    return DEFAULT_CHUNK_SIZE;
  }

  return Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, Math.floor(value)));
};

const bytesToBase64 = (bytes) => {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return window.btoa(binary);
};

const sha256Hex = async (bytes) => {
  if (!window.crypto?.subtle?.digest) {
    throw new Error("SHA-256 is not available in this WebView");
  }
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

const yieldToMainThread = () =>
  new Promise((resolve) => setTimeout(resolve, 0));

const createAutosave = (streamId, helper) => {
  const api = helper?._api;
  const fileId = helper?.currentFileId;
  let active = true;
  let wakeCancelled;
  const cancelled = new Promise((resolve) => {
    wakeCancelled = resolve;
  });
  const subscriptions = [];

  const close = () => {
    if (!active) {
      return false;
    }
    active = false;
    autosaveStreams.delete(streamId);
    for (const unsubscribe of subscriptions) {
      unsubscribe();
    }
    wakeCancelled();
    return true;
  };
  const defer = () => {
    if (!close()) {
      return false;
    }
    sendMessage({
      event: "currentFileSaveStreamFailed",
      data: {
        streamId,
        code: "autosaveDeferred",
        message: "Automatic canvas snapshot deferred",
      },
    });
    return true;
  };
  const check = () => {
    if (
      active &&
      (helper !== window.excalidrawZHelper ||
        helper?._api !== api ||
        helper?.currentFileId !== fileId ||
        api?.isDestroyed ||
        api?.getAppState().cursorButton === "down" ||
        window.__excalidrawZAutosaveInputIsBusy?.())
    ) {
      defer();
    }
    if (!active) {
      throw AUTOSAVE_DEFERRED;
    }
  };
  return {
    close,
    defer,
    check,
    watch: () => {
      subscriptions.push(api._excalidrawZ.onSceneUpdate(defer));
      subscriptions.push(api.onPointerDown(defer));
      check();
    },
    wait: async (operation) => {
      const value = await Promise.race([operation, cancelled]);
      check();
      return value;
    },
  };
};

const createBudget = (autosave) => {
  let deadline = performance.now() + AUTOSAVE_SLICE_MS;
  return {
    expired: () => performance.now() >= deadline,
    yield: async () => {
      await yieldToMainThread();
      autosave.check();
      deadline = performance.now() + AUTOSAVE_SLICE_MS;
    },
  };
};

function* splitText(text) {
  for (let offset = 0; offset < text.length; ) {
    let end = Math.min(offset + ENCODE_BATCH_CHARS, text.length);
    // Keep a UTF-16 pair together, even when its JSON/UTF-8 buffer is split.
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
      end--;
    }
    yield text.slice(offset, end);
    offset = end;
  }
}

function* arrayJSON(items, serializeItem) {
  yield "[";
  for (let i = 0; i < items.length; i++) {
    if (i > 0) {
      yield ",";
    }
    yield* serializeItem(items[i]);
  }
  yield "]";
}

function* valueJSON(value) {
  yield* splitText(JSON.stringify(value) ?? "null");
}

function* recordJSON(record, splitPoints = false) {
  let separator = "{";
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && value.length > ENCODE_BATCH_CHARS) {
      // In particular, avoid stringifying a whole base64 image in one batch.
      yield `${separator}${JSON.stringify(key)}:"`;
      for (const part of splitText(value)) {
        yield JSON.stringify(part).slice(1, -1);
      }
      yield '"';
    } else if (
      splitPoints &&
      (key === "points" || key === "pressures") &&
      Array.isArray(value)
    ) {
      yield `${separator}${JSON.stringify(key)}:`;
      yield* arrayJSON(value, valueJSON);
    } else {
      const json = JSON.stringify(value);
      if (json === undefined) {
        continue;
      }
      yield `${separator}${JSON.stringify(key)}:`;
      yield* splitText(json);
    }
    separator = ",";
  }
  yield separator === "{" ? "{}" : "}";
}

function* elementJSON(element) {
  if (element?.points?.length > LARGE_POINT_ARRAY) {
    yield* recordJSON(element, true);
  } else {
    yield* valueJSON(element);
  }
}

function* documentJSON({ elements, appState, files }) {
  yield '{"elements":';
  yield* arrayJSON(elements, elementJSON);
  yield ',"appState":';
  yield* recordJSON(appState);
  yield ',"files":{';
  let separator = "";
  for (const [id, file] of Object.entries(files)) {
    yield `${separator}${JSON.stringify(id)}:`;
    yield* recordJSON(file);
    separator = ",";
  }
  yield "}}";
}

const encodeAutosave = async (snapshot, chunkSize, budget) => {
  const encoder = new TextEncoder();
  const chunks = [];
  let totalBytes = 0;
  let chunk = new Uint8Array(chunkSize);
  let used = 0;
  let text = "";

  const flush = () => {
    const encoded = encoder.encode(text);
    text = "";
    totalBytes += encoded.length;
    for (let i = 0; i < encoded.length; ) {
      const count = Math.min(chunkSize - used, encoded.length - i);
      chunk.set(encoded.subarray(i, i + count), used);
      used += count;
      i += count;
      if (used === chunkSize) {
        chunks.push(chunk);
        chunk = new Uint8Array(chunkSize);
        used = 0;
      }
    }
  };

  for (const part of documentJSON(snapshot)) {
    text += part;
    if (text.length >= ENCODE_BATCH_CHARS) {
      flush();
    }
    if (budget.expired()) {
      await budget.yield();
    }
  }
  flush();
  if (used) {
    chunks.push(chunk.subarray(0, used));
  }
  return { chunks, totalBytes };
};

const hashAutosave = async ({ chunks, totalBytes }, budget) => {
  // Web Crypto takes one buffer. Assemble it in slices too; the document has
  // never been flattened to one JS string or encoded in one synchronous pass.
  await budget.yield();
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
    if (budget.expired()) {
      await budget.yield();
    }
  }
  await budget.yield();
  return sha256Hex(bytes);
};

function* splitBytes(bytes, chunkSize) {
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    yield bytes.subarray(offset, offset + chunkSize);
  }
}

const streamCurrentFileSave = async ({
  streamId,
  chunkSize,
  includeFiles,
  helper,
  autosave,
}) => {
  try {
    if (!streamId) {
      throw new Error("streamId is required");
    }
    const api = helper?._api;
    if (!api) {
      throw new Error("requestCurrentFileSaveStream: excalidrawAPI not ready");
    }
    const budget = autosave && createBudget(autosave);
    if (autosave) {
      autosave.watch();
      // Give the request acknowledgement and any pending input a turn first.
      await budget.yield();
    }

    const elements = api.getSceneElementsIncludingDeleted();
    const appState = api.getAppState();
    const capturedRevision = autosave && helper.lastStateChangeRevision;
    const fileRequest = includeFiles && getReferencedFiles(api, elements);
    const files = fileRequest
      ? await (autosave ? autosave.wait(fileRequest) : fileRequest)
      : {};
    const revision =
      (autosave
        ? capturedRevision
        : window.excalidrawZHelper?.lastStateChangeRevision) ?? null;
    const snapshot = { elements, appState, files };
    let chunks;
    let totalBytes;
    let digest;
    if (autosave) {
      const encoded = await encodeAutosave(snapshot, chunkSize, budget);
      autosave.check();
      ({ chunks, totalBytes } = encoded);
      digest = hashAutosave(encoded, budget);
    } else {
      const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
      totalBytes = bytes.byteLength;
      chunks = splitBytes(bytes, chunkSize);
      digest = sha256Hex(bytes);
    }
    const hashPromise = digest.then(
      (sha256) => ({ sha256 }),
      (error) => ({ error }),
    );
    const metadata = {
      streamId,
      revision,
      elementCount: elements.length,
      fileCount: Object.keys(files).length,
      totalBytes,
    };

    sendMessage({ event: "currentFileSaveStreamStarted", data: metadata });
    let index = 0;
    for (const chunk of chunks) {
      autosave?.check();
      sendMessage({
        event: "currentFileSaveStreamChunk",
        data: { streamId, index: index++, base64: bytesToBase64(chunk) },
      });
      await yieldToMainThread();
    }

    const hashResult = await (autosave
      ? autosave.wait(hashPromise)
      : hashPromise);
    if (hashResult.error) {
      throw hashResult.error;
    }
    autosave?.check();
    autosave?.close();
    sendMessage({
      event: "currentFileSaveStreamFinished",
      data: { ...metadata, sha256: hashResult.sha256 },
    });
  } catch (error) {
    if (error === AUTOSAVE_DEFERRED || (autosave && !autosave.close())) {
      return;
    }
    sendMessage({
      event: "currentFileSaveStreamFailed",
      data: { streamId, message: error?.message || String(error) },
    });
  }
};

/**
 * Stream the current document as UTF-8 JSON: { elements, appState, files }.
 * @param {{ streamId: string, chunkSize?: number, includeFiles?: boolean, deferWhileDrawing?: boolean }} options
 * @returns {{ supported: true }}
 */
export const requestCurrentFileSaveStream = (options = {}) => {
  const {
    streamId,
    includeFiles,
    deferWhileDrawing,
    chunkSize: requestedChunkSize,
  } = options ?? {};
  const helper = window.excalidrawZHelper;
  let chunkSize = normalizeChunkSize(requestedChunkSize);
  let autosave;
  if (deferWhileDrawing === true && streamId) {
    if (autosaveStreams.has(streamId)) {
      return { supported: true };
    }
    chunkSize = Math.min(chunkSize, DEFAULT_CHUNK_SIZE);
    autosave = createAutosave(streamId, helper);
    autosaveStreams.set(streamId, autosave);
  }
  void streamCurrentFileSave({
    streamId,
    chunkSize,
    includeFiles: includeFiles !== false,
    helper,
    autosave,
  });
  return { supported: true };
};

export const cancelCurrentFileSaveStream = (streamId) => ({
  cancelled: autosaveStreams.get(streamId)?.defer() ?? false,
});

export const deferAutosavesForFileLoad = () => {
  for (const autosave of autosaveStreams.values()) {
    autosave.defer();
  }
};
