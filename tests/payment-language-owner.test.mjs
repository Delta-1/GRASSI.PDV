import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
test('Portuguese labels preserve original option values across repeated translation',()=>{
 const options=['Efectivo','PIX','QR','Transferencia','Tarjeta'].map(text=>{
  let explicit;const node={nodeValue:text,parentElement:{tagName:'OPTION'}};
  return {node,get textContent(){return node.nodeValue},hasAttribute(){return explicit!==undefined},get value(){return explicit??node.nodeValue},set value(value){explicit=value}};
 });
 let index=0;const ctx=vm.createContext({state:{settings:{language:'pt'}},NodeFilter:{SHOW_TEXT:4},document:{documentElement:{},createTreeWalker(){index=0;return{nextNode(){return index<options.length},get currentNode(){return options[index++].node}}}},$$:selector=>selector==='option'?options:[],translateText:text=>({Efectivo:'Dinheiro',Transferencia:'Transferência',Tarjeta:'Cartão'}[text]||text)});
 vm.runInContext(app.slice(app.indexOf('function applyLanguageDOM('),app.indexOf('function languageSelector(')),ctx);
 ctx.applyLanguageDOM();ctx.applyLanguageDOM();
 assert.deepEqual(options.map(o=>o.textContent),['Dinheiro','PIX','QR','Transferência','Cartão']);
 assert.deepEqual(options.map(o=>o.value),['Efectivo','PIX','QR','Transferencia','Tarjeta']);
});
test('debt corrections reduce pending balance without being counted as received money',()=>{
 const state={clients:[{ledger:[]}],sales:[]};const ctx=vm.createContext({state});
 vm.runInContext(app.slice(app.indexOf('function salePaid('),app.indexOf('function showContextMenu(')),ctx);
 const sale={type:'Venta',payment:'Cuenta cliente',total:300,amountPaid:50,debtWrittenOff:150};
 assert.equal(ctx.salePaid(sale),50);assert.equal(ctx.saleRemaining(sale),100);
 sale.amountPaid=150;assert.equal(ctx.saleRemaining(sale),0);assert.equal(ctx.salePaid(sale),150);
});
test('remote payment sends canonical cash value while owner adjustments surface authorization errors',async()=>{
 const calls=[];const ctx=vm.createContext({window:{GRASSI_CONFIG:{mode:'supabase',supabaseUrl:'https://db.example',supabasePublishableKey:'public'}},navigator:{onLine:true},localStorage:{getItem:()=>JSON.stringify({businessId:'b',accessToken:'session'}),setItem(){}},fetch:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return{ok:true,status:200,json:async()=>url.endsWith('admin_adjust_client_balance')?{error:'Contraseña del propietario incorrecta'}:{movementId:'m'}}}});
 vm.runInContext(readFileSync(new URL('../backend.js',import.meta.url),'utf8'),ctx);
 const api=ctx.window.GrassiBackend;await api.restoreSession();await api.collectAccountPayment({clientId:'c',saleId:'s',amount:415.8,method:'Dinheiro',requestId:'r'});
 assert.equal(calls[0].body.p_method,'Efectivo');assert.equal(calls[0].body.p_amount,415.8);
 await assert.rejects(api.adjustClientBalance({clientId:'c',targetDebt:0,expectedBalance:-100,reason:'QA',password:'wrong',requestId:'a'}),/propietario incorrecta/);
 assert.equal(calls[1].body.p_business_id,'b');assert.equal(calls[1].body.p_expected_balance,-100);
});
