import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=b=>createHash('sha256').update(b).digest('hex');
export function packIco(images){
 const header=Buffer.alloc(6+16*images.length);header.writeUInt16LE(1,2);header.writeUInt16LE(images.length,4);let offset=header.length;
 for(const [i,{size,png}] of images.entries()){
  const at=6+16*i;header[at]=size%256;header[at+1]=size%256;header.writeUInt16LE(1,at+4);header.writeUInt16LE(32,at+6);
  header.writeUInt32LE(png.length,at+8);header.writeUInt32LE(offset,at+12);offset+=png.length;
 }
 return Buffer.concat([header,...images.map(x=>x.png)]);
}
export async function brand(source){
 const receipt=JSON.parse(await fs.readFile(path.join(source,'gm-source-patches.json'),'utf8'));
 if(receipt.status!=='GM_DESKTOP_SOURCE_PATCHED')throw Error('BRAND_REQUIRES_PATCHED_SOURCE');
 const provenance=JSON.parse(await fs.readFile(path.join(ROOT,'packaging/assets/provenance.json'),'utf8'));
 const vectors=await fs.readFile(path.join(ROOT,'packaging/assets/gm-site-icon.svg'));
 if(hash(vectors)!==provenance.files.find(x=>x.file==='gm-site-icon.svg')?.sha256)throw Error('GM_BRAND_ASSET_IDENTITY_MISMATCH');
 const require=createRequire(path.join(source,'apps/desktop/package.json'));const sharp=require('sharp');
 const resources=path.join(source,'apps/desktop/resources'),files=[];
 for(const [name,size] of [['icon-windows.png',512],['icon-macos.png',1024]]){
  const png=await sharp(vectors).resize(size,size).png().toBuffer();await fs.writeFile(path.join(resources,name),png);files.push({file:name,sha256:hash(png)});
 }
 await fs.writeFile(path.join(resources,'icon-windows.svg'),vectors);
 const images=await Promise.all([16,24,32,48,64,128,256].map(async size=>({size,png:await sharp(vectors).resize(size,size).png().toBuffer()})));
 const ico=packIco(images);await fs.writeFile(path.join(resources,'tray-windows.ico'),ico);files.push({file:'tray-windows.ico',sha256:hash(ico)});
 const inner=vectors.toString('utf8').replace(/^<svg[^>]*>/,'').replace(/<\/svg>\s*$/,'');
 const logo=(x,y,size)=>`<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 512 512">${inner}</svg>`;
 for(const [name,dark,scale] of [['brand.png',false,1],['brand-2x.png',false,2],['brand-dark.png',true,1],['brand-dark-2x.png',true,2]]){
  const color=dark?'#f4f4f6':'#151517',muted=dark?'#b0b0bb':'#666672';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${600*scale}" height="${196*scale}" viewBox="0 0 600 196">${logo(250,8,100)}<text x="300" y="145" text-anchor="middle" font-family="Arial,sans-serif" font-size="28" font-weight="700" fill="${color}">GhostMetal</text><text x="300" y="174" text-anchor="middle" font-family="Arial,sans-serif" font-size="14" fill="${muted}">Private AI. On hardware we own.</text></svg>`;
  const png=await sharp(Buffer.from(svg)).png().toBuffer(),file='installer/assets/'+name;
  await fs.writeFile(path.join(source,'apps/desktop',file),png);files.push({file,sha256:hash(png)});
 }
 const sidebar=`<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314"><rect width="164" height="314" fill="#151517"/>${logo(34,52,96)}<text x="82" y="186" text-anchor="middle" font-family="Arial,sans-serif" font-size="19" font-weight="700" fill="#f4f4f6">GhostMetal</text><text x="82" y="215" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" fill="#b0b0bb">Private AI.</text><text x="82" y="235" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" fill="#b0b0bb">On hardware we own.</text></svg>`;
 const sidebarPng=await sharp(Buffer.from(sidebar)).png().toBuffer(),sidebarFile='installer/assets/uninstaller-sidebar.png';
 await fs.writeFile(path.join(source,'apps/desktop',sidebarFile),sidebarPng);files.push({file:sidebarFile,sha256:hash(sidebarPng)});
 await fs.writeFile(path.join(source,'gm-branding.json'),JSON.stringify({schema:1,provenance,generated:files},null,2)+'\n');
 return files;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{console.log(JSON.stringify(await brand(path.resolve(process.argv[2]))));}catch(error){console.error(error.message);process.exitCode=1;}}
