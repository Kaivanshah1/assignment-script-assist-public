import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rate_limit';

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export const RateLimit = (options: RateLimitOptions) => {
  return SetMetadata(RATE_LIMIT_KEY, options);
};

// Convenience decorators for common rate limit scenarios
export const RateLimitStrict = () => RateLimit({ limit: 10, windowMs: 60 * 1000 }); // 10 requests per minute
export const RateLimitModerate = () => RateLimit({ limit: 100, windowMs: 60 * 1000 }); // 100 requests per minute
export const RateLimitLoose = () => RateLimit({ limit: 1000, windowMs: 60 * 1000 }); // 1000 requests per minute
export const RateLimitBurst = () => RateLimit({ limit: 50, windowMs: 10 * 1000 }); // 50 requests per 10 seconds
