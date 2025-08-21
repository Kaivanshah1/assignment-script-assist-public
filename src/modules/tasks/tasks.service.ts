import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Task } from './entities/task.entity';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { TaskStatus } from './enums/task-status.enum';
import { TaskPriority } from './enums/task-priority.enum';

@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task)
    private tasksRepository: Repository<Task>,
    @InjectQueue('task-processing')
    private taskQueue: Queue,
  ) {}

  async create(createTaskDto: CreateTaskDto): Promise<Task> {
    return this.tasksRepository.manager.transaction(async transactionalEntityManager => {
      const task = this.tasksRepository.create(createTaskDto);
      const savedTask = await transactionalEntityManager.save(Task, task);
      await this.taskQueue.add('task-status-update', {
        taskId: savedTask.id,
        status: savedTask.status,
      });
      return savedTask;
    });
  }

  async findAll(
    limit: number,
    page: number,
    status: TaskStatus,
    priority: TaskPriority,
  ): Promise<{ tasks: Task[]; total: number; totalPages: number }> {
    const [tasks, total] = await Promise.all([
      this.tasksRepository.find({
        skip: (page - 1) * limit,
        take: limit,
        where: {
          status,
          priority,
        },
      }),
      this.tasksRepository.count({
        where: {
          status,
          priority,
        },
      }),
    ]);
    const totalPages = Math.ceil(total / limit);

    return { tasks, total, totalPages };
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.tasksRepository.findOne({
      where: { id },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    return task;
  }

  async update(id: string, updateTaskDto: UpdateTaskDto): Promise<Task> {
    const task = await this.findOne(id);

    const originalStatus = task.status;

    await this.tasksRepository.update(id, updateTaskDto);

    const updatedTask = await this.findOne(id);

    if (originalStatus !== updatedTask.status) {
      try {
        this.taskQueue.add('task-status-update', {
          taskId: updatedTask.id,
          status: updatedTask.status,
        });
      } catch (queueErr) {
        console.error(`Failed to enqueue task status update:`, queueErr);
      }
    }

    return updatedTask;
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);
    await this.tasksRepository.delete(id);
  }

  async findByStatus(status: TaskStatus): Promise<Task[]> {
    return this.tasksRepository.find({
      where: {
        status,
      },
    });
  }

  async updateStatus(id: string, status: string): Promise<Task> {
    await this.tasksRepository.update(id, { status: status as TaskStatus });
    return (await this.tasksRepository.findOne({ where: { id } })) as Task;
  }

  async statistics(): Promise<{
    total: number;
    completed: number;
    inProgress: number;
    pending: number;
    highPriority: number;
  }> {
    const [total, completed, inProgress, pending, highPriority] = await Promise.all([
      this.tasksRepository.count(),
      this.tasksRepository.count({ where: { status: TaskStatus.COMPLETED } }),
      this.tasksRepository.count({ where: { status: TaskStatus.IN_PROGRESS } }),
      this.tasksRepository.count({ where: { status: TaskStatus.PENDING } }),
      this.tasksRepository.count({ where: { priority: TaskPriority.HIGH } }),
    ]);

    return {
      total,
      completed,
      inProgress,
      pending,
      highPriority,
    };
  }

  async batchProcess(
    taskIds: string[],
    action: string,
  ): Promise<Array<{ taskId: string; success: boolean; result?: any; error?: string }>> {
    const results: Array<{ taskId: string; success: boolean; result?: any; error?: string }> = [];
    const BATCH_SIZE = 5;

    // Process tasks in batches of 5
    for (let i = 0; i < taskIds.length; i += BATCH_SIZE) {
      const batch = taskIds.slice(i, i + BATCH_SIZE);

      try {
        let batchResults;

        switch (action) {
          case 'complete':
            // Bulk update for completion
            batchResults = await Promise.all(
              batch.map(taskId => this.update(taskId, { status: TaskStatus.COMPLETED })),
            );
            break;
          case 'delete':
            // Bulk delete operation
            batchResults = await Promise.all(batch.map(taskId => this.remove(taskId)));
            break;
          default:
            throw new Error(`Unknown action: ${action}`);
        }

        batch.forEach((taskId, index) => {
          results.push({
            taskId,
            success: true,
            result: batchResults[index],
          });
        });
      } catch (error) {
        batch.forEach(taskId => {
          results.push({
            taskId,
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
          });
        });
      }
    }

    return results;
  }
}
