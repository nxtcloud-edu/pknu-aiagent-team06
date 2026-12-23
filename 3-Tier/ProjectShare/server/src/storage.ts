import crypto from "crypto";
import {
  S3Client,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type FileKind = "video" | "image" | "pdf" | "doc" | "html";

export interface StoredFile {
  key: string;
  name: string;
  size: number;
  kind: FileKind;
  contentType: string;
  /** 목록 카드에 쓸 대표 이미지 (이미지 파일 중 최대 1개, 없으면 첫 이미지를 쓴다) */
  cover?: boolean;
  /** 이 파일을 보여줄 탭. 지정하면 자동 모드에서도 지정한 탭에만 표시된다 */
  showIn?: ("design" | "run")[];
}

export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_FILE_SIZE = 500 * 1024 * 1024;
export const MAX_FILES = 10;
/** 화면에서 바로 보여줄 텍스트(.md) 파일의 최대 크기 */
export const MAX_TEXT_PREVIEW = 512 * 1024;

const TYPES: Record<string, { kind: FileKind; type: string }> = {
  mp4: { kind: "video", type: "video/mp4" },
  mov: { kind: "video", type: "video/quicktime" },
  webm: { kind: "video", type: "video/webm" },
  m4v: { kind: "video", type: "video/x-m4v" },
  png: { kind: "image", type: "image/png" },
  jpg: { kind: "image", type: "image/jpeg" },
  jpeg: { kind: "image", type: "image/jpeg" },
  gif: { kind: "image", type: "image/gif" },
  webp: { kind: "image", type: "image/webp" },
  pdf: { kind: "pdf", type: "application/pdf" },
  doc: { kind: "doc", type: "application/msword" },
  docx: { kind: "doc", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  ppt: { kind: "doc", type: "application/vnd.ms-powerpoint" },
  pptx: { kind: "doc", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  xls: { kind: "doc", type: "application/vnd.ms-excel" },
  xlsx: { kind: "doc", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  txt: { kind: "doc", type: "text/plain; charset=utf-8" },
  md: { kind: "doc", type: "text/markdown; charset=utf-8" },
  html: { kind: "html", type: "text/html; charset=utf-8" },
  htm: { kind: "html", type: "text/html; charset=utf-8" },
};

export const KEY_PATTERN = /^files\/[a-f0-9]{32}\/file\.[a-z0-9]{1,5}$/;

export const extOf = (name: string): string =>
  (name.split(".").pop() || "").toLowerCase();

export const kindOfName = (name: string): FileKind | null =>
  TYPES[extOf(name)]?.kind ?? null;

export interface Storage {
  init(name: string, size: number): Promise<{ key: string; uploadId: string; token: string; partSize: number } | { error: string }>;
  uploadPart(key: string, uploadId: string, partNumber: number, body: Buffer): Promise<string>;
  complete(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void>;
  abort(key: string, uploadId?: string): Promise<void>;
  verifyToken(key: string, token: unknown): boolean;
  describe(key: string, name: string): Promise<StoredFile | null>;
  signUrl(file: StoredFile): Promise<string>;
  /** 텍스트 파일 내용을 읽는다. 최대 크기를 넘으면 null */
  readText(key: string, maxBytes: number): Promise<string | null>;
  /** 파일 앞부분(최대 maxBytes)만 읽는다 (큰 HTML 파일 요약용) */
  readHead(key: string, maxBytes: number): Promise<string>;
  deleteFiles(keys: string[]): Promise<void>;
}

export function createStorage(bucket: string, region: string): Storage {
  const s3 = new S3Client({ region });
  const secret = process.env.UPLOAD_SECRET || crypto.randomBytes(32).toString("hex");
  const tokenOf = (key: string) =>
    crypto.createHmac("sha256", secret).update(key).digest("hex");

  return {
    async init(name, size) {
      const t = TYPES[extOf(name)];
      if (!t) return { error: "지원하지 않는 파일 형식입니다" };
      if (!Number.isFinite(size) || size <= 0 || size > MAX_FILE_SIZE) {
        return { error: `파일 크기는 1바이트 이상 ${MAX_FILE_SIZE / 1024 / 1024}MB 이하여야 합니다` };
      }
      const key = `files/${crypto.randomBytes(16).toString("hex")}/file.${extOf(name)}`;
      const res = await s3.send(
        new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: t.type }),
      );
      return { key, uploadId: res.UploadId!, token: tokenOf(key), partSize: PART_SIZE };
    },
    async uploadPart(key, uploadId, partNumber, body) {
      const res = await s3.send(
        new UploadPartCommand({
          Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber, Body: body,
        }),
      );
      return res.ETag!;
    },
    async complete(key, uploadId, parts) {
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
          },
        }),
      );
    },
    async abort(key, uploadId) {
      if (uploadId) {
        await s3.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
      } else {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      }
    },
    verifyToken(key, token) {
      if (typeof token !== "string") return false;
      const a = Buffer.from(tokenOf(key));
      const b = Buffer.from(token);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
    async describe(key, name) {
      const t = TYPES[extOf(key)];
      if (!t) return null;
      try {
        const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { key, name, size: Number(head.ContentLength ?? 0), kind: t.kind, contentType: t.type };
      } catch {
        return null;
      }
    },
    signUrl(file) {
      const disposition =
        file.kind === "doc"
          ? `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`
          : "inline";
      return getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: bucket,
          Key: file.key,
          ResponseContentDisposition: disposition,
        }),
        { expiresIn: 3600 },
      );
    },
    async readText(key, maxBytes) {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (Number(res.ContentLength ?? 0) > maxBytes) return null;
      return res.Body!.transformToString("utf-8");
    },
    async readHead(key, maxBytes) {
      const res = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${maxBytes - 1}` }),
      );
      return res.Body!.transformToString("utf-8");
    },
    async deleteFiles(keys) {
      await Promise.all(
        keys.map((k) => s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: k })).catch(() => undefined)),
      );
    },
  };
}
