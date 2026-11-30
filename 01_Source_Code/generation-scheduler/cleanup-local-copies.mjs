import pg from 'pg';
import {createRequire} from 'node:module';
import {appModule} from './plans.mjs';

if(!process.env.LOGO_OSS_STORAGE_ROLE_ARN||!process.env.RESULT_DIRECTORY||!process.env.S7_SPACE_DIR)throw Error('Cloud storage and local directories required');
const {createGenerationStorage}=await import(appModule('logo-generation-storage.mjs'));
const {cleanupLocalCopies}=await import(appModule('logo-local-copies.mjs'));
const sharp=createRequire(appModule('package.json'))('sharp');sharp.concurrency(1);sharp.cache(false);
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:3000,statement_timeout:5000});
try{
 const jobs=await pool.query("SELECT id FROM jobs WHERE status='SUCCEEDED' AND params ? 'batchId'");
 const report=await cleanupLocalCopies({spaceDir:process.env.S7_SPACE_DIR,directory:process.env.RESULT_DIRECTORY,storage:createGenerationStorage(),completedIds:jobs.rows.map(row=>row.id)});
 console.log(JSON.stringify({at:new Date().toISOString(),...report}));
}finally{await pool.end();}
