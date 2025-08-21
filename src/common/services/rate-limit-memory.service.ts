import { Injectable, Logger } from '@nestjs/common';

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  resetTime: number;
  retryAfter?: number;
}

@Injectable()
export class RateLimitMemoryService {
  private readonly logger = new Logger(RateLimitMemoryService.name);
  private readonly store = new Map<string, { count: number; resetTime: number }>();
  private readonly cleanupInterval = 60000; // 1 minute

  constructor() {
    // Cleanup expired entries every minute
    setInterval(() => this.cleanup(), this.cleanupInterval);
  }

  async checkRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const resetTime = now + windowMs;

    const current = this.store.get(key);

    if (!current || current.resetTime <= now) {
      // First request or window expired
      this.store.set(key, { count: 1, resetTime });
      return {
        success: true,
        limit,
        remaining: limit - 1,
        resetTime,
      };
    }

    if (current.count >= limit) {
      // Rate limit exceeded
      return {
        success: false,
        limit,
        remaining: 0,
        resetTime: current.resetTime,
        retryAfter: Math.ceil((current.resetTime - now) / 1000),
      };
    }

    // Increment count
    current.count++;
    this.store.set(key, current);

    return {
      success: true,
      limit,
      remaining: limit - current.count,
      resetTime: current.resetTime,
    };
  }

  async getRateLimitInfo(key: string): Promise<{
    current: number;
    limit: number;
    resetTime: number;
  } | null> {
    const current = this.store.get(key);
    if (!current || current.resetTime <= Date.now()) {
      return null;
    }

    return {
      current: current.count,
      limit: 100, // Default limit
      resetTime: current.resetTime,
    };
  }

  async resetRateLimit(key: string): Promise<void> {
    this.store.delete(key);
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, value] of this.store.entries()) {
      if (value.resetTime <= now) {
        this.store.delete(key);
      }
    }
  }
}
