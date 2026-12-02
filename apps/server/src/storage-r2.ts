import type { StorageAdapter } from './storage';

/** Cloudflare R2 storage. R2 needs a known length for streamed bodies, so streams go through a FixedLengthStream. */
export function r2Storage(bucket: R2Bucket): StorageAdapter {
  const sized = (body: ReadableStream<Uint8Array>, size: number) => {
    const fixed = new FixedLengthStream(size);
    void body.pipeTo(fixed.writable).catch(() => undefined);
    return fixed.readable;
  };

  return {
    async put(key, body, { size, contentType }) {
      const value = body instanceof Uint8Array ? body : size != null ? sized(body, size) : body;
      const obj = await bucket.put(key, value, { httpMetadata: { contentType } });
      return obj?.size ?? size ?? 0;
    },
    async get(key, range) {
      const obj = await bucket.get(key, range ? { range: { offset: range.offset, length: range.length } } : undefined);
      return obj ? { body: obj.body, size: obj.size } : null;
    },
    async head(key) {
      const obj = await bucket.head(key);
      return obj ? obj.size : null;
    },
    async copy(from, to, contentType) {
      const src = await bucket.get(from);
      if (!src) throw new Error(`Missing file ${from}`);
      const obj = await bucket.put(to, sized(src.body, src.size), { httpMetadata: { contentType } });
      return obj?.size ?? src.size;
    },
    async remove(key) {
      await bucket.delete(key);
    },
    async createMultipart(key, contentType) {
      const up = await bucket.createMultipartUpload(key, { httpMetadata: { contentType } });
      return up.uploadId;
    },
    async uploadPart(key, uploadId, n, body, size) {
      const part = await bucket.resumeMultipartUpload(key, uploadId).uploadPart(n, sized(body, size));
      return part.etag;
    },
    async completeMultipart(key, uploadId, parts) {
      const obj = await bucket.resumeMultipartUpload(key, uploadId).complete(parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
      return obj.size;
    },
    async abortMultipart(key, uploadId) {
      await bucket.resumeMultipartUpload(key, uploadId).abort();
    },
  };
}
