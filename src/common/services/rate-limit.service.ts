import { Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { RateLimitMemoryService } from './rate-limit-memory.service';

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  resetTime: number;
  retryAfter?: number;
}

@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);
  private redis: Redis | null = null;
  private useRedis = false;

  constructor(private memoryService: RateLimitMemoryService) {
    this.initializeRedis();
  }

  private async initializeRedis(): Promise<void> {
    try {
      this.redis = new Redis({
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379'),
        password: process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: 3,
        lazyConnect: true,
      });

      this.redis.on('error', error => {
        this.logger.warn('Redis connection error, falling back to memory:', error.message);
        this.useRedis = false;
      });

      this.redis.on('connect', () => {
        this.logger.log('Redis connected successfully');
        this.useRedis = true;
      });

      // Test connection
      await this.redis.ping();
      this.useRedis = true;
    } catch (error) {
      this.logger.warn(
        'Redis initialization failed, using memory fallback:',
        error instanceof Error ? error.message : 'Unknown error',
      );
      this.useRedis = false;
    }
  }

  async checkRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    if (this.useRedis && this.redis) {
      return this.checkRateLimitRedis(key, limit, windowMs);
    }

    return this.memoryService.checkRateLimit(key, limit, windowMs);
  }

  private async checkRateLimitRedis(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    const windowStart = now - windowMs;
    const resetTime = now + windowMs;

    try {
      // Use Redis pipeline for atomic operations
      const pipeline = this.redis!.pipeline();

      // Remove expired entries
      pipeline.zremrangebyscore(key, 0, windowStart);

      // Count current entries
      pipeline.zcard(key);

      // Add current request
      pipeline.zadd(key, now, `${now}-${Math.random()}`);

      // Set expiration on the key
      pipeline.expire(key, Math.ceil(windowMs / 1000));

      const results = await pipeline.exec();

      if (!results) {
        throw new Error('Redis pipeline execution failed');
      }

      const currentCount = results[1][1] as number;
      const remaining = Math.max(0, limit - currentCount);

      return {
        success: currentCount < limit,
        limit,
        remaining,
        resetTime,
        retryAfter: currentCount >= limit ? Math.ceil(windowMs / 1000) : undefined,
      };
    } catch (error) {
      this.logger.error(
        'Redis rate limit check failed, falling back to memory:',
        error instanceof Error ? error.message : 'Unknown error',
      );
      this.useRedis = false;
      return this.memoryService.checkRateLimit(key, limit, windowMs);
    }
  }

  async getRateLimitInfo(key: string): Promise<{
    current: number;
    limit: number;
    resetTime: number;
  } | null> {
    if (this.useRedis && this.redis) {
      try {
        const now = Date.now();
        const windowMs = 60 * 1000; // Default 1 minute window
        const windowStart = now - windowMs;

        // Clean expired entries and get count
        await this.redis.zremrangebyscore(key, 0, windowStart);
        const count = await this.redis.zcard(key);
        const ttl = await this.redis.ttl(key);

        return {
          current: count,
          limit: 100, // Default limit
          resetTime: now + (ttl > 0 ? ttl * 1000 : windowMs),
        };
      } catch (error) {
        this.logger.error(
          'Failed to get Redis rate limit info:',
          error instanceof Error ? error.message : 'Unknown error',
        );
        this.useRedis = false;
      }
    }

    return this.memoryService.getRateLimitInfo(key);
  }

  async resetRateLimit(key: string): Promise<void> {
    if (this.useRedis && this.redis) {
      try {
        await this.redis.del(key);
        return;
      } catch (error) {
        this.logger.error(
          'Failed to reset Redis rate limit:',
          error instanceof Error ? error.message : 'Unknown error',
        );
        this.useRedis = false;
      }
    }

    await this.memoryService.resetRateLimit(key);
  }

  async healthCheck(): Promise<{ redis: boolean; memory: boolean }> {
    return {
      redis: this.useRedis && this.redis?.status === 'ready',
      memory: true,
    };
  }
}
