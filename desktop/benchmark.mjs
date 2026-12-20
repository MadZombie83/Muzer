import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const count = Number(process.argv[2] || 10000);
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'muzer-benchmark-'));
const dir = path.join(temp, 'Music');
const wave = Buffer.alloc(556);
wave.write('RIFF'); wave.writeUInt32LE(548,4); wave.write('WAVEfmt ',8);
wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
wave.writeUInt32LE(8000,24); wave.writeUInt32LE(16000,28); wave.writeUInt16LE(2,32);
wave.writeUInt16LE(16,34); wave.write('data',36); wave.writeUInt32LE(512,40);
let child;
try {
  for(let i=0;i<count;i++){
    const album=path.join(dir,'Album '+Math.floor(i/10));
    if(i%10===0) await fs.mkdir(album,{recursive:true});
    wave.writeUInt32LE(i,44);
    await fs.writeFile(path.join(album,'Song '+String(i).padStart(6,'0')+'.wav'),wave);
  }
  const args=['--user-data-dir='+path.join(temp,'profile'), '.'];
  if(process.env.MUZER_CI_HEADLESS) args.unshift('--no-sandbox','--ozone-platform=headless','--disable-gpu');
  child=await electron.launch({args,executablePath:process.env.ELECTRON_BINARY,timeout:25000});
  child.process().stderr.on('data', b=>console.error(String(b).slice(0,350)));
  const page=await child.firstWindow({timeout:20000});
  page.on('pageerror',err=>console.error(err));
  page.setDefaultTimeout(180000);
  const response=await fetch(new URL('/api/health',page.url()));
  assert.equal(response.status,403);
  await page.getByLabel('Folder path on this computer').fill(dir);
  await page.evaluate(()=>{window.gaps=[];let last=performance.now();setInterval(()=>{const now=performance.now();window.gaps.push(now-last);last=now},50)});
  const start=Date.now();
  await page.getByRole('button',{name:'Scan this folder'}).click();
  await page.locator('.sidebar').getByRole('button',{name:/^Library/}).waitFor();
  console.log('scan to overview ms',Date.now()-start,'max 50ms timer gap',await page.evaluate(()=>Math.max(...window.gaps)));
  const open=Date.now();
  await page.locator('.sidebar').getByRole('button',{name:/^Library/}).click();
  const rows=page.locator('.track-table .track-row:not(.track-row--head)');
  await rows.first().waitFor();
  console.log('library ms',Date.now()-open,'mounted',await rows.count());
  assert.equal(await rows.count(),Math.min(100,count));
  if(count>100){
    assert.ok((await page.locator('.list-pager').innerText()).replace(/\D/g, '').endsWith(String(count)), 'scan truncated');
    await page.locator('.list-pager').getByText('Next').click();
    await page.locator('.track-table').getByText(/000100/).first().waitFor();
  }
  const search=Date.now();
  await page.getByPlaceholder('Search songs, artists or albums').fill(String(count-1).padStart(6,'0'));
  await page.waitForFunction(()=>document.querySelectorAll('.track-table .track-row').length===2);
  console.log('search ms',Date.now()-search,'tracks',count);
  await page.reload();
  await page.getByText('Open saved catalog').waitFor();
  const reopen = Date.now();
  await page.getByText('Open saved catalog').click();
  await page.locator('.sidebar').getByRole('button',{name:/^Library/}).waitFor();
  console.log('saved catalog ms',Date.now()-reopen);
} finally {
  if(child) await child.close();
  await fs.rm(temp,{recursive:true,force:true});
}
