/**
 * Artwork storage drivers (S3/R2 presigned URLs + local-disk dev fallback).
 *
 * Uploads go straight from the browser to storage — never through a function
 * body — so 64 MB PDFs work on Vercel. Each driver exposes:
 *  - `init(key, meta)`       → the URL the browser PUTs the PDF to
 *  - `verify(key)`           → the stored object's size + first bytes
 *  - `delete(key)`           → removes a rejected/abandoned object (best effort)
 *  - `listKeys(prefix)`      → lists stored keys under a prefix (for the sweep)
 *  - `createDownloadUrl(key)`→ a short-lived operator download URL
 *
 * Driver selection:
 *  - S3 env present        → S3/R2 (private bucket, presigned PUT/GET)
 *  - otherwise, dev/test   → local disk under `media/print-files`
 *  - otherwise (production without S3) → unavailable (the UI says to email)
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isValidStorageKey } from "./uploads";

export type UploadStorageMode = "s3" | "local" | "unavailable";

export type S3Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
};

export type UploadInitResult = {
  url: string;
};

export type UploadVerifyResult = {
  size: number;
  head: Uint8Array;
};

export type UploadDriver = {
  kind: UploadStorageMode;
  init(
    key: string,
    meta: { contentType: string; size: number }
  ): Promise<UploadInitResult>;
  verify(key: string): Promise<UploadVerifyResult | null>;
  /**
   * Writes bytes directly to storage under `key` (used by the operator-only
   * server-side admin artwork upload). Customer uploads use `init` +
   * `verify` instead so the file bytes never pass through the app.
   */
  put(
    key: string,
    bytes: Uint8Array,
    meta: { contentType: string }
  ): Promise<void>;
  /**
   * Best-effort removal of a stored object that failed finalize verification
   * (oversize, size mismatch, not a PDF). Optional so older/stub drivers that
   * cannot delete still satisfy the interface.
   */
  delete?(key: string): Promise<void>;
  /** List stored keys under a prefix (for the stale-object sweep). */
  listKeys(prefix: string): Promise<{ key: string; lastModified: number }[]>;
  createDownloadUrl(key: string): Promise<string | null>;
};

/** The presigned PUT URL expires after 10 minutes — short enough that an
 * abandoned init cannot be used to upload to the bucket indefinitely. */
export const PRESIGNED_PUT_EXPIRY_SECONDS = 600;

/** S3 is configured only when every credential is present. */
export function resolveS3Config(
  env: Record<string, string | undefined> = process.env
): S3Config | null {
  const endpoint = env.S3_ENDPOINT;
  const bucket = env.S3_BUCKET;
  const accessKeyId = env.S3_ACCESS_KEY_ID;
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY;
  if (endpoint && bucket && accessKeyId && secretAccessKey) {
    return {
      endpoint,
      bucket,
      accessKeyId,
      secretAccessKey,
      region: env.S3_REGION || "auto",
    };
  }
  return null;
}

/** Local disk is the dev/test fallback; production is ephemeral without S3. */
export function isLocalDiskEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.NODE_ENV !== "production";
}

export function resolveUploadStorageMode(
  env: Record<string, string | undefined> = process.env
): UploadStorageMode {
  if (resolveS3Config(env)) return "s3";
  if (isLocalDiskEnabled(env)) return "local";
  return "unavailable";
}

export function createS3Client(config: S3Config): S3Client {
  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // R2 (and most S3-compatible providers) require path-style addressing.
    forcePathStyle: true,
  });
}

/** A structural subset of `S3Client` so tests can stub `send` + the signer. */
export type S3ClientLike = {
  send: (command: unknown) => Promise<unknown>;
};

type Signer = (
  client: S3ClientLike,
  command: unknown,
  options: { expiresIn: number }
) => Promise<string>;

export type S3DriverDeps = {
  client: S3ClientLike;
  bucket: string;
  signPut?: Signer;
  signGet?: Signer;
};

function s3EpochMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return Date.parse(value);
  return 0;
}

function nextContinuationToken(listed: unknown): string | undefined {
  const token = (listed as { NextContinuationToken?: unknown })
    .NextContinuationToken;
  return typeof token === "string" ? token : undefined;
}

function collectS3ListEntries(contents: unknown) {
  const results: { key: string; lastModified: number }[] = [];
  for (const entry of (contents ?? []) as {
    Key?: unknown;
    LastModified?: unknown;
  }[]) {
    if (typeof entry.Key !== "string") continue;
    results.push({
      key: entry.Key,
      lastModified: s3EpochMs(entry.LastModified),
    });
  }
  return results;
}

function isNotFoundS3Error(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as {
    name?: unknown;
    Code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  if (candidate.name === "NotFound" || candidate.name === "NoSuchKey") {
    return true;
  }
  if (candidate.Code === "NotFound" || candidate.Code === "NoSuchKey") {
    return true;
  }
  return candidate.$metadata?.httpStatusCode === 404;
}

export function createS3UploadDriver(deps: S3DriverDeps): UploadDriver {
  const signPut: Signer =
    deps.signPut ??
    ((client, command, options) =>
      getSignedUrl(client as S3Client, command as PutObjectCommand, options));
  const signGet: Signer =
    deps.signGet ??
    ((client, command, options) =>
      getSignedUrl(client as S3Client, command as GetObjectCommand, options));

  return {
    kind: "s3",
    async init(key, meta) {
      const command = new PutObjectCommand({
        Bucket: deps.bucket,
        Key: key,
        ContentType: meta.contentType,
        ContentLength: meta.size,
      });
      const url = await signPut(deps.client, command, {
        expiresIn: PRESIGNED_PUT_EXPIRY_SECONDS,
      });
      return { url };
    },
    async verify(key) {
      let head: unknown;
      try {
        head = await deps.client.send(
          new HeadObjectCommand({ Bucket: deps.bucket, Key: key })
        );
      } catch (err) {
        if (isNotFoundS3Error(err)) return null;
        throw err;
      }
      const size = (head as { ContentLength?: number }).ContentLength ?? 0;
      let ranged: unknown;
      try {
        ranged = await deps.client.send(
          new GetObjectCommand({
            Bucket: deps.bucket,
            Key: key,
            Range: "bytes=0-4",
          })
        );
      } catch (err) {
        if (isNotFoundS3Error(err)) return null;
        throw err;
      }
      const headBytes = await bodyToBytes((ranged as { Body?: unknown }).Body);
      return { size, head: headBytes };
    },
    async put(key, bytes, meta) {
      await deps.client.send(
        new PutObjectCommand({
          Bucket: deps.bucket,
          Key: key,
          Body: bytes,
          ContentType: meta.contentType,
          ContentLength: bytes.byteLength,
        })
      );
    },
    async delete(key) {
      await deps.client.send(
        new DeleteObjectCommand({ Bucket: deps.bucket, Key: key })
      );
    },
    async listKeys(prefix) {
      const results: { key: string; lastModified: number }[] = [];
      let continuationToken: string | undefined;
      do {
        const listed = await deps.client.send(
          new ListObjectsV2Command({
            Bucket: deps.bucket,
            Prefix: prefix,
            ...(continuationToken
              ? { ContinuationToken: continuationToken }
              : {}),
          })
        );
        const contents = (listed as { Contents?: unknown }).Contents;
        results.push(...collectS3ListEntries(contents));
        continuationToken = nextContinuationToken(listed);
      } while (continuationToken);
      return results;
    },
    async createDownloadUrl(key) {
      const command = new GetObjectCommand({ Bucket: deps.bucket, Key: key });
      return signGet(deps.client, command, { expiresIn: 900 });
    },
  };
}

export type LocalDriverDeps = {
  /** Absolute root; the storage key is joined beneath it. */
  rootDir: string;
  basePutPath?: string;
};

const LOCAL_PUT_PATH = "/api/storefront/uploads/local";

/** Absolute on-disk root for the local driver (`media/print-files/<key>`). */
export function localStorageRoot(): string {
  return path.join(process.cwd(), "media");
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

export function createLocalUploadDriver(deps: LocalDriverDeps): UploadDriver {
  const putPath = deps.basePutPath ?? LOCAL_PUT_PATH;
  return {
    kind: "local",
    async init(key) {
      return { url: `${putPath}/${key}` };
    },
    async verify(key) {
      if (!isValidStorageKey(key)) return null;
      const filePath = path.join(deps.rootDir, key);
      const stat = await fs.stat(filePath).catch((err: unknown) => {
        if (isEnoent(err)) return null;
        throw err;
      });
      if (!stat?.isFile()) return null;
      const head = await readHeadBytes(filePath, 5);
      return { size: stat.size, head };
    },
    async put(key, bytes) {
      if (!isValidStorageKey(key)) {
        throw new Error("invalid storage key");
      }
      const root = path.resolve(deps.rootDir);
      const filePath = path.resolve(root, key);
      if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        throw new Error("invalid storage key");
      }
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, bytes);
    },
    async delete(key) {
      if (!isValidStorageKey(key)) return;
      const filePath = path.join(deps.rootDir, key);
      await fs.unlink(filePath).catch(() => undefined);
    },
    async listKeys(prefix) {
      const base = path.join(deps.rootDir, prefix);
      const results: { key: string; lastModified: number }[] = [];
      const walk = async (dir: string): Promise<void> => {
        const entries = await fs
          .readdir(dir, { withFileTypes: true })
          .catch(() => []);
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(full);
          } else if (entry.isFile()) {
            const stat = await fs.stat(full).catch(() => null);
            const relative = path.relative(deps.rootDir, full);
            results.push({
              key: relative.split(path.sep).join("/"),
              lastModified: stat?.mtimeMs ?? 0,
            });
          }
        }
      };
      await walk(base);
      return results;
    },
    async createDownloadUrl() {
      // Local files are streamed by the download route; there is no public URL.
      return null;
    },
  };
}

async function readHeadBytes(
  filePath: string,
  length: number
): Promise<Uint8Array> {
  const handle = await fs.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return new Uint8Array(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

async function bodyToBytes(body: unknown): Promise<Uint8Array> {
  if (body == null) return new Uint8Array();
  if (body instanceof Uint8Array) return body;
  const arrayBufferFn = (body as { arrayBuffer?: unknown }).arrayBuffer;
  if (typeof arrayBufferFn === "function") {
    const buffer = await (
      body as { arrayBuffer(): Promise<ArrayBuffer> }
    ).arrayBuffer();
    return new Uint8Array(buffer);
  }
  if (typeof body === "object" && Symbol.asyncIterator in Object(body)) {
    const chunks: Uint8Array[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      chunks.push(
        chunk instanceof Uint8Array
          ? chunk
          : new Uint8Array(chunk as ArrayBuffer)
      );
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
  return new Uint8Array();
}

export function resolveUploadDriver(
  env: Record<string, string | undefined> = process.env
): UploadDriver | null {
  const mode = resolveUploadStorageMode(env);
  if (mode === "s3") {
    const config = resolveS3Config(env);
    if (!config) return null;
    return createS3UploadDriver({
      client: createS3Client(config) as unknown as S3ClientLike,
      bucket: config.bucket,
    });
  }
  if (mode === "local") {
    return createLocalUploadDriver({ rootDir: localStorageRoot() });
  }
  return null;
}
