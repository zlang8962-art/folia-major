'use strict';

// Check the built main HTML: production must not rely on inline scripts, while
// Folium mod resources and runtime-injected <style> elements remain allowed.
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

const directives = new Map();
for (const part of cspMatch[1].split(';')) {
    const fields = part.trim().split(/\s+/).filter(Boolean);
    if (fields.length > 0) directives.set(fields[0], fields.slice(1));
}
const requireSources = (directive, required) => {
    const sources = directives.get(directive);
    if (!sources) throw new Error(`Built CSP is missing ${directive}.`);
    const missing = required.filter(source => !sources.includes(source));
    if (missing.length > 0) {
        throw new Error(`${directive} is missing required sources: ${missing.join(', ')}`);
    }
    return sources;
};

const scriptSources = requireSources('script-src', ["'self'", "'wasm-unsafe-eval'", 'folia-mod:']);
if (scriptSources.includes("'unsafe-inline'")) {
    throw new Error("Production script-src must not include 'unsafe-inline'.");
}
requireSources('style-src-elem', ["'self'", "'unsafe-inline'", 'folia-mod:']);
requireSources('style-src-attr', ["'unsafe-inline'"]);
requireSources('img-src', ["'self'", 'data:', 'blob:', 'folia-mod:', 'folia-fnmusic:', 'https:', 'http:']);
requireSources('media-src', ["'self'", 'blob:', 'folia-mod:', 'folia-fnmusic:', 'https:', 'http:']);
requireSources('font-src', ["'self'", 'data:', 'folia-mod:', 'https:']);
requireSources('connect-src', ["'self'", 'folia-mod:', 'https:', 'http:', 'ws:', 'wss:', 'blob:', 'data:']);
requireSources('worker-src', ["'self'", 'blob:', 'folia-mod:']);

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

console.log('Built HTML CSP check passed: folia-mod resources are allowed, no executable inline scripts, and production script-src remains restricted.');
