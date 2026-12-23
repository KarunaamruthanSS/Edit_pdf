import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_PDF_BYTES, PdfEngineError, UX_ERROR_MESSAGES } from '../engine/errors';
import { MAX_IMAGE_BYTES } from '../engine/image-guard';
import { pdfToViewportRect } from '../shared/coords';
import type {
  EditorTool,
  FallbackFontFamily,
  FontTierInfo,
  InspectedImageObj,
  InspectedPageResult,
  InspectedTextLine,
  PdfRect,
  RgbaColor,
  ShapePayload,
  TextStyleOverride,
  ThumbnailResult,
  UndoRedoMeta,
} from '../shared/types';
import { PdfWorkerClient } from '../worker/client';
import { ErrorBanner } from './ErrorBanner';
import { getFontVariantStyle } from './lazy-fonts';
import { PageSidebar } from './PageSidebar';
import { PageViewport, type ActiveTextEditSession } from './PageViewport';
import { SignatureModal } from './SignatureModal';
import { Toolbar, type InspectorState } from './Toolbar';

const DEFAULT_NEW_TEXT_COLOR: RgbaColor = { r: 17, g: 24, b: 39, a: 255 }; // #111827
const DEFAULT_SHAPE_STROKE: RgbaColor = { r: 37, g: 99, b: 235, a: 255 }; // #2563EB
const DEFAULT_SHAPE_FILL: RgbaColor = { r: 219, g: 234, b: 254, a: 255 }; // #DBEAFE
const DEFAULT_HIGHLIGHT_COLOR: RgbaColor = { r: 250, g: 204, b: 21, a: 255 }; // #FACC15

export const App: React.FC = () => {
  const clientRef = useRef<PdfWorkerClient | null>(null);
  const landingFileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string>('');
  const [pageState, setPageState] = useState<InspectedPageResult | null>(null);
  const [historyMeta, setHistoryMeta] = useState<UndoRedoMeta>({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
    isDirty: false,
  });
  const [thumbnails, setThumbnails] = useState<Record<number, ThumbnailResult | undefined>>({});

  const [zoom, setZoom] = useState<number>(1);
  const [activeTool, setActiveTool] = useState<EditorTool>('select');
  const [flattenForms, setFlattenForms] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedImageIndex, setSelectedImageIndex] = useState<number | null>(null);
  const [editingSession, setEditingSession] = useState<ActiveTextEditSession | null>(null);
  const [lastCommittedFontTier, setLastCommittedFontTier] = useState<FontTierInfo | null>(null);
  const [signatureModalOpen, setSignatureModalOpen] = useState<boolean>(false);

  // Authoring defaults for Add Text & Shapes
  const [newTextDefaults, setNewTextDefaults] = useState<{
    fontFamily: FallbackFontFamily;
    fontSize: number;
    bold: boolean;
    italic: boolean;
    color: RgbaColor;
  }>({
    fontFamily: 'Arimo',
    fontSize: 14,
    bold: false,
    italic: false,
    color: DEFAULT_NEW_TEXT_COLOR,
  });

  const [shapeDefaults, setShapeDefaults] = useState<{
    strokeColor: RgbaColor;
    fillColor: RgbaColor;
    noFill: boolean;
    strokeWidth: number;
  }>({
    strokeColor: DEFAULT_SHAPE_STROKE,
    fillColor: DEFAULT_SHAPE_FILL,
    noFill: true,
    strokeWidth: 2,
  });

  const [highlightDefaults, setHighlightDefaults] = useState<{
    color: RgbaColor;
    width: number;
  }>({
    color: DEFAULT_HIGHLIGHT_COLOR,
    width: 12,
  });

  const getClient = useCallback((): PdfWorkerClient => {
    if (!clientRef.current) {
      clientRef.current = new PdfWorkerClient();
    }
    return clientRef.current;
  }, []);

  useEffect(() => {
    return () => {
      clientRef.current?.terminate();
      clientRef.current = null;
    };
  }, []);

  // Warn before closing tab when unsaved edits exist
  useEffect(() => {
    if (!historyMeta.isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [historyMeta.isDirty]);

  const refreshThumbnails = useCallback(
    async (pageCount: number) => {
      const client = getClient();
      const nextThumbs: Record<number, ThumbnailResult> = {};
      for (let i = 0; i < pageCount; i++) {
        try {
          const t = await client.renderThumbnail(i, 132);
          nextThumbs[i] = t;
        } catch {
          // ignore cancelled thumbnail
        }
      }
      setThumbnails(nextThumbs);
    },
    [getClient]
  );

  const handleError = useCallback((err: unknown) => {
    if (err instanceof PdfEngineError) {
      setErrorMsg(err.message);
    } else if (err instanceof Error) {
      setErrorMsg(err.message);
    } else {
      setErrorMsg(UX_ERROR_MESSAGES.ENGINE_ERROR);
    }
  }, []);

  const handleOpenPdfFile = useCallback(
    async (file: File) => {
      setErrorMsg(null);
      if (file.size === 0) {
        setErrorMsg(UX_ERROR_MESSAGES.INVALID_PDF);
        return;
      }
      if (file.size > MAX_PDF_BYTES) {
        setErrorMsg(UX_ERROR_MESSAGES.FILE_TOO_LARGE);
        return;
      }

      setIsBusy(true);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await getClient().loadPdf(bytes, file.name, zoom);
        setFileName(file.name);
        setPageState(res.page);
        setHistoryMeta(res.history);
        setActiveTool('select');
        setSelectedImageIndex(null);
        setEditingSession(null);
        setLastCommittedFontTier(null);
        void refreshThumbnails(res.page.pages.length);
      } catch (err) {
        handleError(err);
      } finally {
        setIsBusy(false);
      }
    },
    [getClient, handleError, refreshThumbnails, zoom]
  );

  const runMutation = useCallback(
    async (
      fn: (client: PdfWorkerClient, activePageIdx: number) => Promise<{
        page: InspectedPageResult;
        history: UndoRedoMeta;
        lastFontTier?: FontTierInfo;
      }>,
      opts?: { selectNewestImage?: boolean; preserveLastFontTier?: boolean }
    ) => {
      if (!pageState) return;
      setErrorMsg(null);
      setIsBusy(true);
      try {
        const res = await fn(getClient(), pageState.pageIndex);
        setPageState(res.page);
        setHistoryMeta(res.history);
        if (res.lastFontTier) {
          setLastCommittedFontTier(res.lastFontTier);
        } else if (!opts?.preserveLastFontTier) {
          setLastCommittedFontTier(null);
        }
        if (opts?.selectNewestImage && res.page.images.length > 0) {
          setSelectedImageIndex(res.page.images.length - 1);
        }
        void refreshThumbnails(res.page.pages.length);
      } catch (err) {
        handleError(err);
      } finally {
        setIsBusy(false);
      }
    },
    [getClient, handleError, pageState, refreshThumbnails]
  );

  const handleSelectPage = useCallback(
    async (targetIndex: number) => {
      if (!pageState || targetIndex === pageState.pageIndex) return;
      setSelectedImageIndex(null);
      setEditingSession(null);
      setLastCommittedFontTier(null);
      setIsBusy(true);
      try {
        const res = await getClient().renderPage(targetIndex, zoom);
        setPageState(res.page);
        setHistoryMeta(res.history);
      } catch (err) {
        handleError(err);
      } finally {
        setIsBusy(false);
      }
    },
    [getClient, handleError, pageState, zoom]
  );

  const handleZoomChange = useCallback(
    async (nextZoom: number) => {
      setZoom(nextZoom);
      if (!pageState) return;
      setEditingSession(null);
      setIsBusy(true);
      try {
        const res = await getClient().renderPage(pageState.pageIndex, nextZoom);
        setPageState(res.page);
        setHistoryMeta(res.history);
      } catch (err) {
        handleError(err);
      } finally {
        setIsBusy(false);
      }
    },
    [getClient, handleError, pageState]
  );

  const handleUndo = useCallback(() => {
    if (!pageState || !historyMeta.canUndo) return;
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) => client.undo(idx, zoom));
  }, [historyMeta.canUndo, pageState, runMutation, zoom]);

  const handleRedo = useCallback(() => {
    if (!pageState || !historyMeta.canRedo) return;
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) => client.redo(idx, zoom));
  }, [historyMeta.canRedo, pageState, runMutation, zoom]);

  const handleDeleteSelectedImage = useCallback(() => {
    if (!pageState || selectedImageIndex === null) return;
    const img = pageState.images[selectedImageIndex];
    if (!img) return;
    setSelectedImageIndex(null);
    void runMutation((client, idx) =>
      client.applyEdit(
        {
          type: 'DELETE_OBJECTS',
          pageIndex: idx,
          objectIndices: [img.objectIndex],
        },
        idx,
        zoom
      )
    );
  }, [pageState, runMutation, selectedImageIndex, zoom]);

  // Global keyboard shortcuts. Layout effect: a passive one leaves a stale handler briefly active
  // after each update, which drops shortcuts pressed in quick succession.
  useLayoutEffect(() => {
    if (!pageState) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (inEditable) return;

      const isMod = e.ctrlKey || e.metaKey;
      if (isMod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        (isMod && e.key.toLowerCase() === 'y') ||
        (isMod && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedImageIndex !== null) {
        e.preventDefault();
        handleDeleteSelectedImage();
        return;
      }

      if (e.key === 'Escape') {
        if (signatureModalOpen) {
          setSignatureModalOpen(false);
        } else if (selectedImageIndex !== null) {
          setSelectedImageIndex(null);
        } else if (activeTool !== 'select') {
          setActiveTool('select');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTool,
    handleDeleteSelectedImage,
    handleRedo,
    handleUndo,
    pageState,
    selectedImageIndex,
    signatureModalOpen,
  ]);

  const handleToolChange = (tool: EditorTool) => {
    setErrorMsg(null);
    setEditingSession(null);
    setSelectedImageIndex(null);
    if (tool !== 'select') {
      setLastCommittedFontTier(null);
    }
    if (tool === 'signature') {
      setSignatureModalOpen(true);
      return;
    }
    setActiveTool(tool);
  };

  const handleStartEditExistingLine = (line: InspectedTextLine) => {
    if (!pageState) return;
    setSelectedImageIndex(null);
    const vp = pdfToViewportRect(
      line.bounds,
      pageState.pageSummary.widthPt,
      pageState.pageSummary.heightPt,
      pageState.pageSummary.rotation,
      zoom
    );
    const initialTier: FontTierInfo = line.tier1Eligible
      ? {
          tier: 'tier1',
          originalFontName: line.fontName,
          label: 'Original embedded font',
        }
      : {
          tier: 'tier2',
          originalFontName: line.fontName,
          matchedFamily: line.defaultMatchedFamily,
          matchedStyle: line.defaultMatchedStyle,
          label: `Matched font: ${line.defaultMatchedFamily} ${line.defaultMatchedStyle}`,
        };

    setEditingSession({
      mode: 'existing',
      lineIndex: line.lineIndex,
      objectIndices: line.objectIndices,
      pdfX: line.originX,
      pdfY: line.originY,
      rect: vp,
      text: line.text,
      style: {
        fontFamily: 'original',
        effectiveFamily: line.defaultMatchedFamily,
        fontSize: line.effectiveFontSize,
        bold: line.isBold,
        italic: line.isItalic,
        color: line.color,
      },
      fontStatus: initialTier,
    });
  };

  const handleStartAddTextAt = (pdfX: number, pdfY: number, vpX: number, vpY: number) => {
    const styleName = getFontVariantStyle(newTextDefaults.bold, newTextDefaults.italic);
    setEditingSession({
      mode: 'new',
      pdfX,
      pdfY,
      rect: {
        x: vpX,
        y: vpY,
        width: 180,
        height: Math.max(22, newTextDefaults.fontSize * zoom * 1.25),
      },
      text: '',
      style: {
        fontFamily: newTextDefaults.fontFamily,
        effectiveFamily: newTextDefaults.fontFamily,
        fontSize: newTextDefaults.fontSize,
        bold: newTextDefaults.bold,
        italic: newTextDefaults.italic,
        color: newTextDefaults.color,
      },
      fontStatus: {
        tier: 'tier2',
        originalFontName: newTextDefaults.fontFamily,
        matchedFamily: newTextDefaults.fontFamily,
        matchedStyle: styleName,
        label: `Matched font: ${newTextDefaults.fontFamily} ${styleName}`,
      },
    });
  };

  // Live Font Tier preview when editing existing text
  const updateExistingFontPreview = useCallback(
    async (
      lineIndex: number,
      candidateText: string,
      style: ActiveTextEditSession['style']
    ) => {
      if (!pageState || candidateText.length === 0) return;
      try {
        const preview = await getClient().previewFontTier({
          pageIndex: pageState.pageIndex,
          lineIndex,
          candidateText,
          overrideFamily: style.fontFamily === 'original' ? undefined : style.fontFamily,
          overrideBold: style.bold,
          overrideItalic: style.italic,
        });
        setEditingSession((curr) => {
          if (!curr || curr.mode !== 'existing' || curr.lineIndex !== lineIndex) return curr;
          return { ...curr, fontStatus: preview };
        });
      } catch (err) {
        if (err instanceof PdfEngineError && err.code === 'NON_LATIN_CHAR') {
          setErrorMsg(err.message);
        }
      }
    },
    [getClient, pageState]
  );

  const handleEditingTextChange = (nextText: string) => {
    setEditingSession((prev) => {
      if (!prev) return null;
      if (prev.mode === 'existing' && prev.lineIndex !== undefined) {
        void updateExistingFontPreview(prev.lineIndex, nextText, prev.style);
      }
      return { ...prev, text: nextText };
    });
  };

  const handleCommitTextSession = (finalText: string) => {
    if (!pageState || !editingSession) return;
    const session = editingSession;
    setEditingSession(null);

    if (session.mode === 'existing' && session.objectIndices) {
      const origLine =
        session.lineIndex !== undefined ? pageState.textLines[session.lineIndex] : undefined;
      const hasStyleOverride =
        session.style.fontFamily !== 'original' ||
        (origLine && Math.abs(session.style.fontSize - origLine.effectiveFontSize) > 0.1) ||
        (origLine && session.style.bold !== origLine.isBold) ||
        (origLine && session.style.italic !== origLine.isItalic) ||
        (origLine &&
          (session.style.color.r !== origLine.color.r ||
            session.style.color.g !== origLine.color.g ||
            session.style.color.b !== origLine.color.b));

      if (origLine && finalText === origLine.text && !hasStyleOverride) {
        setLastCommittedFontTier(session.fontStatus);
        return;
      }

      const styleOverride: TextStyleOverride | undefined = hasStyleOverride
        ? {
            fontFamily:
              session.style.fontFamily === 'original' ? undefined : session.style.fontFamily,
            fontSize: session.style.fontSize,
            bold: session.style.bold,
            italic: session.style.italic,
            color: session.style.color,
          }
        : undefined;

      void runMutation(
        (client, idx) =>
          client.applyEdit(
            {
              type: 'EDIT_TEXT_LINE',
              pageIndex: idx,
              lineIndex: session.lineIndex ?? 0,
              objectIndices: session.objectIndices!,
              newText: finalText,
              styleOverride,
            },
            idx,
            zoom
          ),
        { preserveLastFontTier: true }
      );
      return;
    }

    if (session.mode === 'new') {
      if (finalText.trim().length === 0) {
        setActiveTool('select');
        return;
      }
      const fam =
        session.style.fontFamily === 'original' ? 'Arimo' : session.style.fontFamily;
      setActiveTool('select');
      void runMutation((client, idx) =>
        client.applyEdit(
          {
            type: 'ADD_TEXT',
            pageIndex: idx,
            x: session.pdfX,
            y: session.pdfY,
            text: finalText,
            fontFamily: fam,
            fontSize: session.style.fontSize,
            bold: session.style.bold,
            italic: session.style.italic,
            color: session.style.color,
          },
          idx,
          zoom
        )
      );
    }
  };

  const handleCancelTextSession = () => {
    const wasNew = editingSession?.mode === 'new';
    setEditingSession(null);
    if (wasNew) {
      setActiveTool('select');
    }
  };

  const handlePickImageFile = async (file: File) => {
    if (!pageState) return;
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      setErrorMsg(UX_ERROR_MESSAGES.UNSUPPORTED_IMAGE);
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setErrorMsg(UX_ERROR_MESSAGES.IMAGE_TOO_LARGE);
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    setActiveTool('select');
    void runMutation(
      (client, idx) =>
        client.applyEdit(
          {
            type: 'ADD_IMAGE',
            pageIndex: idx,
            imageBytes: bytes,
            mimeType: file.type as 'image/png' | 'image/jpeg',
          },
          idx,
          zoom
        ),
      { selectNewestImage: true }
    );
  };

  const handleApplySignaturePng = (
    pngBytes: Uint8Array,
    widthPt: number,
    heightPt: number
  ) => {
    if (!pageState) return;
    const { widthPt: pageW, heightPt: pageH } = pageState.pageSummary;
    const left = Math.max(20, (pageW - widthPt) / 2);
    const bottom = Math.max(20, (pageH - heightPt) / 3);
    const targetRect: PdfRect = {
      left,
      bottom,
      right: left + widthPt,
      top: bottom + heightPt,
    };
    setActiveTool('select');
    void runMutation(
      (client, idx) =>
        client.applyEdit(
          {
            type: 'ADD_IMAGE',
            pageIndex: idx,
            imageBytes: pngBytes,
            mimeType: 'image/png',
            targetRect,
          },
          idx,
          zoom
        ),
      { selectNewestImage: true }
    );
  };

  const handleTransformImage = (image: InspectedImageObj, newPdfRect: PdfRect) => {
    void runMutation((client, idx) =>
      client.applyEdit(
        {
          type: 'TRANSFORM_IMAGE',
          pageIndex: idx,
          objectIndex: image.objectIndex,
          oldRect: image.bounds,
          newRect: newPdfRect,
        },
        idx,
        zoom
      )
    );
  };

  const handleCommitShape = (shape: ShapePayload) => {
    void runMutation((client, idx) =>
      client.applyEdit(
        {
          type: 'ADD_SHAPE',
          shape,
        },
        idx,
        zoom
      )
    );
  };

  const handleUpdateFormField = (name: string, value: string | boolean) => {
    void runMutation((client, idx) =>
      client.applyEdit(
        {
          type: 'UPDATE_FORM_FIELD',
          name,
          value,
        },
        idx,
        zoom
      )
    );
  };

  const handleMovePage = (fromIndex: number, toIndex: number) => {
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) =>
      client.applyEdit({ type: 'REORDER_PAGES', fromIndex, toIndex }, idx, zoom)
    );
  };

  const handleRotatePage = (targetPageIndex: number, deltaDeg: 90 | -90) => {
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) =>
      client.applyEdit({ type: 'ROTATE_PAGE', pageIndex: targetPageIndex, deltaDeg }, idx, zoom)
    );
  };

  const handleDeletePage = (targetPageIndex: number) => {
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) =>
      client.applyEdit({ type: 'DELETE_PAGE', pageIndex: targetPageIndex }, idx, zoom)
    );
  };

  const handleInsertBlankPage = () => {
    if (!pageState) return;
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) =>
      client.applyEdit(
        {
          type: 'INSERT_BLANK_PAGE',
          afterPageIndex: idx,
          widthPt: pageState.pageSummary.widthPt,
          heightPt: pageState.pageSummary.heightPt,
        },
        idx,
        zoom
      )
    );
  };

  const handleInsertExternalPdf = async (file: File) => {
    if (!pageState) return;
    if (file.size === 0) {
      setErrorMsg(UX_ERROR_MESSAGES.INVALID_PDF);
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setErrorMsg(UX_ERROR_MESSAGES.FILE_TOO_LARGE);
      return;
    }
    const extBytes = new Uint8Array(await file.arrayBuffer());
    setEditingSession(null);
    setSelectedImageIndex(null);
    void runMutation((client, idx) =>
      client.applyEdit(
        {
          type: 'INSERT_EXTERNAL_PDF',
          afterPageIndex: idx,
          externalPdfBytes: extBytes,
        },
        idx,
        zoom
      )
    );
  };

  const handleExportPdf = async () => {
    if (!pageState) return;
    setIsExporting(true);
    setErrorMsg(null);
    try {
      const exportedBytes = await getClient().exportPdf(flattenForms);
      const baseName = fileName.replace(/\.pdf$/i, '') || 'document';
      const downloadName = `${baseName}-edited.pdf`;
      const blob = new Blob([exportedBytes.slice()], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      handleError(err);
    } finally {
      setIsExporting(false);
    }
  };

  // Build Context Inspector state
  const inspectorState = useMemo<InspectorState>(() => {
    if (editingSession) {
      return {
        mode: editingSession.mode === 'existing' ? 'existing-text' : 'new-text',
        fontTier: editingSession.fontStatus,
        fontFamily: editingSession.style.fontFamily,
        fontSize: editingSession.style.fontSize,
        bold: editingSession.style.bold,
        italic: editingSession.style.italic,
        textColor: editingSession.style.color,
        strokeColor: shapeDefaults.strokeColor,
        fillColor: shapeDefaults.fillColor,
        noFill: shapeDefaults.noFill,
        strokeWidth: shapeDefaults.strokeWidth,
        canDeleteSelection: editingSession.mode === 'existing',
      };
    }

    if (activeTool === 'add-text') {
      const styleName = getFontVariantStyle(newTextDefaults.bold, newTextDefaults.italic);
      return {
        mode: 'new-text',
        fontTier: {
          tier: 'tier2',
          originalFontName: newTextDefaults.fontFamily,
          matchedFamily: newTextDefaults.fontFamily,
          matchedStyle: styleName,
          label: `Matched font: ${newTextDefaults.fontFamily} ${styleName}`,
        },
        fontFamily: newTextDefaults.fontFamily,
        fontSize: newTextDefaults.fontSize,
        bold: newTextDefaults.bold,
        italic: newTextDefaults.italic,
        textColor: newTextDefaults.color,
        strokeColor: shapeDefaults.strokeColor,
        fillColor: shapeDefaults.fillColor,
        noFill: shapeDefaults.noFill,
        strokeWidth: shapeDefaults.strokeWidth,
        canDeleteSelection: false,
      };
    }

    if (selectedImageIndex !== null && pageState?.images[selectedImageIndex]) {
      const img = pageState.images[selectedImageIndex];
      const w = Math.round(img.bounds.right - img.bounds.left);
      const h = Math.round(img.bounds.top - img.bounds.bottom);
      return {
        mode: 'image',
        fontTier: null,
        fontFamily: 'Arimo',
        fontSize: 14,
        bold: false,
        italic: false,
        textColor: DEFAULT_NEW_TEXT_COLOR,
        strokeColor: shapeDefaults.strokeColor,
        fillColor: shapeDefaults.fillColor,
        noFill: shapeDefaults.noFill,
        strokeWidth: shapeDefaults.strokeWidth,
        imageSizeLabel: `${w} × ${h} pt`,
        canDeleteSelection: true,
      };
    }

    if (
      activeTool === 'rect' ||
      activeTool === 'ellipse' ||
      activeTool === 'line' ||
      activeTool === 'ink' ||
      activeTool === 'highlight'
    ) {
      const isHighlight = activeTool === 'highlight';
      return {
        mode: 'shape',
        fontTier: null,
        fontFamily: 'Arimo',
        fontSize: 14,
        bold: false,
        italic: false,
        textColor: DEFAULT_NEW_TEXT_COLOR,
        strokeColor: isHighlight ? highlightDefaults.color : shapeDefaults.strokeColor,
        fillColor: shapeDefaults.fillColor,
        noFill: shapeDefaults.noFill,
        strokeWidth: isHighlight ? highlightDefaults.width : shapeDefaults.strokeWidth,
        canDeleteSelection: false,
      };
    }

    return {
      mode: 'idle',
      fontTier: lastCommittedFontTier,
      fontFamily: 'Arimo',
      fontSize: 14,
      bold: false,
      italic: false,
      textColor: DEFAULT_NEW_TEXT_COLOR,
      strokeColor: shapeDefaults.strokeColor,
      fillColor: shapeDefaults.fillColor,
      noFill: shapeDefaults.noFill,
      strokeWidth: shapeDefaults.strokeWidth,
      pageSummary: pageState?.pageSummary,
      canDeleteSelection: false,
    };
  }, [
    activeTool,
    editingSession,
    highlightDefaults,
    lastCommittedFontTier,
    newTextDefaults,
    pageState,
    selectedImageIndex,
    shapeDefaults,
  ]);

  const handleInspectorChange = (patch: Partial<InspectorState>) => {
    if (editingSession) {
      setEditingSession((prev) => {
        if (!prev) return null;
        const nextFamily = patch.fontFamily ?? prev.style.fontFamily;
        const nextBold = patch.bold ?? prev.style.bold;
        const nextItalic = patch.italic ?? prev.style.italic;
        const nextSize = patch.fontSize ?? prev.style.fontSize;
        const nextColor = patch.textColor ?? prev.style.color;
        const effectiveFamily =
          nextFamily === 'original' ? prev.style.effectiveFamily : nextFamily;

        const nextStyle = {
          fontFamily: nextFamily,
          effectiveFamily,
          fontSize: nextSize,
          bold: nextBold,
          italic: nextItalic,
          color: nextColor,
        };

        if (prev.mode === 'existing' && prev.lineIndex !== undefined) {
          void updateExistingFontPreview(prev.lineIndex, prev.text, nextStyle);
        } else if (prev.mode === 'new') {
          const fam = nextFamily === 'original' ? 'Arimo' : nextFamily;
          const st = getFontVariantStyle(nextBold, nextItalic);
          return {
            ...prev,
            style: nextStyle,
            fontStatus: {
              tier: 'tier2',
              originalFontName: fam,
              matchedFamily: fam,
              matchedStyle: st,
              label: `Matched font: ${fam} ${st}`,
            },
          };
        }
        return { ...prev, style: nextStyle };
      });
    }

    if (activeTool === 'add-text' || editingSession?.mode === 'new') {
      setNewTextDefaults((prev) => ({
        fontFamily:
          patch.fontFamily && patch.fontFamily !== 'original'
            ? patch.fontFamily
            : prev.fontFamily,
        fontSize: patch.fontSize ?? prev.fontSize,
        bold: patch.bold ?? prev.bold,
        italic: patch.italic ?? prev.italic,
        color: patch.textColor ?? prev.color,
      }));
    }

    if (activeTool === 'highlight') {
      setHighlightDefaults((prev) => ({
        color: patch.strokeColor ?? prev.color,
        width: patch.strokeWidth ?? prev.width,
      }));
    } else if (
      activeTool === 'rect' ||
      activeTool === 'ellipse' ||
      activeTool === 'line' ||
      activeTool === 'ink'
    ) {
      setShapeDefaults((prev) => ({
        strokeColor: patch.strokeColor ?? prev.strokeColor,
        fillColor: patch.fillColor ?? prev.fillColor,
        noFill: patch.noFill ?? prev.noFill,
        strokeWidth: patch.strokeWidth ?? prev.strokeWidth,
      }));
    }
  };

  const handleDeleteFromInspector = () => {
    if (editingSession?.mode === 'existing' && editingSession.objectIndices) {
      const indices = editingSession.objectIndices;
      const lineIdx = editingSession.lineIndex ?? 0;
      setEditingSession(null);
      void runMutation((client, idx) =>
        client.applyEdit(
          {
            type: 'EDIT_TEXT_LINE',
            pageIndex: idx,
            lineIndex: lineIdx,
            objectIndices: indices,
            newText: '',
          },
          idx,
          zoom
        )
      );
      return;
    }
    if (selectedImageIndex !== null) {
      handleDeleteSelectedImage();
    }
  };

  // Screen A — Empty / Upload Landing View
  if (!pageState) {
    return (
      <div className="landing-shell">
        <div className="viewport-notice" role="status" data-testid="notice-viewport">
          Desktop or tablet screen (768px+) recommended for accurate PDF editing.
        </div>
        {(isBusy || isExporting) && <div className="busy-progress-bar" />}
        <ErrorBanner message={errorMsg} onDismiss={() => setErrorMsg(null)} />

        <div className="landing-center">
          <div
            className={`upload-dropzone ${isDragOver ? 'drag-over' : ''}`}
            data-testid="upload-dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) {
                void handleOpenPdfFile(file);
              }
            }}
          >
            <div className="upload-icon" aria-hidden="true">
              PDF
            </div>
            <h1 className="upload-title">Edit PDFs locally with lossless font fidelity</h1>
            <p className="upload-subtitle">
              100% browser-based — your files never leave your device. Max 50 MB.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => landingFileInputRef.current?.click()}
            >
              {isDragOver ? 'Drop PDF to open' : 'Choose PDF'}
            </button>
            <input
              ref={landingFileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              data-testid="file-input"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) {
                  void handleOpenPdfFile(file);
                }
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  // Screen B — Active Editor Shell
  const activeShapeStyle =
    activeTool === 'highlight'
      ? {
          strokeColor: highlightDefaults.color,
          fillColor: highlightDefaults.color,
          strokeWidth: highlightDefaults.width,
        }
      : {
          strokeColor: shapeDefaults.strokeColor,
          fillColor: shapeDefaults.noFill ? null : shapeDefaults.fillColor,
          strokeWidth: shapeDefaults.strokeWidth,
        };

  return (
    <div className="editor-shell">
      <div>
        <div className="viewport-notice" role="status" data-testid="notice-viewport">
          Desktop or tablet screen (768px+) recommended for accurate PDF editing.
        </div>
        {(isBusy || isExporting) && <div className="busy-progress-bar" />}
        <ErrorBanner message={errorMsg} onDismiss={() => setErrorMsg(null)} />
        <Toolbar
          fileName={fileName}
          isDirty={historyMeta.isDirty}
          activeTool={activeTool}
          canUndo={historyMeta.canUndo}
          canRedo={historyMeta.canRedo}
          zoom={zoom}
          flattenForms={flattenForms}
          isExporting={isExporting}
          inspectorState={inspectorState}
          onToolChange={handleToolChange}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onZoomChange={handleZoomChange}
          onInspectorChange={handleInspectorChange}
          onDeleteSelected={handleDeleteFromInspector}
          onToggleFlatten={setFlattenForms}
          onExport={handleExportPdf}
          onOpenFile={(file) => void handleOpenPdfFile(file)}
          onPickImageFile={(file) => void handlePickImageFile(file)}
        />
      </div>

      <div className="editor-workspace">
        <PageSidebar
          pages={pageState.pages}
          activePageIndex={pageState.pageIndex}
          thumbnails={thumbnails}
          onSelectPage={handleSelectPage}
          onMovePage={handleMovePage}
          onRotatePage={handleRotatePage}
          onDeletePage={handleDeletePage}
          onInsertBlank={handleInsertBlankPage}
          onInsertPdf={(file) => void handleInsertExternalPdf(file)}
        />

        <PageViewport
          bitmapWidth={pageState.bitmapWidth}
          bitmapHeight={pageState.bitmapHeight}
          rgba={pageState.rgba}
          pageSummary={pageState.pageSummary}
          zoom={zoom}
          isBusy={isBusy}
          activeTool={activeTool}
          textLines={pageState.textLines}
          images={pageState.images}
          formFields={pageState.formFields}
          selectedImageIndex={selectedImageIndex}
          editingSession={editingSession}
          shapeStyle={activeShapeStyle}
          notices={pageState.notices}
          onStartEditExistingLine={handleStartEditExistingLine}
          onStartAddTextAt={handleStartAddTextAt}
          onEditingTextChange={handleEditingTextChange}
          onCommitTextSession={handleCommitTextSession}
          onCancelTextSession={handleCancelTextSession}
          onSelectImage={setSelectedImageIndex}
          onTransformImage={handleTransformImage}
          onDeleteSelectedImage={handleDeleteSelectedImage}
          onCommitShape={handleCommitShape}
          onUpdateFormField={handleUpdateFormField}
        />
      </div>

      <SignatureModal
        isOpen={signatureModalOpen}
        onClose={() => setSignatureModalOpen(false)}
        onApplyPng={handleApplySignaturePng}
        onError={(msg) => setErrorMsg(msg)}
      />
    </div>
  );
};
