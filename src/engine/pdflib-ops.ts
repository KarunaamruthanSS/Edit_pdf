import {
  BlendMode,
  EncryptedPDFError,
  LineCapStyle,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFRadioGroup,
  PDFTextField,
  rgb,
} from '@cantoo/pdf-lib';
import { pointsToPdfSvgPath } from '../shared/coords';
import type { FormFieldItem, PdfRect, RgbaColor, ShapePayload } from '../shared/types';
import { MAX_PDF_BYTES, PdfEngineError, validatePdfHeaderAndSize } from './errors';
import { validateImage } from './image-guard';

export async function loadValidatedPdfDoc(pdfBytes: Uint8Array): Promise<PDFDocument> {
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);
  try {
    return await PDFDocument.load(pdfBytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof EncryptedPDFError || /encrypt/i.test(String(err))) {
      throw new PdfEngineError('ENCRYPTED_PDF');
    }
    throw new PdfEngineError('INVALID_PDF');
  }
}

function toRgbColor(c: RgbaColor) {
  return rgb(
    Math.max(0, Math.min(1, c.r / 255)),
    Math.max(0, Math.min(1, c.g / 255)),
    Math.max(0, Math.min(1, c.b / 255))
  );
}

export interface AddImageObjectInput {
  pageIndex: number;
  imageBytes: Uint8Array;
  mimeType?: 'image/png' | 'image/jpeg';
  targetRect?: PdfRect;
}

export async function addImageObject(
  pdfBytes: Uint8Array,
  input: AddImageObjectInput
): Promise<{ pdfBytes: Uint8Array; placedRect: PdfRect }> {
  if (!input.imageBytes || input.imageBytes.byteLength === 0) {
    throw new PdfEngineError('UNSUPPORTED_IMAGE');
  }
  const format = validateImage(input.imageBytes);
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const pages = doc.getPages();
  if (input.pageIndex < 0 || input.pageIndex >= pages.length) {
    throw new PdfEngineError('ENGINE_ERROR', 'Page index out of bounds');
  }
  const page = pages[input.pageIndex];

  let embeddedImage;
  try {
    embeddedImage =
      format === 'png'
        ? await doc.embedPng(input.imageBytes)
        : await doc.embedJpg(input.imageBytes);
  } catch {
    throw new PdfEngineError('UNSUPPORTED_IMAGE');
  }

  let placedRect: PdfRect;
  if (input.targetRect) {
    placedRect = input.targetRect;
  } else {
    const { width: pageW, height: pageH } = page.getSize();
    const maxW = pageW * 0.5;
    const maxH = pageH * 0.5;
    const ratio = Math.min(
      1,
      maxW / Math.max(1, embeddedImage.width),
      maxH / Math.max(1, embeddedImage.height)
    );
    const drawW = Math.max(16, embeddedImage.width * ratio);
    const drawH = Math.max(16, embeddedImage.height * ratio);
    const left = (pageW - drawW) / 2;
    const bottom = (pageH - drawH) / 2;
    placedRect = {
      left,
      bottom,
      right: left + drawW,
      top: bottom + drawH,
    };
  }

  page.drawImage(embeddedImage, {
    x: placedRect.left,
    y: placedRect.bottom,
    width: Math.max(1, placedRect.right - placedRect.left),
    height: Math.max(1, placedRect.top - placedRect.bottom),
  });

  const saved = await doc.save();
  return { pdfBytes: saved, placedRect };
}

export async function addShapeOrHighlight(
  pdfBytes: Uint8Array,
  shape: ShapePayload
): Promise<Uint8Array> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const pages = doc.getPages();
  if (shape.pageIndex < 0 || shape.pageIndex >= pages.length) {
    throw new PdfEngineError('ENGINE_ERROR', 'Page index out of bounds');
  }
  const page = pages[shape.pageIndex];
  const strokeWidth = Math.max(1, Math.min(12, shape.strokeWidth || 2));

  switch (shape.kind) {
    case 'highlight': {
      const fill = shape.fillColor ?? shape.strokeColor;
      const opacity = shape.opacity ?? 0.35;
      if (shape.rect) {
        const w = Math.max(1, shape.rect.right - shape.rect.left);
        const h = Math.max(1, shape.rect.top - shape.rect.bottom);
        page.drawRectangle({
          x: shape.rect.left,
          y: shape.rect.bottom,
          width: w,
          height: h,
          color: toRgbColor(fill),
          opacity,
          borderWidth: 0,
          blendMode: BlendMode.Multiply,
        });
      } else if (shape.start && shape.end) {
        page.drawLine({
          start: shape.start,
          end: shape.end,
          thickness: strokeWidth,
          color: toRgbColor(fill),
          opacity,
          lineCap: LineCapStyle.Round,
          blendMode: BlendMode.Multiply,
        });
      }
      break;
    }

    case 'rect': {
      if (!shape.rect) break;
      const w = Math.max(0.5, shape.rect.right - shape.rect.left);
      const h = Math.max(0.5, shape.rect.top - shape.rect.bottom);
      page.drawRectangle({
        x: shape.rect.left,
        y: shape.rect.bottom,
        width: w,
        height: h,
        borderColor: toRgbColor(shape.strokeColor),
        borderWidth: strokeWidth,
        borderOpacity: Math.max(0, Math.min(1, shape.strokeColor.a / 255)),
        ...(shape.fillColor
          ? {
              color: toRgbColor(shape.fillColor),
              opacity: Math.max(0, Math.min(1, shape.fillColor.a / 255)),
            }
          : {}),
      });
      break;
    }

    case 'ellipse': {
      if (!shape.rect) break;
      const xScale = Math.max(0.5, (shape.rect.right - shape.rect.left) / 2);
      const yScale = Math.max(0.5, (shape.rect.top - shape.rect.bottom) / 2);
      const cx = (shape.rect.left + shape.rect.right) / 2;
      const cy = (shape.rect.bottom + shape.rect.top) / 2;
      page.drawEllipse({
        x: cx,
        y: cy,
        xScale,
        yScale,
        borderColor: toRgbColor(shape.strokeColor),
        borderWidth: strokeWidth,
        borderOpacity: Math.max(0, Math.min(1, shape.strokeColor.a / 255)),
        ...(shape.fillColor
          ? {
              color: toRgbColor(shape.fillColor),
              opacity: Math.max(0, Math.min(1, shape.fillColor.a / 255)),
            }
          : {}),
      });
      break;
    }

    case 'line': {
      if (!shape.start || !shape.end) break;
      page.drawLine({
        start: shape.start,
        end: shape.end,
        thickness: strokeWidth,
        color: toRgbColor(shape.strokeColor),
        opacity: Math.max(0, Math.min(1, shape.strokeColor.a / 255)),
        lineCap: LineCapStyle.Round,
      });
      break;
    }

    case 'ink': {
      const pts = shape.points ?? [];
      if (pts.length === 0) break;
      if (pts.length === 1) {
        page.drawLine({
          start: pts[0],
          end: { x: pts[0].x + 0.5, y: pts[0].y + 0.5 },
          thickness: strokeWidth,
          color: toRgbColor(shape.strokeColor),
          opacity: Math.max(0, Math.min(1, shape.strokeColor.a / 255)),
          lineCap: LineCapStyle.Round,
        });
      } else {
        const pageHeight = page.getHeight();
        const svgPath = pointsToPdfSvgPath(pts, pageHeight);
        page.drawSvgPath(svgPath, {
          x: 0,
          y: pageHeight,
          borderColor: toRgbColor(shape.strokeColor),
          borderWidth: strokeWidth,
          borderOpacity: Math.max(0, Math.min(1, shape.strokeColor.a / 255)),
          borderLineCap: LineCapStyle.Round,
        });
      }
      break;
    }
  }

  return await doc.save();
}

export async function inspectFormFields(pdfBytes: Uint8Array): Promise<FormFieldItem[]> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const pages = doc.getPages();
  const pageRefMap = new Map<string, number>();
  pages.forEach((p, idx) => {
    pageRefMap.set(p.ref.toString(), idx);
  });

  let form;
  try {
    form = doc.getForm();
  } catch {
    return [];
  }

  let fields;
  try {
    fields = form.getFields();
  } catch {
    return [];
  }

  const items: FormFieldItem[] = [];

  for (const field of fields) {
    const name = field.getName();
    const readOnly = field.isReadOnly();
    const widgets = field.acroField.getWidgets();

    const findWidgetPageIndex = (widgetIndex: number): number => {
      const widget = widgets[widgetIndex];
      const pRef = widget.P();
      if (pRef && pageRefMap.has(pRef.toString())) {
        return pageRefMap.get(pRef.toString())!;
      }
      // Fallback: match widget dict/ref inside page.node.Annots()
      for (let pIdx = 0; pIdx < pages.length; pIdx++) {
        const annots = pages[pIdx].node.Annots();
        if (!annots) continue;
        const arr = annots.asArray();
        for (const entry of arr) {
          const lookedUp = doc.context.lookup(entry);
          if (lookedUp === widget.dict) {
            return pIdx;
          }
        }
      }
      return -1;
    };

    if (field instanceof PDFTextField) {
      const value = field.getText() ?? '';
      const multiline = field.isMultiline();
      widgets.forEach((w, wIdx) => {
        const pageIndex = findWidgetPageIndex(wIdx);
        if (pageIndex < 0) return;
        const rect = w.getRectangle();
        items.push({
          name,
          widgetId: `${name}__${wIdx}`,
          type: 'text',
          pageIndex,
          bounds: {
            left: rect.x,
            bottom: rect.y,
            right: rect.x + rect.width,
            top: rect.y + rect.height,
          },
          value,
          readOnly,
          multiline,
        });
      });
    } else if (field instanceof PDFCheckBox) {
      const value = field.isChecked();
      widgets.forEach((w, wIdx) => {
        const pageIndex = findWidgetPageIndex(wIdx);
        if (pageIndex < 0) return;
        const rect = w.getRectangle();
        items.push({
          name,
          widgetId: `${name}__${wIdx}`,
          type: 'checkbox',
          pageIndex,
          bounds: {
            left: rect.x,
            bottom: rect.y,
            right: rect.x + rect.width,
            top: rect.y + rect.height,
          },
          value,
          readOnly,
        });
      });
    } else if (field instanceof PDFDropdown) {
      const options = field.getOptions();
      const selected = field.getSelected();
      const value = selected.length > 0 ? selected[0] : '';
      widgets.forEach((w, wIdx) => {
        const pageIndex = findWidgetPageIndex(wIdx);
        if (pageIndex < 0) return;
        const rect = w.getRectangle();
        items.push({
          name,
          widgetId: `${name}__${wIdx}`,
          type: 'dropdown',
          pageIndex,
          bounds: {
            left: rect.x,
            bottom: rect.y,
            right: rect.x + rect.width,
            top: rect.y + rect.height,
          },
          value,
          options,
          readOnly,
        });
      });
    } else if (field instanceof PDFRadioGroup) {
      const options = field.getOptions();
      const value = field.getSelected() ?? '';
      widgets.forEach((w, wIdx) => {
        const pageIndex = findWidgetPageIndex(wIdx);
        if (pageIndex < 0) return;
        const rect = w.getRectangle();
        const optionVal = options[wIdx] ?? w.getOnValue()?.decodeText() ?? String(wIdx);
        items.push({
          name,
          widgetId: `${name}__${wIdx}`,
          type: 'radio',
          pageIndex,
          bounds: {
            left: rect.x,
            bottom: rect.y,
            right: rect.x + rect.width,
            top: rect.y + rect.height,
          },
          value,
          options,
          radioOptionValue: optionVal,
          readOnly,
        });
      });
    }
  }

  return items;
}

export async function updateFormField(
  pdfBytes: Uint8Array,
  update: { name: string; value: string | boolean }
): Promise<Uint8Array> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const form = doc.getForm();
  const field = form.getFieldMaybe(update.name);
  if (!field) {
    throw new PdfEngineError('ENGINE_ERROR', `Form field "${update.name}" not found`);
  }

  if (field instanceof PDFTextField) {
    field.setText(String(update.value ?? ''));
  } else if (field instanceof PDFCheckBox) {
    if (Boolean(update.value)) {
      field.check();
    } else {
      field.uncheck();
    }
  } else if (field instanceof PDFDropdown) {
    const strVal = String(update.value ?? '');
    if (strVal) {
      field.select(strVal);
    } else {
      field.clear();
    }
  } else if (field instanceof PDFRadioGroup) {
    const strVal = String(update.value ?? '');
    if (strVal) {
      field.select(strVal);
    } else {
      field.clear();
    }
  }

  try {
    form.updateFieldAppearances();
  } catch {
    // Keep field raw value even if custom font appearance update warns
  }

  return await doc.save();
}

export async function exportPdfBytes(
  workingPdfBytes: Uint8Array,
  options: { flattenForms: boolean }
): Promise<Uint8Array> {
  validatePdfHeaderAndSize(workingPdfBytes, MAX_PDF_BYTES);
  if (!options.flattenForms) {
    return workingPdfBytes.slice();
  }

  // Fork an isolated copy so workingPdfBytes remains untouched and editable in session
  const forkedDoc = await loadValidatedPdfDoc(workingPdfBytes.slice());
  try {
    const form = forkedDoc.getForm();
    if (form.getFields().length > 0) {
      try {
        form.updateFieldAppearances();
      } catch {
        // Proceed with flatten
      }
      form.flatten();
    }
  } catch {
    // Document has no AcroForm
  }
  return await forkedDoc.save();
}
