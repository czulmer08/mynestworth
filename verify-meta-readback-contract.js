/* Behavioral metadata-write contract. All requests, including Google requests, are intercepted.
 * Copy beside app.html, or point NW_APP at the readable or staged build.
 * Requests to the fixture workbook are handled by an in-memory Sheets emulator. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const app=fs.readFileSync(process.env.NW_APP||path.join(__dirname,'app.html'));
const entry='http://127.0.0.1:49268/app.html';
const routeBase='/v4/spreadsheets/fixture-book/values';
const pendingKey='nw_meta_pending';

async function scenario(browser,mode,action='cash'){
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[],requests=[],unexpected=[];
  const pair={budgetId:'fixture-neighbor',contributor:'Fixture'};
  const concurrentPrefs={fixtureRemote:{enabled:true,revision:2}};
  const original={schemaVersion:1,startCash:100,snapshots:{},mirrorPairs:action==='delete-pair'?{txn:pair}:{}};
  let behavior=mode, committed=original;
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.google={accounts:{oauth2:{initTokenClient:()=>({requestAccessToken(){}})},id:{}}};
    window.gapi={load(){}};
  });
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    const reply=(json={},status=200)=>route.fulfill({status,json});
    if(req.url()===entry)return route.fulfill({contentType:'text/html',body:app});
    if(url.hostname!=='sheets.googleapis.com')return route.fulfill({status:200,body:''});
    const name=decodeURIComponent(url.pathname);
    if(req.method()==='GET'&&name===routeBase+'/NestWorth Meta!A2'){
      requests.push('read');
      if(behavior==='unreadable'&&requests.includes('write'))return reply({error:'readback unavailable'},403);
      return reply({range:'NestWorth Meta!A2',values:[[JSON.stringify(committed)]]});
    }
    if(req.method()==='POST'&&name===routeBase+':batchUpdate'){
      requests.push('write');
      const rows=req.postDataJSON()?.data;
      if(rows?.length!==1||rows[0].range!=='NestWorth Meta!A2'){
        unexpected.push('unexpected metadata write shape');
        return reply({error:'unexpected metadata range'},400);
      }
      const proposed=JSON.parse(rows[0].values[0][0]);
      if(behavior==='rejected')return reply({error:'injected rejection'},403);
      if(behavior==='stale')return reply({totalUpdatedCells:1});
      if(behavior==='concurrent'){
        // Another writer stored its edit after our first POST, displacing our cash change.
        committed={...committed,prefs:concurrentPrefs};
        behavior='persist-reordered';
        return reply({totalUpdatedCells:1});
      }
      if(behavior==='persist-reordered'&&proposed.prefs?.fixtureRemote){
        // The readback is equivalent even if its nested object keys were written in another order.
        const {enabled,revision}=proposed.prefs.fixtureRemote;
        proposed.prefs.fixtureRemote={revision,enabled};
      }
      committed=proposed;
      if(behavior==='lost-response')return route.abort('connectionreset');
      return reply({totalUpdatedCells:1});
    }
    unexpected.push(req.method()+' '+name);
    return reply({error:'unexpected fixture request'},400);
  });
  const stateOf=()=>page.evaluate(key=>({
    baseCash:_metaBase.startCash,basePair:_metaBase.mirrorPairs?.txn??null,
    localCash:state.meta.startCash,localPair:state.meta.mirrorPairs?.txn??null,
    basePrefs:_metaBase.prefs,localPrefs:state.meta.prefs,
    pending:JSON.parse(localStorage.getItem(key)||'null'),
    banner:!!document.getElementById('metaSaveBar'),
  }),pendingKey);
  try{
    await page.goto(entry,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof writeMeta==='function'&&typeof normMeta==='function',null,{timeout:8000});
    await page.evaluate(({action,key,original,pair})=>{
      sheetId='fixture-book';accessToken='fixture-token';
      localStorage.removeItem(key);
      state.meta=normMeta(original);
      _metaBase=JSON.parse(JSON.stringify(state.meta));
      if(action==='cash')state.meta.startCash=4242;
      else if(action==='delete-pair')delete state.meta.mirrorPairs.txn;
      else state.meta.mirrorPairs={txn:pair};
      _resnapAfterRecovery=async()=>{};
    },{action,key:pendingKey,original,pair});
    const result=await page.evaluate(()=>writeMeta());
    const initial={
      result,...await stateOf(),savedCash:committed.startCash,savedPair:committed.mirrorPairs?.txn??null,
      savedPrefs:committed.prefs,requests:requests.slice(),
    };
    let recovered=null;
    if(mode==='lost-response'){
      behavior='persist';
      await page.evaluate(async()=>{
        state.meta=normMeta({startCash:100,schemaVersion:1});
        _metaBase=JSON.parse(JSON.stringify(state.meta));
        await reconcilePendingMeta();
      });
      recovered={...await stateOf(),savedCash:committed.startCash};
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    assert.ok(requests.includes('write'));
    return {initial,recovered};
  }finally{await context.close();}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.NW_CHROMIUM||undefined});
  let pass=0,fail=0;
  async function test(name,mode,action,verify){
    try{
      const evidence=await scenario(browser,mode,action);
      try{verify(evidence);}
      catch(e){throw Error(e.message+' | '+JSON.stringify(evidence));}
      pass++;console.log('PASS '+name);
    }catch(e){fail++;console.error('FAIL '+name+' — '+e.message);}
  }
  const pendingCash=r=>{
    assert.equal(r.result,false);
    assert.equal(r.baseCash,100);
    assert.equal(r.localCash,4242);
    assert.equal(r.pending?.startCash,4242);
    assert.equal(r.banner,true);
  };
  try{
    await test('confirmed readback advances the baseline and clears pending state','persist','cash',({initial:r})=>{
      assert.equal(r.result,true);assert.equal(r.savedCash,4242);assert.equal(r.baseCash,4242);
      assert.equal(r.pending,null);assert.equal(r.banner,false);
    });
    await test('rejected write preserves the cash edit for retry','rejected','cash',({initial:r})=>{
      pendingCash(r);assert.equal(r.savedCash,100);
    });
    await test('an HTTP success with stale cash readback stays unconfirmed','stale','cash',({initial:r})=>{
      assert.equal(r.savedCash,100);pendingCash(r);
    });
    await test('an HTTP success with a missing mirror pair stays unconfirmed','stale','pair',({initial:r})=>{
      assert.equal(r.savedPair,null);assert.equal(r.result,false);assert.equal(r.basePair,null);
      assert.equal(r.localPair?.budgetId,'fixture-neighbor');assert.deepEqual(r.pending?.mirrorPairs?.txn,r.localPair);
      assert.equal(r.banner,true);
    });
    await test('HTTP success with unavailable readback preserves pending intent','unreadable','cash',({initial:r})=>{
      assert.equal(r.savedCash,4242);pendingCash(r);
    });
    await test('a landed write with lost responses is recoverable after reload','lost-response','cash',({initial,recovered})=>{
      assert.equal(initial.savedCash,4242);pendingCash(initial);
      assert.equal(recovered.savedCash,4242);assert.equal(recovered.baseCash,4242);
      assert.equal(recovered.pending,null);assert.equal(recovered.banner,false);
    });
    await test('a mirror-pair deletion stays pending while readback still includes the pair','stale','delete-pair',({initial:r})=>{
      assert.equal(r.result,false);
      assert.equal(r.savedPair?.budgetId,'fixture-neighbor');assert.deepEqual(r.basePair,r.savedPair);
      assert.equal(r.localPair,null);assert.deepEqual(r.pending?.mirrorPairs,{});
      assert.equal(r.banner,true);
      assert.deepEqual(r.requests,['read','write','read','write','read','write','read']);
    });
    await test('retry preserves an unrelated concurrent edit and accepts reordered object keys','concurrent','cash',({initial:r})=>{
      assert.equal(r.result,true);
      assert.equal(r.savedCash,4242);assert.equal(r.baseCash,4242);assert.equal(r.localCash,4242);
      assert.deepEqual(r.savedPrefs,{fixtureRemote:{enabled:true,revision:2}});
      assert.deepEqual(r.basePrefs,r.savedPrefs);assert.deepEqual(r.localPrefs,r.savedPrefs);
      assert.equal(r.pending,null);assert.equal(r.banner,false);
      assert.deepEqual(r.requests,['read','write','read','write','read']);
    });
  }finally{await browser.close();}
  console.log(pass+' passed, '+fail+' failed.');
  if(fail)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
