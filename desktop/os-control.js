const { execFile, exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function getEnhancedEnv(extraEnv = {}) {
  const sep = process.platform === 'win32' ? ';' : ':';
  const extraPaths = process.platform === 'darwin'
    ? ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
    : process.platform === 'linux'
      ? ['/usr/local/bin', '/usr/bin', '/bin']
      : [];
  const currentPath = process.env.PATH || '';
  const mergedPath = [...new Set([...extraPaths, ...currentPath.split(sep).filter(Boolean)])].join(sep);
  return { ...process.env, PATH: mergedPath, ...extraEnv };
}

function execPromise(cmd, opts = {}) {
  return new Promise((resolve, reject) => {
    exec(
      cmd,
      { maxBuffer: 15 * 1024 * 1024, timeout: 120000, windowsHide: true, env: getEnhancedEnv(), ...opts },
      (err, stdout, stderr) => {
        if (err) {
          const detail = [stderr?.trim(), stdout?.trim(), err.message].filter(Boolean).join('\n');
          return reject(new Error(detail));
        }
        resolve({ stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

function execFilePromise(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { maxBuffer: 15 * 1024 * 1024, timeout: 20000, windowsHide: true, ...opts },
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === 'ENOENT' && bin === 'xdotool') {
            return reject(new Error('Mouse and keyboard control needs xdotool. Install it with your package manager, for example: sudo apt install xdotool'));
          }
          return reject(new Error(stderr?.trim() || err.message));
        }
        resolve({ stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

// The desktop app fills these in: it knows the real screen and draws the OLC arrow.
const hooks = {
  screenSize: null, // () => ({ width, height, scale }) of the primary screen
  beforeInput: null, // async () => {} clears OLC windows out of the way, throws when the system blocks input
  point: null, // async (x, y) => {} moves the visible arrow there
  clicked: null // (x, y) => {} shows the click
};

async function getScreenSize() {
  const platform = process.platform;
  if (hooks.screenSize) return hooks.screenSize();
  try {
    if (platform === 'darwin') {
      const { stdout } = await execFilePromise('osascript', [
        '-e',
        'tell application "Finder" to get bounds of window of desktop'
      ]);
      const parts = stdout.trim().split(',').map((n) => parseInt(n.trim(), 10));
      if (parts.length === 4 && !Number.isNaN(parts[2])) {
        return { width: parts[2] - parts[0], height: parts[3] - parts[1] };
      }
    } else if (platform === 'win32') {
      const ps = 'Add-Type -AssemblyName System.Windows.Forms; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; Write-Output "$($b.Width),$($b.Height)"';
      const { stdout } = await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
      const [w, h] = stdout.trim().split(',').map((n) => parseInt(n, 10));
      if (w && h) return { width: w, height: h };
    } else {
      const { stdout } = await execPromise("xdpyinfo | awk '/dimensions:/ {print $2}' | head -n 1");
      const [w, h] = stdout.trim().split('x').map((n) => parseInt(n, 10));
      if (w && h) return { width: w, height: h };
    }
  } catch (_) {}
  return { width: 1920, height: 1080 };
}

async function captureScreen() {
  const platform = process.platform;
  const tmpFile = path.join(os.tmpdir(), `olc-screen-${Date.now()}.png`);
  const size = await getScreenSize();

  try {
    if (platform === 'darwin') {
      await execFilePromise('screencapture', ['-x', '-t', 'png', tmpFile]);
    } else if (platform === 'win32') {
      const ps = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$bmp.Save('${tmpFile.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
`;
      await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
    } else {
      try {
        await execFilePromise('scrot', [tmpFile]);
      } catch (_) {
        await execFilePromise('import', ['-window', 'root', tmpFile]);
      }
    }

    const buf = fs.readFileSync(tmpFile);
    fs.unlinkSync(tmpFile);
    return {
      imageBase64: buf.toString('base64'),
      mimeType: 'image/png',
      width: size.width,
      height: size.height
    };
  } catch (err) {
    if (fs.existsSync(tmpFile)) {
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
    throw err;
  }
}

function normalizeCoord(val, maxDim) {
  const num = Number(val);
  if (Number.isNaN(num)) return 0;
  return Math.max(0, Math.min(maxDim - 1, Math.round(num)));
}

const MAC_BLOCKED = 'macOS is blocking mouse and keyboard control. Open System Settings > Privacy & Security > Accessibility and turn on OLC Desktop. If it is already on, remove it with the minus button and add it again, then restart OLC.';

// Uses the scripting built into macOS, so it works without Xcode tools.
async function runMacPointer(body, args = []) {
  const script = `ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices');
function run(argv) {
  const [x, y, right, count] = argv.map(Number);
  if (!$.AXIsProcessTrusted()) return 'blocked';
  const post = (type, clicks) => {
    const ev = $.CGEventCreateMouseEvent($(), type, { x, y }, right ? 1 : 0);
    if (clicks) $.CGEventSetIntegerValueField(ev, 1, clicks);
    $.CGEventPost(0, ev);
  };
  ${body}
  return 'ok';
}`;
  const { stdout } = await execFilePromise('osascript', ['-l', 'JavaScript', '-e', script, ...args.map(String)]);
  const out = stdout.trim();
  if (out === 'blocked') throw new Error(MAC_BLOCKED);
  if (out !== 'ok') throw new Error('The mouse did not reach the target, so nothing was clicked.');
}

// macOS drops events silently, so check that the pointer arrived before pressing.
const MAC_MOVE = `
  post(5);
  delay(0.04);
  const at = $.CGEventGetLocation($.CGEventCreate($()));
  if (Math.abs(at.x - x) > 3 || Math.abs(at.y - y) > 3) return 'missed';`;

async function toScreenPoint(x, y) {
  const { width, height, scale = 1 } = await getScreenSize();
  const px = normalizeCoord(x, width);
  const py = normalizeCoord(y, height);
  // xdotool counts physical pixels
  const k = process.platform === 'linux' ? scale : 1;
  return { px, py, sx: Math.round(px * k), sy: Math.round(py * k) };
}

async function moveMouse(x, y) {
  const { px, py, sx, sy } = await toScreenPoint(x, y);
  const platform = process.platform;
  if (hooks.point) await hooks.point(px, py);

  if (platform === 'darwin') {
    await runMacPointer(MAC_MOVE, [px, py, 0, 0]);
  } else if (platform === 'win32') {
    const ps = `
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class M { [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); }'
[M]::SetCursorPos(${px}, ${py})
`;
    await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
  } else {
    await execFilePromise('xdotool', ['mousemove', String(sx), String(sy)]);
  }
  return { ok: true, action: 'move_mouse', x: px, y: py };
}

async function clickMouse(x, y, button = 'left', count = 1) {
  const { px, py, sx, sy } = await toScreenPoint(x, y);
  const platform = process.platform;
  if (hooks.point) await hooks.point(px, py);

  if (platform === 'darwin') {
    await runMacPointer(`${MAC_MOVE}
  for (let i = 1; i <= count; i++) {
    post(right ? 3 : 1, i);
    delay(0.03);
    post(right ? 4 : 2, i);
    delay(0.05);
  }`, [px, py, button === 'right' ? 1 : 0, Math.max(1, count)]);
  } else if (platform === 'win32') {
    const downFlag = button === 'right' ? '0x0008' : '0x0002';
    const upFlag = button === 'right' ? '0x0010' : '0x0004';
    const ps = `
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class M { [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e); }'
[M]::SetCursorPos(${px}, ${py})
for ($i=0; $i -lt ${Math.max(1, count)}; $i++) {
  [M]::mouse_event(${downFlag}, 0, 0, 0, [UIntPtr]::Zero)
  [M]::mouse_event(${upFlag}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
}
`;
    await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
  } else {
    const btnNum = button === 'right' ? '3' : '1';
    const args = ['mousemove', String(sx), String(sy), 'click'];
    if (count > 1) args.push('--repeat', String(count));
    args.push(btnNum);
    await execFilePromise('xdotool', args);
  }
  if (hooks.clicked) hooks.clicked(px, py);
  return { ok: true, action: count > 1 ? 'double_click' : button === 'right' ? 'right_click' : 'click', x: px, y: py, button };
}

async function typeText(text) {
  const platform = process.platform;
  const safe = String(text || '');
  if (platform === 'darwin') {
    const escaped = safe.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    await execFilePromise('osascript', ['-e', `tell application "System Events" to keystroke "${escaped}"`]);
  } else if (platform === 'win32') {
    const escaped = safe.replace(/([+^%~(){}[\]])/g, '{$1}').replace(/'/g, "''");
    const ps = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${escaped}')`;
    await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
  } else {
    await execFilePromise('xdotool', ['type', '--delay', '12', safe]);
  }
  return { ok: true, action: 'type_text', length: safe.length };
}

async function pressKey(keySpec) {
  const platform = process.platform;
  const raw = String(keySpec || '').trim().toLowerCase();
  if (!raw) throw new Error('Empty key');
  if (platform === 'darwin') {
    const keyMap = { enter: '36', return: '36', tab: '48', space: '49', escape: '53', esc: '53', backspace: '51' };
    if (keyMap[raw]) {
      await execFilePromise('osascript', ['-e', `tell application "System Events" to key code ${keyMap[raw]}`]);
    } else {
      await execFilePromise('osascript', ['-e', `tell application "System Events" to keystroke "${raw.replace(/"/g, '\\"')}"`]);
    }
  } else if (platform === 'win32') {
    const map = { enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', escape: '{ESC}', esc: '{ESC}', backspace: '{BS}' };
    const k = map[raw] || raw;
    await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${k}')`]);
  } else {
    await execFilePromise('xdotool', ['key', raw]);
  }
  return { ok: true, action: 'press_key', key: raw };
}

async function scrollScreen(dy = -300) {
  const platform = process.platform;
  const amount = Math.round(Number(dy) || -300);
  if (platform === 'darwin') {
    await runMacPointer(`$.CGEventPost(0, $.CGEventCreateScrollWheelEvent($(), 0, 1, ${amount}));`);
  } else if (platform === 'win32') {
    const ps = `
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class M { [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e); }'
[M]::mouse_event(0x0800, 0, 0, ${amount}, [UIntPtr]::Zero)
`;
    await execFilePromise('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
  } else {
    const btn = amount < 0 ? '5' : '4';
    await execFilePromise('xdotool', ['click', '--repeat', '4', btn]);
  }
  return { ok: true, action: 'scroll', dy: amount };
}

async function runCommand(command, cwd) {
  const cmd = String(command || '').trim();
  if (!cmd) throw new Error('Empty command');
  const workDir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  const result = await execPromise(cmd, { cwd: workDir });
  return {
    ok: true,
    action: 'run_command',
    command: cmd,
    cwd: workDir,
    stdout: result.stdout.slice(0, 6000),
    stderr: result.stderr.slice(0, 2000)
  };
}

function resolveSafePath(cwd, targetPath) {
  const base = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : os.homedir();
  const resolved = path.resolve(base, targetPath || '.');
  if (!resolved.startsWith(base)) {
    throw new Error('Path outside selected folder');
  }
  return resolved;
}

function listFiles(cwd, subDir = '.') {
  const dir = resolveSafePath(cwd, subDir);
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
    .slice(0, 100)
    .map((e) => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file' }));
  return { ok: true, action: 'list_files', dir, entries };
}

function browseDir(targetDir) {
  const dir = targetDir && fs.existsSync(targetDir) ? path.resolve(targetDir) : os.homedir();
  const parent = path.dirname(dir);
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
    .slice(0, 120)
    .map((e) => ({
      name: e.name,
      type: e.isDirectory() ? 'dir' : 'file',
      path: path.join(dir, e.name)
    }));
  return { ok: true, dir, parent: parent !== dir ? parent : null, entries };
}

function readFolderFile(cwd, filePath) {
  const full = resolveSafePath(cwd, filePath);
  const content = fs.readFileSync(full, 'utf8').slice(0, 32000);
  return { ok: true, action: 'read_file', path: filePath, content };
}

const fileBackups = new Map();

function makeDiffSummary(oldText, newText) {
  const oldLines = String(oldText || '').split('\n');
  const newLines = String(newText || '').split('\n');
  let added = 0;
  let removed = 0;
  const max = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < max; i++) {
    if (oldLines[i] !== newLines[i]) {
      if (i < oldLines.length) removed++;
      if (i < newLines.length) added++;
    }
  }
  return `+${added} / -${removed} lines`;
}

// One changed block with a line of context on each side, for the chat view.
function makeDiffLines(oldText, newText) {
  const a = String(oldText || '').split('\n');
  const b = String(newText || '').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const lines = [];
  if (start > 0) lines.push([start, ' ', a[start - 1]]);
  for (let i = start; i < a.length - end; i++) lines.push([i + 1, '-', a[i]]);
  for (let i = start; i < b.length - end; i++) lines.push([i + 1, '+', b[i]]);
  if (end > 0) lines.push([b.length - end + 1, ' ', b[b.length - end]]);
  return lines.slice(0, 60).map(([n, sign, text]) => [n, sign, text.slice(0, 300)]);
}

function writeFolderFile(cwd, filePath, content, base64) {
  const full = resolveSafePath(cwd, filePath);
  const existed = fs.existsSync(full);
  const prevContent = existed && !base64 ? fs.readFileSync(full, 'utf8') : null;
  const backupId = 'bk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  fileBackups.set(backupId, { full, existed, prevContent, filePath });
  if (fileBackups.size > 50) {
    const oldest = fileBackups.keys().next().value;
    fileBackups.delete(oldest);
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  if (base64) {
    fs.writeFileSync(full, Buffer.from(String(base64), 'base64'));
    return { ok: true, action: 'write_file', path: filePath, backupId, canUndo: true, diffSummary: existed ? 'Overwrote binary file' : 'Created binary file' };
  }
  const nextStr = String(content ?? '');
  fs.writeFileSync(full, nextStr, 'utf8');
  return {
    ok: true,
    action: 'write_file',
    path: filePath,
    backupId,
    canUndo: true,
    diffSummary: existed ? makeDiffSummary(prevContent, nextStr) : `Created (${nextStr.split('\n').length} lines)`,
    diff: existed ? makeDiffLines(prevContent, nextStr) : null
  };
}

function editFolderFile(cwd, filePath, target, replacement) {
  const full = resolveSafePath(cwd, filePath);
  const src = fs.readFileSync(full, 'utf8');
  if (!target || !src.includes(target)) {
    throw new Error(`Target snippet not found in ${filePath}`);
  }
  const backupId = 'bk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  fileBackups.set(backupId, { full, existed: true, prevContent: src, filePath });
  if (fileBackups.size > 50) {
    const oldest = fileBackups.keys().next().value;
    fileBackups.delete(oldest);
  }
  const updated = src.replace(target, () => String(replacement ?? ''));
  fs.writeFileSync(full, updated, 'utf8');
  return { ok: true, action: 'edit_file', path: filePath, backupId, canUndo: true, diffSummary: makeDiffSummary(src, updated), diff: makeDiffLines(src, updated) };
}

function undoFileAction(backupId) {
  const rec = fileBackups.get(backupId);
  if (!rec) return { ok: false, error: 'Undo snapshot expired or not found' };
  if (!rec.existed) {
    if (fs.existsSync(rec.full)) fs.unlinkSync(rec.full);
  } else {
    fs.writeFileSync(rec.full, String(rec.prevContent ?? ''), 'utf8');
  }
  fileBackups.delete(backupId);
  return { ok: true, path: rec.filePath };
}

function searchFolderFiles(cwd, query) {
  const base = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : process.cwd();
  const q = String(query || '').trim().toLowerCase();
  if (!q) throw new Error('Search query required');
  const matches = [];
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', '.firebase']);

  function walk(dir, depth = 0) {
    if (depth > 5 || matches.length >= 40) return;
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const item of items) {
      if (matches.length >= 40) break;
      if (item.name.startsWith('.') || skipDirs.has(item.name)) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(full, depth + 1);
      } else {
        const rel = path.relative(base, full);
        if (rel.toLowerCase().includes(q)) {
          matches.push({ path: rel, line: 0, snippet: '[filename match]' });
        }
        try {
          const stat = fs.statSync(full);
          if (stat.size > 300 * 1024) continue;
          const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              matches.push({ path: rel, line: i + 1, snippet: lines[i].trim().slice(0, 140) });
              if (matches.length >= 40) break;
            }
          }
        } catch (_) {}
      }
    }
  }
  walk(base);
  return { ok: true, action: 'search_files', query, matches };
}

const POINT_ACTIONS = new Set(['move_mouse', 'click', 'double_click', 'right_click']);
const INPUT_ACTIONS = new Set([...POINT_ACTIONS, 'type_text', 'press_key', 'scroll']);

async function executeAction(action, context = {}) {
  if (!action || typeof action !== 'object') throw new Error('Invalid action');
  const type = action.type;
  const cwd = context.cwd;
  // Without this a click with no position would land in the top left corner.
  if (POINT_ACTIONS.has(type) && ![action.x, action.y].every((v) => v !== null && v !== '' && Number.isFinite(Number(v)))) {
    throw new Error(`${type} needs x and y`);
  }
  if (INPUT_ACTIONS.has(type) && hooks.beforeInput) await hooks.beforeInput();
  if (type === 'move_mouse') return moveMouse(action.x, action.y);
  if (type === 'click') return clickMouse(action.x, action.y, action.button || 'left', 1);
  if (type === 'double_click') return clickMouse(action.x, action.y, action.button || 'left', 2);
  if (type === 'right_click') return clickMouse(action.x, action.y, 'right', 1);
  if (type === 'type_text') return typeText(action.text);
  if (type === 'press_key') return pressKey(action.key);
  if (type === 'scroll') return scrollScreen(action.dy ?? -300);
  if (type === 'run_command') return runCommand(action.command, cwd);
  if (type === 'write_file') return writeFolderFile(cwd, action.path, action.content, action.base64);
  if (type === 'edit_file') return editFolderFile(cwd, action.path, action.target, action.replacement);
  if (type === 'read_file') return readFolderFile(cwd, action.path);
  if (type === 'list_files') return listFiles(cwd, action.path || '.');
  if (type === 'search_files') return searchFolderFiles(cwd, action.query);
  throw new Error(`Unsupported action type: ${type}`);
}

module.exports = {
  hooks,
  MAC_BLOCKED,
  getScreenSize,
  captureScreen,
  moveMouse,
  clickMouse,
  typeText,
  pressKey,
  scrollScreen,
  runCommand,
  listFiles,
  browseDir,
  readFolderFile,
  writeFolderFile,
  editFolderFile,
  searchFolderFiles,
  undoFileAction,
  executeAction
};
