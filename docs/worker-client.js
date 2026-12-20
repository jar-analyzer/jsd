export class WorkerClient {
  active = null;

  cancel() {
    this.active?.(new DOMException('Cancelled', 'AbortError'));
  }

  run(action, payload) {
    return this.runBatches(action, [payload]);
  }

  async runBatches(action, batches, onResult) {
    this.cancel();
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    let result;
    try {
      for (const payload of batches) {
        result = await new Promise((resolve, reject) => {
          let timer;
          const finish = (error, value) => {
            clearTimeout(timer);
            if (this.active === finish) this.active = null;
            error ? reject(error) : resolve(value);
          };
          this.active = finish;
          if (action !== 'load') timer = setTimeout(() => finish(new Error('TIMEOUT')), 30000);
          worker.onmessage = ({ data }) =>
            finish(data.error ? new Error(data.error) : null, data.result);
          worker.onerror = () => finish(new Error('WORKER_FAILED'));
          try {
            worker.postMessage({ action, ...payload });
          } catch (error) {
            finish(error);
          }
        });
        onResult?.(result);
      }
      return result;
    } finally {
      worker.terminate();
    }
  }
}
