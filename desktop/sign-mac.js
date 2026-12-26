// Seals the Mac app with its own bundle id. Without this macOS cannot tie the Accessibility and Screen Recording permissions to it.
const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
