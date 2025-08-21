import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { Task } from '../../modules/tasks/entities/task.entity';
import { TaskStatus } from '../../modules/tasks/enums/task-status.enum';

@Injectable()
export class OverdueTasksService {
  private readonly logger = new Logger(OverdueTasksService.name);

  constructor(
    @InjectQueue('task-processing')
    private taskQueue: Queue,
    @InjectRepository(Task)
    private tasksRepository: Repository<Task>,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async checkOverdueTasks() {
    this.logger.debug('Checking for overdue tasks...');

    try {
      const now = new Date();

      // Find all tasks that are overdue (due date is in the past) and still pending
      const overdueTasks = await this.tasksRepository.find({
        where: {
          dueDate: LessThan(now),
          status: TaskStatus.PENDING,
        },
        relations: ['user'], // Include user data for notifications
      });

      this.logger.log(`Found ${overdueTasks.length} overdue tasks`);

      if (overdueTasks.length === 0) {
        this.logger.debug('No overdue tasks found');
        return;
      }

      // Add tasks to the queue to be processed
      await this.addOverdueTasksToQueue(overdueTasks);

      this.logger.log(`Successfully queued ${overdueTasks.length} overdue tasks for processing`);
    } catch (error) {
      this.logger.error(
        `Error checking overdue tasks: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }

    this.logger.debug('Overdue tasks check completed');
  }

  private async addOverdueTasksToQueue(overdueTasks: Task[]): Promise<void> {
    try {
      // Process tasks in batches to avoid overwhelming the queue
      const batchSize = 50;

      for (let i = 0; i < overdueTasks.length; i += batchSize) {
        const batch = overdueTasks.slice(i, i + batchSize);

        const jobs = batch.map(task => ({
          name: 'overdue-tasks-notification',
          data: {
            taskId: task.id,
            userId: task.userId,
            title: task.title,
            dueDate: task.dueDate,
            priority: task.priority,
            userEmail: task.user?.email, // For notification purposes
          },
          options: {
            delay: 0, // Process immediately
            attempts: 3, // Retry up to 3 times
            backoff: {
              type: 'exponential',
              delay: 2000, // Start with 2 seconds
            },
            removeOnComplete: 100, // Keep last 100 completed jobs
            removeOnFail: 50, // Keep last 50 failed jobs
          },
        }));

        // Add batch to queue
        await this.taskQueue.addBulk(jobs);

        this.logger.debug(
          `Queued batch ${Math.floor(i / batchSize) + 1} with ${batch.length} tasks`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Error adding overdue tasks to queue: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
      throw error;
    }
  }
}
