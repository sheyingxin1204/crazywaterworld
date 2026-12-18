import { createDevelopmentExecutionLeases } from '../../src/development-execution-lease.mjs';
const [file, accountId, rawRole, mode, action] = process.argv.slice(2);
function run() {
  try {
    const lease = createDevelopmentExecutionLeases({ file }).acquire({ accountId, roleKey: rawRole === '-' ? null : rawRole, mode });
    process.stdout.write('acquired\n');
    if (action === 'hold' || action === 'race') {
      process.stdin.resume();
      process.stdin.once('data', () => { lease.release(); process.exit(0); });
    } else lease.release();
  } catch (error) { process.stderr.write(error.message + '\n'); process.stdin.destroy(); process.exitCode = 2; }
}
if (action === 'race') { process.stdin.resume(); process.stdin.once('data', run); }
else run();
