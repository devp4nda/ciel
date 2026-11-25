import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOfficeServer, type OfficeAppContext } from '../app.js';

function rawUpgradeAttempt(opts: {
  port: number;
  path: string;
  hostHeader?: string;
  originHeader?: string;
}): Promise<{ statusCode: number; switched: boolean }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version': '13',
    };
    if (opts.hostHeader !== undefined) headers.Host = opts.hostHeader;
    if (opts.originHeader !== undefined) headers.Origin = opts.originHeader;

    const req = http.request({
      host: '127.0.0.1',
      port: opts.port,
      path: opts.path,
      method: 'GET',
      headers,
    });
    req.on('response', (res) => {
      res.resume();
      resolve({ statusCode: res.statusCode ?? 0, switched: false });
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve({ statusCode: 101, switched: true });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('local API and WebSocket security controls', () => {
  let tmpData: string;
  let tmpWs: string;
  let ctx: OfficeAppContext;
  let baseUrl: string;
  let port: number;

  beforeEach(async () => {
    tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-sec-data-'));
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-sec-ws-'));
    fs.writeFileSync(path.join(tmpWs, 'secret-note.txt'), 'internal workspace\n', 'utf8');

    ctx = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpData,
      defaultWorkspacePath: tmpWs,
      allowedOrigins: ['http://127.0.0.1:5177'],
      devOriginBootstrap: true,
      sessionTtlMs: 30_000,
    });

    const address = await ctx.app.listen({ host: '127.0.0.1', port: 0 });
    const parsed = new URL(address);
    port = Number(parsed.port);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await ctx.closeAll();
    fs.rmSync(tmpData, { recursive: true, force: true });
    fs.rmSync(tmpWs, { recursive: true, force: true });
  });

  it('rejects unauthenticated requests to health, snapshot, profiles, workspace, missions, and mutations', async () => {
    const protectedGets = [
      '/api/health',
      '/api/snapshot',
      '/api/workspace/tree',
      '/api/profiles',
      '/api/missions',
    ];
    for (const route of protectedGets) {
      const res = await fetch(`${baseUrl}${route}`);
      expect(res.status, `expected 401 on GET ${route}`).toBe(401);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.defaultWorkspacePath).toBeUndefined();
      expect(body.profiles).toBeUndefined();
    }

    const resPost = await fetch(`${baseUrl}/api/missions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'What is in README?',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        webSearchEnabled: false,
      }),
    });
    expect(resPost.status).toBe(401);

    // Reject query-string tokens on HTTP too
    const { token } = ctx.issueSessionToken();
    const resQueryTok = await fetch(`${baseUrl}/api/snapshot?token=${encodeURIComponent(token)}`);
    expect(resQueryTok.status).toBe(401);
  });

  it('enforces strict Host and Origin allowlists and gates dev session bootstrap', async () => {
    const { token } = ctx.issueSessionToken();

    // Disallowed Origin rejected even with Bearer token
    const badOriginRes = await fetch(`${baseUrl}/api/snapshot`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'https://evil.example.com',
      },
    });
    expect(badOriginRes.status).toBe(403);

    // Dev bootstrap requires configured dev Origin AND custom header
    const noOriginDev = await fetch(`${baseUrl}/api/dev/session`, {
      method: 'POST',
      headers: { 'X-Ciel-Client': 'dev-ui' },
    });
    expect(noOriginDev.status).toBe(401);

    const noHeaderDev = await fetch(`${baseUrl}/api/dev/session`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5177' },
    });
    expect(noHeaderDev.status).toBe(401);

    const validDev = await fetch(`${baseUrl}/api/dev/session`, {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:5177',
        'X-Ciel-Client': 'dev-ui',
      },
    });
    expect(validDev.status).toBe(200);
    const issued = (await validDev.json()) as { token: string; expiresAt: string };
    expect(typeof issued.token).toBe('string');

    // Authorized Bearer request succeeds and refreshes token
    const snapRes = await fetch(`${baseUrl}/api/snapshot`, {
      headers: { Authorization: `Bearer ${issued.token}` },
    });
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as { defaultWorkspacePath: string };
    expect(snap.defaultWorkspacePath).toBe(path.resolve(tmpWs));

    // Disallowed Host header blocked
    const hostProbe = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/health',
          method: 'GET',
          headers: {
            Host: 'attacker.rebind.local:4177',
            Authorization: `Bearer ${issued.token}`,
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(hostProbe).toBe(403);
  });

  it('rejects disallowed WebSocket origins, URL tokens, and unauthenticated frames without leaking data', async () => {
    const { token } = ctx.issueSessionToken();

    // Cross-origin WS upgrade blocked
    const badOriginUpgrade = await rawUpgradeAttempt({
      port,
      path: '/ws',
      hostHeader: `127.0.0.1:${port}`,
      originHeader: 'https://evil.example.com',
    });
    expect(badOriginUpgrade.switched).toBe(false);
    expect(badOriginUpgrade.statusCode).toBe(403);

    // Token in query string rejected
    const urlTokenUpgrade = await rawUpgradeAttempt({
      port,
      path: `/ws?token=${encodeURIComponent(token)}`,
      hostHeader: `127.0.0.1:${port}`,
      originHeader: `http://127.0.0.1:${port}`,
    });
    expect(urlTokenUpgrade.switched).toBe(false);
    expect(urlTokenUpgrade.statusCode).toBe(401);

    // Unauthenticated WS connection receives zero events and is closed with 1008
    const wsUnauth = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const unauthOutcome = await new Promise<{ messages: string[]; closeCode: number }>((resolve) => {
      const messages: string[] = [];
      wsUnauth.onopen = () => {
        wsUnauth.send(JSON.stringify({ type: 'auth', token: 'wrong-token' }));
      };
      wsUnauth.onmessage = (e) => {
        messages.push(String(e.data));
      };
      wsUnauth.onclose = (ev) => {
        resolve({ messages, closeCode: ev.code });
      };
    });
    expect(unauthOutcome.messages).toEqual([]);
    expect(unauthOutcome.closeCode).toBe(1008);

    // Authenticated first-frame WS receives auth.ok then snapshot
    const wsAuth = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const authMessages = await new Promise<string[]>((resolve, reject) => {
      const received: string[] = [];
      wsAuth.onopen = () => {
        wsAuth.send(JSON.stringify({ type: 'auth', token }));
      };
      wsAuth.onmessage = (e) => {
        received.push(String(e.data));
        if (received.length >= 2) {
          wsAuth.close();
          resolve(received);
        }
      };
      wsAuth.onerror = (err) => reject(err);
      setTimeout(() => reject(new Error('Timed out waiting for authenticated WS snapshot')), 3000);
    });
    expect(JSON.parse(authMessages[0]).type).toBe('auth.ok');
    const snapEvt = JSON.parse(authMessages[1]) as { type: string; snapshot: { defaultWorkspacePath: string } };
    expect(snapEvt.type).toBe('snapshot');
    expect(snapEvt.snapshot.defaultWorkspacePath).toBe(path.resolve(tmpWs));
  });
});
