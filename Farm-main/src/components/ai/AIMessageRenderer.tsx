import { Fragment, type ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  // Parse **bold**, `code`, and *italic* cleanly without raw markdown artifacts
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="alpas-ai-strong">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={i} className="alpas-ai-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={i} className="alpas-ai-em">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.includes('|');
}

function isTableDivider(line: string): boolean {
  const t = line.trim();
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*$/.test(t);
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function AIMessageRenderer({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const t = rawLine.trim();

    if (!t) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^([-*_]){3,}$/.test(t)) {
      blocks.push(<hr key={`hr-${i}`} className="alpas-ai-hr" />);
      i += 1;
      continue;
    }

    // Markdown table block
    if (isTableRow(t) && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = parseTableCells(t);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(parseTableCells(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="alpas-ai-table-wrap">
          <table className="alpas-ai-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>{renderInline(row[cIdx] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = t.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(
        <div
          key={`h-${i}`}
          className={`alpas-ai-heading alpas-ai-heading-l${level}`}
        >
          {renderInline(headingMatch[2])}
        </div>,
      );
      i += 1;
      continue;
    }

    // Blockquote / reminder callout (> ...)
    if (t.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote key={`q-${i}`} className="alpas-ai-callout">
          {quoteLines.map((ql, qIdx) => (
            <div key={qIdx}>{renderInline(ql)}</div>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list block (- , * , • )
    if (/^[-•*]\s+/.test(t)) {
      const items: string[] = [];
      while (i < lines.length && /^[-•*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-•*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="alpas-ai-list">
          {items.map((item, idx) => (
            <li key={idx} className="alpas-ai-list-item">
              <span className="alpas-ai-bullet" aria-hidden="true" />
              <span>{renderInline(item)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list block (1. , 2. )
    if (/^\d+\.\s+/.test(t)) {
      const items: Array<{ num: string; body: string }> = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const lineTrim = lines[i].trim();
        const match = lineTrim.match(/^(\d+)\.\s+(.*)$/);
        items.push({ num: match?.[1] || String(items.length + 1), body: match?.[2] || lineTrim });
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="alpas-ai-list alpas-ai-list-ordered">
          {items.map((item, idx) => (
            <li key={idx} className="alpas-ai-list-item">
              <span className="alpas-ai-step-num" aria-hidden="true">{item.num}</span>
              <span>{renderInline(item.body)}</span>
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Regular paragraph
    blocks.push(
      <p key={`p-${i}`} className="alpas-ai-paragraph">
        {renderInline(t)}
      </p>,
    );
    i += 1;
  }

  return <div className="alpas-ai-markdown">{blocks}</div>;
}
