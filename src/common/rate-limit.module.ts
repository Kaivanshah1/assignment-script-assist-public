import { Module } from '@nestjs/common';
import { RateLimitService } from './services/rate-limit.service';
import { RateLimitMemoryService } from './services/rate-limit-memory.service';
import { RateLimitGuard } from './guards/rate-limit.guard';

@Module({
  providers: [RateLimitService, RateLimitMemoryService, RateLimitGuard],
  exports: [RateLimitService, RateLimitGuard],
})
export class RateLimitModule {}
