const { execFile } = require('child_process');
const path = require('path');

/**
 * Opens the native OS Folder Picker dialog on Windows, macOS, and Linux.
 * Returns the selected absolute folder path, or null if the user cancelled.
 */
function pickFolderNative() {
  return new Promise((resolve, reject) => {
    const platform = process.platform;

    if (platform === 'darwin') {
      execFile(
        'osascript',
        ['-e', 'POSIX path of (choose folder with prompt "Select Approved Folder for Lumus")'],
        { timeout: 120000 },
        (err, stdout) => {
          if (err) {
            if (err.code === 1 || String(err.message).includes('-128')) return resolve(null);
            return reject(new Error(`macOS folder picker error: ${err.message}`));
          }
          const picked = (stdout || '').trim();
          resolve(picked ? path.resolve(picked) : null);
        }
      );
      return;
    }

    if (platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms;',
        '$d = New-Object System.Windows.Forms.FolderBrowserDialog;',
        '$d.Description = "Select Approved Folder for Lumus";',
        '$d.ShowNewFolderButton = $true;',
        'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }',
      ].join(' ');
      execFile(
        'powershell.exe',
        ['-NoProfile', '-STA', '-Command', psScript],
        { timeout: 120000 },
        (err, stdout) => {
          if (err) return reject(new Error(`Windows folder picker error: ${err.message}`));
          const picked = (stdout || '').trim();
          resolve(picked ? path.resolve(picked) : null);
        }
      );
      return;
    }

    // Linux: try zenity -> kdialog -> python3 tkinter
    execFile(
      'zenity',
      ['--file-selection', '--directory', '--title=Select Approved Folder for Lumus'],
      { timeout: 120000 },
      (err, stdout) => {
        if (!err) {
          const picked = (stdout || '').trim();
          return resolve(picked ? path.resolve(picked) : null);
        }
        // Exit code 1 means user clicked Cancel in zenity
        if (err.code === 1) return resolve(null);

        // Fallback to python3 tkinter if zenity isn't available
        execFile(
          'python3',
          [
            '-c',
            'import tkinter as tk; from tkinter import filedialog; r = tk.Tk(); r.withdraw(); r.attributes("-topmost", True); p = filedialog.askdirectory(title="Select Approved Folder for Lumus"); print(p or "")',
          ],
          { timeout: 120000 },
          (pyErr, pyOut) => {
            if (pyErr) {
              return reject(new Error('No native desktop display available for folder picker. Use manual path instead.'));
            }
            const picked = (pyOut || '').trim();
            resolve(picked ? path.resolve(picked) : null);
          }
        );
      }
    );
  });
}

module.exports = {
  pickFolderNative,
};
