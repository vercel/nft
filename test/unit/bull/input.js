const { BULL_REDIS_CONNECTION } = process.env;

if (!BULL_REDIS_CONNECTION) {
  console.log('Skipping bull integration test');
  return;
}

const Queue = require('bull');
const pdfQueue = new Queue('pdf transcoding', BULL_REDIS_CONNECTION);
