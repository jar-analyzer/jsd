import { describeClasses } from './class-index.js';
import { decompileClassSetDetailed, parseClass, internal } from './jsd.browser.js';
import { collectClasses } from './files.js';
import { searchBatch } from './source-search.js';
import { inspectClass } from './bytecode-model.js';

self.onmessage = async ({ data }) => {
  try {
    let result;
    if (data.action === 'load') {
      let unzip;
      if (data.inputs.some((input) => /\.(jar|war|zip)$/i.test(input.name))) {
        try {
          unzip = (await import('https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js'))
            .unzipSync;
        } catch {
          throw new Error('ARCHIVE_UNAVAILABLE');
        }
      }
      result = describeClasses(collectClasses(data.inputs, unzip), parseClass);
    } else if (data.action === 'inspect') {
      result = inspectClass(data.bytes, { parseClass, internal });
    } else if (data.action === 'search') {
      result = searchBatch(data, decompileClassSetDetailed);
    } else result = decompileClassSetDetailed(new Map(data.files), { methodLocations: true });
    const transfers =
      data.action === 'load' ? [...new Set(result.map(([, bytes]) => bytes.buffer))] : [];
    self.postMessage({ result }, transfers);
  } catch (error) {
    self.postMessage({ error: error.message ?? String(error) });
  }
};
