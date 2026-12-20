import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import { GcvRunner } from './gcv-runner.service';

jest.mock('child_process', () => ({ spawn: jest.fn() }));

describe('GcvRunner', () => {
  let child: EventEmitter & { stderr: EventEmitter; kill: jest.Mock };
  beforeEach(() => {
    jest.clearAllMocks();
    child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: jest.fn() });
    (spawn as jest.Mock).mockReturnValue(child);
  });
  afterEach(() => jest.useRealTimers());
  it('passes arguments without a shell and waits for exit', async () => {
    const result = new GcvRunner().run('/tmp/input.obj', '/tmp/output.stl');
    expect(spawn).toHaveBeenCalledWith(
      'prlimit',
      ['--fsize=104857600', 'gcv', '/tmp/input.obj', '/tmp/output.stl'],
      expect.objectContaining({ shell: false })
    );
    child.emit('close', 0);
    await expect(result).resolves.toBeUndefined();
  });
  it('kills a timed-out process and waits for it to close before rejecting', async () => {
    jest.useFakeTimers();
    const result = new GcvRunner().run('/tmp/in', '/tmp/out', 100);
    const assertion = expect(result).rejects.toThrow('exceeded');
    jest.advanceTimersByTime(100);
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    child.emit('close', null);
    await assertion;
  });
  it('rejects failed conversions without exposing converter paths', async () => {
    const result = new GcvRunner().run('/private/input', '/private/output');
    child.stderr.emit('data', Buffer.from('/private/input: broken geometry'));
    child.emit('close', 1);
    await expect(result).rejects.toThrow('Geometry conversion failed');
  });
  it('handles a missing converter binary', async () => {
    const result = new GcvRunner().run('/tmp/in', '/tmp/out');
    child.emit('error', new Error('ENOENT'));
    await expect(result).rejects.toThrow('Unable to start');
  });
  it('bounds running and queued conversions and drops cancelled queued jobs', async () => {
    const runner = new GcvRunner(new ConfigService({ GCV_CONCURRENCY: 1, GCV_MAX_QUEUE: 1 }));
    const first = runner.run('/tmp/in', '/tmp/out');
    const abort = new AbortController();
    const queued = runner.run('/tmp/in', '/tmp/out2', 120000, { signal: abort.signal });
    const cancelled = expect(queued).rejects.toThrow('cancelled');
    await expect(runner.run('/tmp/in', '/tmp/out3')).rejects.toMatchObject({ status: 503 });
    abort.abort();
    await cancelled;
    child.emit('close', 0);
    await first;
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('kills a disconnected running conversion and releases its slot after close', async () => {
    const runner = new GcvRunner(new ConfigService({ GCV_CONCURRENCY: 1 }));
    const abort = new AbortController();
    const running = runner.run('/tmp/in', '/tmp/out', 120000, { signal: abort.signal });
    const assertion = expect(running).rejects.toThrow('cancelled');
    const next = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: jest.fn() });
    (spawn as jest.Mock).mockReturnValue(next);
    const queued = runner.run('/tmp/in', '/tmp/out2');
    abort.abort();
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    child.emit('close', null);
    await assertion;
    await new Promise((resolve) => setImmediate(resolve));
    next.emit('close', 0);
    await queued;
  });

  it('rechecks capacity when queued work starts and releases the slot on failure', async () => {
    const runner = new GcvRunner(new ConfigService({ GCV_CONCURRENCY: 1 }));
    const running = runner.run('/tmp/in', '/tmp/out');
    const check = jest.fn().mockRejectedValue(new Error('Insufficient Storage'));
    const queued = runner.run('/tmp/in', '/tmp/out2', 120000, { beforeStart: check });
    const assertion = expect(queued).rejects.toThrow('Insufficient Storage');
    expect(check).not.toHaveBeenCalled();
    child.emit('close', 0);
    await running;
    await assertion;
    expect(check).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledTimes(1);
  });
  it('returns 413 when the OS file size limit terminates gcv', async () => {
    const result = new GcvRunner().run('/tmp/in', '/tmp/out');
    child.emit('close', null, 'SIGXFSZ');
    await expect(result).rejects.toMatchObject({ status: 413 });
  });
  it('expires a queued request at its overall deadline', async () => {
    jest.useFakeTimers();
    const runner = new GcvRunner(new ConfigService({ GCV_CONCURRENCY: 1 }));
    const running = runner.run('/tmp/in', '/tmp/out');
    const queued = runner.run('/tmp/in', '/tmp/out2', 120000, { deadline: Date.now() + 50 });
    const assertion = expect(queued).rejects.toThrow('deadline');
    jest.advanceTimersByTime(50);
    await assertion;
    child.emit('close', 0);
    await running;
  });
});
