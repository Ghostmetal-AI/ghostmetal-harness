import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=b=>createHash('sha256').update(b).digest('hex');
const PLATE_PATH='M0 0H40V40H0Z M12 10H21V30H12Z';
const WORDMARK_PATH='M498 12Q290 12 187 -76Q83 -165 83 -343Q83 -459 135 -538Q187 -618 284 -658Q381 -698 515 -698Q608 -698 682 -684Q755 -669 806 -639Q858 -608 885 -561Q912 -514 912 -449H826Q826 -503 800 -537Q775 -571 731 -590Q687 -608 632 -615Q577 -623 518 -623Q449 -623 387 -609Q325 -595 277 -564Q228 -533 201 -481Q174 -430 174 -357V-333Q174 -234 215 -175Q257 -116 329 -90Q402 -64 496 -64Q619 -64 691 -90Q763 -116 794 -163Q826 -211 826 -274V-290H501V-364H913V0H849L838 -106Q803 -62 749 -36Q695 -10 630 1Q566 12 498 12ZM1141 0V-686H1229V-390H1763V-686H1851V0H1763V-312H1229V0ZM2489 12Q2357 12 2260 -28Q2163 -69 2111 -148Q2059 -227 2059 -343Q2059 -460 2111 -539Q2163 -617 2260 -658Q2357 -698 2489 -698Q2623 -698 2720 -658Q2816 -617 2868 -539Q2920 -460 2920 -343Q2920 -227 2868 -148Q2816 -69 2720 -28Q2623 12 2489 12ZM2490 -64Q2562 -64 2623 -79Q2685 -94 2731 -126Q2777 -158 2803 -210Q2829 -261 2829 -333V-355Q2829 -426 2803 -477Q2777 -528 2731 -560Q2685 -592 2623 -607Q2562 -623 2490 -623Q2418 -623 2356 -607Q2295 -592 2248 -560Q2201 -528 2176 -477Q2150 -426 2150 -355V-333Q2150 -261 2176 -210Q2201 -158 2248 -126Q2295 -94 2357 -79Q2418 -64 2490 -64ZM3445 12Q3374 12 3309 4Q3244 -5 3194 -27Q3143 -49 3114 -90Q3085 -131 3085 -195Q3085 -201 3085 -206Q3085 -211 3086 -213H3174Q3173 -208 3173 -201Q3172 -194 3172 -183Q3172 -144 3205 -117Q3237 -90 3298 -77Q3359 -63 3443 -63Q3483 -63 3521 -67Q3559 -71 3592 -79Q3625 -88 3649 -102Q3674 -116 3688 -137Q3703 -157 3703 -184Q3703 -221 3678 -244Q3653 -267 3610 -281Q3568 -295 3514 -304Q3461 -313 3405 -322Q3349 -330 3296 -343Q3243 -356 3200 -376Q3158 -397 3133 -430Q3108 -464 3108 -515Q3108 -553 3126 -586Q3144 -619 3184 -644Q3224 -670 3288 -684Q3353 -698 3445 -698Q3539 -698 3601 -682Q3663 -666 3699 -639Q3735 -612 3750 -579Q3764 -547 3764 -515V-495H3677V-516Q3677 -544 3652 -568Q3626 -593 3576 -608Q3526 -623 3453 -623Q3369 -623 3313 -611Q3256 -599 3227 -575Q3199 -552 3199 -518Q3199 -486 3224 -465Q3248 -445 3291 -432Q3334 -420 3387 -411Q3440 -402 3496 -393Q3552 -384 3605 -371Q3658 -358 3701 -337Q3744 -315 3769 -281Q3793 -246 3793 -196Q3793 -119 3749 -73Q3705 -27 3627 -7Q3548 12 3445 12ZM4214 0V-608H3901V-686H4615V-608H4302V0ZM4748 0V-687H5017L5158 -356Q5166 -339 5176 -311Q5187 -283 5199 -252Q5210 -221 5219 -197H5226Q5234 -219 5245 -248Q5256 -277 5267 -306Q5278 -335 5286 -355L5428 -687H5690V0H5518V-394Q5518 -413 5518 -436Q5519 -459 5520 -481Q5521 -503 5521 -520H5513Q5508 -503 5500 -480Q5491 -457 5483 -434Q5475 -411 5468 -394L5298 0H5134L4964 -394Q4954 -417 4945 -440Q4936 -464 4930 -485Q4923 -506 4918 -520H4910Q4911 -507 4911 -486Q4912 -465 4912 -441Q4913 -417 4913 -394V0ZM5886 0V-687H6590V-551H6059V-416H6528V-282H6059V-137H6598V0ZM6999 0V-541H6696V-687H7473V-541H7171V0ZM7532 0 7873 -687H8067L8408 0H8220L8160 -124H7769L7709 0ZM7832 -257H8097L8024 -414Q8020 -424 8011 -444Q8002 -464 7994 -485Q7985 -506 7978 -523Q7971 -540 7969 -544H7961Q7953 -524 7942 -499Q7931 -474 7922 -451Q7912 -427 7905 -413ZM8533 0V-687H8706V-146H9144V0Z';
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
 const traySvg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="12" fill="#0B0B0A"/><g transform="translate(10 10) scale(1.1)"><path fill-rule="evenodd" d="${PLATE_PATH}" fill="#ECEAE4"/></g></svg>`);
 const images=await Promise.all([16,24,32,48,64,128,256].map(async size=>({size,png:await sharp(size<=48?traySvg:vectors).resize(size,size).png().toBuffer()})));
 const ico=packIco(images);await fs.writeFile(path.join(resources,'tray-windows.ico'),ico);files.push({file:'tray-windows.ico',sha256:hash(ico)});
 const plate=(x,y,size,fill)=>`<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 40 40"><path fill-rule="evenodd" d="${PLATE_PATH}" fill="${fill}"/></svg>`;
 const wordmark=(x,y,width,height,fill)=>`<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="0 -714 9183 740"><path d="${WORDMARK_PATH}" fill="${fill}"/></svg>`;
 for(const [name,dark,scale] of [['brand.png',false,1],['brand-2x.png',false,2],['brand-dark.png',true,1],['brand-dark-2x.png',true,2]]){
  const color=dark?'#ECEAE4':'#111111',muted=dark?'#A3A3A3':'#555555';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${600*scale}" height="${196*scale}" viewBox="0 0 600 196" shape-rendering="geometricPrecision" text-rendering="geometricPrecision">${plate(268,20,64,color)}${wordmark(180,104,240,20,color)}<rect x="278" y="138" width="44" height="2" fill="#29ADEF"/><text x="300" y="168" text-anchor="middle" font-family="Archivo,Inter,Segoe UI,Arial,sans-serif" font-size="14" fill="${muted}">Private AI on our own hardware.</text></svg>`;
  const png=await sharp(Buffer.from(svg)).png().toBuffer(),file='installer/assets/'+name;
  await fs.writeFile(path.join(source,'apps/desktop',file),png);files.push({file,sha256:hash(png)});
 }
 const sidebar=`<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314" shape-rendering="geometricPrecision" text-rendering="geometricPrecision"><rect width="164" height="314" fill="#0B0B0A"/><rect x="163" y="0" width="1" height="314" fill="#262626"/>${plate(54,60,56,'#ECEAE4')}${wordmark(22,138,120,10,'#ECEAE4')}<rect x="60" y="164" width="44" height="2" fill="#29ADEF"/><text x="82" y="198" text-anchor="middle" font-family="Archivo,Inter,Segoe UI,Arial,sans-serif" font-size="12" fill="#A3A3A3">Private AI on</text><text x="82" y="218" text-anchor="middle" font-family="Archivo,Inter,Segoe UI,Arial,sans-serif" font-size="12" fill="#A3A3A3">our own hardware.</text></svg>`;
 const sidebarPng=await sharp(Buffer.from(sidebar)).png().toBuffer(),sidebarFile='installer/assets/uninstaller-sidebar.png';
 await fs.writeFile(path.join(source,'apps/desktop',sidebarFile),sidebarPng);files.push({file:sidebarFile,sha256:hash(sidebarPng)});
 await fs.writeFile(path.join(source,'gm-branding.json'),JSON.stringify({schema:1,provenance,generated:files},null,2)+'\n');
 return files;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{console.log(JSON.stringify(await brand(path.resolve(process.argv[2]))));}catch(error){console.error(error.message);process.exitCode=1;}}
