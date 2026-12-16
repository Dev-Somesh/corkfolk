import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import neonConfig from "../neon";

const sendMock = vi.fn();
const getSignedUrlMock = vi.fn();

vi.mock("@aws-sdk/client-s3", async () => {
  const actual =
    await vi.importActual<typeof import("@aws-sdk/client-s3")>(
      "@aws-sdk/client-s3"
    );
  class MockS3Client {
    send = sendMock;
  }
  return {
    ...actual,
    S3Client: MockS3Client,
  };
});

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: (...args: unknown[]) => getSignedUrlMock(...args),
}));

import {
  getStorageAdapter,
  S3StorageAdapter,
  setStorageAdapterForTests,
} from "../netlify/functions/_lib/storage";

const BASE_ENV = {
  STORAGE_S3_ENDPOINT: "https://storage.example.test",
  STORAGE_S3_REGION: "us-east-2",
  STORAGE_ACCESS_KEY_ID: "test-key",
  STORAGE_SECRET_ACCESS_KEY: "test-secret",
  STORAGE_PUBLIC_BASE_URL: "https://cdn.example.test",
};

describe("B1: private raw/ bucket routing", () => {
  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    "STORAGE_S3_ENDPOINT",
    "STORAGE_S3_REGION",
    "STORAGE_BUCKET",
    "STORAGE_RAW_BUCKET",
    "STORAGE_ACCESS_KEY_ID",
    "STORAGE_SECRET_ACCESS_KEY",
    "STORAGE_PUBLIC_BASE_URL",
    "AWS_ENDPOINT_URL_S3",
    "AWS_REGION",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
  ];

  beforeEach(() => {
    setStorageAdapterForTests(null);
    sendMock.mockReset();
    getSignedUrlMock.mockReset();
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    Object.assign(process.env, BASE_ENV);
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = savedEnv[k];
      }
    }
  });

  it("declares corkfolk-raw as private and corkfolk-media as public_read in neon.ts", () => {
    const config = neonConfig as {
      buckets?: Record<string, { access?: string }>;
    };
    expect(config.buckets?.["corkfolk-media"]?.access).toBe("public_read");
    expect(config.buckets?.["corkfolk-raw"]?.access).toBe("private");
  });

  it("routes raw/ keys to rawBucket and public/ keys to public bucket", async () => {
    const adapter = new S3StorageAdapter({
      endpoint: BASE_ENV.STORAGE_S3_ENDPOINT,
      region: BASE_ENV.STORAGE_S3_REGION,
      bucket: "corkfolk-media",
      rawBucket: "corkfolk-raw",
      accessKeyId: BASE_ENV.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: BASE_ENV.STORAGE_SECRET_ACCESS_KEY,
      publicBaseUrl: BASE_ENV.STORAGE_PUBLIC_BASE_URL,
    });

    getSignedUrlMock.mockResolvedValueOnce("https://signed.example.test/raw");
    const signed = await adapter.createSignedUploadUrl(
      "raw/board-1/media-1",
      "image/jpeg",
      1024
    );
    expect(signed.url).toBe("https://signed.example.test/raw");
    const putCmd = getSignedUrlMock.mock.calls[0][1] as {
      input: { Bucket: string; Key: string };
    };
    expect(putCmd.input.Bucket).toBe("corkfolk-raw");
    expect(putCmd.input.Key).toBe("raw/board-1/media-1");

    sendMock.mockResolvedValueOnce({
      Body: {
        transformToByteArray: async () => new Uint8Array([1, 2, 3]),
      },
    });
    const rawBuf = await adapter.getObjectBuffer("raw/board-1/media-1");
    expect(rawBuf).toEqual(Buffer.from([1, 2, 3]));
    expect(sendMock.mock.calls[0][0].input.Bucket).toBe("corkfolk-raw");

    sendMock.mockResolvedValueOnce({});
    const pubUrl = await adapter.putPublicObject(
      "public/board-1/media-1/display.webp",
      Buffer.from("webp"),
      "image/webp",
      "public, max-age=300"
    );
    expect(pubUrl).toBe(
      "https://cdn.example.test/public/board-1/media-1/display.webp"
    );
    expect(sendMock.mock.calls[1][0].input.Bucket).toBe("corkfolk-media");

    sendMock.mockResolvedValue({ Errors: [] });
    await adapter.deleteObjects([
      "raw/board-1/media-1",
      "public/board-1/media-1/display.webp",
      "public/board-1/media-1/thumb.webp",
    ]);

    const deleteCalls = sendMock.mock.calls.slice(2).map((c) => c[0].input);
    expect(deleteCalls).toHaveLength(2);
    const byBucket = new Map(
      deleteCalls.map((d) => [
        d.Bucket as string,
        (d.Delete.Objects as Array<{ Key: string }>).map((o) => o.Key),
      ])
    );
    expect(byBucket.get("corkfolk-raw")).toEqual(["raw/board-1/media-1"]);
    expect(byBucket.get("corkfolk-media")).toEqual([
      "public/board-1/media-1/display.webp",
      "public/board-1/media-1/thumb.webp",
    ]);
  });

  it("defaults rawBucket to corkfolk-raw when STORAGE_BUCKET is corkfolk-media, or same bucket for custom R2 bucket", async () => {
    getSignedUrlMock.mockResolvedValue("https://signed.example.test/upload");

    // Case 1: STORAGE_BUCKET unset -> defaults to corkfolk-media + corkfolk-raw
    await getStorageAdapter().createSignedUploadUrl(
      "raw/b1/m1",
      "image/png",
      512
    );
    expect(
      (getSignedUrlMock.mock.calls[0][1] as { input: { Bucket: string } }).input
        .Bucket
    ).toBe("corkfolk-raw");

    // Case 2: Single-bucket R2/custom endpoint without STORAGE_RAW_BUCKET -> same bucket
    process.env.STORAGE_BUCKET = "my-r2-bucket";
    await getStorageAdapter().createSignedUploadUrl(
      "raw/b1/m2",
      "image/png",
      512
    );
    expect(
      (getSignedUrlMock.mock.calls[1][1] as { input: { Bucket: string } }).input
        .Bucket
    ).toBe("my-r2-bucket");

    // Case 3: Explicit STORAGE_RAW_BUCKET overrides default
    process.env.STORAGE_RAW_BUCKET = "my-r2-raw";
    await getStorageAdapter().createSignedUploadUrl(
      "raw/b1/m3",
      "image/png",
      512
    );
    expect(
      (getSignedUrlMock.mock.calls[2][1] as { input: { Bucket: string } }).input
        .Bucket
    ).toBe("my-r2-raw");
  });
});
