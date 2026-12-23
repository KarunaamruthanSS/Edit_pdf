import React, { useEffect, useMemo, useState } from 'react';
import { pdfToViewportRect } from '../shared/coords';
import type { FormFieldItem, PageSummary } from '../shared/types';

export interface FormOverlayProps {
  fields: FormFieldItem[];
  zoom: number;
  pageSummary: PageSummary;
  disabled: boolean;
  onChangeField: (name: string, value: string | boolean) => void;
}

export const FormOverlay: React.FC<FormOverlayProps> = ({
  fields,
  zoom,
  pageSummary,
  disabled,
  onChangeField,
}) => {
  const [draftTextValues, setDraftTextValues] = useState<Record<string, string>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const f of fields) {
      if (f.type === 'text') {
        next[f.name] = String(f.value ?? '');
      }
    }
    setDraftTextValues(next);
  }, [fields]);

  const positioned = useMemo(() => {
    const mapped = fields.map((field) => {
      const vp = pdfToViewportRect(
        field.bounds,
        pageSummary.widthPt,
        pageSummary.heightPt,
        pageSummary.rotation,
        zoom
      );
      return { field, vp };
    });
    // Sort in reading order: (Math.round(top / 8), left)
    mapped.sort((a, b) => {
      const rowA = Math.round(a.vp.y / 8);
      const rowB = Math.round(b.vp.y / 8);
      if (rowA !== rowB) return rowA - rowB;
      return a.vp.x - b.vp.x;
    });
    return mapped;
  }, [fields, pageSummary.widthPt, pageSummary.heightPt, pageSummary.rotation, zoom]);

  const radioGroupsRendered = new Set<string>();

  return (
    <div
      className={disabled ? 'form-overlay-layer drawing-disabled' : 'form-overlay-layer'}
      data-testid="form-overlay"
      style={{ pointerEvents: 'none' }}
    >
      {positioned.map(({ field, vp }) => {
        const widgetPointerEvents = disabled ? 'none' : 'auto';
        const baseStyle: React.CSSProperties = {
          left: `${vp.x}px`,
          top: `${vp.y}px`,
          width: `${Math.max(14, vp.width)}px`,
          height: `${Math.max(14, vp.height)}px`,
          pointerEvents: widgetPointerEvents,
        };

        if (field.type === 'text') {
          const val = draftTextValues[field.name] ?? String(field.value ?? '');
          const commitIfChanged = (candidate: string) => {
            if (candidate !== String(field.value ?? '')) {
              onChangeField(field.name, candidate);
            }
          };

          if (field.multiline) {
            return (
              <textarea
                key={field.widgetId}
                className="form-widget-el"
                data-testid={`form-field-${field.name}`}
                aria-label={field.name}
                readOnly={field.readOnly}
                value={val}
                style={baseStyle}
                onChange={(e) =>
                  setDraftTextValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                }
                onBlur={(e) => commitIfChanged(e.target.value)}
              />
            );
          }

          return (
            <input
              key={field.widgetId}
              type="text"
              className="form-widget-el"
              data-testid={`form-field-${field.name}`}
              aria-label={field.name}
              readOnly={field.readOnly}
              value={val}
              style={baseStyle}
              onChange={(e) =>
                setDraftTextValues((prev) => ({ ...prev, [field.name]: e.target.value }))
              }
              onBlur={(e) => commitIfChanged(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitIfChanged((e.target as HTMLInputElement).value);
                }
              }}
            />
          );
        }

        if (field.type === 'checkbox') {
          return (
            <input
              key={field.widgetId}
              type="checkbox"
              className="form-widget-el"
              data-testid={`form-field-${field.name}`}
              aria-label={field.name}
              disabled={field.readOnly}
              checked={Boolean(field.value)}
              style={{ ...baseStyle, margin: 0 }}
              onChange={(e) => onChangeField(field.name, e.target.checked)}
            />
          );
        }

        if (field.type === 'dropdown') {
          const opts = field.options ?? [];
          return (
            <select
              key={field.widgetId}
              className="form-widget-el"
              data-testid={`form-field-${field.name}`}
              aria-label={field.name}
              disabled={field.readOnly}
              value={String(field.value ?? '')}
              style={baseStyle}
              onChange={(e) => onChangeField(field.name, e.target.value)}
            >
              <option value="">—</option>
              {opts.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          );
        }

        if (field.type === 'radio') {
          if (radioGroupsRendered.has(field.name)) {
            return null;
          }
          radioGroupsRendered.add(field.name);
          const groupWidgets = positioned.filter(
            (item) => item.field.type === 'radio' && item.field.name === field.name
          );
          return (
            <div
              key={`radio-group-${field.name}`}
              role="radiogroup"
              aria-label={field.name}
              data-testid={`form-field-${field.name}`}
              style={{ pointerEvents: 'none' }}
            >
              {groupWidgets.map(({ field: rf, vp: rvp }) => {
                const optVal = rf.radioOptionValue ?? '';
                return (
                  <input
                    key={rf.widgetId}
                    type="radio"
                    name={rf.name}
                    value={optVal}
                    className="form-widget-el"
                    data-testid={`form-field-${rf.name}-${optVal}`}
                    aria-label={`${rf.name} ${optVal}`}
                    disabled={rf.readOnly}
                    checked={String(rf.value) === optVal}
                    style={{
                      left: `${rvp.x}px`,
                      top: `${rvp.y}px`,
                      width: `${Math.max(14, rvp.width)}px`,
                      height: `${Math.max(14, rvp.height)}px`,
                      margin: 0,
                      pointerEvents: widgetPointerEvents,
                    }}
                    onChange={() => onChangeField(rf.name, optVal)}
                  />
                );
              })}
            </div>
          );
        }

        return null;
      })}
    </div>
  );
};
