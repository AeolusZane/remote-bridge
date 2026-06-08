/**
 * Rate Limiter
 * Token bucket algorithm with per-IP and per-user tracking
 */

class RateLimiter {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 60000;
    this.maxRequests = options.maxRequests || 100;
    this.buckets = new Map();  // key -> { tokens, lastRefill }

    // Cleanup stale buckets every 5 minutes
    this._cleanupInterval = setInterval(() => this._cleanup(), 300000);
  }

  // Check if request is allowed. Returns { allowed, remaining, resetAt }
  check(key) {
    const now = Date.now();
    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = { tokens: this.maxRequests, lastRefill: now };
      this.buckets.set(key, bucket);
    }

    // Refill tokens based on elapsed time
    const elapsed = now - bucket.lastRefill;
    const refill = Math.floor((elapsed / this.windowMs) * this.maxRequests);
    if (refill > 0) {
      bucket.tokens = Math.min(this.maxRequests, bucket.tokens + refill);
      bucket.lastRefill = now;
    }

    const resetAt = bucket.lastRefill + this.windowMs;

    if (bucket.tokens <= 0) {
      return { allowed: false, remaining: 0, resetAt };
    }

    bucket.tokens--;
    return { allowed: true, remaining: bucket.tokens, resetAt };
  }

  // Express middleware
  middleware(keyFn) {
    return (req, res, next) => {
      const key = keyFn ? keyFn(req) : (req.auth?.user || req.ip);
      const result = this.check(key);

      res.setHeader('X-RateLimit-Limit', this.maxRequests);
      res.setHeader('X-RateLimit-Remaining', result.remaining);
      res.setHeader('X-RateLimit-Reset', Math.ceil(result.resetAt / 1000));

      if (!result.allowed) {
        res.status(429).json({
          error: 'Rate limit exceeded',
          retryAfter: Math.ceil((result.resetAt - Date.now()) / 1000),
        });
        return;
      }

      next();
    };
  }

  _cleanup() {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.lastRefill > this.windowMs * 2) {
        this.buckets.delete(key);
      }
    }
  }

  destroy() {
    clearInterval(this._cleanupInterval);
    this.buckets.clear();
  }
}

module.exports = { RateLimiter };
