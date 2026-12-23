import BetterSqlite3 from "better-sqlite3";
import mysql from "mysql2/promise";
import path from "path";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { ProjectInput } from "./validation";
import { StoredFile } from "./storage";

// ── Interface ──────────────────────────────────────────

export interface Project extends ProjectInput {
  id: number;
  likes: number;
  views: number;
  createdAt: string;
  files: StoredFile[];
}

interface ProjectRow {
  id: number;
  title: string;
  description: string;
  author: string;
  category: string;
  repo_url: string;
  demo_url: string;
  thumbnail_url: string;
  tags: string;
  likes: number;
  views: number;
  created_at: string | Date;
}

export interface DB {
  listProjects(): Promise<Project[]>;
  getProject(id: number): Promise<Project | null>;
  /** files는 S3 저장소에서만 저장된다 (SQLite/MySQL은 무시) */
  insertProject(input: ProjectInput, files?: StoredFile[]): Promise<number>;
  deleteProject(id: number): Promise<boolean>;
  incrementViews(id: number): Promise<void>;
  /** 좋아요를 delta(+1/-1)만큼 바꾸고 새 값을 반환. 프로젝트가 없으면 null */
  changeLikes(id: number, delta: 1 | -1): Promise<number | null>;
  isConnected(): boolean;
}

const toIso = (v: string | Date): string => {
  // SQLite CURRENT_TIMESTAMP는 UTC 문자열("YYYY-MM-DD HH:MM:SS")이라 Z를 붙여 해석한다
  if (typeof v === "string" && !/[zZ]|[+-]\d\d:?\d\d$/.test(v)) {
    return new Date(v.replace(" ", "T") + "Z").toISOString();
  }
  return new Date(v).toISOString();
};

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  title: r.title,
  description: r.description,
  author: r.author,
  category: r.category,
  repoUrl: r.repo_url,
  demoUrl: r.demo_url,
  thumbnailUrl: r.thumbnail_url,
  tags: r.tags ? r.tags.split(",") : [],
  likes: Number(r.likes),
  views: Number(r.views),
  createdAt: toIso(r.created_at),
  files: [],
});

const SAMPLES: (ProjectInput & { likes: number; views: number })[] = [
  {
    title: "Mini Everplanet Server",
    description: "C++ Winsock 기반의 멀티플레이어 2D MMORPG 서버/클라이언트 구현",
    author: "Sorepe",
    category: "게임",
    repoUrl: "",
    demoUrl: "",
    thumbnailUrl: "",
    tags: ["C++", "TCP/IP", "멀티스레드"],
    likes: 124,
    views: 312,
  },
  {
    title: "개인 할 일 관리 서비스",
    description: "할 일 관리, 일정, 통계 기능을 제공하는 웹 애플리케이션",
    author: "dev_kim",
    category: "웹",
    repoUrl: "",
    demoUrl: "",
    thumbnailUrl: "",
    tags: ["React", "TypeScript", "Spring Boot"],
    likes: 98,
    views: 276,
  },
  {
    title: "간단한 3D 게임 엔진",
    description: "DirectX 기반의 학습용 3D 게임 엔진 구현 (렌더링, 입력, 충돌 등)",
    author: "minu",
    category: "시스템",
    repoUrl: "",
    demoUrl: "",
    thumbnailUrl: "",
    tags: ["C++", "DirectX", "그래픽스"],
    likes: 87,
    views: 421,
  },
];

// ── SQLite ─────────────────────────────────────────────

function createSqliteDB(): DB {
  const dbPath = process.env.SQLITE_PATH || path.join(process.cwd(), "data.db");
  const db = new BetterSqlite3(dbPath);

  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title VARCHAR(100) NOT NULL,
      description TEXT NOT NULL,
      author VARCHAR(100) NOT NULL,
      category VARCHAR(20) NOT NULL DEFAULT '기타',
      repo_url VARCHAR(500) NOT NULL DEFAULT '',
      demo_url VARCHAR(500) NOT NULL DEFAULT '',
      thumbnail_url VARCHAR(500) NOT NULL DEFAULT '',
      tags VARCHAR(200) NOT NULL DEFAULT '',
      likes INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const insert = db.prepare(
    `INSERT INTO projects
       (title, description, author, category, repo_url, demo_url, thumbnail_url, tags, likes, views)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const run = (p: ProjectInput, likes = 0, views = 0) =>
    insert.run(
      p.title, p.description, p.author, p.category,
      p.repoUrl, p.demoUrl, p.thumbnailUrl, p.tags.join(","), likes, views,
    );

  const { cnt } = db.prepare("SELECT COUNT(*) as cnt FROM projects").get() as {
    cnt: number;
  };
  if (cnt === 0) SAMPLES.forEach((s) => run(s, s.likes, s.views));

  console.log("SQLite 연결 성공:", dbPath);

  const getRow = (id: number) =>
    db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as
      | ProjectRow
      | undefined;

  return {
    async listProjects() {
      const rows = db
        .prepare("SELECT * FROM projects ORDER BY id DESC")
        .all() as ProjectRow[];
      return rows.map(toProject);
    },
    async getProject(id) {
      const row = getRow(id);
      return row ? toProject(row) : null;
    },
    async insertProject(p) {
      return Number(run(p).lastInsertRowid);
    },
    async deleteProject(id) {
      return db.prepare("DELETE FROM projects WHERE id = ?").run(id).changes > 0;
    },
    async incrementViews(id) {
      db.prepare("UPDATE projects SET views = views + 1 WHERE id = ?").run(id);
    },
    async changeLikes(id, delta) {
      db.prepare(
        "UPDATE projects SET likes = MAX(likes + ?, 0) WHERE id = ?",
      ).run(delta, id);
      return getRow(id)?.likes ?? null;
    },
    isConnected: () => true,
  };
}

// ── MySQL ──────────────────────────────────────────────

async function createMysqlDB(): Promise<DB> {
  const required = ["DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"];
  const missing = required.filter((v) => !process.env[v]);

  if (missing.length > 0) {
    console.error("MySQL 설정 오류. 누락된 환경변수:", missing.join(", "));
    return createDisconnectedDB();
  }

  try {
    const pool = mysql.createPool({
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
    });

    await pool.query("SELECT 1");
    console.log("MySQL 연결 성공:", process.env.DB_HOST, process.env.DB_NAME);

    const getRow = async (id: number) => {
      const [rows] = await pool.query("SELECT * FROM projects WHERE id = ?", [id]);
      return (rows as ProjectRow[])[0];
    };

    return {
      async listProjects() {
        const [rows] = await pool.query("SELECT * FROM projects ORDER BY id DESC");
        return (rows as ProjectRow[]).map(toProject);
      },
      async getProject(id) {
        const row = await getRow(id);
        return row ? toProject(row) : null;
      },
      async insertProject(p) {
        const [result] = await pool.query(
          `INSERT INTO projects
             (title, description, author, category, repo_url, demo_url, thumbnail_url, tags)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            p.title, p.description, p.author, p.category,
            p.repoUrl, p.demoUrl, p.thumbnailUrl, p.tags.join(","),
          ],
        );
        return (result as mysql.ResultSetHeader).insertId;
      },
      async deleteProject(id) {
        const [result] = await pool.query("DELETE FROM projects WHERE id = ?", [id]);
        return (result as mysql.ResultSetHeader).affectedRows > 0;
      },
      async incrementViews(id) {
        await pool.query("UPDATE projects SET views = views + 1 WHERE id = ?", [id]);
      },
      async changeLikes(id, delta) {
        await pool.query(
          "UPDATE projects SET likes = GREATEST(likes + ?, 0) WHERE id = ?",
          [delta, id],
        );
        const row = await getRow(id);
        return row ? Number(row.likes) : null;
      },
      isConnected: () => true,
    };
  } catch (error) {
    console.error("MySQL 연결 실패:", error);
    return createDisconnectedDB();
  }
}

// ── S3 ─────────────────────────────────────────────────
// projects/<id>.json 에 프로젝트 1개씩, meta/counter.json 에 마지막 id를 저장한다.
// S3에는 트랜잭션이 없어서, 이 프로세스 안에서 쓰기를 한 줄로 직렬화한다.

const PROJECT_PREFIX = "projects/";
const COUNTER_KEY = "meta/counter.json";

async function createS3DB(): Promise<DB> {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) {
    console.error("S3 설정 오류. 누락된 환경변수: S3_BUCKET");
    return createDisconnectedDB();
  }

  const s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });
  const keyOf = (id: number) => `${PROJECT_PREFIX}${id}.json`;

  const readJson = async <T>(key: string): Promise<T | null> => {
    try {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return JSON.parse((await res.Body!.transformToString("utf-8")) as string) as T;
    } catch (err) {
      if ((err as { name?: string }).name === "NoSuchKey") return null;
      throw err;
    }
  };
  const writeJson = (key: string, data: unknown) =>
    s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: JSON.stringify(data),
        ContentType: "application/json; charset=utf-8",
      }),
    );

  // 쓰기 직렬화 (같은 프로세스 내 read-modify-write 경합 방지)
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  try {
    await s3.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
    console.log("S3 연결 성공:", bucket);
  } catch (error) {
    console.error("S3 연결 실패:", error);
    return createDisconnectedDB();
  }

  const getProject = async (id: number) => {
    const p = await readJson<Project>(keyOf(id));
    return p ? { ...p, files: p.files ?? [] } : null;
  };

  return {
    async listProjects() {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const res = await s3.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: PROJECT_PREFIX,
            ContinuationToken: token,
          }),
        );
        for (const o of res.Contents ?? []) if (o.Key) keys.push(o.Key);
        token = res.NextContinuationToken;
      } while (token);

      const items = await Promise.all(keys.map((k) => readJson<Project>(k)));
      return items
        .filter((p): p is Project => p !== null)
        .map((p) => ({ ...p, files: p.files ?? [] }))
        .sort((a, b) => b.id - a.id);
    },
    getProject,
    insertProject: (input, files = []) =>
      serial(async () => {
        const counter = (await readJson<{ lastId: number }>(COUNTER_KEY)) ?? { lastId: 0 };
        const id = counter.lastId + 1;
        const project: Project = {
          ...input,
          id,
          likes: 0,
          views: 0,
          createdAt: new Date().toISOString(),
          files,
        };
        await writeJson(keyOf(id), project);
        await writeJson(COUNTER_KEY, { lastId: id });
        return id;
      }),
    deleteProject: (id) =>
      serial(async () => {
        if (!(await getProject(id))) return false;
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: keyOf(id) }));
        return true;
      }),
    incrementViews: (id) =>
      serial(async () => {
        const p = await getProject(id);
        if (p) await writeJson(keyOf(id), { ...p, views: p.views + 1 });
      }),
    changeLikes: (id, delta) =>
      serial(async () => {
        const p = await getProject(id);
        if (!p) return null;
        const likes = Math.max(p.likes + delta, 0);
        await writeJson(keyOf(id), { ...p, likes });
        return likes;
      }),
    isConnected: () => true,
  };
}

// ── Disconnected (fallback) ────────────────────────────

function createDisconnectedDB(): DB {
  const fail = () => Promise.reject(new Error("DB 미연결"));
  return {
    listProjects: fail,
    getProject: fail,
    insertProject: fail,
    deleteProject: fail,
    incrementViews: fail,
    changeLikes: fail,
    isConnected: () => false,
  };
}

// ── Factory ────────────────────────────────────────────

export async function createDB(): Promise<DB> {
  const dbType = process.env.DB_TYPE || "sqlite";
  console.log("DB 타입:", dbType);
  if (dbType === "mysql") return createMysqlDB();
  if (dbType === "s3") return createS3DB();
  return createSqliteDB();
}
