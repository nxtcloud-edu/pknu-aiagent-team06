import { useEffect, useLayoutEffect, useRef, useState, DragEvent, KeyboardEvent } from "react";
import {
  SERVER_URL, CATEGORIES, FileKind, KIND_ICON, KIND_LABEL, ACCEPT_BY_KIND,
  MAX_FILE_SIZE, MAX_FILES, kindOfFile, formatSize, DEFAULT_TAB_MODES, TabKey, TabMode, TabModes,
} from "../shared";
import { Uploader, UploadSnapshot } from "../uploader";

interface Item {
  id: number;
  name: string;
  size: number;
  kind: FileKind;
  snap: UploadSnapshot;
  /** 상세 화면 표시 순서(선택 입력). 비어 있으면 업로드한 순서를 따른다 */
  order: string;
  /** 직접 선택 모드인 탭에 이 파일을 보여줄지 */
  pick: Record<TabKey, boolean>;
  /** AI 요약 문서인 경우, 자동 모드에서도 이 탭에만 표시한다 */
  aiTab?: TabKey;
}

const TAB_CONFIG: { key: TabKey; label: string; autoHint: string; manualHint: string }[] = [
  {
    key: "design",
    label: "설계 및 구조",
    autoHint: "업로드한 PDF·문서가 자동으로 표시됩니다.",
    manualHint: "이 탭에 보여줄 파일을 고르세요.",
  },
  {
    key: "run",
    label: "실행 방법",
    autoHint: "실행 데모·저장소 링크와 업로드한 HTML 파일이 자동으로 표시됩니다.",
    manualHint: "이 탭에 보여줄 파일을 고르세요. 실행 데모·저장소 링크는 항상 함께 표시됩니다.",
  },
];
const MODE_OPTIONS: [TabMode, string][] = [
  ["auto", "자동"],
  ["off", "사용 안 함"],
  ["manual", "직접 선택"],
];

// 상세 화면 갤러리에 나오는 파일 종류 (PDF/문서는 "설계 및 구조" 탭에 별도 표시)
const GALLERY_KINDS: FileKind[] = ["video", "image", "html"];

/** 순서를 입력한 파일이 먼저(작은 숫자 순), 나머지는 업로드한 순서대로. 같은 숫자는 업로드 순 */
const sortByDisplayOrder = (list: Item[]): Item[] => {
  const rank = (it: Item) =>
    it.order && GALLERY_KINDS.includes(it.kind) ? Number(it.order) : Infinity;
  return list
    .map((it, idx) => ({ it, idx }))
    .sort((a, b) => {
      const ra = rank(a.it);
      const rb = rank(b.it);
      return ra === rb ? a.idx - b.idx : ra < rb ? -1 : 1;
    })
    .map((x) => x.it);
};

interface Props {
  onCancel: () => void;
  onCreated: (id: number) => void;
}

let nextItemId = 1;

export default function ProjectNew({ onCancel, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState(() => localStorage.getItem("author-name") || "");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [demoUrl, setDemoUrl] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  // 대표 이미지로 직접 고른 파일 (null이면 표시 순서상 첫 이미지가 자동으로 쓰인다)
  const [coverId, setCoverId] = useState<number | null>(null);
  const [tabModes, setTabModes] = useState<TabModes>(DEFAULT_TAB_MODES);
  // AI 요약 문서
  const [useRepo, setUseRepo] = useState(true);
  const [useHtml, setUseHtml] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiItemIds, setAiItemIds] = useState<number[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [dragging, setDragging] = useState(false);

  const uploaders = useRef(new Map<number, Uploader>());
  const submitted = useRef(false);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const pendingSel = useRef<[number, number] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // 등록하지 않고 페이지를 벗어나면 올려 둔 파일을 S3에서 정리한다
  useEffect(
    () => () => {
      if (!submitted.current) uploaders.current.forEach((u) => void u.cancel());
    },
    [],
  );

  // ── 파일 ──

  const addFiles = (
    list: FileList | File[],
    opts: { replacing?: number; meta?: Partial<Item>[] } = {},
  ): number[] => {
    setFileError(null);
    const files = Array.from(list);
    let count = items.length - (opts.replacing ?? 0);
    const added: Item[] = [];
    for (const [idx, f] of files.entries()) {
      const kind = kindOfFile(f.name);
      if (!kind) {
        setFileError(`지원하지 않는 형식입니다: ${f.name}`);
        continue;
      }
      if (f.size === 0 || f.size > MAX_FILE_SIZE) {
        setFileError(`파일 크기는 ${MAX_FILE_SIZE / 1024 / 1024}MB 이하여야 합니다: ${f.name}`);
        continue;
      }
      if (count >= MAX_FILES) {
        setFileError(`파일은 최대 ${MAX_FILES}개까지 첨부할 수 있습니다`);
        break;
      }
      count++;
      const id = nextItemId++;
      const item: Item = { id, name: f.name, size: f.size, kind, order: "", pick: { design: false, run: false }, snap: { status: "uploading", loaded: 0 }, ...opts.meta?.[idx] };
      added.push(item);
      uploaders.current.set(
        id,
        new Uploader(f, (snap) =>
          setItems((prev) => prev.map((it) => (it.id === id ? { ...it, snap } : it))),
        ),
      );
    }
    if (added.length) setItems((prev) => [...prev, ...added]);
    return added.map((a) => a.id);
  };

  const openPicker = (acceptValue: string) => {
    const el = fileInput.current;
    if (!el) return;
    el.accept = acceptValue; // 사용자 클릭과 같은 순간에 바로 연다
    el.click();
  };

  const removeItem = (id: number) => {
    void uploaders.current.get(id)?.cancel();
    uploaders.current.delete(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
    setCoverId((c) => (c === id ? null : c));
  };

  // ── AI 요약 문서: GitHub 저장소 / 업로드한 HTML을 바탕으로 .md를 만들어 첨부 목록에 바로 추가 ──
  const repoOk = /^https?:\/\/(www\.)?github\.com\/[^/\s]+\/[^/\s]+/i.test(repoUrl.trim());
  const htmlDone = items.filter((i) => i.kind === "html" && i.snap.status === "done");
  const aiRepo = useRepo && repoOk;
  const aiHtml = useHtml && htmlDone.length > 0;

  const generateSummary = async () => {
    setAiMsg(null);
    setAiBusy(true);
    try {
      const res = await fetch(`${SERVER_URL}/api/ai/summary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, description, category, tags,
          repoUrl: aiRepo ? repoUrl.trim() : "",
          htmlFiles: aiHtml
            ? htmlDone.slice(0, 3).map((i) => ({ key: i.snap.result!.key, token: i.snap.result!.token, name: i.name }))
            : [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiMsg({ ok: false, text: data.error || "요약 문서를 만들지 못했습니다." });
        return;
      }
      const base = (title.trim() || "프로젝트").replace(/[\\/:*?"<>|]/g, "").slice(0, 40) || "프로젝트";
      const designFile = new File([data.design], `${base}-설계및구조.md`, { type: "text/markdown" });
      const runFile = new File([data.run], `${base}-실행방법.md`, { type: "text/markdown" });
      // 다시 만들면 이전에 만든 요약 문서 2개를 교체한다.
      // 각 문서는 자기 탭에만 표시되고(aiTab), 직접 선택 모드의 체크 목록에서도 기본으로 선택해 둔다
      aiItemIds.forEach(removeItem);
      const ids = addFiles([designFile, runFile], {
        replacing: aiItemIds.length,
        meta: [
          { aiTab: "design", pick: { design: true, run: false } },
          { aiTab: "run", pick: { design: false, run: true } },
        ],
      });
      setAiItemIds(ids);
      setAiMsg({ ok: true, text: "요약 문서 2개(설계 및 구조, 실행 방법)를 파일 목록에 추가했습니다. 업로드가 끝나면 등록할 수 있고, 상세 화면의 각 탭에 자동으로 표시됩니다." });
    } catch (err) {
      console.error("AI 요약 중 오류:", err);
      setAiMsg({ ok: false, text: "서버와 연결할 수 없습니다." });
    } finally {
      setAiBusy(false);
    }
  };

  const togglePick = (id: number, key: TabKey) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, pick: { ...it.pick, [key]: !it.pick[key] } } : it)));

  const setOrder = (id: number, value: string) => {
    const digits = value.replace(/\D/g, "").slice(0, 2); // 1~99
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, order: digits === "0" ? "" : digits } : it)));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  };

  // ── 설명 편집 툴바 ──

  const edit = (fn: (sel: string) => { text: string; select?: [number, number] }) => {
    const el = descRef.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const { text, select } = fn(value.slice(a, b));
    const next = value.slice(0, a) + text + value.slice(b);
    pendingSel.current = [a + (select?.[0] ?? text.length), a + (select?.[1] ?? text.length)];
    setDescription(next);
  };

  // 값이 바뀐 직후(렌더 반영 후, 다음 입력 전에) 커서/선택 영역을 복원한다
  useLayoutEffect(() => {
    const el = descRef.current;
    if (el && pendingSel.current) {
      el.focus();
      el.setSelectionRange(...pendingSel.current);
      pendingSel.current = null;
    }
  }, [description]);

  const wrap = (mark: string, placeholder: string) =>
    edit((sel) => {
      const body = sel || placeholder;
      return { text: `${mark}${body}${mark}`, select: [mark.length, mark.length + body.length] };
    });

  const link = () =>
    edit((sel) => {
      const label = sel || "링크 텍스트";
      return { text: `[${label}](https://)`, select: [label.length + 3, label.length + 11] };
    });

  const list = (ordered: boolean) =>
    edit((sel) => {
      const lines = (sel || "항목").split("\n");
      const text = lines.map((l, i) => `${ordered ? `${i + 1}.` : "-"} ${l}`).join("\n");
      return { text, select: [0, text.length] };
    });

  // ── 태그 ──

  const addTag = () => {
    const t = tagInput.trim().replace(/,/g, "");
    if (!t) return;
    if (t.length > 20) return setFormError("태그는 20자 이하여야 합니다");
    if (tags.length >= 5) return setFormError("기술 스택은 최대 5개까지 추가할 수 있습니다");
    setFormError(null);
    if (!tags.includes(t)) setTags([...tags, t]);
    setTagInput("");
  };

  const onTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return; // 한글 조합 중 Enter는 무시
    e.preventDefault();
    addTag();
  };

  // ── 제출 ──

  const uploading = items.some((i) => i.snap.status === "uploading" || i.snap.status === "paused");
  const failed = items.some((i) => i.snap.status === "error");
  const canSubmit =
    !!title.trim() && !!description.trim() && !!author.trim() && !!category &&
    tags.length > 0 && !uploading && !failed && !submitting;

  const submit = async () => {
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`${SERVER_URL}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, description, author, category, tags, repoUrl, demoUrl,
          // 표시 순서대로 보내면 서버가 그 순서로 저장한다
          files: sortByDisplayOrder(items).map((i) => ({
            name: i.name,
            key: i.snap.result!.key,
            token: i.snap.result!.token,
            ...(i.id === coverId ? { cover: true } : {}),
            // 직접 선택 모드인 탭에서 고른 위치만 보낸다
            // 직접 선택: 체크한 탭 / 그 외: AI 요약 문서만 자기 탭으로 고정(탭이 꺼져 있으면 어디에도 안 보임)
            showIn: (["design", "run"] as TabKey[]).filter((k) =>
              tabModes[k] === "manual" ? i.pick[k] : i.aiTab === k,
            ),
          })),
          tabs: tabModes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || "등록에 실패했습니다.");
        return;
      }
      submitted.current = true;
      localStorage.setItem("author-name", author.trim());
      onCreated(data.id);
    } catch (err) {
      console.error("등록 중 오류:", err);
      setFormError("등록 중 오류가 발생했습니다.");
    } finally {
      setSubmitting(false);
    }
  };

  const totalSize = items.reduce((n, i) => n + i.size, 0);
  const ordered = sortByDisplayOrder(items);
  const galleryItems = ordered.filter((i) => GALLERY_KINDS.includes(i.kind));
  const effectiveCoverId = coverId ?? ordered.find((i) => i.kind === "image")?.id ?? null;

  const statusText = (i: Item) => {
    const pct = Math.min(100, Math.round((i.snap.loaded / i.size) * 100));
    switch (i.snap.status) {
      case "done": return `${formatSize(i.size)} · 업로드 완료`;
      case "paused": return `${formatSize(i.size)} · 일시정지 (${pct}%)`;
      case "error": return `${formatSize(i.size)} · 실패: ${i.snap.error}`;
      default: return `${formatSize(i.size)} · 업로드 중 (${pct}%)`;
    }
  };

  return (
    <div className="new-page">
      <h1 className="page-title">프로젝트 등록</h1>
      <p className="page-sub">나만의 프로젝트를 공유하고 다른 개발자들과 의견을 나누세요.</p>

      <div className="new-layout">
        <div className="new-left">
          <section className="form-card">
            <h2>기본 정보</h2>
            <label className="field-label">프로젝트명 <b>*</b></label>
            <input
              className="text-input"
              placeholder="프로젝트 이름을 입력하세요."
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <label className="field-label">작성자 <b>*</b></label>
            <input
              className="text-input"
              placeholder="작성자 이름을 입력하세요."
              maxLength={100}
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
            />
            <label className="field-label">프로젝트 설명 <b>*</b></label>
            <div className="editor">
              <div className="editor-bar">
                <button type="button" title="굵게" onClick={() => wrap("**", "굵은 글씨")}><b>B</b></button>
                <button type="button" title="기울임" onClick={() => wrap("*", "기울인 글씨")}><i>I</i></button>
                <button type="button" title="코드" onClick={() => wrap("`", "code")}>&lt;&gt;</button>
                <button type="button" title="링크" onClick={link}>🔗</button>
                <span className="editor-sep" />
                <button type="button" title="글머리 기호 목록" onClick={() => list(false)}>•≡</button>
                <button type="button" title="번호 목록" onClick={() => list(true)}>1≡</button>
              </div>
              <textarea
                ref={descRef}
                placeholder={"프로젝트에 대한 자세한 내용을 작성하세요.\n(기능, 구현 방식, 주요 특징, 배운 점 등)"}
                rows={7}
                maxLength={5000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </section>

          <section className="form-card">
            <h2>프로젝트 정보</h2>
            <div className="form-grid">
              <div>
                <label className="field-label">카테고리 <b>*</b></label>
                <select className="text-input" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">카테고리를 선택하세요.</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label">기술 스택 <b>*</b></label>
                <input
                  className="text-input"
                  placeholder="사용한 기술을 입력하고 Enter로 추가하세요."
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={onTagKey}
                />
                <div className="tag-list">
                  {tags.map((t) => (
                    <span key={t} className="chip removable">
                      {t}
                      <button type="button" aria-label={`${t} 삭제`} onClick={() => setTags(tags.filter((x) => x !== t))}>
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <label className="field-label">저장소 링크</label>
                <input
                  className="text-input"
                  placeholder="GitHub 저장소 링크를 입력하세요. (선택)"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label">실행 데모 링크</label>
                <input
                  className="text-input"
                  placeholder="실행 가능한 링크를 입력하세요. (선택)"
                  value={demoUrl}
                  onChange={(e) => setDemoUrl(e.target.value)}
                />
              </div>
            </div>
          </section>
        </div>

        <div className="new-right">
          <section className="form-card">
            <h2>파일 업로드 <span className="info-dot" title="파일은 서버를 거쳐 S3에 저장됩니다. 파일당 최대 500MB, 최대 10개">ⓘ</span></h2>
            <div
              className={`dropzone ${dragging ? "dragging" : ""}`}
              onClick={() => openPicker("")}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <div className="drop-icon">☁</div>
              <strong>파일을 업로드하세요</strong>
              <p>동영상, 이미지, PDF, 문서, HTML 파일을 드래그하거나 클릭하여 선택하세요.</p>
              <div className="kind-chips">
                {(Object.keys(KIND_LABEL) as FileKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="kind-chip"
                    onClick={(e) => { e.stopPropagation(); openPicker(ACCEPT_BY_KIND[k]); }}
                  >
                    <span>{KIND_ICON[k]}</span>
                    <span>
                      {KIND_LABEL[k]}
                      <small>({ACCEPT_BY_KIND[k].replace(/\./g, "").split(",").join(", ").toUpperCase()})</small>
                    </span>
                  </button>
                ))}
              </div>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                // input.click()의 클릭 이벤트가 부모(dropzone)로 올라가 선택 창이 무한 반복되는 것을 막는다
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {fileError && <p className="error-text">{fileError}</p>}

            {items.length > 0 && (
              <div className="file-list">
                {items.map((i) => {
                  const pct = Math.min(100, Math.round((i.snap.loaded / i.size) * 100));
                  return (
                    <div key={i.id} className={`file-row ${i.snap.status}`}>
                      <span className={`file-icon kind-${i.kind}`}>{KIND_ICON[i.kind]}</span>
                      <div className="file-info">
                        <strong>{i.name}</strong>
                        <div className="muted">{statusText(i)}</div>
                        {GALLERY_KINDS.includes(i.kind) && (
                          <div className="file-opts">
                            <label>
                              표시 순서
                              <input
                                className="order-input"
                                inputMode="numeric"
                                placeholder="자동"
                                aria-label={`${i.name} 표시 순서`}
                                value={i.order}
                                onChange={(e) => setOrder(i.id, e.target.value)}
                              />
                            </label>
                            {i.kind === "image" && (
                              <button
                                type="button"
                                className={`cover-btn ${effectiveCoverId === i.id ? "on" : ""}`}
                                aria-pressed={coverId === i.id}
                                title={coverId === i.id ? "대표 이미지 선택 해제 (첫 이미지가 자동으로 쓰입니다)" : "목록 카드에 쓸 대표 이미지로 선택"}
                                onClick={() => setCoverId(coverId === i.id ? null : i.id)}
                              >
                                {effectiveCoverId === i.id ? "★ 대표 이미지" : "☆ 대표로 선택"}
                              </button>
                            )}
                          </div>
                        )}
                        {(i.snap.status === "uploading" || i.snap.status === "paused") && (
                          <div className="progress"><div style={{ width: `${pct}%` }} /></div>
                        )}
                      </div>
                      {i.snap.status === "uploading" && (
                        <button type="button" className="icon-btn" aria-label="일시정지" onClick={() => uploaders.current.get(i.id)?.pause()}>⏸</button>
                      )}
                      {i.snap.status === "paused" && (
                        <button type="button" className="icon-btn" aria-label="이어서 업로드" onClick={() => uploaders.current.get(i.id)?.resume()}>▶</button>
                      )}
                      {i.snap.status === "done" && <span className="check">✓</span>}
                      <button type="button" className="icon-btn plain" aria-label="파일 제거" onClick={() => removeItem(i.id)}>×</button>
                    </div>
                  );
                })}
                {galleryItems.length > 1 && (
                  <div className="order-preview">
                    <span className="muted">상세 화면 순서</span>
                    <ol>
                      {galleryItems.map((i) => (
                        <li key={i.id}>{i.name}</li>
                      ))}
                    </ol>
                  </div>
                )}
                <div className="file-total">
                  <span className="muted">총 {items.length}개 파일 ({formatSize(totalSize)})</span>
                  <button type="button" className="outline-button" onClick={() => openPicker("")}>＋ 파일 추가</button>
                </div>
              </div>
            )}
          </section>

          <section className="form-card ai-card">
            <h2>✨ AI 요약 문서 <span className="info-dot" title="Gemini가 GitHub 저장소 정보(README 등)와 업로드한 HTML 파일, 입력한 프로젝트 정보를 바탕으로 요약 문서(.md) 2개(설계 및 구조 / 실행 방법)를 만들어 첨부합니다.">ⓘ</span></h2>
            <p className="muted tab-hint">저장소 주소나 실행 데모 HTML을 바탕으로 요약 문서(.md) 2개를 만들어 파일로 바로 추가합니다. 설계·구조 문서는 "설계 및 구조" 탭에, 실행 방법 문서는 "실행 방법" 탭에 각각 표시됩니다.</p>
            <p className="ai-note">
              요약에 쓰는 자료: 위에서 입력한 제목·카테고리·기술 스택·설명, GitHub 저장소의 README·설명·주 언어·루트 파일 목록,
              업로드한 HTML 파일(앞부분). 소스 코드는 읽지 않습니다. 자료에 없는 내용은 "명시되지 않음"으로 표시되며, 생성 후 내용을 확인하세요.
            </p>
            <label className={`check-row ${repoOk ? "" : "disabled"}`}>
              <input type="checkbox" checked={aiRepo} disabled={!repoOk} onChange={(e) => setUseRepo(e.target.checked)} />
              <span>
                GitHub 저장소 사용
                <small className="ai-sub">{repoOk ? repoUrl.trim() : "왼쪽의 저장소 링크에 GitHub 주소를 입력하면 사용할 수 있습니다."}</small>
              </span>
            </label>
            <label className={`check-row ${htmlDone.length ? "" : "disabled"}`}>
              <input type="checkbox" checked={aiHtml} disabled={htmlDone.length === 0} onChange={(e) => setUseHtml(e.target.checked)} />
              <span>
                업로드한 HTML 파일 사용
                <small className="ai-sub">
                  {htmlDone.length
                    ? `${htmlDone.slice(0, 3).map((i) => i.name).join(", ")}${htmlDone.length > 3 ? ` 외 ${htmlDone.length - 3}개 제외(최대 3개)` : ""}`
                    : "HTML 파일을 업로드하면 사용할 수 있습니다."}
                </small>
              </span>
            </label>
            <button
              type="button"
              className="outline-button ai-btn"
              disabled={aiBusy || (!aiRepo && !aiHtml)}
              onClick={generateSummary}
            >
              {aiBusy ? "요약 문서 만드는 중... (최대 1분)" : aiItemIds.length ? "✨ 요약 문서 다시 만들기" : "✨ 요약 문서 2개 만들어 추가"}
            </button>
            {aiMsg && <p className={aiMsg.ok ? "ai-ok" : "error-text"}>{aiMsg.text}</p>}
          </section>

          <section className="form-card">
            <h2>상세 화면 탭 구성 <span className="info-dot" title="기본은 자동입니다. 탭을 숨기거나, 보여줄 파일을 직접 고를 수 있습니다.">ⓘ</span></h2>
            {TAB_CONFIG.map((t) => (
              <div key={t.key} className="tab-config">
                <div className="tab-config-head">
                  <strong>{t.label}</strong>
                  <div className="seg" role="radiogroup" aria-label={`${t.label} 탭 설정`}>
                    {MODE_OPTIONS.map(([mode, label]) => (
                      <label key={mode} className={`seg-opt ${tabModes[t.key] === mode ? "on" : ""}`}>
                        <input
                          type="radio"
                          name={`tab-mode-${t.key}`}
                          checked={tabModes[t.key] === mode}
                          onChange={() => setTabModes({ ...tabModes, [t.key]: mode })}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
                <p className="muted tab-hint">
                  {tabModes[t.key] === "auto" && t.autoHint}
                  {tabModes[t.key] === "off" && "상세 화면에 이 탭이 나타나지 않습니다."}
                  {tabModes[t.key] === "manual" && t.manualHint}
                </p>
                {tabModes[t.key] === "manual" &&
                  (items.length === 0 ? (
                    <p className="muted tab-hint">먼저 위에서 파일을 업로드하세요.</p>
                  ) : (
                    <div className="pick-list">
                      {ordered.map((i) => (
                        <label key={i.id} className="check-row">
                          <input type="checkbox" checked={i.pick[t.key]} onChange={() => togglePick(i.id, t.key)} />
                          <span className={`file-icon mini kind-${i.kind}`}>{KIND_ICON[i.kind]}</span>
                          <span className="pick-name">{i.name}</span>
                        </label>
                      ))}
                    </div>
                  ))}
              </div>
            ))}
          </section>

          {formError && <p className="error-text">{formError}</p>}
          {uploading && <p className="muted hint">파일 업로드가 끝나면 등록할 수 있습니다.</p>}
          {failed && <p className="error-text">업로드에 실패한 파일을 제거한 뒤 등록하세요.</p>}
          <div className="form-actions">
            <button type="button" className="outline-button big" onClick={onCancel}>취소</button>
            <button type="button" className="primary-button big" disabled={!canSubmit} onClick={submit}>
              {submitting ? "등록 중..." : "프로젝트 등록"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
