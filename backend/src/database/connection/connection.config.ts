import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface DatabaseConfig {
  url: string;
  maxConnections: number;
  connectionTimeout: number;
  queryTimeout: number;
  idleTimeout: number;
  ssl: boolean;
  logQueries: boolean;
  logSlowQueries: boolean;
  slowQueryThreshold: number;
}

export interface LogConfig {
  level: string;
  format: string;
}

@Injectable()
export class ConnectionConfig {
  constructor(private readonly configService: ConfigService) {}

  /**
   * Получение полной конфигурации базы данных
   */
  getConfig(): DatabaseConfig {
    const nodeEnv = this.getNodeEnv();

    return {
      url: this.getDatabaseUrl(),
      maxConnections: this.configService.get<number>('DB_MAX_CONNECTIONS', 10),
      connectionTimeout: this.configService.get<number>('DB_CONNECTION_TIMEOUT', 5000),
      queryTimeout: this.configService.get<number>('DB_QUERY_TIMEOUT', 10000),
      idleTimeout: this.configService.get<number>('DB_IDLE_TIMEOUT', 30000),
      ssl: this.configService.get<boolean>('DB_SSL', nodeEnv === 'production'),
      logQueries: this.configService.get<boolean>('DB_LOG_QUERIES', nodeEnv === 'development'),
      logSlowQueries: this.configService.get<boolean>('DB_LOG_SLOW_QUERIES', true),
      slowQueryThreshold: this.configService.get<number>('DB_SLOW_QUERY_THRESHOLD', 1000),
    };
  }

  private getDatabaseUrl(): string {
    const url = this.configService.get<string>('DATABASE_URL');

    if (!url) {
      throw new Error('DATABASE_URL environment variable is required');
    }

    if (!url.startsWith('postgresql://') && !url.startsWith('postgres://')) {
      throw new Error('DATABASE_URL must start with postgresql:// or postgres://');
    }

    return url;
  }

  getNodeEnv(): string {
    return this.configService.get<string>('NODE_ENV', 'development');
  }

  isDevelopment(): boolean {
    return this.getNodeEnv() === 'development';
  }

  isTest(): boolean {
    return this.getNodeEnv() === 'test';
  }

  isProduction(): boolean {
    return this.getNodeEnv() === 'production';
  }

  getContainerName(): string {
    return process.env.HOSTNAME || 'local';
  }

  getServiceName(): string {
    return this.configService.get<string>('SERVICE_NAME', 'foxford-task-manager');
  }

  getLogConfig(): LogConfig {
    return {
      level: this.configService.get<string>('LOG_LEVEL', 'info'),
      format: this.configService.get<string>('LOG_FORMAT', 'json'),
    };
  }
}
