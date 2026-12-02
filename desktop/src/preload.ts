/**
 * LifeFlow Desktop Preload Script
 *
 * Deliberately exposes ZERO Node.js or Electron APIs to the rendered website.
 * Running with contextIsolation=true, nodeIntegration=false, sandbox=true ensures
 * the website runs inside the exact same security boundary as a modern browser.
 */
'use strict'
