import { mkdir, copyFile } from 'node:fs/promises';
await mkdir('public', { recursive: true });
await Promise.all(['index.html', 'cloud.js'].map(file => copyFile(file, `public/${file}`)));
