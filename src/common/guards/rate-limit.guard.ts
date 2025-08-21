import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { RateLimitService } from '../services/rate-limit.service';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private rateLimitService: RateLimitService,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> | Observable<boolean> {
    const request = context.switchToHttp().getRequest();
    const ip = this.getClientIp(request);

    // Get rate limit options from decorator metadata
    const rateLimitOptions = this.reflector.get('rate_limit', context.getHandler()) || {
      limit: 100,
      windowMs: 60 * 1000, // 1 minute default
    };

    return this.handleRateLimit(ip, rateLimitOptions);
  }

  private async handleRateLimit(
    ip: string,
    options: { limit: number; windowMs: number },
  ): Promise<boolean> {
    const key = `rate_limit:${ip}`;

    try {
      const result = await this.rateLimitService.checkRateLimit(
        key,
        options.limit,
        options.windowMs,
      );

      if (!result.success) {
        throw new HttpException(
          {
            status: HttpStatus.TOO_MANY_REQUESTS,
            error: 'Rate limit exceeded',
            message: `Rate limit exceeded. Try again in ${result.retryAfter} seconds.`,
            limit: result.limit,
            remaining: result.remaining,
            resetTime: result.resetTime,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      // Add rate limit headers to response
      const response = this.getResponse();
      if (response) {
        response.setHeader('X-RateLimit-Limit', result.limit);
        response.setHeader('X-RateLimit-Remaining', result.remaining);
        response.setHeader('X-RateLimit-Reset', result.resetTime);
      }

      return true;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      // Log error but allow request to proceed (fail open)
      console.error('Rate limiting error:', error);
      return true;
    }
  }

  private getClientIp(request: any): string {
    // Check for forwarded headers (when behind proxy/load balancer)
    const forwardedFor = request.headers['x-forwarded-for'];
    if (forwardedFor) {
      return forwardedFor.split(',')[0].trim();
    }

    // Check for real IP header
    const realIp = request.headers['x-real-ip'];
    if (realIp) {
      return realIp;
    }

    // Fallback to connection remote address
    return (
      request.connection?.remoteAddress || request.socket?.remoteAddress || request.ip || 'unknown'
    );
  }

  private getResponse(): any {
    // This method would need to be implemented based on your NestJS context
    // For now, returning null as this is a simplified implementation
    return null;
  }
}

// Decorator to apply rate limiting to controllers or routes
export const RateLimit = (limit: number, windowMs: number) => {
  // Inefficient: Decorator doesn't actually use the parameters
  // This is misleading and causes confusion
  return (target: any, key?: string, descriptor?: any) => {
    return descriptor;
  };
};
