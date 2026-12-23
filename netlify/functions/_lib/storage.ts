import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ApiError } from "./http";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_OBJECT_DOWNLOAD_BYTES = MAX_UPLOAD_BYTES + 1024;
const SIGNED_UPLOAD_TTL_SECONDS = 300;

export interface StorageAdapter {
  createSignedUploadUrl(
    key: string,
    contentType: string,
    byteSize: number
  ): Promise<{ url: string; expiresAt: string }>;
  headObjectSize?(key: string): Promise<number>;
  getObjectBuffer(key: string): Promise<Buffer>;
  putPublicObject(
    key: string,
    body: Buffer,
    contentType: string,
    cacheControl: string
  ): Promise<string>;
  deleteObjects(keys: string[]): Promise<void>;
}

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  rawBucket?: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
}

export class S3StorageAdapter implements StorageAdapter {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly rawBucket: string;
  private readonly publicBaseUrl: string;

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket;
    this.rawBucket = config.rawBucket?.trim() || config.bucket;
    this.publicBaseUrl = config.publicBaseUrl.replace(/\/+$/, "");
    this.client = new S3Client({
      region: config.region || "auto",
      endpoint: config.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  private bucketForKey(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    return cleanKey.startsWith("raw/") ? this.rawBucket : this.bucket;
  }

  async createSignedUploadUrl(
    key: string,
    contentType: string,
    byteSize: number
  ): Promise<{ url: string; expiresAt: string }> {
    if (!Number.isInteger(byteSize) || byteSize < 1) {
      throw new ApiError(
        400,
        "BAD_REQUEST",
        "Upload byteSize must be a positive integer."
      );
    }
    if (byteSize > MAX_UPLOAD_BYTES) {
      throw new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Image must be 5 MB (5,242,880 bytes) or smaller."
      );
    }

    const cleanKey = key.replace(/^\/+/, "");
    const command = new PutObjectCommand({
      Bucket: this.bucketForKey(cleanKey),
      Key: cleanKey,
      ContentType: contentType,
      ContentLength: byteSize,
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: SIGNED_UPLOAD_TTL_SECONDS,
      signableHeaders: new Set(["content-length"]),
    });
    const expiresAt = new Date(
      Date.now() + SIGNED_UPLOAD_TTL_SECONDS * 1000
    ).toISOString();
    return { url, expiresAt };
  }

  async headObjectSize(key: string): Promise<number> {
    const cleanKey = key.replace(/^\/+/, "");
    let response;
    try {
      response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketForKey(cleanKey),
          Key: cleanKey,
        })
      );
    } catch (err) {
      const s3Err = err as {
        name?: string;
        Code?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (
        s3Err?.name === "NoSuchKey" ||
        s3Err?.name === "NotFound" ||
        s3Err?.Code === "NoSuchKey" ||
        s3Err?.Code === "NotFound" ||
        s3Err?.$metadata?.httpStatusCode === 404
      ) {
        throw new ApiError(
          404,
          "NOT_FOUND",
          "Uploaded media object not found."
        );
      }
      throw err;
    }

    if (typeof response.ContentLength === "number") {
      if (response.ContentLength > MAX_OBJECT_DOWNLOAD_BYTES) {
        throw new ApiError(
          413,
          "PAYLOAD_TOO_LARGE",
          "Uploaded object exceeds the 5 MB limit."
        );
      }
      return response.ContentLength;
    }

    return 0;
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const cleanKey = key.replace(/^\/+/, "");
    await this.headObjectSize(cleanKey);

    let response;
    try {
      response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucketForKey(cleanKey),
          Key: cleanKey,
        })
      );
    } catch (err) {
      const s3Err = err as {
        name?: string;
        Code?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (
        s3Err?.name === "NoSuchKey" ||
        s3Err?.Code === "NoSuchKey" ||
        s3Err?.$metadata?.httpStatusCode === 404
      ) {
        throw new ApiError(
          404,
          "NOT_FOUND",
          "Uploaded media object not found."
        );
      }
      throw err;
    }

    if (
      typeof response.ContentLength === "number" &&
      response.ContentLength > MAX_OBJECT_DOWNLOAD_BYTES
    ) {
      throw new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Uploaded object exceeds the 5 MB limit."
      );
    }

    const body = response.Body;
    if (!body) {
      throw new ApiError(404, "NOT_FOUND", "Uploaded media object is empty.");
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;

    if (Symbol.asyncIterator in (body as object)) {
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_OBJECT_DOWNLOAD_BYTES) {
          const destroyable = body as { destroy?: () => void };
          if (typeof destroyable.destroy === "function") {
            destroyable.destroy();
          }
          throw new ApiError(
            413,
            "PAYLOAD_TOO_LARGE",
            "Uploaded object exceeds the 5 MB limit."
          );
        }
        chunks.push(buf);
      }
      return Buffer.concat(chunks, totalBytes);
    }

    if (
      typeof (body as { transformToByteArray?: () => Promise<Uint8Array> })
        .transformToByteArray === "function"
    ) {
      const arr = await (
        body as { transformToByteArray: () => Promise<Uint8Array> }
      ).transformToByteArray();
      if (arr.byteLength > MAX_OBJECT_DOWNLOAD_BYTES) {
        throw new ApiError(
          413,
          "PAYLOAD_TOO_LARGE",
          "Uploaded object exceeds the 5 MB limit."
        );
      }
      return Buffer.from(arr);
    }

    throw new ApiError(
      500,
      "INTERNAL_ERROR",
      "Unsupported storage response stream."
    );
  }

  async putPublicObject(
    key: string,
    body: Buffer,
    contentType: string,
    cacheControl: string
  ): Promise<string> {
    const cleanKey = key.replace(/^\/+/, "");
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      })
    );
    return `${this.publicBaseUrl}/${cleanKey}`;
  }

  async deleteObjects(keys: string[]): Promise<void> {
    const uniqueKeys = Array.from(
      new Set(keys.map((k) => k.trim().replace(/^\/+/, "")).filter(Boolean))
    );
    if (uniqueKeys.length === 0) return;

    const keysByBucket = new Map<string, string[]>();
    for (const key of uniqueKeys) {
      const targetBucket = this.bucketForKey(key);
      const list = keysByBucket.get(targetBucket);
      if (list) {
        list.push(key);
      } else {
        keysByBucket.set(targetBucket, [key]);
      }
    }

    for (const [targetBucket, bucketKeys] of keysByBucket.entries()) {
      for (let i = 0; i < bucketKeys.length; i += 1000) {
        const batch = bucketKeys.slice(i, i + 1000);
        try {
          const res = await this.client.send(
            new DeleteObjectsCommand({
              Bucket: targetBucket,
              Delete: {
                Objects: batch.map((Key) => ({ Key })),
                Quiet: true,
              },
            })
          );
          const unexpected = (res.Errors ?? []).filter(
            (e) => e.Code && e.Code !== "NoSuchKey"
          );
          if (unexpected.length > 0) {
            throw new Error(
              `Failed to delete storage objects: ${unexpected
                .map((e) => `${e.Key}:${e.Code}`)
                .join(", ")}`
            );
          }
        } catch (err) {
          const s3Err = err as { name?: string; Code?: string };
          if (s3Err?.name === "NoSuchKey" || s3Err?.Code === "NoSuchKey") {
            continue;
          }
          throw err;
        }
      }
    }
  }
}

let testAdapter: StorageAdapter | null = null;
let cachedAdapter: S3StorageAdapter | null = null;
let cachedConfigKey: string | null = null;

export function setStorageAdapterForTests(
  adapter: StorageAdapter | null
): void {
  testAdapter = adapter;
}

export function getStorageAdapter(): StorageAdapter {
  if (testAdapter) {
    return testAdapter;
  }

  const endpoint =
    (process.env.STORAGE_S3_ENDPOINT || process.env.AWS_ENDPOINT_URL_S3)?.trim() || "";
  const region =
    (process.env.STORAGE_S3_REGION || process.env.AWS_REGION)?.trim() || "auto";
  const bucket = process.env.STORAGE_BUCKET?.trim() || "corkfolk-media";
  const configuredRawBucket = process.env.STORAGE_RAW_BUCKET?.trim();
  if (!configuredRawBucket && process.env.CORKFOLK_DEV !== "1") {
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Raw upload storage bucket (STORAGE_RAW_BUCKET) is not configured."
    );
  }
  const rawBucket =
    configuredRawBucket ||
    (bucket === "corkfolk-media" ? "corkfolk-raw" : bucket);
  const accessKeyId =
    (process.env.STORAGE_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID)?.trim() || "";
  const secretAccessKey =
    (process.env.STORAGE_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY)?.trim() || "";
  const publicBaseUrl =
    process.env.STORAGE_PUBLIC_BASE_URL?.trim() ||
    (endpoint && bucket ? `${endpoint.replace(/\/+$/, "")}/${bucket}` : "");

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Object storage is not configured."
    );
  }

  const configKey = `${endpoint}|${region}|${bucket}|${rawBucket}|${accessKeyId}|${publicBaseUrl}`;
  if (!cachedAdapter || cachedConfigKey !== configKey) {
    cachedAdapter = new S3StorageAdapter({
      endpoint,
      region,
      bucket,
      rawBucket,
      accessKeyId,
      secretAccessKey,
      publicBaseUrl,
    });
    cachedConfigKey = configKey;
  }

  return cachedAdapter;
}
