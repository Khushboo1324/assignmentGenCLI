import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

/**
 * Execute a shell command.
 * @param {string} cmd
 * @returns {Promise<{ stdout: string, stderr: string }>} 
 */
export function executeCommand(cmd) {
  return execAsync(cmd);
}
