// src/config/jwt.config.ts
import { registerAs } from '@nestjs/config';

export default registerAs('jwt', () => ({
  secret: process.env.JWT_SECRET ?? 'secret_jwt_key',
  expiration: process.env.JWT_EXPIRATION ?? '15m',
  refreshSecret: process.env.JWT_REFRESH_SECRET ?? 'secret_refresh_key',
  refreshExpiration: process.env.JWT_REFRESH_EXPIRATION ?? '7d',
}));
