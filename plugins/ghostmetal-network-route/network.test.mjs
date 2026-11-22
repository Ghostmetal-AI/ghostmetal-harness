import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {resolvePolicy,proxyFor,ScopedProxyDispatcher} from './index.mjs';
const settings={ProxyEnable:1,ProxyServer:'127.0.0.1:2080',ProxyOverride:'localhost;127.*;<local>'};
test('disabled proxy leaves existing route',()=>assert.equal(resolvePolicy({...settings,ProxyEnable:0},{}).mode,'direct'));
test('Windows single proxy covers both schemes',()=>{const p=resolvePolicy(settings,{});assert.equal(p.http,'http://127.0.0.1:2080/');assert.equal(p.https,p.http);});
test('explicit environment wins',()=>assert.equal(resolvePolicy(settings,{HTTPS_PROXY:'http://explicit:8000'}).mode,'explicit_environment'));
test('separate Windows scheme values are preserved',()=>{const p=resolvePolicy({...settings,ProxyServer:'http=one:81;https=two:82;socks=three:83'},{});assert.equal(p.http,'http://one:81/');assert.equal(p.https,'http://two:82/');});
test('only configured API hosts are changed',()=>{const p=resolvePolicy(settings,{});assert(proxyFor(p,'https://api.ghostmetal.io/v1',['api.ghostmetal.io']));assert.equal(proxyFor(p,'https://example.com',['api.ghostmetal.io']),null);assert.equal(proxyFor(p,'http://127.0.0.1',['api.ghostmetal.io']),null);});
test('Windows bypass for API host is honored',()=>assert.equal(proxyFor(resolvePolicy({...settings,ProxyOverride:'*.ghostmetal.io'},{}),'https://api.ghostmetal.io',['api.ghostmetal.io']),null));
test('SOCKS is not silently reinterpreted as HTTP',()=>assert.equal(resolvePolicy({...settings,ProxyServer:'socks5://localhost:2080'},{}).mode,'invalid_windows_proxy'));
test('proxy resolves an otherwise nonexistent host; local traffic and an existing stream survive',{timeout:12000},async()=>{
 const sockets=new Set();let connects=0;
 const origin=http.createServer((req,res)=>{if(req.url==='/slow'){res.writeHead(200);res.write('start:');setTimeout(()=>res.end('done'),250);}else res.end('PROXY_OK');});
 const proxy=http.createServer((req,res)=>{connects++;const upstream=http.request({host:'127.0.0.1',port:origin.address().port,path:new URL(req.url).pathname,method:req.method},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});req.pipe(upstream);upstream.on('error',()=>res.destroy());});proxy.on('connect',(req,socket,head)=>{connects++;const upstream=net.connect(origin.address().port,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);});sockets.add(socket);sockets.add(upstream);upstream.on('error',()=>socket.destroy());});
 await new Promise(r=>origin.listen(0,'127.0.0.1',r));await new Promise(r=>proxy.listen(0,'127.0.0.1',r));const previous=getGlobalDispatcher();let wrapped;
 try{
  const slow=await fetch('http://127.0.0.1:'+origin.address().port+'/slow',{signal:AbortSignal.timeout(5000)});
  wrapped=new ScopedProxyDispatcher(previous,resolvePolicy({ProxyEnable:1,ProxyServer:'127.0.0.1:'+proxy.address().port},{}),['gm-route-fixture.invalid']);setGlobalDispatcher(wrapped);
  assert.equal(await (await fetch('http://gm-route-fixture.invalid/',{signal:AbortSignal.timeout(5000)})).text(),'PROXY_OK');assert.equal(connects,1);
  assert.equal(await (await fetch('http://127.0.0.1:'+origin.address().port+'/',{signal:AbortSignal.timeout(5000)})).text(),'PROXY_OK');assert.equal(connects,1);
  assert.equal(await slow.text(),'start:done');
 }finally{setGlobalDispatcher(previous);if(wrapped)await wrapped.destroy();for(const s of sockets)s.destroy();origin.closeAllConnections();proxy.closeAllConnections();await Promise.all([new Promise(r=>origin.close(r)),new Promise(r=>proxy.close(r))]);}
});
