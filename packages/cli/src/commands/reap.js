import { DEFAULT_IDLE_MINUTES, reapPreviews } from '../core/reaper.js';
import { connectDB, disconnectDB } from '../core/db.js';
import { Preview } from '../models/Preview.js';

export async function reapCommand(options = {}) {
  await connectDB();
  try {
    const result = await reapPreviews({
      Preview,
      idleMinutes: options.idleMinutes ?? DEFAULT_IDLE_MINUTES,
      logPath: options.logPath,
      dryRun: options.dryRun,
    });
    console.log(
      result.dryRun
        ? `Dry run: ${result.slept.length} preview(s) would be put to sleep, `
          + `${result.destroyed.length} preview(s) would be destroyed.`
        : `Reaper finished: ${result.slept.length} preview(s) put to sleep, `
          + `${result.destroyed.length} preview(s) destroyed.`,
    );
    return result;
  } finally {
    await disconnectDB();
  }
}
