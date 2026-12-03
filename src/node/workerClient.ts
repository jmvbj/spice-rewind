// Main-side client for the worker thread: spawn, correlate replies by id, timeout, dispose.
import { Worker } from 'node:worker_threads';
import type { ProcessJob, ProcessResultValue, WorkerReply } from './worker';

export type ProcessRequest = Omit<ProcessJob, 'id' | 'kind'>;

export interface WorkerClientOptions {
  /** Path or file URL of the compiled worker script (e.g. dist/main/worker.js). */
  workerScript: string | URL;
  /** Per-job timeout in ms. Default 10000. */
  timeoutMs?: number;
}

interface Pending {
  resolve: (v: ProcessResultValue) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class WorkerClient {
  private worker: Worker | null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private readonly timeoutMs: number;

  constructor(opts: WorkerClientOptions) {
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.worker = new Worker(opts.workerScript);
    this.worker.on('message', (reply: WorkerReply) => this.onReply(reply));
    this.worker.on('error', (err) => {
      console.error('[workerClient] worker error:', err);
      this.failAll(err instanceof Error ? err : new Error(String(err)));
    });
    this.worker.on('exit', (code) => {
      this.worker = null;
      this.failAll(new Error(`Worker exited with code ${code}`));
    });
  }

  process(req: ProcessRequest): Promise<ProcessResultValue> {
    const w = this.worker;
    if (!w) return Promise.reject(new Error('Worker is not running'));
    const id = this.nextId++;
    return new Promise<ProcessResultValue>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Worker job ${id} timed out after ${this.timeoutMs} ms`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        w.postMessage({ ...req, id, kind: 'process' });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  /** Terminates the worker and rejects all pending jobs. Safe to call twice. */
  async dispose(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    this.failAll(new Error('Worker client disposed'));
    if (w) await w.terminate();
  }

  private onReply(reply: WorkerReply): void {
    const p = this.pending.get(reply.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(reply.id);
    if (reply.ok) p.resolve(reply.value);
    else p.reject(new Error(`${reply.error.code}: ${reply.error.message}`));
  }

  private failAll(err: Error): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }
}
