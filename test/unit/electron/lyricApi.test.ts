import net from 'node:net';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';

// test/unit/electron/lyricApi.test.ts
// Verifies the public lyric shape and the token-protected loopback HTTP contract.

const { createLyricApi, sanitizeLyricData } = require('../../../electron/lyricApi.cjs') as {
    createLyricApi: (options: Record<string, unknown>) => {
        buildStatus: () => { running: boolean; token: string | null };
        publishLyricData: (lyrics: unknown, offset?: number, clipStartMs?: number) => boolean;
        setEnabled: (enabled: boolean) => Promise<{
            enabled: boolean;
            running: boolean;
            url: string | null;
            token: string | null;
        }>;
        stop: () => Promise<unknown>;
    };
    sanitizeLyricData: (lyrics: unknown, offset?: number, clipStartMs?: number) => unknown;
};

const activeApis: Array<{ stop: () => Promise<unknown> }> = [];

afterEach(async () => {
    await Promise.all(activeApis.splice(0).map(api => api.stop()));
});

const getFreePort = () => new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
            reject(new Error('Failed to resolve a free port.'));
            return;
        }
        server.close(error => error ? reject(error) : resolve(address.port));
    });
    server.on('error', reject);
});

const createStore = () => {
    const values = new Map<string, unknown>();
    return {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => values.set(key, value),
    };
};

const getJson = (
    url: string,
    options: { token?: string | null; method?: string } = {},
) => new Promise<{
    body: unknown;
    headers: http.IncomingHttpHeaders;
    statusCode: number;
}>((resolve, reject) => {
    const headers = options.token ? { Authorization: `Bearer ${options.token}` } : undefined;
    const request = http.request(url, { method: options.method ?? 'GET', headers }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({
            body: JSON.parse(body),
            headers: response.headers,
            statusCode: response.statusCode ?? 0,
        }));
    });
    request.on('error', reject);
    request.end();
});

describe('desktop lyric API', () => {
    it('removes renderer-only fields and renames the public fields', () => {
        expect(sanitizeLyricData({
            title: 'Song',
            artist: 'Artist',
            isWordByWord: true,
            ttml: { timingMode: 'Word', agents: { v1: { id: 'v1' } } },
            lines: [{
                id: 'line-1',
                fullText: 'Hello',
                startTime: 1,
                endTime: 2,
                renderHints: { fastReveal: true },
                translation: '你好',
                words: [{ text: 'Hello', startTime: 1, endTime: 2, syllables: [{ text: 'Hel' }] }],
            }],
        })).toEqual({
            title: 'Song',
            artist: 'Artist',
            wordByWord: true,
            offset: 0,
            clipStartMs: 0,
            lines: [{
                text: 'Hello',
                startTime: 1,
                endTime: 2,
                translation: '你好',
                words: [{ text: 'Hello', startTime: 1, endTime: 2 }],
            }],
        });
    });

    it('requires a Bearer token and serves the latest snapshot only to authorized clients', async () => {
        const port = await getFreePort();
        const api = createLyricApi({
            store: createStore(),
            getMainWindow: () => null,
            enabledSettingKey: 'TEST_LYRIC_API_ENABLED',
            port,
        });
        activeApis.push(api);

        const status = await api.setEnabled(true);
        expect(status).toMatchObject({ enabled: true, running: true });
        expect(status.token).toBeTruthy();
        if (!status.url || !status.token) throw new Error('Lyric API did not return an endpoint and token.');

        const unauthenticated = await getJson(status.url);
        expect(unauthenticated.statusCode).toBe(401);
        expect(unauthenticated.headers['www-authenticate']).toContain('Bearer');
        expect(await getJson(status.url, { token: 'invalid' })).toMatchObject({ statusCode: 401 });

        expect((await getJson(status.url, { token: status.token })).body).toBeNull();

        api.publishLyricData({
            lines: [{ fullText: 'Line', startTime: 0, endTime: 1, words: [] }],
        }, -250);
        const response = await getJson(status.url, { token: status.token });
        expect(response.headers['access-control-allow-origin']).toBe(`http://127.0.0.1:${port}`);
        expect(response.body).toEqual({
            offset: -250,
            clipStartMs: 0,
            lines: [{ text: 'Line', startTime: 0, endTime: 1, words: [] }],
            wordByWord: false,
        });
    });

    it('adds where a preview clip starts without changing what offset means', async () => {
        const port = await getFreePort();
        const api = createLyricApi({
            store: createStore(),
            getMainWindow: () => null,
            enabledSettingKey: 'TEST_LYRIC_API_ENABLED',
            port,
        });
        activeApis.push(api);
        const status = await api.setEnabled(true);
        if (!status.url || !status.token) throw new Error('Lyric API did not return an endpoint and token.');
        const lyrics = { lines: [{ fullText: 'Line', startTime: 70.5, endTime: 74.8, words: [] }] };

        api.publishLyricData(lyrics, -250, 64319);
        expect((await getJson(status.url, { token: status.token })).body).toMatchObject({ offset: -250, clipStartMs: 64319 });

        // The same lyrics moved on to the whole song: published again with no clip start.
        api.publishLyricData(lyrics, -250, 0);
        expect((await getJson(status.url, { token: status.token })).body).toMatchObject({ offset: -250, clipStartMs: 0 });
    });

    it('publishes 0 for a clip start that is missing, negative or not a number', () => {
        const lyrics = { lines: [] };
        for (const clipStartMs of [undefined, -1, Number.NaN, Number.POSITIVE_INFINITY, '64319' as unknown as number]) {
            expect(sanitizeLyricData(lyrics, 0, clipStartMs)).toMatchObject({ clipStartMs: 0 });
        }
    });
});
