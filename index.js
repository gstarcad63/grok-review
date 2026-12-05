import { run } from './src/action.js';

run().catch((err) => {
  const message = String(err?.message ?? err).replace(/\n/g, '%0A');
  console.log(`::error::${message}`);
  process.exitCode = 1;
});
