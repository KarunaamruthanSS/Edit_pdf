import { PdfEngineError } from '../engine/errors';
import type {
  EditCommand,
  FallbackFontFamily,
  FontTierInfo,
  InspectedPageResult,
  ThumbnailResult,
  UndoRedoMeta,
  WorkerRequest,
  WorkerResponse,
} from '../shared/types';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface PageStatePayload {
  page: InspectedPageResult;
  history: UndoRedoMeta;
  lastFontTier?: FontTierInfo;
}

export class PdfWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (resp: Extract<WorkerResponse, { ok: true }>) => void;
      reject: (err: PdfEngineError) => void;
    }
  >();

  constructor() {
    this.worker = new Worker(new URL('./pdf.worker.ts', import.meta.url), {
      type: 'module',
    });

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const resp = event.data;
      const entry = this.pending.get(resp.id);
      if (!entry) return;
      this.pending.delete(resp.id);

      if (resp.ok) {
        entry.resolve(resp);
      } else {
        entry.reject(new PdfEngineError(resp.code, resp.message));
      }
    };

    this.worker.onerror = (err) => {
      for (const [, entry] of this.pending) {
        entry.reject(new PdfEngineError('ENGINE_ERROR', err.message || 'Worker crashed'));
      }
      this.pending.clear();
    };
  }

  private request(
    payload: DistributiveOmit<WorkerRequest, 'id'>,
    transfer: Transferable[] = []
  ): Promise<Extract<WorkerResponse, { ok: true }>> {
    const id = this.nextId++;
    const fullReq = { ...payload, id } as WorkerRequest;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(fullReq, transfer);
    });
  }

  async loadPdf(pdfBytes: Uint8Array, fileName: string, scale: number): Promise<PageStatePayload> {
    const copy = pdfBytes.slice();
    const resp = await this.request(
      { type: 'LOAD_PDF', pdfBytes: copy, fileName, scale },
      [copy.buffer]
    );
    if (resp.type !== 'PAGE_STATE') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return { page: resp.page, history: resp.history, lastFontTier: resp.lastFontTier };
  }

  async renderPage(pageIndex: number, scale: number): Promise<PageStatePayload> {
    const resp = await this.request({ type: 'RENDER_PAGE', pageIndex, scale });
    if (resp.type !== 'PAGE_STATE') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return { page: resp.page, history: resp.history, lastFontTier: resp.lastFontTier };
  }

  async renderThumbnail(pageIndex: number, maxWidth = 132): Promise<ThumbnailResult> {
    const resp = await this.request({ type: 'RENDER_THUMBNAIL', pageIndex, maxWidth });
    if (resp.type !== 'THUMBNAIL') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return resp.thumbnail;
  }

  async applyEdit(
    command: EditCommand,
    activePageIndex: number,
    scale: number
  ): Promise<PageStatePayload> {
    const resp = await this.request({
      type: 'APPLY_EDIT',
      command,
      activePageIndex,
      scale,
    });
    if (resp.type !== 'PAGE_STATE') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return { page: resp.page, history: resp.history, lastFontTier: resp.lastFontTier };
  }

  async previewFontTier(params: {
    pageIndex: number;
    lineIndex: number;
    candidateText: string;
    overrideFamily?: FallbackFontFamily;
    overrideBold?: boolean;
    overrideItalic?: boolean;
  }): Promise<FontTierInfo> {
    const resp = await this.request({
      type: 'PREVIEW_FONT_TIER',
      ...params,
    });
    if (resp.type !== 'FONT_TIER_PREVIEW') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return resp.fontTier;
  }

  async undo(activePageIndex: number, scale: number): Promise<PageStatePayload> {
    const resp = await this.request({ type: 'UNDO', activePageIndex, scale });
    if (resp.type !== 'PAGE_STATE') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return { page: resp.page, history: resp.history, lastFontTier: resp.lastFontTier };
  }

  async redo(activePageIndex: number, scale: number): Promise<PageStatePayload> {
    const resp = await this.request({ type: 'REDO', activePageIndex, scale });
    if (resp.type !== 'PAGE_STATE') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return { page: resp.page, history: resp.history, lastFontTier: resp.lastFontTier };
  }

  async exportPdf(flattenForms: boolean): Promise<Uint8Array> {
    const resp = await this.request({ type: 'EXPORT_PDF', flattenForms });
    if (resp.type !== 'EXPORTED_PDF') {
      throw new PdfEngineError('ENGINE_ERROR', 'Unexpected worker response');
    }
    return resp.pdfBytes;
  }

  terminate(): void {
    this.worker.terminate();
  }
}
