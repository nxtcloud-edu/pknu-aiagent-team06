// SQLite(data.db) → S3 데이터 이전. 사용: npx tsx scripts/migrate-sqlite-to-s3.ts
// 대상 버킷에 이미 프로젝트가 있으면 덮어쓰지 않고 중단한다.
import "dotenv/config";
import BetterSqlite3 from "better-sqlite3";
import path from "path";
import { S3Client, PutObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

const bucket = process.env.S3_BUCKET;
if (!bucket) throw new Error("S3_BUCKET 환경변수가 필요합니다");
const dbPath = process.env.SQLITE_PATH || path.join(process.cwd(), "data.db");
const s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });

const toIso = (v: string) =>
  new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(" ", "T") + "Z").toISOString();

(async () => {
  const existing = await s3.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: "projects/", MaxKeys: 1 }),
  );
  if (existing.KeyCount) throw new Error(`s3://${bucket}/projects/ 에 이미 데이터가 있어 중단합니다`);

  const rows = new BetterSqlite3(dbPath, { readonly: true })
    .prepare("SELECT * FROM projects ORDER BY id")
    .all() as any[];

  const put = (Key: string, data: unknown) =>
    s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key,
        Body: JSON.stringify(data),
        ContentType: "application/json; charset=utf-8",
      }),
    );

  for (const r of rows) {
    await put(`projects/${r.id}.json`, {
      id: r.id,
      title: r.title,
      description: r.description,
      author: r.author,
      category: r.category,
      repoUrl: r.repo_url,
      demoUrl: r.demo_url,
      thumbnailUrl: r.thumbnail_url,
      tags: r.tags ? r.tags.split(",") : [],
      likes: r.likes,
      views: r.views,
      createdAt: toIso(r.created_at),
    });
  }
  await put("meta/counter.json", { lastId: Math.max(0, ...rows.map((r) => r.id)) });
  console.log(`${rows.length}개 프로젝트를 s3://${bucket} 로 이전했습니다`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
