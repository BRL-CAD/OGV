import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import { GcvRunner } from './gcv-runner.service';

jest.mock('child_process', () => ({ spawn: jest.fn() }));

describe('GcvRunner', () => {
  let child: EventEmitter & { stderr: EventEmitter; kill: jest.Mock };
  beforeEach(() => {
    child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: jest.fn() });
    (spawn as jest.Mock).mockReturnValue(child);
  });
  afterEach(() => jest.useRealTimers());
  it('passes arguments without a shell and waits for exit', async () => {
    const result = new GcvRunner().run('/tmp/input.obj', '/tmp/output.stl');
    expect(spawn).toHaveBeenCalledWith(
      'gcv',
      ['/tmp/input.obj', '/tmp/output.stl'],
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
});
