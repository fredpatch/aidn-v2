import fs from 'node:fs';import pg from 'pg';
const c=JSON.parse(fs.readFileSync('.superpowers/inspection-c3-browser-config.json'));const p=new pg.Pool({connectionString:c.databaseUrl});
const id=(await p.query("INSERT INTO users(employee_code,full_name,email,password_hash,first_login) SELECT 'C3_bootstrap','TEST ONLY bootstrap','c3_bootstrap@example.test',password_hash,false FROM users LIMIT 1 RETURNING id")).rows[0].id;await p.query("INSERT INTO user_roles(user_id,role) VALUES($1,'SU')",[id]);await p.end();
