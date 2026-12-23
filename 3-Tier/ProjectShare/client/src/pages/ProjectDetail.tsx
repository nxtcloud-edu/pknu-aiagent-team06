import { useEffect, useMemo, useRef, useState } from "react";
import {
  SERVER_URL, Project, ProjectFile, Thumb, KIND_ICON, formatSize, timeAgo, go, DEFAULT_TAB_MODES,
} from "../shared";
import { renderMarkdown, plainText } from "../markdown";

/** 첨부한 .md 파일을 서버에서 읽어 마크다운으로 보여준다. 원본 다운로드 링크도 함께 둔다 */
function MarkdownFile({ projectId, index, file }: { projectId: number; index: number; file: ProjectFile }) {
  const [state, setState] = useState<{ text?: string; error?: string }>({});

  useEffect(() => {
    let alive = true;
    setState({});
    fetch(`${SERVER_URL}/api/projects/${projectId}/files/${index}/text`)
      .then(async (res) => {
        const data = await res.json();
        if (!alive) return;
        setState(res.ok ? { text: data.text } : { error: data.error || "내용을 불러오지 못했습니다" });
      })
      .catch(() => alive && setState({ error: "내용을 불러오지 못했습니다" }));
    return () => {
      alive = false;
    };
  }, [projectId, index, file.url]);

  return (
    <div className="md-file">
      <div className="md-file-head">
        <span className="file-icon kind-doc mini">{KIND_ICON.doc}</span>
        <strong>{file.name}</strong>
        <span className="muted">{formatSize(file.size)}</span>
        <span className="spacer" />
        <a href={file.url} target="_blank" rel="noreferrer noopener">원본 다운로드 ↓</a>
      </div>
      <div className="md-file-body">
        {state.text !== undefined ? (
          renderMarkdown(state.text)
        ) : state.error ? (
          <p className="muted">{state.error}</p>
        ) : (
          <p className="muted">불러오는 중...</p>
        )}
      </div>
    </div>
  );
}

type Tab = "intro" | "tech" | "design" | "run";
const TABS: [Tab, string][] = [
  ["intro", "소개"],
  ["tech", "기술 스택"],
  ["design", "설계 및 구조"],
  ["run", "실행 방법"],
];

interface Props {
  id: number;
  liked: number[];
  onToggleLike: (p: Project) => Promise<number | null>;
  onAuthor: (name: string) => void;
  onDeleted: () => void;
}

export default function ProjectDetail({ id, liked, onToggleLike, onAuthor, onDeleted }: Props) {
  const [project, setProject] = useState<Project | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "notfound" | "error">("loading");
  const [tab, setTab] = useState<Tab>("intro");
  const [mediaIdx, setMediaIdx] = useState(0);
  const [password, setPassword] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // 전체 화면: 브라우저 Fullscreen API 우선, 지원하지 않으면(iOS Safari 등) 화면을 덮는 방식으로 대체
  const viewerRef = useRef<HTMLDivElement>(null);
  const [nativeFull, setNativeFull] = useState(false);
  const [pseudoFull, setPseudoFull] = useState(false);
  const isFull = nativeFull || pseudoFull;

  useEffect(() => {
    const onChange = () => setNativeFull(document.fullscreenElement === viewerRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!pseudoFull) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPseudoFull(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pseudoFull]);

  const toggleFullscreen = () => {
    const el = viewerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (pseudoFull) setPseudoFull(false);
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => setPseudoFull(true));
    else setPseudoFull(true);
  };

  // 상세 조회 (서버가 조회수를 +1 한다)
  useEffect(() => {
    let alive = true;
    setStatus("loading");
    setProject(null);
    setTab("intro");
    setMediaIdx(0);
    (async () => {
      try {
        const res = await fetch(`${SERVER_URL}/api/projects/${id}`);
        if (!alive) return;
        if (res.status === 404) return setStatus("notfound");
        if (!res.ok) throw new Error("서버 오류");
        setProject((await res.json()).project);
        setStatus("ok");
      } catch (err) {
        console.error("상세 조회 중 오류:", err);
        if (alive) setStatus("error");
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  const media = useMemo(
    () => (project?.files ?? []).filter((f) => f.kind === "video" || f.kind === "image" || f.kind === "html"),
    [project],
  );
  // 설계 및 구조 / 실행 방법 탭
  // - 직접 선택: 고른 파일만
  // - 자동(기본): 위치가 지정된 파일(예: AI 요약 문서)은 지정한 탭에만, 그 외는 파일 종류로 채움
  // - 사용 안 함: 탭을 숨김
  const tabModes = project?.tabs ?? DEFAULT_TAB_MODES;
  const filesFor = (key: "design" | "run", isDefault: (f: ProjectFile) => boolean) =>
    (project?.files ?? []).filter((f) =>
      tabModes[key] === "manual" || f.showIn?.length ? !!f.showIn?.includes(key) : isDefault(f),
    );
  const designFiles = filesFor("design", (f) => f.kind === "pdf" || f.kind === "doc");
  const runFiles = filesFor("run", (f) => f.kind === "html");
  const visibleTabs = TABS.filter(
    ([t]) => !((t === "design" && tabModes.design === "off") || (t === "run" && tabModes.run === "off")),
  );

  const FILE_HINT: Record<ProjectFile["kind"], string> = {
    pdf: "새 탭에서 열기",
    doc: "다운로드",
    html: "데모 페이지 열기",
    image: "",
    video: "",
  };
  // 이미지·동영상은 화면에서 바로 보여주고, 그 밖의 파일은 링크로 보여준다
  const renderTabFile = (f: ProjectFile) => {
    if (f.kind === "doc" && f.name.toLowerCase().endsWith(".md")) {
      // renderTabFile은 프로젝트를 불러온 뒤에만 호출된다
      const p = project!;
      return <MarkdownFile key={f.url} projectId={p.id} index={p.files.indexOf(f)} file={f} />;
    }
    if (f.kind === "image") {
      return (
        <a key={f.url} className="tab-media" href={f.url} target="_blank" rel="noreferrer noopener">
          <img src={f.url} alt={f.name} loading="lazy" />
          <small>{f.name}</small>
        </a>
      );
    }
    if (f.kind === "video") {
      return (
        <div key={f.url} className="tab-media">
          <video src={f.url} controls preload="metadata" />
          <small>{f.name}</small>
        </div>
      );
    }
    return (
      <a key={f.url} className="doc-item" href={f.url} target="_blank" rel="noreferrer noopener">
        <span className={`file-icon kind-${f.kind}`}>{KIND_ICON[f.kind]}</span>
        <span>
          <strong>{f.name}</strong>
          <small>{formatSize(f.size)} · {FILE_HINT[f.kind]}</small>
        </span>
      </a>
    );
  };

  if (status === "loading") return <p className="status">불러오는 중...</p>;
  if (status === "notfound" || status === "error" || !project) {
    return (
      <div>
        <button className="back-link" onClick={() => go("/projects")}>← 프로젝트 목록으로</button>
        <p className="status error-text">
          {status === "notfound" ? "프로젝트를 찾을 수 없습니다." : "서버와 연결할 수 없습니다."}
        </p>
      </div>
    );
  }

  const isLiked = liked.includes(project.id);
  const current = media[mediaIdx];

  const like = async () => {
    const likes = await onToggleLike(project);
    if (likes !== null) setProject({ ...project, likes });
  };

  const handleDelete = async () => {
    try {
      const res = await fetch(`${SERVER_URL}/api/projects/${project.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        setDeleteError((await res.json()).error || "삭제에 실패했습니다.");
        return;
      }
      onDeleted();
    } catch (err) {
      console.error("삭제 중 오류:", err);
      setDeleteError("삭제에 실패했습니다.");
    }
  };

  const renderViewer = (f: ProjectFile | undefined) => {
    if (!f) {
      const cover = project.thumbnailUrl;
      return cover ? (
        <img className="viewer-fill" src={cover} alt={project.title} />
      ) : (
        <div className="viewer-empty"><Thumb p={project} /></div>
      );
    }
    if (f.kind === "video") return <video key={f.url} className="viewer-fill" src={f.url} controls preload="metadata" />;
    if (f.kind === "image") {
      return (
        <img
          className="viewer-fill zoomable"
          src={f.url}
          alt={f.name}
          title="더블클릭하면 전체 화면"
          onDoubleClick={toggleFullscreen}
        />
      );
    }
    return (
      <div className="html-viewer">
        <div className="html-bar">
          <span>{f.name}</span>
          <a href={f.url} target="_blank" rel="noreferrer noopener">데모 페이지 열기 ↗</a>
        </div>
        {/* 올려진 HTML은 신뢰할 수 없으므로 same-origin 없이 샌드박스에서만 실행 */}
        <iframe key={f.url} title={f.name} src={f.url} sandbox="allow-scripts allow-forms allow-popups" />
      </div>
    );
  };

  return (
    <div>
      <button className="back-link" onClick={() => go("/projects")}>← 프로젝트 목록으로</button>

      <div className="detail-layout">
        <div className="detail-main">
          <div className="detail-top">
            <div className="viewer-col">
              <div ref={viewerRef} className={`viewer ${pseudoFull ? "pseudo-full" : ""}`}>
                {renderViewer(current)}
                {current && (current.kind === "image" || current.kind === "html") && (
                  <button type="button" className="fs-btn" onClick={toggleFullscreen}>
                    {isFull ? "⤡ 전체화면 종료" : "⛶ 전체화면"}
                  </button>
                )}
              </div>
              {media.length > 1 && (
                <div className="media-thumbs">
                  {media.map((f, i) => (
                    <button
                      key={f.url}
                      className={`media-thumb ${i === mediaIdx ? "active" : ""}`}
                      onClick={() => setMediaIdx(i)}
                      aria-label={f.name}
                    >
                      {f.kind === "image" && <img src={f.url} alt="" />}
                      {f.kind === "video" && <video src={`${f.url}#t=0.1`} preload="metadata" muted />}
                      {f.kind === "html" && <span className="media-code">{KIND_ICON.html}</span>}
                      {f.kind === "video" && <span className="media-badge">▶</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="summary">
              <div className="summary-actions">
                <span className="badge static">{project.category}</span>
                <span className="spacer" />
                <button className={`outline-button ${isLiked ? "on" : ""}`} onClick={like}>
                  {isLiked ? "♥ 좋아요 취소" : "♡ 좋아요"}
                </button>
                {project.repoUrl ? (
                  <a className="primary-button link" href={project.repoUrl} target="_blank" rel="noreferrer noopener">
                    코드 보기 ↗
                  </a>
                ) : (
                  <button className="primary-button" disabled>코드 보기 ↗</button>
                )}
              </div>
              <h1 className="detail-title">{project.title}</h1>
              <p className="detail-lead">{plainText(project.description).slice(0, 160)}</p>
              <div className="card-tags">
                {project.tags.map((t) => (
                  <span key={t} className="chip big">{t}</span>
                ))}
              </div>
              <div className="author-row">
                <span className="avatar big" />
                <div>
                  <strong>{project.author}</strong>
                  <div className="muted">등록 · {timeAgo(project.createdAt)}</div>
                </div>
                <span className="spacer" />
                <span className="stat-box">{isLiked ? "★" : "☆"} {project.likes}</span>
                <span className="stat-box">👁 {project.views}</span>
              </div>
            </div>
          </div>

          <div className="tabs">
            {visibleTabs.map(([t, label]) => (
              <button key={t} className={`tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
                {label}
              </button>
            ))}
          </div>

          <div className="tab-body">
            {tab === "intro" && (
              <>
                <h2>프로젝트 소개</h2>
                {renderMarkdown(project.description)}
              </>
            )}
            {tab === "tech" && (
              <>
                <h2>기술 스택</h2>
                {project.tags.length ? (
                  <div className="card-tags">
                    {project.tags.map((t) => (
                      <span key={t} className="chip big">{t}</span>
                    ))}
                  </div>
                ) : (
                  <p className="muted">등록된 기술 스택이 없습니다.</p>
                )}
              </>
            )}
            {tab === "design" && (
              <>
                <h2>설계 및 구조</h2>
                {designFiles.length ? (
                  <div className="doc-list">{designFiles.map(renderTabFile)}</div>
                ) : (
                  <p className="muted">
                    {tabModes.design === "manual" ? "선택한 파일이 없습니다." : "등록된 설계 문서(PDF, 문서)가 없습니다."}
                  </p>
                )}
              </>
            )}
            {tab === "run" && (
              <>
                <h2>실행 방법</h2>
                {project.demoUrl || project.repoUrl || runFiles.length ? (
                  <div className="doc-list">
                    {project.demoUrl && (
                      <a className="doc-item" href={project.demoUrl} target="_blank" rel="noreferrer noopener">
                        <span className="file-icon">🔗</span>
                        <span><strong>실행 데모</strong><small>{project.demoUrl}</small></span>
                      </a>
                    )}
                    {runFiles.map(renderTabFile)}
                    {project.repoUrl && (
                      <a className="doc-item" href={project.repoUrl} target="_blank" rel="noreferrer noopener">
                        <span className="file-icon">⌥</span>
                        <span><strong>저장소</strong><small>{project.repoUrl}</small></span>
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="muted">등록된 데모나 저장소 링크가 없습니다.</p>
                )}
              </>
            )}
          </div>

          <details className="danger-zone">
            <summary>프로젝트 삭제</summary>
            <form
              className="delete-form"
              onSubmit={(e) => {
                e.preventDefault();
                void handleDelete();
              }}
            >
              <input
                type="password"
                className="text-input"
                placeholder="삭제 비밀번호"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="submit" className="danger-button" disabled={!password}>삭제</button>
            </form>
            {deleteError && <p className="error-text">{deleteError}</p>}
          </details>
        </div>

        <aside className="detail-side">
          <div className="panel">
            <h3>프로젝트 정보</h3>
            <dl className="info-list">
              <dt>등록일</dt>
              <dd>{timeAgo(project.createdAt)} ({new Date(project.createdAt).toLocaleDateString("ko-KR")})</dd>
              <dt>카테고리</dt>
              <dd>{project.category}</dd>
              <dt>주요 기술</dt>
              <dd>{project.tags.join(", ") || "-"}</dd>
              <dt>저장소</dt>
              <dd>
                {project.repoUrl ? (
                  <a href={project.repoUrl} target="_blank" rel="noreferrer noopener">저장소 보기 ↗</a>
                ) : "-"}
              </dd>
              <dt>데모</dt>
              <dd>
                {project.demoUrl ? (
                  <a href={project.demoUrl} target="_blank" rel="noreferrer noopener">데모 보기 ↗</a>
                ) : "-"}
              </dd>
            </dl>
          </div>

          <div className="panel">
            <h3>개발자</h3>
            <div className="author-row">
              <span className="avatar big" />
              <strong>{project.author}</strong>
              <span className="spacer" />
              <button className="outline-button small" onClick={() => onAuthor(project.author)}>프로젝트 보기</button>
            </div>
          </div>

        </aside>
      </div>
    </div>
  );
}
