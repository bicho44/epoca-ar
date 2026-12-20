import React, { useRef, useState } from 'react';
import { Bold, Eye, EyeOff, Italic, Minus } from 'lucide-react';
import { FormattedText } from './FormattedText';

interface RichTextEditorProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  maxLength?: number;
  placeholder?: string;
}

export const RichTextEditor: React.FC<RichTextEditorProps> = ({
  label,
  value,
  onChange,
  rows = 4,
  maxLength = 2000,
  placeholder,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [preview, setPreview] = useState(false);

  const applyWrap = (marker: string, fallbackWord: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${value ? ' ' : ''}${marker}${fallbackWord}${marker}`.slice(0, maxLength));
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || fallbackWord;
    const next = `${value.slice(0, start)}${marker}${selected}${marker}${value.slice(end)}`.slice(
      0,
      maxLength
    );
    onChange(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursorStart = start + marker.length;
      el.setSelectionRange(cursorStart, cursorStart + selected.length);
    });
  };

  const insertDivider = () => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? value.length;
    const before = value.slice(0, pos);
    const after = value.slice(pos);
    const prefix = before.length > 0 && !before.endsWith('\n') ? '\n\n' : before.length > 0 ? '\n' : '';
    const suffix = after.length > 0 && !after.startsWith('\n') ? '\n\n' : '\n';
    const next = `${before}${prefix}---${suffix}${after}`.slice(0, maxLength);
    onChange(next);
    window.requestAnimationFrame(() => {
      if (el) {
        const nextPos = (before + prefix + '---' + suffix).length;
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  return (
    <div className="min-w-0 max-w-full space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs font-semibold text-ink-700">{label}</span>
        <span className="font-mono text-[10px] text-ink-400">
          {value.length}/{maxLength}
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-paper-300 bg-paper-100 focus-within:border-copper-500">
        {/* Simple Formatting Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-1 border-b border-paper-300 bg-paper-50 px-2 py-1.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={preview}
              onClick={() => applyWrap('**', 'texto destacado')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-paper-300 bg-white px-2 text-xs font-bold text-ink-900 hover:bg-paper-100 disabled:opacity-40"
              title="Negrita (**texto**)"
            >
              <Bold className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Negrita</span>
            </button>
            <button
              type="button"
              disabled={preview}
              onClick={() => applyWrap('*', 'texto en cursiva')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-paper-300 bg-white px-2 text-xs font-semibold italic text-ink-900 hover:bg-paper-100 disabled:opacity-40"
              title="Cursiva (*texto*)"
            >
              <Italic className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cursiva</span>
            </button>
            <button
              type="button"
              disabled={preview}
              onClick={insertDivider}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-paper-300 bg-white px-2 text-xs font-medium text-ink-900 hover:bg-paper-100 disabled:opacity-40"
              title="Insertar línea separadora (---)"
            >
              <Minus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Separador</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPreview((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition ${
              preview
                ? 'bg-ink-900 text-paper-50'
                : 'border border-paper-300 bg-white text-ink-700 hover:bg-paper-100'
            }`}
          >
            {preview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span>{preview ? 'Editar' : 'Vista previa'}</span>
          </button>
        </div>

        {preview ? (
          <div className="min-h-[96px] bg-white p-3 text-sm text-ink-700">
            {value.trim() ? (
              <FormattedText text={value} />
            ) : (
              <p className="text-xs italic text-ink-400">Sin texto todavía.</p>
            )}
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            rows={rows}
            maxLength={maxLength}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="block w-full min-w-0 resize-y bg-paper-100 px-3 py-2 text-sm font-normal text-ink-900 focus:outline-none"
          />
        )}
      </div>
    </div>
  );
};
