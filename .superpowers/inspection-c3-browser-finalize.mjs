import fs from 'node:fs/promises';
const out='docs/qa/inspection-v2c3';let env=await fs.readFile(out+'/environment.mjs','utf8');env=env.replace("const original=new URL(cfg.DATABASE_URL); original.pathname='/postgres';", "const original=new URL(cfg.DATABASE_URL);\nif(!['localhost','127.0.0.1','[::1]'].includes(original.hostname))throw new Error('Acceptance requires a loopback PostgreSQL host');\noriginal.pathname='/postgres';");await fs.writeFile(out+'/environment.mjs',env);
for(const name of await fs.readdir(out))if(/^failure-[A-Za-z0-9]+\.png$/.test(name))await fs.unlink(out+'/'+name);
await fs.copyFile('.superpowers/inspection-c3-browser-cleanup.mjs',out+'/cleanup-recipe.mjs');
