import React from 'react';

interface FormattedTextProps {
  text: string;
  className?: string;
}

export function stripFormatting(text: string): string {
  return (text || '')
    .replace(/^-{3,}$/gm, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderInlineTokens(line: string, keyPrefix: string): React.ReactNode[] {
  // Matches **bold** or *italic* safely without HTML injection
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  const parts = line.split(regex);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-bold text-ink-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

export const FormattedText: React.FC<FormattedTextProps> = ({ text, className = '' }) => {
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = (indexKey: number) => {
    if (paragraphLines.length === 0) return;
    const current = [...paragraphLines];
    paragraphLines = [];
    blocks.push(
      <p key={`p-${indexKey}`} className="reading-copy">
        {current.map((line, lIdx) => (
          <React.Fragment key={lIdx}>
            {lIdx > 0 && <br />}
            {renderInlineTokens(line, `p-${indexKey}-${lIdx}`)}
          </React.Fragment>
        ))}
      </p>
    );
  };

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (/^-{3,}$/.test(trimmed)) {
      flushParagraph(idx);
      blocks.push(<hr key={`hr-${idx}`} className="my-3 border-t border-paper-300" />);
      return;
    }
    if (trimmed === '') {
      flushParagraph(idx);
      return;
    }
    paragraphLines.push(rawLine);
  });

  flushParagraph(lines.length);

  return <div className={`space-y-2.5 ${className}`}>{blocks}</div>;
};
