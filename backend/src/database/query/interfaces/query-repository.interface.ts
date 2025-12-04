import type { Prisma } from '@prisma/client';

/**
 * Опции для выполнения запросов
 */
export interface QueryOptions {
  transactionClient?: Prisma.TransactionClient;
  timeout?: number;
  isolationLevel?: 'ReadUncommitted' | 'ReadCommitted' | 'RepeatableRead' | 'Serializable';
  context?: {
    userId?: string;
    requestId?: string;
    operation?: string;
  };
}

/**
 * Опции пагинации
 */
export interface PaginationOptions {
  page?: number;
  limit?: number;
  cursor?: string;
  orderBy?: Record<string, 'asc' | 'desc'> | Array<Record<string, 'asc' | 'desc'>>;
  select?: Record<string, boolean>;
  include?: Record<string, boolean>;
}

/**
 * Результат пагинации
 */
export interface PaginatedResult<T> {
  data: T[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    nextCursor?: string;
    prevCursor?: string;
  };
}

/**
 * Фильтры для запросов
 */
export type Filter<T> = Partial<T> | Prisma.Args<T, 'findMany'>['where'];

/**
 * Базовый интерфейс CRUD операций
 */
export interface ICrudRepository<T, CreateDto, UpdateDto> {
  create(data: CreateDto, options?: QueryOptions): Promise<T>;
  findById(id: string, options?: QueryOptions): Promise<T | null>;
  update(id: string, data: UpdateDto, options?: QueryOptions): Promise<T>;
  delete(id: string, options?: QueryOptions): Promise<void>;
}

/**
 * Интерфейс для операций поиска и фильтрации
 */
export interface ISearchRepository<T, FilterType = Filter<T>> {
  findOne(filter: FilterType, options?: QueryOptions): Promise<T | null>;
  findMany(
    filter: FilterType,
    pagination?: PaginationOptions,
    options?: QueryOptions,
  ): Promise<PaginatedResult<T>>;
  count(filter: FilterType, options?: QueryOptions): Promise<number>;
  exists(filter: FilterType, options?: QueryOptions): Promise<boolean>;
}

/**
 * Интерфейс для batch операций
 */
export interface IBatchRepository<T, CreateDto, UpdateDto, FilterType = Filter<T>> {
  createMany(data: CreateDto[], options?: QueryOptions): Promise<T[]>;
  updateMany(filter: FilterType, data: UpdateDto, options?: QueryOptions): Promise<number>;
  deleteMany(filter: FilterType, options?: QueryOptions): Promise<number>;
}

/**
 * Интерфейс для специфичных операций с пользователями
 */
export interface IUserSpecificOperations<T> {
  findByEmail(email: string, options?: QueryOptions): Promise<T | null>;
  findByUsername(username: string, options?: QueryOptions): Promise<T | null>;
  findWithPassword(email: string, options?: QueryOptions): Promise<T | null>;
}

/**
 * Интерфейс для специфичных операций с задачами
 */
export interface ITaskSpecificOperations<T> {
  findByAuthor(
    authorId: string,
    pagination?: PaginationOptions,
    options?: QueryOptions,
  ): Promise<PaginatedResult<T>>;
  findByAssignee(
    assigneeId: string,
    pagination?: PaginationOptions,
    options?: QueryOptions,
  ): Promise<PaginatedResult<T>>;
  findByStatus(
    status: string,
    pagination?: PaginationOptions,
    options?: QueryOptions,
  ): Promise<PaginatedResult<T>>;
  findByPriority(
    priority: string,
    pagination?: PaginationOptions,
    options?: QueryOptions,
  ): Promise<PaginatedResult<T>>;
}

/**
 * Полный интерфейс репозитория
 */
export interface IRepository<T, CreateDto, UpdateDto, FilterType = Filter<T>>
  extends
    ICrudRepository<T, CreateDto, UpdateDto>,
    ISearchRepository<T, FilterType>,
    IBatchRepository<T, CreateDto, UpdateDto, FilterType> {
  getModelName(): string;
  getDefaultSelect(): Record<string, boolean> | undefined;
}

/**
 * Специализированный интерфейс UserRepository
 */
export interface IUserRepository<T, CreateDto, UpdateDto, FilterType = Filter<T>>
  extends IRepository<T, CreateDto, UpdateDto, FilterType>, IUserSpecificOperations<T> {}

/**
 * Специализированный интерфейс TaskRepository
 */
export interface ITaskRepository<T, CreateDto, UpdateDto, FilterType = Filter<T>>
  extends IRepository<T, CreateDto, UpdateDto, FilterType>, ITaskSpecificOperations<T> {}

/**
 * Результат batch операций в Prisma
 */
export interface BatchResult {
  count: number;
}

/**
 * Вспомогательные типы для работы с Prisma
 */
export type PrismaDelegate<T> = {
  findUnique: (args: Prisma.Args<T, 'findUnique'>) => Promise<T | null>;
  findMany: (args: Prisma.Args<T, 'findMany'>) => Promise<T[]>;
  create: (args: Prisma.Args<T, 'create'>) => Promise<T>;
  update: (args: Prisma.Args<T, 'update'>) => Promise<T>;
  delete: (args: Prisma.Args<T, 'delete'>) => Promise<T>;
  count: (args: Prisma.Args<T, 'count'>) => Promise<number>;
  createMany?: (args: Prisma.Args<T, 'createMany'>) => Promise<BatchResult>;
  updateMany?: (args: Prisma.Args<T, 'updateMany'>) => Promise<BatchResult>;
  deleteMany?: (args: Prisma.Args<T, 'deleteMany'>) => Promise<BatchResult>;
  aggregate?: (args: Prisma.Args<T, 'aggregate'>) => Promise<unknown>;
  groupBy?: (args: Prisma.Args<T, 'groupBy'>) => Promise<unknown[]>;
};

/**
 * Контекст выполнения запроса для логирования и мониторинга
 */
export interface QueryContext {
  operation: string;
  userId?: string;
  requestId?: string;
  container?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Результат выполнения запроса с метаданными
 */
export interface QueryResult<T> {
  data: T;
  duration: number;
  success: boolean;
  context: QueryContext;
  startedAt: Date;
  finishedAt: Date;
}

/**
 * Интерфейс для сервиса выполнения запросов
 */
export interface IQueryExecutor {
  execute<T>(operation: () => Promise<T>, context: QueryContext): Promise<QueryResult<T>>;
  withTransaction<T>(
    operation: (transactionClient: Prisma.TransactionClient) => Promise<T>,
    context: QueryContext,
  ): Promise<QueryResult<T>>;
  getStats(): Promise<Record<string, unknown>>;
}
