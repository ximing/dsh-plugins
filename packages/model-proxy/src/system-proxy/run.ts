import { execFile } from 'node:child_process'

/** stdout/stderr from one injected or real command. */
export interface CommandOutput {
  stdout: string
  stderr: string
}

/** Runs one executable without a shell. Tests replace this. */
export type CommandRunner = (
  file: string,
  args: readonly string[],
  options: { readonly timeout: number },
) => Promise<CommandOutput>

/** Default discovery budget. OS proxy lookup is best-effort. */
export const SYSTEM_PROXY_TIMEOUT_MS = 2000

/**
 * `execFile` wrapper with a timeout and no shell.
 * A timeout or missing binary rejects; callers turn that into a direct connection.
 */
export function execFileCommand(
  file: string,
  args: readonly string[],
  options: { readonly timeout: number },
): Promise<CommandOutput> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], {
      timeout: options.timeout,
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: 1_048_576,
    }, (error, stdout, stderr) => {
      if (error !== null) {
        reject(error)
        return
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  })
}
