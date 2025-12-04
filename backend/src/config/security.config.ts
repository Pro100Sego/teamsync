import { registerAs } from '@nestjs/config';

export default registerAs('security', () => ({
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  rateLimitTtl: parseInt(process.env.RATE_LIMIT_TTL ?? '900', 10),
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX ?? '100', 10),
}));
