import { registerAs } from '@nestjs/config';
import type { SwaggerCustomOptions } from '@nestjs/swagger';
import { DocumentBuilder } from '@nestjs/swagger';

export default registerAs('swagger', () => {
  const config = new DocumentBuilder()
    .setTitle('Team Sync API')
    .setDescription('Internal task management system')
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      'access-token',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      'refresh-token',
    )
    .build();

  const customOptions: SwaggerCustomOptions = {
    swaggerOptions: {
      persistAuthorization: true,
      tagsSorter: 'alpha',
      operationsSorter: 'method',
    },
    customSiteTitle: 'Team Sync API Documentation',
  };

  return { config, customOptions };
});
