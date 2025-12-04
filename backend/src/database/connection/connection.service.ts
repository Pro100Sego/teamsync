import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConnectionConfig } from './connection.config';
import { ConnectionPool } from './connection.pool';

type PrismaQueryEvent = {
  timestamp: Date;
  query: string;
  params: string;
  duration: number;
  target: string;
};

type PrismaLogEvent = {
  timestamp: Date;
  message: string;
  target: string;
  level: 'info' | 'warn' | 'error';
};

@Injectable()
export class ConnectionService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConnectionService.name);
  private connectionAttempts = 0;
  private readonly maxRetries = 5;
  private isConnected = false;
  private shutdownSignal = false;
  private monitoringInterval?: NodeJS.Timeout;

  constructor(
    private readonly config: ConnectionConfig,
    private readonly pool: ConnectionPool,
    private readonly eventEmitter: EventEmitter2,
  ) {
    // super() должен быть первым в конструкторе!
    super({
      datasources: {
        db: {
          url: config.getConfig().url,
        },
      },
      log: ConnectionService.getLogLevels(config),
      errorFormat: 'minimal',
      transactionOptions: {
        maxWait: config.getConfig().connectionTimeout,
        timeout: config.getConfig().queryTimeout,
      },
    });

    this.setupEventListeners();
  }

  async onModuleInit(): Promise<void> {
    await this.connectWithRetry();
    this.startConnectionMonitoring();
  }

  async onModuleDestroy(): Promise<void> {
    this.shutdownSignal = true;
    this.stopConnectionMonitoring();
    await this.gracefulShutdown();
  }

  /**
   * Проверка доступности базы данных
   */
  async ping(): Promise<boolean> {
    if (!this.isConnected || this.shutdownSignal) {
      return false;
    }

    const startTime = Date.now();

    try {
      // Используем простой запрос для проверки
      await this.$queryRaw`SELECT 1`;
      const duration = Date.now() - startTime;

      this.pool.registerQuery('PING', duration, true);
      return true;
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      this.pool.registerQuery('PING', duration, false);
      this.logger.warn(`Database ping failed: ${errorMessage}`);

      // Если ping упал, помечаем соединение как разорванное
      this.isConnected = false;
      return false;
    }
  }

  /**
   * Получение статистики подключения
   */
  getConnectionStats() {
    const config = this.config.getConfig();

    return {
      isConnected: this.isConnected,
      connectionAttempts: this.connectionAttempts,
      container: this.config.getContainerName(),
      service: this.config.getServiceName(),
      databaseUrl: this.maskDatabaseUrl(config.url),
      timestamp: new Date().toISOString(),
      environment: this.config.getNodeEnv(),
      shutdownSignal: this.shutdownSignal,
      monitoringActive: !!this.monitoringInterval,
    };
  }

  /**
   * Graceful shutdown для Docker
   */
  async gracefulShutdown(): Promise<void> {
    this.logger.log('Initiating graceful database shutdown...');

    try {
      // Даем время завершить текущие запросы
      await new Promise(resolve => setTimeout(resolve, 2000));

      await this.$disconnect();
      this.isConnected = false;

      this.logger.log('Database gracefully disconnected');
      this.eventEmitter.emit('database.shutdown.completed');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`Graceful shutdown failed: ${errorMessage}`);

      // Принудительное отключение в случае ошибки
      try {
        await this.$disconnect();
      } catch {
        // Игнорируем ошибки при принудительном отключении
      }
    }
  }

  /**
   * Выполнение запроса с метриками
   */
  async executeQuery<T>(query: string, operation: () => Promise<T>): Promise<T> {
    const startTime = Date.now();

    try {
      this.pool.registerConnection(`query_${Date.now()}`);

      const result = await operation();
      const duration = Date.now() - startTime;

      this.pool.registerQuery(query, duration, true);
      this.pool.releaseConnection();

      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      this.pool.registerQuery(query, duration, false);
      this.pool.registerConnectionError(new Error(errorMessage));
      this.pool.releaseConnection();

      throw error;
    }
  }

  private async connectWithRetry(): Promise<void> {
    this.logger.log('Starting database connection process...');

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      if (this.shutdownSignal) {
        this.logger.log('Shutdown signal received, aborting connection attempts');
        return;
      }

      try {
        this.connectionAttempts = attempt;
        this.logger.log(`Connection attempt ${attempt}/${this.maxRetries}...`);

        await this.$connect();
        this.isConnected = true;

        this.pool.registerConnection(`main_${Date.now()}`);

        this.logger.log('✅ Database connection established successfully');
        this.eventEmitter.emit('database.connected', {
          attempt,
          timestamp: new Date(),
          container: this.config.getContainerName(),
        });

        return;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        this.logger.error(`❌ Connection attempt ${attempt} failed: ${errorMessage}`);

        this.pool.registerConnectionError(error as Error);

        if (attempt === this.maxRetries) {
          const error = new Error(
            `Failed to connect to database after ${this.maxRetries} attempts`,
          );

          this.eventEmitter.emit('database.connection.failed', {
            error: error.message,
            attempts: this.maxRetries,
            timestamp: new Date(),
          });

          throw error;
        }

        // Экспоненциальная задержка с jitter
        const baseDelay = Math.pow(2, attempt) * 1000;
        const jitter = Math.random() * 1000;
        const delay = baseDelay + jitter;

        this.logger.log(`Waiting ${Math.round(delay)}ms before next attempt...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  private startConnectionMonitoring(): void {
    if (this.config.isProduction()) {
      // Создаем обертку, которая обрабатывает промисы правильно
      const monitoringWrapper = () => {
        if (this.shutdownSignal) {
          return;
        }

        // Используем then/catch вместо async/await для setInterval
        this.ping()
          .then(isAlive => {
            if (!isAlive) {
              this.logger.warn('Database ping failed in monitoring');
            }
          })
          .catch(error => {
            this.logger.debug(
              `Monitoring ping error: ${error instanceof Error ? error.message : 'Unknown'}`,
            );
          });
      };

      // Запускаем мониторинг каждые 60 секунд
      this.monitoringInterval = setInterval(monitoringWrapper, 60000);
      this.logger.log('Database connection monitoring started');

      // Немедленно запускаем первую проверку
      monitoringWrapper();
    }
  }

  private stopConnectionMonitoring(): void {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = undefined;
      this.logger.log('Database connection monitoring stopped');
    }
  }

  private setupEventListeners(): void {
    const config = this.config.getConfig();

    // Логирование запросов
    if (config.logQueries) {
      this.$on('query', (event: PrismaQueryEvent) => {
        this.eventEmitter.emit('database.query.executed', {
          query: event.query,
          duration: event.duration,
          timestamp: event.timestamp,
          container: this.config.getContainerName(),
        });

        this.logger.debug({
          message: 'Database query',
          query: this.truncateQuery(event.query),
          duration: `${event.duration}ms`,
          container: this.config.getContainerName(),
          timestamp: event.timestamp.toISOString(),
        });
      });
    }

    // Логирование общих событий
    this.$on('info', (event: PrismaLogEvent) => {
      this.logger.log({
        message: 'Database info',
        level: event.level,
        logMessage: event.message, // Переименовываем поле
        container: this.config.getContainerName(),
        timestamp: event.timestamp.toISOString(),
      });
    });

    this.$on('warn', (event: PrismaLogEvent) => {
      this.logger.warn({
        message: 'Database warning',
        level: event.level,
        logMessage: event.message,
        container: this.config.getContainerName(),
        timestamp: event.timestamp.toISOString(),
      });
    });

    this.$on('error', (event: PrismaLogEvent) => {
      this.logger.error({
        message: 'Database error',
        level: event.level,
        logMessage: event.message,
        container: this.config.getContainerName(),
        timestamp: event.timestamp.toISOString(),
      });

      this.pool.registerConnectionError(new Error(event.message));
    });
  }

  private static getLogLevels(config: ConnectionConfig) {
    if (config.isDevelopment()) {
      return [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'info' },
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ];
    }

    if (config.isTest()) {
      return [
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ];
    }

    // Production
    return [
      { emit: 'event', level: 'warn' },
      { emit: 'event', level: 'error' },
    ];
  }

  private maskDatabaseUrl(url: string): string {
    // Маскируем пароль в URL для логов
    return url.replace(/:\/\/[^:]+:[^@]+@/, '://***:***@');
  }

  private truncateQuery(query: string, maxLength: number = 200): string {
    if (query.length <= maxLength) {
      return query;
    }
    return query.substring(0, maxLength) + '...';
  }
}
