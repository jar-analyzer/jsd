import { findMatches } from './search-model.js';
import { sourceFor } from './workspace.js';

export const defaultLimit = 1000;
export const maxLimit = 100000;
const cacheLimit = 8_000_000;

function scopeFilter({ scope = '', excludeLibraries }) {
  const terms = scope
    .toLowerCase()
    .split(',')
    .map((term) => term.trim().replaceAll('\\', '/'))
    .filter(Boolean);
  const packages = terms
    .filter((term) => !term.includes('/'))
    .map((term) => term.replaceAll('.', '/') + '/');
  return (path, name) => {
    if (excludeLibraries && /\.(jar|war|zip)\//i.test(path)) return false;
    if (!terms.length) return true;
    const file = path.toLowerCase();
    if (terms.some((term) => file.includes(term))) return true;
    return packages.some(
      (prefix) => name?.toLowerCase().startsWith(prefix) || ('/' + file).includes('/' + prefix),
    );
  };
}

export function searchLines(source, query, options, limit) {
  const { matches, limited } = findMatches(source, query, options, limit);
  let line = 1;
  let startOfLine = 0;
  let newline = source.indexOf('\n');
  const hits = matches.map(({ start, end }) => {
    while (newline !== -1 && newline < start) {
      line++;
      startOfLine = newline + 1;
      newline = source.indexOf('\n', startOfLine);
    }
    const from = Math.max(startOfLine, start - 36);
    const to = Math.min(newline < 0 ? source.length : newline, end + 72);
    return {
      line,
      before: (from > startOfLine ? '…' : '') + source.slice(from, start).trimStart(),
      text: source.slice(start, end),
      after: source.slice(end, to),
    };
  });
  return { hits, limited };
}

export function searchBatch({ jobs, query, options, remaining, cacheSpace }, decompile) {
  const results = [];
  for (const job of jobs) {
    let cached = job.cached;
    try {
      if (!cached) {
        const report = decompile(new Map(job.files), { timeoutMs: 10000 });
        cached = { source: sourceFor(report, job.name)?.source ?? '', status: report.status };
      }
      const { hits, limited } = searchLines(cached.source, query, options, remaining);
      const result = {
        path: job.path,
        hits,
        limited,
        skipped: !cached.source,
        partial: !!cached.source && cached.status !== 'success',
      };
      if (!job.cached && cached.source && cached.source.length <= cacheSpace) {
        result.cached = cached;
        cacheSpace -= cached.source.length;
      }
      results.push(result);
      remaining -= hits.length;
      if (limited) break;
    } catch {
      results.push({ path: job.path, hits: [], skipped: true });
    }
  }
  return results;
}

export class SourceSearch {
  cache = new Map();
  cacheSpace = cacheLimit;

  constructor(workspace, previous) {
    this.workspace = workspace;
    this.families = workspace.families;
    if (previous) {
      for (const [path, cached] of previous.cache) {
        if (previous.families.get(path) === this.families.get(path)) {
          this.cache.set(path, cached);
          this.cacheSpace -= cached.source.length;
        }
      }
    }
  }

  async run(client, query, options, update) {
    const include = scopeFilter(options);
    const paths = [...this.families.keys()].filter((path) =>
      include(path, this.workspace.classInfo.get(path)?.name),
    );
    const progress = {
      total: paths.length,
      scanned: 0,
      count: 0,
      skipped: 0,
      partial: 0,
      limited: false,
    };
    if (!query || !progress.total) return progress;
    const batches = this.batches(paths, query, options, progress);
    await client.runBatches('search', batches, (results) => {
      if (this.workspace.families !== this.families) return;
      for (const result of results) {
        progress.scanned++;
        progress.count += result.hits.length;
        if (result.skipped) progress.skipped++;
        if (result.partial) progress.partial++;
        if (result.limited) progress.limited = true;
        if (result.cached) {
          this.cacheSpace -= result.cached.source.length;
          this.cache.set(result.path, result.cached);
        }
      }
      update({ ...progress }, results);
    });
    return progress;
  }

  *batches(paths, query, options, progress) {
    let jobs = [];
    let bytes = 0;
    const limit =
      Number.isInteger(options.limit) && options.limit > 0
        ? Math.min(maxLimit, options.limit)
        : defaultLimit;
    const batch = () => ({
      jobs,
      query,
      options,
      remaining: limit - progress.count,
      cacheSpace: this.cacheSpace,
    });
    for (const path of paths) {
      if (progress.limited || this.workspace.families !== this.families) return;
      const cached = this.workspace.cache.get(path) ?? this.cache.get(path);
      if (cached) {
        jobs.push({ path, cached: { source: cached.source, status: cached.status } });
        bytes += cached.source.length * 2;
      } else {
        const files = this.families.get(path);
        jobs.push({ path, name: this.workspace.classInfo.get(path)?.name, files });
        for (const [, data] of files) bytes += data.length;
      }
      if (jobs.length >= 16 || bytes >= 512 * 1024) {
        yield batch();
        jobs = [];
        bytes = 0;
      }
    }
    if (jobs.length) yield batch();
  }
}
