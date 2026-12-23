#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from './mcp.js';

// stdout carries the protocol, so anything for a person goes to stderr.
serveStdio(() => createServer(), { onerror: error => console.error(error.message) });
