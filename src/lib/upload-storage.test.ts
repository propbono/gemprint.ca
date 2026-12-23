import {
  GetObjectCommand,
  HeadObjectCommand,
  type PutObjectCommand,
} from "@aws-sdk/client-s3";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { isPdfMagicBytes } from "./uploads";
import {
  createLocalUploadDriver,
  createS3Client,
  createS3UploadDriver,
  resolveUploadStorageMode,
  type S3ClientLike,
} from "./upload-storage";

describe("resolveUploadStorageMode", () => {
  it("is s3 when the S3 env is present", () => {
    expect(
      resolveUploadStorageMode({
        S3_ENDPOINT: "https://x.r2.cloudflarestorage.com",
        S3_BUCKET: "bucket",
        S3_ACCESS_KEY_ID: "id",
        S3_SECRET_ACCESS_KEY: "secret",
        NODE_ENV: "production",
      })
    ).toBe("s3");
  });

  it("is local in dev/test without S3 env", () => {
    expect(resolveUploadStorageMode({ NODE_ENV: "test" })).toBe("local");
    expect(resolveUploadStorageMode({ NODE_ENV: "development" })).toBe("local");
  });

  it("is unavailable in production without S3 env", () => {
    expect(resolveUploadStorageMode({ NODE_ENV: "production" })).toBe(
      "unavailable"
    );
  });
});

describe("createS3UploadDriver", () => {
  it("builds a presigned PUT command and returns its URL", async () => {
    const client = { send: vi.fn() };
    let captured: PutObjectCommand | undefined;
    const signPut = vi.fn(async (_client: unknown, command: unknown) => {
      captured = command as PutObjectCommand;
      return "https://presigned.example/upload";
    });

    const driver = createS3UploadDriver({
      client,
      bucket: "my-bucket",
      signPut,
    });
    const result = await driver.init("print-files/2026/12/x.pdf", {
      contentType: "application/pdf",
      size: 12345,
    });

    expect(result.url).toBe("https://presigned.example/upload");
    expect(signPut).toHaveBeenCalledTimes(1);
    expect(captured?.input).toMatchObject({
      Bucket: "my-bucket",
      Key: "print-files/2026/12/x.pdf",
      ContentType: "application/pdf",
      ContentLength: 12345,
    });
  });

  it("verifies an object via head + ranged get", async () => {
    const client = {
      send: vi.fn(async (command: unknown) => {
        if (command instanceof HeadObjectCommand) return { ContentLength: 8 };
        if (command instanceof GetObjectCommand) {
          return { Body: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]) };
        }
        return {};
      }),
    };
    const driver = createS3UploadDriver({ client, bucket: "b" });
    const verified = await driver.verify("print-files/2026/12/x.pdf");
    expect(verified?.size).toBe(8);
    expect(isPdfMagicBytes(verified?.head ?? new Uint8Array())).toBe(true);
  });

  it("returns null when the object is missing", async () => {
    const client = {
      send: vi.fn(async () => {
        throw Object.assign(new Error("Not Found"), {
          name: "NotFound",
          $metadata: { httpStatusCode: 404 },
        });
      }),
    };
    const driver = createS3UploadDriver({ client, bucket: "b" });
    expect(await driver.verify("print-files/2026/12/x.pdf")).toBeNull();
  });

  it("throws on a transient head failure instead of reporting not-found", async () => {
    const client = {
      send: vi.fn(async () => {
        throw new Error("network down");
      }),
    };
    const driver = createS3UploadDriver({ client, bucket: "b" });
    await expect(driver.verify("print-files/2026/12/x.pdf")).rejects.toThrow(
      "network down"
    );
  });

  it("throws when the ranged magic-byte read fails after a successful head", async () => {
    const client = {
      send: vi.fn(async (command: unknown) => {
        if (command instanceof HeadObjectCommand) return { ContentLength: 8 };
        throw new Error("transient get failure");
      }),
    };
    const driver = createS3UploadDriver({ client, bucket: "b" });
    await expect(driver.verify("print-files/2026/12/x.pdf")).rejects.toThrow(
      "transient get failure"
    );
  });

  it("puts bytes server-side with PutObjectCommand", async () => {
    const send = vi.fn(async (_command: unknown) => ({}));
    const client = { send };
    const driver = createS3UploadDriver({ client, bucket: "my-bucket" });
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    await driver.put("print-files/2026/12/x.pdf", bytes, {
      contentType: "application/pdf",
    });
    const command = send.mock.calls[0][0] as PutObjectCommand;
    expect(command.input).toMatchObject({
      Bucket: "my-bucket",
      Key: "print-files/2026/12/x.pdf",
      Body: bytes,
      ContentType: "application/pdf",
      ContentLength: bytes.byteLength,
    });
  });

  it("generates a real presigned URL offline with a stubbed S3 config", async () => {
    const client = createS3Client({
      endpoint: "https://example.r2.cloudflarestorage.com",
      bucket: "bucket",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
      region: "auto",
    });
    const driver = createS3UploadDriver({
      client: client as unknown as S3ClientLike,
      bucket: "bucket",
    });
    const result = await driver.init("print-files/2026/12/x.pdf", {
      contentType: "application/pdf",
      size: 12345,
    });
    expect(result.url).toMatch(/^https:\/\//);
    expect(result.url).toContain("example.r2.cloudflarestorage.com/bucket/");
    expect(result.url).toContain("X-Amz-Signature");
  });
});

describe("createLocalUploadDriver", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }))
    );
  });

  async function makeDriver() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "upload-driver-"));
    tempDirs.push(root);
    return { root, driver: createLocalUploadDriver({ rootDir: root }) };
  }

  it("returns the local PUT route from init", async () => {
    const { driver } = await makeDriver();
    const result = await driver.init("print-files/2026/12/x.pdf", {
      contentType: "application/pdf",
      size: 8,
    });
    expect(result.url).toBe(
      "/api/storefront/uploads/local/print-files/2026/12/x.pdf"
    );
  });

  it("round-trips a written PDF through verify", async () => {
    const { root, driver } = await makeDriver();
    const key = "print-files/2026/12/roundtrip.pdf";
    const filePath = path.join(root, key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const pdf = new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x32, 0x33,
    ]);
    await fs.writeFile(filePath, pdf);

    const verified = await driver.verify(key);
    expect(verified?.size).toBe(8);
    expect(isPdfMagicBytes(verified?.head ?? new Uint8Array())).toBe(true);
  });

  it("returns null for a missing or invalid key", async () => {
    const { driver } = await makeDriver();
    expect(await driver.verify("print-files/2026/12/missing.pdf")).toBeNull();
    expect(await driver.verify("../../etc/passwd")).toBeNull();
  });

  it("has no public download URL", async () => {
    const { driver } = await makeDriver();
    expect(
      await driver.createDownloadUrl("print-files/2026/12/x.pdf")
    ).toBeNull();
  });

  it("writes bytes directly with put and validates the key", async () => {
    const { root, driver } = await makeDriver();
    const key = "print-files/2026/12/operator.pdf";
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
    await driver.put(key, pdf, { contentType: "application/pdf" });
    const stored = await fs.readFile(path.join(root, key));
    expect(new Uint8Array(stored)).toEqual(pdf);
    const verified = await driver.verify(key);
    expect(verified?.size).toBe(pdf.length);

    await expect(
      driver.put("../escape.pdf", pdf, { contentType: "application/pdf" })
    ).rejects.toThrow("invalid storage key");
  });
});
