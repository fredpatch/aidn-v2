import path from 'node:path';
import {createServer} from 'vite';
const app=process.argv[2],port=Number(process.argv[3]);process.chdir(path.resolve('apps',app));
const server=await createServer({server:{host:'127.0.0.1',port,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:4153',changeOrigin:true}}}});await server.listen();console.log('READY '+app+' '+port);
