#!/usr/bin/env python3
"""Windowful tabs' update helper for macOS and Linux: a native messaging host (Chrome, Chromium, Edge, Brave,
Firefox) that updates the folder the extension is loaded from with `git pull --ff-only`. install.sh copies it with
config.json beside it: the folder (fixed at install, never one a message names) and the extensions allowed to ask.

Each message is a 4-byte length in native byte order (little-endian on every machine browsers run on), then that many
bytes of UTF-8 JSON. It knows three commands and nothing else:
  {"command": "version"}               -> the helper's and the folder's version
  {"command": "status"}                -> the folder: is it a git checkout, its branch, its version
  {"command": "pull", "build": false}  -> git pull --ff-only (and, with build, node scripts/firefox.js)
Every answer is {ok, error?, detail, ...}; error is one of: not-git-repo, local-changes, diverged, offline,
git-missing, auth, build-failed, unknown-command, forbidden, failed.
"""
import json
import os
import re
import shutil
import struct
import subprocess
import sys

HELPER_VERSION = '1'
MAXIMUM_MESSAGE_BYTES = 64 * 1024
HERE = os.path.dirname(os.path.abspath(__file__))


def read_exactly(stream, count):
    data = b''
    while len(data) < count:
        chunk = stream.read(count - len(data))
        if not chunk:
            return None
        data += chunk
    return data


def write_message(stream, answer):
    data = json.dumps(answer, separators=(',', ':')).encode('utf-8')
    stream.write(struct.pack('<I', len(data)))
    stream.write(data)
    stream.flush()


def run(arguments, folder):
    """A program with fixed arguments in the folder (no shell, no prompts): (code, output, errors)."""
    environment = dict(os.environ, GIT_TERMINAL_PROMPT='0', GCM_INTERACTIVE='never')
    try:
        done = subprocess.run(arguments, cwd=folder, env=environment, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=240)
    except subprocess.TimeoutExpired:
        return 1, '', 'Operation timed out'
    return done.returncode, done.stdout.decode('utf-8', 'replace').strip(), done.stderr.decode('utf-8', 'replace').strip()


def error_code(text):
    if re.search(r'Authentication failed|Permission denied \(publickey|could not read Username|could not read Password|terminal prompts disabled|returned error: 40[13]', text):
        return 'auth'
    if re.search(r'Could not resolve host|unable to access|Failed to connect|Connection timed out|Network is unreachable|Could not read from remote repository|Connection refused|Operation timed out', text):
        return 'offline'
    return 'failed'


def folder_version(folder):
    try:
        with open(os.path.join(folder, 'manifest.json'), encoding='utf-8-sig') as file:
            return str(json.load(file).get('version', ''))
    except (OSError, ValueError, AttributeError):
        return ''


def fail(code, detail):
    return {'ok': False, 'error': code, 'detail': detail, 'helper': HELPER_VERSION}


def open_repository(folder):
    git = shutil.which('git')
    if not git:
        return None, fail('git-missing', 'git was not found on PATH')
    if not folder or not os.path.isdir(folder):
        return None, fail('not-git-repo', 'folder not found: %s' % folder)
    code, output, errors = run([git, 'rev-parse', '--is-inside-work-tree'], folder)
    if code != 0 or output != 'true':
        return None, fail('not-git-repo', errors)
    return git, None


def status(folder):
    git, answer = open_repository(folder)
    if answer:
        return answer
    branch = run([git, 'rev-parse', '--abbrev-ref', 'HEAD'], folder)[1]
    head = run([git, 'rev-parse', 'HEAD'], folder)[1]
    return {'ok': True, 'helper': HELPER_VERSION, 'repository': folder, 'branch': branch, 'before': head, 'version': folder_version(folder), 'detail': ''}


def pull(folder, build):
    git, answer = open_repository(folder)
    if answer:
        return answer
    code, output, errors = run([git, 'status', '--porcelain', '--untracked-files=no'], folder)
    if output:
        return fail('local-changes', output)
    code, upstream, errors = run([git, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], folder)
    if code != 0:
        return fail('diverged', 'no upstream branch: ' + errors)
    code, output, errors = run([git, 'fetch', '--quiet'], folder)
    if code != 0:
        return fail(error_code(errors), errors)
    code, ahead, errors = run([git, 'rev-list', '--count', '@{u}..HEAD'], folder)
    if code != 0 or (ahead.isdigit() and int(ahead) > 0):
        return fail('diverged', 'local commits not on ' + upstream)
    before = run([git, 'rev-parse', 'HEAD'], folder)[1]
    code, output, errors = run([git, 'pull', '--ff-only', '--quiet'], folder)
    if code != 0:
        reason = error_code(errors)
        if reason == 'failed' and re.search(r'Not possible to fast-forward|diverg', errors):
            reason = 'diverged'
        if reason == 'failed' and 'would be overwritten' in errors:
            reason = 'local-changes'
        return fail(reason, errors)
    after = run([git, 'rev-parse', 'HEAD'], folder)[1]
    changed = []
    if before != after:
        changed = [name.strip() for name in run([git, 'diff', '--name-only', before, after], folder)[1].split('\n') if name.strip()]
    branch = run([git, 'rev-parse', '--abbrev-ref', 'HEAD'], folder)[1]
    if build and before != after:
        node = shutil.which('node')
        if not node:
            return fail('build-failed', 'node was not found on PATH')
        code, output, errors = run([node, 'scripts/firefox.js'], folder)
        if code != 0:
            return fail('build-failed', errors)
    return {'ok': True, 'helper': HELPER_VERSION, 'repository': folder, 'branch': branch, 'before': before, 'after': after,
            'changed': changed, 'version': folder_version(folder), 'detail': ''}


def answer_for(message, config):
    """One message's answer. Only the three commands; the folder is always the configured one."""
    if not isinstance(message, dict):
        return fail('unknown-command', 'not a JSON object')
    command = message.get('command')
    folder = str(config.get('repository') or '')
    if command == 'version':
        return {'ok': True, 'helper': HELPER_VERSION, 'version': folder_version(folder), 'repository': folder, 'detail': ''}
    if command == 'status':
        return status(folder)
    if command == 'pull':
        return pull(folder, message.get('build') is True)
    return fail('unknown-command', 'unknown command')


def main():
    standard_input, standard_output = sys.stdin.buffer, sys.stdout.buffer
    try:
        with open(os.path.join(HERE, 'config.json'), encoding='utf-8-sig') as file:
            config = json.load(file)
    except (OSError, ValueError):
        config = None
    # The browser names the caller: Chrome its origin (chrome-extension://<id>/), Firefox the manifest's path and the add-on's id.
    allowed = bool(config) and any(argument in (config.get('allowed') or []) for argument in sys.argv[1:])
    while True:
        header = read_exactly(standard_input, 4)
        if header is None:
            break
        length = struct.unpack('<I', header)[0]
        if length > MAXIMUM_MESSAGE_BYTES:
            write_message(standard_output, fail('failed', 'message too long'))
            break
        body = read_exactly(standard_input, length)
        if body is None:
            break
        try:
            if not config:
                answer = fail('not-git-repo', 'config.json missing: run install.sh again')
            elif not allowed:
                answer = fail('forbidden', 'caller not allowed')
            else:
                try:
                    message = json.loads(body.decode('utf-8'))
                except ValueError:
                    message = None
                answer = answer_for(message, config)
        except Exception as error:  # (an answer, whatever went wrong: the browser waits for one)
            answer = fail('failed', str(error))
        write_message(standard_output, answer)


if __name__ == '__main__':
    main()
