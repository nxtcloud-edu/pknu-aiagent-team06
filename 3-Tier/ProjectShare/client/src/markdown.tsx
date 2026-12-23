import { ReactNode } from "react";

// 아주 작은 마크다운 렌더러: **굵게**, *기울임*, `코드`, [글](http주소), - / 1. 목록
// HTML을 직접 넣지 않고 React 노드로만 만들어 XSS를 피한다.

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;

function inline(text: string, prefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${prefix}-${i++}`;
    if (m[1]) out.push(<code key={key}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key}>{inline(m[2].slice(2, -2), key)}</strong>);
    else if (m[3]) out.push(<em key={key}>{inline(m[3].slice(1, -1), key)}</em>);
    else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf("]("));
      out.push(
        <a key={key} href={m[5]} target="_blank" rel="noreferrer noopener">
          {label}
        </a>,
      );
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderMarkdown(src: string): ReactNode {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let b = 0;
  while (i < lines.length) {
    const line = lines[i];
    const ul = /^\s*[-*]\s+(.*)$/;
    const ol = /^\s*\d+\.\s+(.*)$/;
    if (ul.test(line) || ol.test(line)) {
      const ordered = ol.test(line) && !ul.test(line);
      const re = ordered ? ol : ul;
      const items: ReactNode[] = [];
      while (i < lines.length && re.test(lines[i])) {
        items.push(<li key={items.length}>{inline(lines[i].match(re)![1], `l${b}-${items.length}`)}</li>);
        i++;
      }
      blocks.push(ordered ? <ol key={b++}>{items}</ol> : <ul key={b++}>{items}</ul>);
    } else if (!line.trim()) {
      i++;
    } else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !ul.test(lines[i]) && !ol.test(lines[i])) {
        para.push(lines[i++]);
      }
      blocks.push(
        <p key={b++}>
          {para.map((t, k) => (
            <span key={k}>
              {k > 0 && <br />}
              {inline(t, `p${b}-${k}`)}
            </span>
          ))}
        </p>,
      );
    }
  }
  return <div className="markdown">{blocks}</div>;
}
