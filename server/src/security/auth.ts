import crypto from 'node:crypto';

const DEFAULT_TOKEN_TTL_MS = 15 * 60_000;
const MAX_ACTIVE_TOKENS = 16;

function constantTimeTokenMatch(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export class SessionAuthManager {
  private tokens = new Map<string, number>();

  constructor(private defaultTtlMs = DEFAULT_TOKEN_TTL_MS) {}

  private prune(now = Date.now()): void {
    for (const [token, expiresAt] of this.tokens.entries()) {
      if (expiresAt <= now) {
        this.tokens.delete(token);
      }
    }
    while (this.tokens.size > MAX_ACTIVE_TOKENS) {
      const oldest = this.tokens.keys().next().value;
      if (!oldest) break;
      this.tokens.delete(oldest);
    }
  }

  issueToken(ttlMs = this.defaultTtlMs): { token: string; expiresAt: string } {
    const now = Date.now();
    this.prune(now);
    const token = crypto.randomBytes(32).toString('base64url');
    const expMs = now + Math.max(1000, ttlMs);
    this.tokens.set(token, expMs);
    this.prune(now);
    return { token, expiresAt: new Date(expMs).toISOString() };
  }

  verifyToken(candidate: string | undefined | null): boolean {
    if (!candidate || typeof candidate !== 'string') return false;
    const now = Date.now();
    this.prune(now);
    let matched = false;
    for (const [stored, expiresAt] of this.tokens.entries()) {
      if (expiresAt > now && constantTimeTokenMatch(candidate, stored)) {
        matched = true;
      }
    }
    return matched;
  }

  extractBearerToken(authHeader: string | string[] | undefined): string | null {
    if (typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Bearer\s+([A-Za-z0-9_-]{16,256})$/);
    return match ? match[1] : null;
  }
}

export class OriginHostPolicy {
  private allowedOrigins = new Set<string>();
  private allowedHosts = new Set<string>(['localhost:80', 'localhost', '127.0.0.1', '[::1]']);
  private hasBoundListener = false;

  constructor(explicitAllowedOrigins: string[] = []) {
    for (const raw of explicitAllowedOrigins) {
      this.addAllowedOrigin(raw);
    }
  }

  addAllowedOrigin(rawOrigin: string): void {
    try {
      const parsed = new URL(rawOrigin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      this.allowedOrigins.add(parsed.origin.toLowerCase());
    } catch {
      // Ignore invalid origin strings
    }
  }

  registerBoundAddress(host: string, port: number): void {
    if (!this.hasBoundListener) {
      this.allowedHosts.clear();
      this.hasBoundListener = true;
    }
    const hosts = new Set<string>(['127.0.0.1', 'localhost', '[::1]']);
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
      hosts.add(host === '::1' ? '[::1]' : host);
    }
    for (const h of hosts) {
      this.allowedHosts.add(`${h}:${port}`.toLowerCase());
      if (port === 80) {
        this.allowedHosts.add(h.toLowerCase());
      }
      this.allowedOrigins.add(`http://${h}:${port}`.toLowerCase());
    }
  }

  isHostAllowed(hostHeader: string | string[] | undefined): boolean {
    if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
    return this.allowedHosts.has(hostHeader.trim().toLowerCase());
  }

  isOriginAllowed(originHeader: string | string[] | undefined): boolean {
    if (originHeader === undefined) return true;
    if (typeof originHeader !== 'string') return false;
    const trimmed = originHeader.trim();
    if (!trimmed || trimmed.toLowerCase() === 'null') return false;
    try {
      const normalized = new URL(trimmed).origin.toLowerCase();
      return this.allowedOrigins.has(normalized);
    } catch {
      return false;
    }
  }

  hasExplicitAllowedOrigin(originHeader: string | string[] | undefined): boolean {
    if (typeof originHeader !== 'string' || !originHeader.trim()) return false;
    return this.isOriginAllowed(originHeader);
  }
}
