/// <reference lib="webworker" />
import {
  MAX_PDF_BYTES,
  PdfEngineError,
  UX_ERROR_MESSAGES,
  validatePdfHeaderAndSize,
} from '../engine/errors';
import { PdfHistoryManager } from '../engine/history';
import {
  deletePage,
  insertBlankPage,
  insertExternalPdfPages,
  reorderPages,
  rotatePage,
} from '../engine/page-ops';
import {
  addTextObject,
  createPdfiumEngine,
  deletePageObjects,
  editExistingTextLine,
  transformImageObject,
  type PdfiumEngine,
} from '../engine/pdfium-ops';
import {
  addImageObject,
  addShapeOrHighlight,
  exportPdfBytes,
  inspectFormFields,
  updateFormField,
} from '../engine/pdflib-ops';
import type {
  EditCommand,
  FontTierInfo,
  PdfErrorCode,
  WorkerRequest,
  WorkerResponse,
} from '../shared/types';

declare const self: DedicatedWorkerGlobalScope;

let enginePromise: Promise<PdfiumEngine> | null = null;
const fontCache = new Map<string, Promise<Uint8Array>>();

let workingPdfBytes: Uint8Array | null = null;
const history = new PdfHistoryManager();

async function lazyFetchFont(fileName: string): Promise<Uint8Array> {
  let cached = fontCache.get(fileName);
  if (!cached) {
    cached = (async () => {
      const res = await fetch(`/fonts/${fileName}`);
      if (!res.ok) {
        throw new PdfEngineError('ENGINE_ERROR', `Failed to load font ${fileName}`);
      }
      return new Uint8Array(await res.arrayBuffer());
    })();
    fontCache.set(fileName, cached);
  }
  return (await cached).slice();
}

function getEngine(): Promise<PdfiumEngine> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const res = await fetch('/pdfium.wasm');
      if (!res.ok) {
        throw new PdfEngineError('ENGINE_ERROR', 'Failed to load pdfium.wasm');
      }
      const wasmBinary = await res.arrayBuffer();
      return createPdfiumEngine({
        wasmBinary,
        fontLoader: lazyFetchFont,
      });
    })();
  }
  return enginePromise;
}

async function applyCommand(
  engine: PdfiumEngine,
  currentBytes: Uint8Array,
  command: EditCommand,
  requestedActivePage: number
): Promise<{
  nextBytes: Uint8Array;
  nextActivePage: number;
  lastFontTier?: FontTierInfo;
}> {
  switch (command.type) {
    case 'EDIT_TEXT_LINE': {
      const res = await editExistingTextLine(engine, currentBytes, {
        pageIndex: command.pageIndex,
        objectIndices: command.objectIndices,
        newText: command.newText,
        styleOverride: command.styleOverride,
      });
      return {
        nextBytes: res.pdfBytes,
        nextActivePage: requestedActivePage,
        lastFontTier: res.fontTier,
      };
    }

    case 'ADD_TEXT': {
      const nextBytes = await addTextObject(engine, currentBytes, {
        pageIndex: command.pageIndex,
        x: command.x,
        y: command.y,
        text: command.text,
        fontFamily: command.fontFamily,
        fontSize: command.fontSize,
        bold: command.bold,
        italic: command.italic,
        color: command.color,
      });
      return { nextBytes, nextActivePage: requestedActivePage };
    }

    case 'ADD_IMAGE': {
      const res = await addImageObject(currentBytes, {
        pageIndex: command.pageIndex,
        imageBytes: command.imageBytes,
        mimeType: command.mimeType,
        targetRect: command.targetRect,
      });
      return { nextBytes: res.pdfBytes, nextActivePage: requestedActivePage };
    }

    case 'TRANSFORM_IMAGE': {
      const nextBytes = await transformImageObject(engine, currentBytes, {
        pageIndex: command.pageIndex,
        objectIndex: command.objectIndex,
        oldRect: command.oldRect,
        newRect: command.newRect,
      });
      return { nextBytes, nextActivePage: requestedActivePage };
    }

    case 'DELETE_OBJECTS': {
      const nextBytes = await deletePageObjects(
        engine,
        currentBytes,
        command.pageIndex,
        command.objectIndices
      );
      return { nextBytes, nextActivePage: requestedActivePage };
    }

    case 'ADD_SHAPE': {
      const nextBytes = await addShapeOrHighlight(currentBytes, command.shape);
      return { nextBytes, nextActivePage: requestedActivePage };
    }

    case 'UPDATE_FORM_FIELD': {
      const nextBytes = await updateFormField(currentBytes, {
        name: command.name,
        value: command.value,
      });
      return { nextBytes, nextActivePage: requestedActivePage };
    }

    case 'REORDER_PAGES': {
      const nextBytes = await reorderPages(currentBytes, command.fromIndex, command.toIndex);
      return { nextBytes, nextActivePage: command.toIndex };
    }

    case 'ROTATE_PAGE': {
      const nextBytes = await rotatePage(currentBytes, command.pageIndex, command.deltaDeg);
      return { nextBytes, nextActivePage: requestedActivePage };
    }

    case 'DELETE_PAGE': {
      const nextBytes = await deletePage(currentBytes, command.pageIndex);
      const adjusted = Math.max(0, Math.min(requestedActivePage, command.pageIndex));
      return { nextBytes, nextActivePage: adjusted };
    }

    case 'INSERT_BLANK_PAGE': {
      const nextBytes = await insertBlankPage(
        currentBytes,
        command.afterPageIndex,
        command.widthPt,
        command.heightPt
      );
      return { nextBytes, nextActivePage: command.afterPageIndex + 1 };
    }

    case 'INSERT_EXTERNAL_PDF': {
      const nextBytes = await insertExternalPdfPages(
        currentBytes,
        command.afterPageIndex,
        command.externalPdfBytes
      );
      return { nextBytes, nextActivePage: command.afterPageIndex + 1 };
    }
  }
}

async function inspectActiveState(
  engine: PdfiumEngine,
  bytes: Uint8Array,
  pageIndex: number,
  scale: number
) {
  const formFields = await inspectFormFields(bytes);
  return engine.validateAndInspectPage(bytes, pageIndex, scale, formFields);
}

async function processRequest(req: WorkerRequest): Promise<void> {
  try {
    const engine = await getEngine();

    switch (req.type) {
      case 'LOAD_PDF': {
        validatePdfHeaderAndSize(req.pdfBytes, MAX_PDF_BYTES);
        // Validate & render candidate PDF BEFORE overwriting existing session state
        const candidateBytes = req.pdfBytes.slice();
        const page = await inspectActiveState(engine, candidateBytes, 0, req.scale);
        workingPdfBytes = candidateBytes;
        history.reset();
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'PAGE_STATE',
          page,
          history: history.getMeta(),
        };
        self.postMessage(resp, [page.rgba.buffer]);
        return;
      }

      case 'RENDER_PAGE': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const page = await inspectActiveState(engine, workingPdfBytes, req.pageIndex, req.scale);
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'PAGE_STATE',
          page,
          history: history.getMeta(),
        };
        self.postMessage(resp, [page.rgba.buffer]);
        return;
      }

      case 'RENDER_THUMBNAIL': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const thumbnail = await engine.renderThumbnail(
          workingPdfBytes,
          req.pageIndex,
          req.maxWidth
        );
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'THUMBNAIL',
          thumbnail,
        };
        self.postMessage(resp, [thumbnail.rgba.buffer]);
        return;
      }

      case 'PREVIEW_FONT_TIER': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const pageInspect = await engine.validateAndInspectPage(
          workingPdfBytes,
          req.pageIndex,
          0.25
        );
        const line = pageInspect.textLines[req.lineIndex];
        if (!line || line.objectIndices.length === 0) {
          throw new PdfEngineError('ENGINE_ERROR', 'Text line not found');
        }
        const fontTier = await engine.previewFontTier(
          workingPdfBytes,
          req.pageIndex,
          line.objectIndices[0],
          req.candidateText,
          req.overrideFamily,
          req.overrideBold,
          req.overrideItalic
        );
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'FONT_TIER_PREVIEW',
          fontTier,
        };
        self.postMessage(resp);
        return;
      }

      case 'APPLY_EDIT': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const snapshotBefore = workingPdfBytes;
        const { nextBytes, nextActivePage, lastFontTier } = await applyCommand(
          engine,
          snapshotBefore,
          req.command,
          req.activePageIndex
        );
        history.pushUndoSnapshot(snapshotBefore);
        workingPdfBytes = nextBytes;

        const page = await inspectActiveState(
          engine,
          workingPdfBytes,
          nextActivePage,
          req.scale
        );
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'PAGE_STATE',
          page,
          history: history.getMeta(),
          lastFontTier,
        };
        self.postMessage(resp, [page.rgba.buffer]);
        return;
      }

      case 'UNDO': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const restored = history.undo(workingPdfBytes);
        if (restored) {
          workingPdfBytes = restored;
        }
        const page = await inspectActiveState(
          engine,
          workingPdfBytes,
          req.activePageIndex,
          req.scale
        );
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'PAGE_STATE',
          page,
          history: history.getMeta(),
        };
        self.postMessage(resp, [page.rgba.buffer]);
        return;
      }

      case 'REDO': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const restored = history.redo(workingPdfBytes);
        if (restored) {
          workingPdfBytes = restored;
        }
        const page = await inspectActiveState(
          engine,
          workingPdfBytes,
          req.activePageIndex,
          req.scale
        );
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'PAGE_STATE',
          page,
          history: history.getMeta(),
        };
        self.postMessage(resp, [page.rgba.buffer]);
        return;
      }

      case 'EXPORT_PDF': {
        if (!workingPdfBytes) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const exported = await exportPdfBytes(workingPdfBytes, {
          flattenForms: req.flattenForms,
        });
        const resp: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'EXPORTED_PDF',
          pdfBytes: exported,
        };
        self.postMessage(resp, [exported.buffer]);
        return;
      }
    }
  } catch (err) {
    let code: PdfErrorCode = 'ENGINE_ERROR';
    let message = UX_ERROR_MESSAGES.ENGINE_ERROR;
    if (err instanceof PdfEngineError) {
      code = err.code;
      message = err.message;
    } else if (err instanceof Error) {
      message = err.message;
    }
    const resp: WorkerResponse = {
      id: req.id,
      ok: false,
      code,
      message,
    };
    self.postMessage(resp);
  }
}

// Sequential FIFO promise queue guaranteeing serialized mutations on workingPdfBytes
let fifoQueue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  fifoQueue = fifoQueue.then(() => processRequest(req)).catch(() => undefined);
};
