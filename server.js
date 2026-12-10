import http from 'node:http';
import os from 'node:os'
import path from 'node:path'
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {askGemini, AppError, MODES} from './gemini.js';
// import { rejects } from 'node:assert'; import { resolve } from 'node:dns'; import { url } from 'node:inspector';
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const SERVER_NAME = process.env.SERVER_NAME || os.hostname()

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const MAX_BODY_BYTES = 2000;
const MIN_QUESTION = 3
const MAX_QUESTION = 200

const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
};

const BASE_HEADERS = {
    'X-Served-By': SERVER_NAME, // shows which server answered (handy for load balancer tests)
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
}

function send(res,status,body,headers = {}){
    res.writeHead(status, {...BASE_HEADERS, ...headers})
    res.end(body);
}

function sendJson(res, status,data){
    send(res, status, JSON.stringify(data), {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    })
}

function readBody(req){
    return new Promise((resolve, rejects) => {
        let size=0
        const chunks = [];
        req.on('data', function onData(chunk){
            size += chunk.length
            if (size > MAX_BODY_BYTES) {
                req.off('data', onData); // stop collecting, throw the rest away
                req.resume();
                rejects(new AppError(413, 'That request is too long.'));
                return;
            }
            chunks.push(chunk);  
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', rejects);
    })
}

function validateAsk(body) {
  if (!body || typeof body !== 'object') {
    throw new AppError(400, 'Send JSON with "mode" and "question".');
  }
  if (!MODES.has(body.mode)) {
    throw new AppError(400, 'Choose "tools" or "knowledge".');
  }
  const question = typeof body.question === 'string' ? body.question.replace(/\s+/g, ' ').trim() : '';
  if (question.length < MIN_QUESTION) {
    throw new AppError(400, 'Type the task, for example "to build a brick wall".');
  }
  if (question.length > MAX_QUESTION) {
    throw new AppError(400, `Keep the task under ${MAX_QUESTION} characters.`);
  }
  return { mode: body.mode, question };
}

async function handleAsk(req, res){
    if (req.method !== 'POST') {
        return sendJson(res, 405, { error: 'Use POST for /api/ask.' });
    }
    if (!(req.headers['content-type'] || '').includes('application/json')) {
        return sendJson(res, 415, { error: 'Send the question as JSON.' });
    }
    const raw = await readBody(req)
    let body;
    try {
        body = JSON.parse(raw);
    } catch {
        throw new AppError(400, 'The request was not valid JSON.');
    }

    const {mode, question} = validateAsk(body)
    const result = await askGemini(mode, question)
    sendJson(res, 200, {mode, question, ...result,server: SERVER_NAME})
}

async function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return send(res, 405, 'Method not allowed', { 'Content-Type': 'text/plain; charset=utf-8' });
    }

    let relative;
    try {
        relative = decodeURIComponent(pathname);
    } catch {
        return send(res, 400, 'Bad request', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    if (relative.endsWith('/')) relative += 'index.html';

    // safety from serving server files to public user
    const filePath = path.join(PUBLIC_DIR, relative);
    const insidePublic = filePath.startsWith(PUBLIC_DIR + path.sep);
    const hasHiddenPart = relative.split('/').some((part) => part.startsWith('.'));
    if (!insidePublic || hasHiddenPart || relative.includes('\0')) {
        return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }

    try {
        const file = await readFile(filePath);
        const type = CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream';
        send(res, 200, req.method === 'HEAD' ? undefined : file, {
            'Content-Type': type,
            'Cache-Control': 'no-cache',
        });
    }catch{
        send(res, 404, 'not found')
    }
}

const server = http.createServer(async (req, res) => {
    const started = Date.now()
    res.on('finish', () => {
        console.log(`${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`)
    })

    try{
        const {pathname} = new URL(req.url, 'http://localhost')
        if (pathname === '/api/ask') return await handleAsk(req, res);
        if (pathname === '/api/health') return sendJson(res, 200, { status: 'ok', server: SERVER_NAME });
        if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Unknown API route.' });

        return await serveStatic(req, res, pathname);
    } catch (err) {
        if (res.headersSent) return res.destroy();
        if (err instanceof AppError) return sendJson(res, err.status, { error: err.message });
        console.error('[server] unexpected error:', err);
        return sendJson(res, 500, { error: 'Something went wrong on the server. Please try again.' });
    }
})


server.listen(PORT, HOST, () => {
    console.log(`I need app running on http://${HOST}: ${PORT} (server: ${SERVER_NAME})`)
    if(!process.env.GEMINI_API_KEY) {
        console.warn('warning: gem key not set so /api/ask will not return')
    }
})