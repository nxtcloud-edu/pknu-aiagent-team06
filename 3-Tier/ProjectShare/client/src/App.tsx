import { useState, useEffect, useMemo, FormEvent } from "react";
import "./index.css";

// 같은 서버에서 서빙하면 빈 문자열, 분리 배포 시 "http://서버주소:8000"
const SERVER_URL = import.meta.env.VITE_SERVER_URL ?? "";

const CATEGORIES = ["게임", "웹", "앱", "시스템", "AI/ML", "기타"];
const HOME_LATEST_COUNT = 6;

interface Project {
  id: number;
  title: string;
  description: string;
  author: string;
  category: string;
  repoUrl: string;
  demoUrl: string;
  thumbnailUrl: string;
  tags: string[];
  likes: number;
  views: number;
  createdAt: string;
}

type View = "home" | "projects" | "developers";

const emptyForm = {
  title: "",
  description: "",
  author: "",
  category: "기타",
  repoUrl: "",
  demoUrl: "",
  thumbnailUrl: "",
  tags: "",
};

const timeAgo = (iso: string): string => {
  const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return "방금 전";
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}시간 전`;
  return `${Math.floor(sec / 86400)}일 전`;
};

const loadLiked = (): number[] => {
  try {
    return JSON.parse(localStorage.getItem("liked-projects") || "[]");
  } catch {
    return [];
  }
};

function Thumb({ p, small }: { p: Project; small?: boolean }) {
  const cls = `thumb cat-${CATEGORIES.indexOf(p.category)} ${small ? "small" : ""}`;
  return p.thumbnailUrl ? (
    <img className={cls} src={p.thumbnailUrl} alt={p.title} loading="lazy" />
  ) : (
    <div className={cls}>{p.title.slice(0, 1)}</div>
  );
}

function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [popular, setPopular] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("home");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [liked, setLiked] = useState<number[]>(loadLiked);
  const [selected, setSelected] = useState<Project | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const fetchAll = async () => {
    try {
      setLoading(true);
      setError(null);
      const [listRes, popRes] = await Promise.all([
        fetch(`${SERVER_URL}/api/projects`),
        fetch(`${SERVER_URL}/api/projects/popular`),
      ]);
      if (!listRes.ok || !popRes.ok) throw new Error("서버 오류");
      setProjects((await listRes.json()).projects);
      setPopular((await popRes.json()).projects);
    } catch (err) {
      console.error("목록 조회 중 오류:", err);
      setError("서버와 연결할 수 없습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  // 목록·인기·상세에 걸쳐 같은 프로젝트의 값을 한 번에 갱신
  const patchProject = (id: number, patch: Partial<Project>) => {
    const apply = (p: Project) => (p.id === id ? { ...p, ...patch } : p);
    setProjects((prev) => prev.map(apply));
    setPopular((prev) => prev.map(apply));
    setSelected((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter(
      (p) =>
        (!category || p.category === category) &&
        (!q ||
          `${p.title} ${p.description} ${p.author} ${p.tags.join(" ")}`
            .toLowerCase()
            .includes(q)),
    );
  }, [projects, query, category]);

  const developers = useMemo(() => {
    const map = new Map<string, { name: string; count: number; likes: number }>();
    for (const p of projects) {
      const d = map.get(p.author) ?? { name: p.author, count: 0, likes: 0 };
      d.count += 1;
      d.likes += p.likes;
      map.set(p.author, d);
    }
    return Array.from(map.values()).sort((a, b) => b.likes - a.likes);
  }, [projects]);

  const handleSearch = (value: string) => {
    setQuery(value);
    if (value.trim() && view === "home") setView("projects");
  };

  const toggleLike = async (p: Project) => {
    const isLiked = liked.includes(p.id);
    try {
      const res = await fetch(`${SERVER_URL}/api/projects/${p.id}/like`, {
        method: isLiked ? "DELETE" : "POST",
      });
      if (!res.ok) return;
      const { likes } = await res.json();
      patchProject(p.id, { likes });
      const next = isLiked ? liked.filter((id) => id !== p.id) : [...liked, p.id];
      setLiked(next);
      localStorage.setItem("liked-projects", JSON.stringify(next));
    } catch (err) {
      console.error("좋아요 처리 중 오류:", err);
    }
  };

  const openDetail = async (p: Project) => {
    setSelected(p);
    try {
      const res = await fetch(`${SERVER_URL}/api/projects/${p.id}`);
      if (!res.ok) return;
      const { project } = await res.json();
      patchProject(p.id, { views: project.views });
    } catch (err) {
      console.error("상세 조회 중 오류:", err);
    }
  };

  const closeDetail = () => {
    setSelected(null);
    setPassword("");
    setDeleteError(null);
  };

  const setField = (key: keyof typeof emptyForm, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          tags: form.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setFormError(data.error || "등록에 실패했습니다.");
        return;
      }
      setForm(emptyForm);
      setShowForm(false);
      await fetchAll();
    } catch (err) {
      console.error("등록 중 오류:", err);
      setFormError("등록 중 오류가 발생했습니다.");
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    try {
      const res = await fetch(`${SERVER_URL}/api/projects/${selected.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = await res.json();
        setDeleteError(data.error || "삭제에 실패했습니다.");
        return;
      }
      closeDetail();
      await fetchAll();
    } catch (err) {
      console.error("삭제 중 오류:", err);
      setDeleteError("삭제에 실패했습니다.");
    }
  };

  const renderCard = (p: Project) => (
    <article key={p.id} className="card" onClick={() => openDetail(p)}>
      <div className="card-thumb">
        <Thumb p={p} />
        <span className="badge">{p.category}</span>
      </div>
      <div className="card-body">
        <h3>{p.title}</h3>
        <p className="card-desc">{p.description}</p>
        <div className="card-tags">
          {p.tags.map((t) => (
            <span key={t} className="chip">
              {t}
            </span>
          ))}
        </div>
        <div className="card-footer">
          <span className="author">
            <span className="avatar" />
            {p.author}
          </span>
          <span className="stats">
            <button
              className={`like ${liked.includes(p.id) ? "on" : ""}`}
              aria-label="좋아요"
              onClick={(e) => {
                e.stopPropagation();
                toggleLike(p);
              }}
            >
              {liked.includes(p.id) ? "♥" : "♡"} {p.likes}
            </button>
            <span>👁 {p.views}</span>
          </span>
        </div>
      </div>
    </article>
  );

  const categoryBar = (
    <div className="category-row">
      {["", ...CATEGORIES].map((c) => (
        <button
          key={c || "all"}
          className={`category ${category === c ? "active" : ""}`}
          onClick={() => setCategory(c)}
        >
          {c || "전체"}
        </button>
      ))}
    </div>
  );

  const recent = projects.slice(0, 5);

  const renderList = (list: Project[]) =>
    error ? (
      <p className="status error-text">{error}</p>
    ) : loading ? (
      <p className="status">불러오는 중...</p>
    ) : list.length === 0 ? (
      <p className="status">표시할 프로젝트가 없습니다.</p>
    ) : (
      <div className="grid">{list.map(renderCard)}</div>
    );

  return (
    <div className="App">
      <nav className="navbar">
        <div className="nav-inner">
          <div className="logo" onClick={() => setView("home")}>
            Project<span>Hub</span>
          </div>
          <div className="nav-links">
            {(
              [
                ["home", "홈"],
                ["projects", "프로젝트"],
                ["developers", "개발자"],
              ] as [View, string][]
            ).map(([v, label]) => (
              <button
                key={v}
                className={`nav-link ${view === v ? "active" : ""}`}
                onClick={() => setView(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="search"
            placeholder="프로젝트, 기술 스택, 개발자 검색..."
            value={query}
            onChange={(e) => handleSearch(e.target.value)}
          />
        </div>
      </nav>

      <div className="page">
        {view === "home" && (
          <section className="hero">
            <h1>
              나의 프로젝트를
              <br />
              <em>공유</em>하고, 영감을 얻어보세요.
            </h1>
            <p>개인 프로젝트를 기록하고, 다른 개발자들의 작품도 둘러보세요</p>
            <button className="primary-button" onClick={() => setShowForm(true)}>
              프로젝트 등록하기
            </button>
          </section>
        )}

        {view === "developers" ? (
          <section>
            <h2 className="section-title">개발자</h2>
            <div className="dev-grid">
              {developers.map((d) => (
                <div
                  key={d.name}
                  className="dev-card"
                  onClick={() => {
                    setQuery(d.name);
                    setView("projects");
                  }}
                >
                  <span className="avatar big" />
                  <div>
                    <strong>{d.name}</strong>
                    <div className="muted">
                      프로젝트 {d.count}개 · ♥ {d.likes}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <div className={view === "home" ? "layout" : ""}>
            <section>
              {categoryBar}
              <div className="section-head">
                <h2 className="section-title">
                  {view === "home" ? "최신 프로젝트" : "전체 프로젝트"}
                </h2>
                {view === "home" ? (
                  <button className="link-button" onClick={() => setView("projects")}>
                    더 보기 &gt;
                  </button>
                ) : (
                  <button className="primary-button small" onClick={() => setShowForm(true)}>
                    + 등록
                  </button>
                )}
              </div>
              {renderList(
                view === "home" ? filtered.slice(0, HOME_LATEST_COUNT) : filtered,
              )}
            </section>

            {view === "home" && (
              <aside>
                <div className="panel">
                  <h3>
                    인기 프로젝트 <small>(좋아요 순)</small>
                  </h3>
                  {popular.map((p, i) => (
                    <div key={p.id} className="rank-item" onClick={() => openDetail(p)}>
                      <span className={`rank rank-${i + 1}`}>{i + 1}</span>
                      <Thumb p={p} small />
                      <div className="rank-info">
                        <strong>{p.title}</strong>
                        <div className="muted">
                          {p.category} · {p.tags[0] ?? ""}
                        </div>
                      </div>
                      <span className="muted">♡ {p.likes}</span>
                    </div>
                  ))}
                </div>
                <div className="panel">
                  <h3>최근 활동</h3>
                  {recent.map((p) => (
                    <div key={p.id} className="activity-item">
                      <span className="avatar big" />
                      <div>
                        <strong>{p.author}</strong> 님이 새 프로젝트를 등록했어요.
                        <div className="muted">{timeAgo(p.createdAt)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </aside>
            )}
          </div>
        )}
      </div>

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>프로젝트 등록</h2>
              <button className="close-button" onClick={() => setShowForm(false)}>
                닫기
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              <input
                className="text-input"
                placeholder="프로젝트 제목 (필수)"
                value={form.title}
                onChange={(e) => setField("title", e.target.value)}
              />
              <textarea
                className="text-input"
                placeholder="프로젝트 설명 (필수)"
                rows={4}
                value={form.description}
                onChange={(e) => setField("description", e.target.value)}
              />
              <input
                className="text-input"
                placeholder="작성자 (필수)"
                value={form.author}
                onChange={(e) => setField("author", e.target.value)}
              />
              <select
                className="text-input"
                value={form.category}
                onChange={(e) => setField("category", e.target.value)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                className="text-input"
                placeholder="기술 태그 (쉼표로 구분, 최대 5개)"
                value={form.tags}
                onChange={(e) => setField("tags", e.target.value)}
              />
              <input
                className="text-input"
                placeholder="썸네일 이미지 주소 (https://...)"
                value={form.thumbnailUrl}
                onChange={(e) => setField("thumbnailUrl", e.target.value)}
              />
              <input
                className="text-input"
                placeholder="저장소 주소 (https://...)"
                value={form.repoUrl}
                onChange={(e) => setField("repoUrl", e.target.value)}
              />
              <input
                className="text-input"
                placeholder="데모 주소 (https://...)"
                value={form.demoUrl}
                onChange={(e) => setField("demoUrl", e.target.value)}
              />
              {formError && <p className="error-text">{formError}</p>}
              <button
                type="submit"
                className="primary-button"
                disabled={
                  !form.title.trim() ||
                  !form.description.trim() ||
                  !form.author.trim()
                }
              >
                등록
              </button>
            </form>
          </div>
        </div>
      )}

      {selected && (
        <div className="modal-overlay" onClick={closeDetail}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{selected.title}</h2>
              <button className="close-button" onClick={closeDetail}>
                닫기
              </button>
            </div>
            {selected.thumbnailUrl && (
              <img className="detail-img" src={selected.thumbnailUrl} alt={selected.title} />
            )}
            <p className="detail-desc">{selected.description}</p>
            <div className="card-tags">
              <span className="badge static">{selected.category}</span>
              {selected.tags.map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
            </div>
            <div className="muted detail-meta">
              by {selected.author} · {new Date(selected.createdAt).toLocaleDateString("ko-KR")} ·
              ♡ {selected.likes} · 👁 {selected.views}
            </div>
            <div className="link-row">
              {selected.repoUrl && (
                <a href={selected.repoUrl} target="_blank" rel="noreferrer noopener">
                  저장소
                </a>
              )}
              {selected.demoUrl && (
                <a href={selected.demoUrl} target="_blank" rel="noreferrer noopener">
                  데모
                </a>
              )}
            </div>
            <form
              className="delete-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleDelete();
              }}
            >
              <input
                type="password"
                className="text-input"
                placeholder="삭제 비밀번호"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="submit" className="danger-button" disabled={!password}>
                삭제
              </button>
            </form>
            {deleteError && <p className="error-text">{deleteError}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
