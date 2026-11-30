import path from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const app = process.argv[2];
const port = Number(process.argv[3]);
process.chdir(path.resolve('apps', app));
const server = await createServer({
  configFile: false,
  plugins: [react()],
  resolve: { alias: { '@': path.resolve('src') } },
  server: {
    host: '127.0.0.1', port, strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:4253', changeOrigin: true } },
  },
});
await server.listen();
console.log(`READY ${app} ${port}`);
