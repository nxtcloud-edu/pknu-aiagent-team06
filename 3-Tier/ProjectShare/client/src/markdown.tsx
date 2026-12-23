import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// react-markdown은 원문 HTML을 렌더링하지 않고 javascript: 같은 위험한 주소도 걸러낸다.
// (제목, 목록, 코드 블록, 인용, 표(GFM), 이미지, 구분선 등 지원)
export function renderMarkdown(src: string) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          img: ({ node: _node, ...props }) => <img {...props} loading="lazy" />,
        }}
      >
        {src}
      </ReactMarkdown>
    </div>
  );
}

/** 카드·요약용: 마크다운 기호를 걷어낸 한 줄짜리 글자만 만든다 */
export function plainText(src: string): string {
  return src
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
    .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
