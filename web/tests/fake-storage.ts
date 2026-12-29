/* A stand-in for Neon's file storage: the same addresses and rules, kept in memory. It refuses a wrong or old signature,
   a file of another size than the link was made for, and a browser when the bucket has not been told to allow it. */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { signedUrl } from '../lib/server/s3.ts';

const KEYS = { id: 'test-id', secret: 'test-secret', region: 'us-east-2' };

export async function startStorage(port = 0) {
  const buckets = new Map<string, { files: Map<string, Buffer>; cors: string }>();
  const server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      const body = Buffer.concat(parts);
      const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
      const [, name = '', key = ''] = url.pathname.split('/');
      const bucket = buckets.get(name);
      const allowed = bucket?.cors.includes('<AllowedMethod>PUT</AllowedMethod>') ? { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'PUT' } : {};
      const answer = (status: number, content: Buffer | string = '') => { response.writeHead(status, allowed); response.end(content); };
      if (request.method === 'OPTIONS') return answer('Access-Control-Allow-Origin' in allowed ? 200 : 403);
      const query = url.searchParams;
      const at = (query.get('X-Amz-Date') ?? '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
      const seconds = Number(query.get('X-Amz-Expires'));
      const size = query.get('X-Amz-SignedHeaders')?.includes('content-length') ? Number(request.headers['content-length']) : undefined;
      const plain = new URL(url.pathname, url);
      if (query.has('cors')) plain.searchParams.set('cors', '');
      if (Number.isNaN(Date.parse(at)) || Date.parse(at) + seconds * 1000 < Date.now()) return answer(403, 'expired');
      const expected = new URL(signedUrl({ method: request.method ?? '', url: plain, seconds, size, keys: KEYS, now: new Date(at) }));
      if (expected.searchParams.get('X-Amz-Signature') !== query.get('X-Amz-Signature')) return answer(403, 'SignatureDoesNotMatch');
      if (!key && request.method === 'PUT') {
        if (query.has('cors')) {
          if (!bucket || request.headers['content-md5'] !== createHash('md5').update(body).digest('base64')) return answer(400);
          bucket.cors = body.toString();
          return answer(200);
        }
        if (bucket) return answer(409, '<Code>BucketAlreadyOwnedByYou</Code>');
        buckets.set(name, { files: new Map(), cors: '' });
        return answer(200);
      }
      if (!bucket) return answer(404, '<Code>NoSuchBucket</Code>');
      if (request.method === 'PUT') { bucket.files.set(key, body); return answer(200); }
      if (request.method === 'DELETE') { bucket.files.delete(key); return answer(204); }
      const file = bucket.files.get(key);
      return file ? answer(200, file) : answer(404, '<Code>NoSuchKey</Code>');
    });
  });
  await new Promise<void>((ready) => { server.listen(port, '127.0.0.1', ready); });
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    env: { AWS_ENDPOINT_URL_S3: endpoint, AWS_REGION: KEYS.region, AWS_ACCESS_KEY_ID: KEYS.id, AWS_SECRET_ACCESS_KEY: KEYS.secret },
    files: () => [...buckets.values()].flatMap((b) => [...b.files.keys()]),
    stop: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
  };
}
