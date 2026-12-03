import { config } from './config.js';
import { createApp } from './app.js';
import { migrate } from './migrate.js';
import { db } from './db.js';

migrate();
const server = createApp().listen(config.port, config.host, () => {
  console.log(`business-cards-api listening on ${config.host}:${config.port}`);
});

const shutdown = () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
