import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConnectionConfig } from './connection.config';

export interface PoolMetrics {
  activeConnections: number;
  idleConnections: number;
  totalConnections: number;
  connectionErrors: number;
  totalQueries: number;
  successfulQueries: number;
  failedQueries: number;
  slowQueries: number;
  avgQueryTime: number;
  maxQueryTime: number;
  minQueryTime: number;
}

export interface ConnectionEvent {
  type: 'connection_created' | 'connection_released' | 'connection_error';
  timestamp: Date;
  connectionId?: string;
  error?: string;
  duration?: number;
}

export interface MonitoringData {
  metrics: PoolMetrics;
  health: boolean;
  successRate: string;
  timestamp: string;
  container: string;
  service: string;
  recommendations: string[];
}

@Injectable()
export class ConnectionPool {
  private readonly logger = new Logger(ConnectionPool.name);
  private metrics: PoolMetrics = {
    activeConnections: 0,
    idleConnections: 0,
    totalConnections: 0,
    connectionErrors: 0,
    totalQueries: 0,
    successfulQueries: 0,
    failedQueries: 0,
    slowQueries: 0,
    avgQueryTime: 0,
    maxQueryTime: 0,
    minQueryTime: 999999,
  };

  private queryHistory: Array<{
    timestamp: Date;
    duration: number;
    query: string;
    success: boolean;
  }> = [];

  private readonly maxHistorySize = 1000;

  constructor(
    private readonly config: ConnectionConfig,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  registerConnection(connectionId?: string): void {
    this.metrics.totalConnections++;
    this.metrics.activeConnections++;

    const event: ConnectionEvent = {
      type: 'connection_created',
      timestamp: new Date(),
      connectionId,
    };

    this.eventEmitter.emit('database.connection.created', event);

    this.logger.debug({
      message: 'New database connection registered',
      connectionId,
      totalConnections: this.metrics.totalConnections,
      activeConnections: this.metrics.activeConnections,
      container: this.config.getContainerName(),
      service: this.config.getServiceName(),
    });
  }

  releaseConnection(connectionId?: string): void {
    if (this.metrics.activeConnections > 0) {
      this.metrics.activeConnections--;
      this.metrics.idleConnections++;

      const event: ConnectionEvent = {
        type: 'connection_released',
        timestamp: new Date(),
        connectionId,
      };

      this.eventEmitter.emit('database.connection.released', event);
    }
  }

  registerQuery(query: string, duration: number, success: boolean): void {
    const config = this.config.getConfig();

    this.metrics.totalQueries++;

    if (success) {
      this.metrics.successfulQueries++;
    } else {
      this.metrics.failedQueries++;
    }

    // Обновление статистики времени выполнения
    this.updateQueryTimeMetrics(duration);

    // Логирование медленных запросов
    if (config.logSlowQueries && duration > config.slowQueryThreshold) {
      this.metrics.slowQueries++;
      this.logSlowQuery(query, duration);
    }

    // Сохранение в историю
    this.addToQueryHistory(query, duration, success);

    // Периодическое логирование метрик
    if (this.metrics.totalQueries % 100 === 0) {
      this.logMetrics();
    }
  }

  registerConnectionError(error: Error): void {
    this.metrics.connectionErrors++;

    const event: ConnectionEvent = {
      type: 'connection_error',
      timestamp: new Date(),
      error: error.message,
    };

    this.eventEmitter.emit('database.connection.error', event);

    // Алертинг при высокой частоте ошибок
    if (this.metrics.connectionErrors % 10 === 0) {
      this.logger.error({
        message: 'High database connection error rate',
        errorCount: this.metrics.connectionErrors,
        error: error.message,
        container: this.config.getContainerName(),
        timestamp: new Date().toISOString(),
      });
    }
  }

  getMetrics(): PoolMetrics {
    return { ...this.metrics };
  }

  getQueryHistory(limit: number = 50) {
    return this.queryHistory.slice(-limit);
  }

  isHealthy(): boolean {
    const config = this.config.getConfig();
    const maxConnections = config.maxConnections;
    const errorThreshold = 50;

    const isWithinLimits = this.metrics.totalConnections < maxConnections;
    const isErrorRateAcceptable = this.metrics.connectionErrors < errorThreshold;
    const hasActiveConnections = this.metrics.activeConnections > 0;

    return isWithinLimits && isErrorRateAcceptable && hasActiveConnections;
  }

  getRecommendations(): string[] {
    const recommendations: string[] = [];
    const config = this.config.getConfig();

    if (this.metrics.totalConnections > config.maxConnections * 0.8) {
      recommendations.push('Consider increasing DB_MAX_CONNECTIONS');
    }

    if (this.metrics.slowQueries > this.metrics.totalQueries * 0.1) {
      recommendations.push('High percentage of slow queries detected');
    }

    if (this.metrics.failedQueries > this.metrics.totalQueries * 0.05) {
      recommendations.push('High query failure rate detected');
    }

    return recommendations;
  }

  formatMetricsForMonitoring(): MonitoringData {
    const successRate =
      this.metrics.totalQueries > 0
        ? (this.metrics.successfulQueries / this.metrics.totalQueries) * 100
        : 0;

    return {
      metrics: this.metrics,
      health: this.isHealthy(),
      successRate: `${successRate.toFixed(2)}%`,
      timestamp: new Date().toISOString(),
      container: this.config.getContainerName(),
      service: this.config.getServiceName(),
      recommendations: this.getRecommendations(),
    };
  }

  resetMetrics(): void {
    this.metrics = {
      activeConnections: 0,
      idleConnections: 0,
      totalConnections: 0,
      connectionErrors: 0,
      totalQueries: 0,
      successfulQueries: 0,
      failedQueries: 0,
      slowQueries: 0,
      avgQueryTime: 0,
      maxQueryTime: 0,
      minQueryTime: 999999,
    };

    this.queryHistory = [];
  }

  private updateQueryTimeMetrics(duration: number): void {
    // Обновление среднего времени
    const previousTotal = this.metrics.totalQueries - 1;
    const previousSum = this.metrics.avgQueryTime * previousTotal;
    this.metrics.avgQueryTime = (previousSum + duration) / this.metrics.totalQueries;

    // Обновление максимума и минимума
    if (duration > this.metrics.maxQueryTime) {
      this.metrics.maxQueryTime = duration;
    }

    if (duration < this.metrics.minQueryTime) {
      this.metrics.minQueryTime = duration;
    }
  }

  private logSlowQuery(query: string, duration: number): void {
    // Обрезаем длинный query для логов
    const truncatedQuery = query.length > 500 ? query.substring(0, 500) + '...' : query;

    this.logger.warn({
      message: 'Slow database query detected',
      duration: `${duration}ms`,
      query: truncatedQuery,
      threshold: this.config.getConfig().slowQueryThreshold,
      container: this.config.getContainerName(),
      timestamp: new Date().toISOString(),
    });
  }

  private addToQueryHistory(query: string, duration: number, success: boolean): void {
    this.queryHistory.push({
      timestamp: new Date(),
      duration,
      query: query.length > 200 ? query.substring(0, 200) + '...' : query,
      success,
    });

    // Ограничиваем размер истории
    if (this.queryHistory.length > this.maxHistorySize) {
      this.queryHistory = this.queryHistory.slice(-this.maxHistorySize);
    }
  }

  private logMetrics(): void {
    const successRate =
      this.metrics.totalQueries > 0
        ? (this.metrics.successfulQueries / this.metrics.totalQueries) * 100
        : 0;

    this.logger.log({
      message: 'Database pool metrics snapshot',
      totalQueries: this.metrics.totalQueries,
      successRate: `${successRate.toFixed(2)}%`,
      avgQueryTime: `${this.metrics.avgQueryTime.toFixed(2)}ms`,
      activeConnections: this.metrics.activeConnections,
      slowQueries: this.metrics.slowQueries,
      container: this.config.getContainerName(),
      timestamp: new Date().toISOString(),
    });
  }
}
