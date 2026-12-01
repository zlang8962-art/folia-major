'use strict';

// Check the built main HTML: production must not rely on inline scripts, while
// runtime-injected <style> elements remain explicitly allowed by CSP.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const htmlPath = path.join(root, 'dist', 'index.html');
if (!fs.existsSync(htmlPath)) {
    throw new Error(`Missing built HTML: ${htmlPath}`);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const cspMatch = /<meta[^>]+http-equiv="Content-Security-Policy"[^>]+content="([^"]+)"/i.exec(html);
if (!cspMatch) {
    throw new Error('Built index.html is missing the Content-Security-Policy meta tag.');
}
const csp = cspMatch[1];
if (!/script-src\s+'self'\s+'wasm-unsafe-eval'(?!\s+'unsafe-inline')/.test(csp)) {
    throw new Error(`Production script-src must stay restricted: ${csp}`);
}
if (!/style-src-elem\s+'self'\s+'unsafe-inline'/.test(csp)) {
    throw new Error(`Runtime-injected styles must remain explicitly allowed: ${csp}`);
}

const executableInlineScripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((match) => {
        const attributes = match[1] || '';
        const body = match[2] || '';
        if (/\bsrc\s*=/.test(attributes) || !body.trim()) return false;
        const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1]?.toLowerCase();
        return !type || type === 'module' || type === 'text/javascript' || type === 'application/javascript';
    });
if (executableInlineScripts.length > 0) {
    throw new Error(`Built index.html contains ${executableInlineScripts.length} executable inline script(s).`);
}

console.log('Built HTML CSP check passed: no executable inline scripts and production script-src remains restricted.');
