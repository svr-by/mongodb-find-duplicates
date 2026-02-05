import path from 'path';
import fs from 'fs/promises';

async function appendToLogs(timestamp: string, data: string) {
  const logsDir = path.join(__dirname, '..', 'logs');
  const logsFilePath = path.join(logsDir, `${timestamp}.txt`);

  try {
    await fs.mkdir(logsDir, { recursive: true });

    await fs.appendFile(logsFilePath, data + '\n');
  } catch (err) {
    console.error('❌ Error while working with file:', err);
    throw err;
  }
}

export function createLoggerFunc() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  return (data: string) => appendToLogs(timestamp, data);
}
