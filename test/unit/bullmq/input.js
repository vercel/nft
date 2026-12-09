const { BULL_REDIS_CONNECTION } = process.env;

if (!BULL_REDIS_CONNECTION) {
  console.log('Skipping bullmq integration test');
  return;
}

const { Queue } = require('bullmq');
