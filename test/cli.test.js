import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, '..', 'bin', 'sessionsnap.js');

function run(args) {
  return new Promise((resolve) => {
    execFile('node', [CLI, ...args], { timeout: 10000 }, (error, stdout, stderr) => {
      resolve({
        code: error ? error.code ?? 1 : 0,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
      });
    });
  });
}

describe('CLI', () => {
  describe('sessionsnap --help', () => {
    it('should exit 0 and show commands', async () => {
      const { code, stdout } = await run(['--help']);
      assert.equal(code, 0);
      assert.ok(stdout.includes('capture'), 'should mention capture command');
      assert.ok(stdout.includes('open'), 'should mention open command');
      assert.ok(stdout.includes('status'), 'should mention status command');
    });
  });

  describe('sessionsnap status --profile test', () => {
    it('should print profile details', async () => {
      const { code, stdout } = await run(['status', '--profile', 'testprofile']);
      assert.equal(code, 0);
      assert.ok(stdout.includes('testprofile'));
      assert.ok(stdout.includes('Directory'));
      assert.ok(stdout.includes('.sessionsnap'));
    });
  });

  describe('sessionsnap capture (missing arguments)', () => {
    it('should fail when url is missing', async () => {
      const { code, stderr } = await run(['capture']);
      assert.notEqual(code, 0);
    });
  });

  describe('sessionsnap open (missing runner)', () => {
    it('should fail when runner is missing', async () => {
      const { code, stderr } = await run(['open', 'https://example.com', '--profile', 'x']);
      assert.notEqual(code, 0);
    });
  });
});
