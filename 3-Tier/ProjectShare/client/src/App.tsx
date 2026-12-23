import { useState, useEffect, useMemo } from "react";
import "./index.css";
import {
  SERVER_URL, CATEGORIES, Project, Thumb, timeAgo, Route, parseRoute, go,
} from "./shared";
import ProjectDetail from "./pages/ProjectDetail";
import ProjectNew from "./pages/ProjectNew";

const HOME_LATEST_COUNT = 6;
const TAGS_COLLAPSED = 7;

type Sort = "latest" | "likes" | "views";
const SORTS: [Sort, string][] = [
  ["latest", "최신 등록순"],
  ["likes", "좋아요순"],
  ["views", "조회수순"],
];

const loadLiked = (): number[] => {
  try {
    return JSON.parse(localStorage.getItem("liked-projects") || "[]");
  } catch {
    return [];
  }
};

function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [projects, setProjects] = useState<Project[]>([]);
  const [popular, setPopular] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tagSearch, setTagSearch] = useState("");
  const [showAllTags, setShowAllTags] = useState(false);
  const [sort, setSort] = useState<Sort>("latest");
  const [liked, setLiked] = useState<number[]>(loadLiked);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = projects.filter(
      (p) =>
        (categories.length === 0 || categories.includes(p.category)) &&
        (tags.length === 0 || p.tags.some((t) => tags.includes(t))) &&
        (!q ||
          `${p.title} ${p.description} ${p.author} ${p.tags.join(" ")}`
            .toLowerCase()
            .includes(q)),
    );
    if (sort === "likes") list.sort((a, b) => b.likes - a.likes || b.id - a.id);
    else if (sort === "views") list.sort((a, b) => b.views - a.views || b.id - a.id);
    else list.sort((a, b) => b.id - a.id);
    return list;
  }, [projects, query, categories, tags, sort]);

  // 기술 스택 필터 목록: 많이 쓰인 순
  const tagOptions = useMemo(() => {
    const count = new Map<string, number>();
    for (const p of projects) for (const t of p.tags) count.set(t, (count.get(t) ?? 0) + 1);
    return Array.from(count.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t);
  }, [projects]);

  const resetFilters = () => {
    setCategories([]);
    setTags([]);
    setTagSearch("");
    setShowAllTags(false);
    setSort("latest");
  };

  const toggleIn = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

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
    if (value.trim() && route.name !== "projects") go("/projects");
  };

  // 좋아요 토글: 새 좋아요 수를 반환(실패하면 null)
  const toggleLike = async (p: Project): Promise<number | null> => {
    const isLiked = liked.includes(p.id);
    try {
      const res = await fetch(`${SERVER_URL}/api/projects/${p.id}/like`, {
        method: isLiked ? "DELETE" : "POST",
      });
      if (!res.ok) return null;
      const { likes } = await res.json();
      const apply = (x: Project) => (x.id === p.id ? { ...x, likes } : x);
      setProjects((prev) => prev.map(apply));
      setPopular((prev) => prev.map(apply));
      const next = isLiked ? liked.filter((id) => id !== p.id) : [...liked, p.id];
      setLiked(next);
      localStorage.setItem("liked-projects", JSON.stringify(next));
      return likes;
    } catch (err) {
      console.error("좋아요 처리 중 오류:", err);
      return null;
    }
  };

  const renderCard = (p: Project) => (
    <article key={p.id} className="card" onClick={() => go(`/projects/${p.id}`)}>
      <div className="card-thumb">
        <Thumb p={p} />
        <span className="badge">{p.category}</span>
      </div>
      <div className="card-body">
        <h3>{p.title}</h3>
        <p className="card-desc">{p.description.replace(/[*`#]/g, "")}</p>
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
          className={`category ${
            (c === "" ? categories.length === 0 : categories.length === 1 && categories[0] === c)
              ? "active"
              : ""
          }`}
          onClick={() => setCategories(c === "" ? [] : [c])}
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

  // 상세·등록 화면에서도 상단 메뉴는 "프로젝트"가 켜져 있도록 한다
  const activeNav = route.name === "detail" || route.name === "new" ? "projects" : route.name;
  const isHome = route.name === "home";

  return (
    <div className="App">
      <nav className="navbar">
        <div className="nav-inner">
          <div className="logo" onClick={() => go("/")}>
            Project<span>Hub</span>
          </div>
          <div className="nav-links">
            {(
              [
                ["home", "/", "홈"],
                ["projects", "/projects", "프로젝트"],
                ["developers", "/developers", "개발자"],
              ] as [string, string, string][]
            ).map(([name, path, label]) => (
              <button
                key={name}
                className={`nav-link ${activeNav === name ? "active" : ""}`}
                onClick={() => go(path)}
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
        {route.name === "new" && (
          <ProjectNew
            onCancel={() => go("/projects")}
            onCreated={async (id) => {
              await fetchAll();
              go(`/projects/${id}`);
            }}
          />
        )}

        {route.name === "detail" && (
          <ProjectDetail
            id={route.id}
            projects={projects}
            liked={liked}
            onToggleLike={toggleLike}
            onAuthor={(name) => {
              setQuery(name);
              go("/projects");
            }}
            onDeleted={async () => {
              await fetchAll();
              go("/projects");
            }}
          />
        )}

        {isHome && (
          <section className="hero">
            <h1>
              나의 프로젝트를
              <br />
              <em>공유</em>하고, 영감을 얻어보세요.
            </h1>
            <p>개인 프로젝트를 기록하고, 다른 개발자들의 작품도 둘러보세요</p>
            <button className="primary-button" onClick={() => go("/new")}>
              프로젝트 등록하기
            </button>
          </section>
        )}

        {route.name === "developers" && (
          <section>
            <h2 className="section-title">개발자</h2>
            <div className="dev-grid">
              {developers.map((d) => (
                <div
                  key={d.name}
                  className="dev-card"
                  onClick={() => {
                    setQuery(d.name);
                    go("/projects");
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
        )}

        {route.name === "projects" && (
          <div className="projects-layout">
            <aside className="filter-panel">
              <div className="filter-head">
                <h2>프로젝트 필터</h2>
                <button className="link-button" onClick={resetFilters}>초기화</button>
              </div>

              <h3>카테고리</h3>
              <label className="check-row">
                <input type="checkbox" checked={categories.length === 0} onChange={() => setCategories([])} />
                전체
              </label>
              {CATEGORIES.map((c) => (
                <label key={c} className="check-row">
                  <input
                    type="checkbox"
                    checked={categories.includes(c)}
                    onChange={() => setCategories(toggleIn(categories, c))}
                  />
                  {c === "앱" ? "앱 (모바일/데스크톱)" : c}
                </label>
              ))}

              <h3>기술 스택</h3>
              <input
                type="search"
                className="text-input"
                placeholder="🔍 기술 스택 검색..."
                value={tagSearch}
                onChange={(e) => setTagSearch(e.target.value)}
              />
              {(() => {
                const q = tagSearch.trim().toLowerCase();
                const matched = tagOptions.filter((t) => !q || t.toLowerCase().includes(q));
                // 선택한 태그는 접혀 있어도 계속 보이게 한다
                const visible =
                  q || showAllTags
                    ? matched
                    : [...matched.slice(0, TAGS_COLLAPSED), ...matched.slice(TAGS_COLLAPSED).filter((t) => tags.includes(t))];
                return (
                  <>
                    {visible.map((t) => (
                      <label key={t} className="check-row">
                        <input type="checkbox" checked={tags.includes(t)} onChange={() => setTags(toggleIn(tags, t))} />
                        {t}
                      </label>
                    ))}
                    {matched.length === 0 && <p className="muted">일치하는 기술이 없습니다.</p>}
                    {!q && matched.length > TAGS_COLLAPSED && (
                      <button className="link-button" onClick={() => setShowAllTags(!showAllTags)}>
                        {showAllTags ? "접기 ∧" : "더 보기 ∨"}
                      </button>
                    )}
                  </>
                );
              })()}

              <h3>정렬 기준</h3>
              <select className="text-input" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                {SORTS.map(([v, label]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
              </select>
            </aside>

            <section>
              <div className="list-head">
                <div>
                  <h1 className="page-title">프로젝트</h1>
                  <p className="page-sub">개발자들의 다양한 개인 프로젝트를 둘러보세요.</p>
                </div>
                <button className="primary-button" onClick={() => go("/new")}>＋ 프로젝트 등록하기</button>
              </div>
              {categoryBar}
              <div className="list-meta">
                <span>총 {filtered.length}개의 프로젝트</span>
                <select className="text-input sort-select" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {SORTS.map(([v, label]) => (
                    <option key={v} value={v}>{label}</option>
                  ))}
                </select>
              </div>
              {renderList(filtered)}
            </section>
          </div>
        )}

        {isHome && (
          <div className={isHome ? "layout" : ""}>
            <section>
              {categoryBar}
              <div className="section-head">
                <h2 className="section-title">{isHome ? "최신 프로젝트" : "전체 프로젝트"}</h2>
                {isHome ? (
                  <button className="link-button" onClick={() => go("/projects")}>
                    더 보기 &gt;
                  </button>
                ) : (
                  <button className="primary-button small" onClick={() => go("/new")}>
                    + 등록
                  </button>
                )}
              </div>
              {renderList(isHome ? filtered.slice(0, HOME_LATEST_COUNT) : filtered)}
            </section>

            {isHome && (
              <aside>
                <div className="panel">
                  <h3>
                    인기 프로젝트 <small>(좋아요 순)</small>
                  </h3>
                  {popular.map((p, i) => (
                    <div key={p.id} className="rank-item" onClick={() => go(`/projects/${p.id}`)}>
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
    </div>
  );
}

export default App;
