import { Preview } from '../models/Preview.js';
import { connectDB, disconnectDB } from '../core/db.js';

/**
 * Formats an array of row objects into aligned terminal columns.
 */
function printTable(rows) {
  const headers = ['PR', 'PROJECT', 'STATUS', 'URL', 'SHA', 'LAST ACCESSED'];
  const keys = ['pr', 'project', 'status', 'url', 'sha', 'lastAccessed'];

  const widths = headers.map((header, idx) => {
    const key = keys[idx];
    const maxDataWidth = rows.reduce((max, row) => Math.max(max, String(row[key]).length), 0);
    return Math.max(header.length, maxDataWidth);
  });

  const formatRow = (vals) =>
    vals.map((val, idx) => String(val).padEnd(widths[idx])).join('  ');

  console.log(formatRow(headers));
  console.log(widths.map((w) => '-'.repeat(w)).join('  '));

  for (const row of rows) {
    console.log(formatRow(keys.map((k) => row[k])));
  }
}

export async function lsCommand(options = {}) {
  await connectDB();

  try {
    const filter = options.all
      ? {}
      : { status: { $in: ['BUILDING', 'RUNNING', 'SLEEPING', 'FAILED'] } };

    const previews = await Preview.find(filter).sort({ updatedAt: -1 }).lean();

    if (previews.length === 0) {
      console.log(options.all ? 'No preview environments found.' : 'No active preview environments.');
      return;
    }

    const formattedRows = previews.map((p) => ({
      pr: `#${p.prNumber}`,
      project: p.project || '-',
      status: p.status,
      url: p.url || '-',
      sha: p.commitSha ? p.commitSha.slice(0, 7) : '-',
      lastAccessed: p.lastAccessedAt ? new Date(p.lastAccessedAt).toISOString() : '-',
    }));

    printTable(formattedRows);
  } finally {
    await disconnectDB();
  }
}
