import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env";
import { supabaseAdmin } from "../auth/admin";
import { retry, UpstreamError } from "../resilience";

/**
 * Object storage for uploaded documents. Paths are always generated server-side as
 * `<tenantId>/<documentId>/<sanitized filename>`; user input never chooses a path.
 */
export interface ObjectStorage {
  put(objectPath: string, data: Buffer, contentType: string): Promise<void>;
  get(objectPath: string): Promise<Buffer>;
  remove(objectPath: string): Promise<void>;
}

class SupabaseStorage implements ObjectStorage {
  constructor(private readonly bucket: string) {}

  async put(objectPath: string, data: Buffer, contentType: string) {
    // upsert=true makes the upload idempotent if a retry follows a lost response.
    await retry(
      async () => {
        const { error } = await supabaseAdmin()
          .storage.from(this.bucket)
          .upload(objectPath, data, { contentType, upsert: true });
        if (error) throw new UpstreamError(`Storage upload failed: ${error.message}`, undefined, true);
      },
      { retries: 2, baseMs: 300 },
    );
  }

  async get(objectPath: string): Promise<Buffer> {
    return retry(
      async () => {
        const { data, error } = await supabaseAdmin().storage.from(this.bucket).download(objectPath);
        if (error || !data) throw new UpstreamError(`Storage download failed: ${error?.message}`, undefined, true);
        return Buffer.from(await data.arrayBuffer());
      },
      { retries: 2, baseMs: 300 },
    );
  }

  async remove(objectPath: string) {
    const { error } = await supabaseAdmin().storage.from(this.bucket).remove([objectPath]);
    if (error) throw new UpstreamError(`Storage delete failed: ${error.message}`, undefined, true);
  }
}

/** Single-instance development storage on the local filesystem. */
class LocalStorage implements ObjectStorage {
  constructor(private readonly root: string) {}

  private resolve(objectPath: string): string {
    const full = path.resolve(this.root, objectPath);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage path");
    return full;
  }

  async put(objectPath: string, data: Buffer) {
    const full = this.resolve(objectPath);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
  }

  async get(objectPath: string) {
    return readFile(this.resolve(objectPath));
  }

  async remove(objectPath: string) {
    await rm(this.resolve(objectPath), { force: true });
  }
}

let instance: ObjectStorage | undefined;

export function storage(): ObjectStorage {
  if (!instance) {
    const e = env();
    instance = e.STORAGE_DRIVER === "local" ? new LocalStorage(e.STORAGE_LOCAL_DIR) : new SupabaseStorage(e.STORAGE_BUCKET);
  }
  return instance;
}
