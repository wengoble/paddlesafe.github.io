// Run from the repository root: node --test tests/forecast.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
function app(now='2026-11-27T16:00:00Z',startup=false,fetchMock){
  const intervals=[],events={};
  const clock={now:Date.parse(now)};
  class ClockDate extends Date{constructor(...args){super(...(args.length?args:[clock.now]))}static now(){return clock.now}}
  const elements={};
  const ctx=vm.createContext({Date:ClockDate,AbortController,setTimeout,clearTimeout,setInterval:(fn,ms)=>intervals.push({fn,ms}),fetch:fetchMock,localStorage:{getItem:()=>null},document:{getElementById:id=>elements[id]??=( {innerHTML:'',style:{},classList:{add(){},remove(){}}} ),querySelectorAll:()=>[],addEventListener:(name,fn)=>events[name]=fn},console});
  // Evaluate the actual application functions, excluding startup/network timers.
  vm.runInContext(startup?script:script.slice(0,script.lastIndexOf("rDT('hDT',0")),ctx);
  ctx.elements=elements;ctx.clock=clock;ctx.intervals=intervals;ctx.events=events;
  return ctx;
}
function seed(c){
  c.SPOTS=[{id:'test',n:'Test beach',t:'Test',lake:false,exposed:false,tips:[]}];
  const start=c.nzMidnight(c.forecastDate(-1)),end=c.nzMidnight(c.forecastDate(5)),times=[];
  for(let t=start;t<end;t+=3600000)times.push(c.nzStamp(t).slice(0,16));
  c.rawTimes=[];for(let t=start;t<end;t+=3600000)c.rawTimes.push(t/1000);
  const array=v=>times.map(()=>v);
  c.wCache={0:{hourly:{time:times,wind_speed_10m:array(3),wind_gusts_10m:array(4),wind_direction_10m:array(0),temperature_2m:array(20),weather_code:array(0),precipitation:array(0),precipitation_probability:array(0),visibility:array(10000)}}};
  c.mCache={0:{hourly:{time:times.slice(),wave_height:array(0.2),wave_period:array(8),swell_wave_height:array(0.1),sea_surface_temperature:array(20)}}};
  c.wMeta={0:{fetchedAt:c.Date.now()}};c.mMeta={0:{fetchedAt:c.Date.now()}};
  c.ready=true;
}
function apiData(c,data){return {...structuredClone(data),hourly:{...structuredClone(data.hourly),time:Array.from(c.rawTimes)}}}
for(const skill of ['beginner','intermediate']){
  test(`${skill}: missing marine data is unknown, never GOOD`,()=>{
    const c=app();seed(c);c.skillLevel=skill;c.mCache[0]=null;
    const f=c.getForecast(0,0);
    for(const slot of f){assert.equal(slot.sh,null);assert.equal(slot.sp,null);assert.equal(slot.rating,'CAUTION');assert.equal(slot.confidence,'Low');assert.match(slot.factors[0],/wave height/)}
    const d=c.dayAssessment(0,0);assert.equal(d.dayRating,'CAUTION');assert.match(d.bestWindow,/No reliable window/);
    assert.match(c.buildCardHTML(c.SPOTS[0],0,0),/Unavailable/);
    c.renderHome();assert.doesNotMatch(c.elements.tpW.innerHTML,/TOP PICK/);
    c.cur=0;c.renderDetail();assert.match(c.elements.dMet.innerHTML,/Unavailable/);assert.doesNotMatch(c.elements.fB.innerHTML,/null|NaN/);
  });
  test(`${skill}: absent, null, invalid and truncated wind measurements`,()=>{
    for(const field of ['wind_speed_10m','wind_gusts_10m'])for(const value of [null,undefined,NaN,Infinity,-1,'0']){
      const c=app();seed(c);c.skillLevel=skill;c.wCache[0].hourly[field]=Array(7).fill(value);
      const f=c.getForecast(0,0);for(const slot of f){assert.notEqual(slot.rating,'GOOD');assert.equal(slot[field==='wind_speed_10m'?'ws':'gs'],null)}
    }
  });
  test(`${skill}: zero is valid calm data and lakes need no marine API`,()=>{
    const c=app();seed(c);c.skillLevel=skill;
    for(const key of ['wind_speed_10m','wind_gusts_10m'])c.wCache[0].hourly[key].fill(0);
    c.mCache[0].hourly.wave_height.fill(0);c.mCache[0].hourly.wave_period.fill(0);
    assert.equal(c.getForecast(0,0)[2].rating,'GOOD');assert.equal(c.getForecast(0,0)[2].ws,0);
    c.SPOTS[0].lake=true;c.mCache[0]=null;assert.equal(c.getForecast(0,0)[2].rating,'GOOD');
  });
}
test('known dangerous gusts or swell retain AVOID with other data missing',()=>{
  const c=app();seed(c);c.mCache[0]=null;c.wCache[0].hourly.wind_gusts_10m.fill(30);
  assert.equal(c.getForecast(0,0)[2].rating,'AVOID');
  seed(c);c.wCache[0].hourly.wind_speed_10m.fill(null);c.mCache[0].hourly.wave_height.fill(2);
  assert.equal(c.getForecast(0,0)[2].rating,'AVOID');
});
test('partial marine samples and missing context block GOOD for affected slots',()=>{
  for(const field of ['wave_height','wave_period']){
    const c=app();seed(c);c.mCache[0].hourly[field][c.mCache[0].hourly.time.indexOf(c.forecastDate(0)+'T12:00')]=null;
    const f=c.getForecast(0,0);assert.equal(f[1].rating,'GOOD');assert.equal(f[2].rating,'CAUTION');assert.notEqual(c.dayAssessment(0,0).dayRating,'GOOD');
  }
  for(const field of ['wind_direction_10m','weather_code']){
    const c=app();seed(c);delete c.wCache[0].hourly[field];assert.equal(c.getForecast(0,0)[2].rating,'CAUTION');
  }
});
test('missing measurements sort after known calm measurements',()=>{
  const c=app();seed(c);c.SPOTS.push({...c.SPOTS[0],id:'other'});c.wCache[1]=structuredClone(c.wCache[0]);c.mCache[1]=structuredClone(c.mCache[0]);c.wMeta[1]={...c.wMeta[0]};c.mMeta[1]={...c.mMeta[0]};
  c.wCache[0].hourly.wind_speed_10m.fill(null);c.mCache[0]=null;
  for(const sort of ['wind','swell','calm','best']){c.srt=sort;assert.equal(c.sorted()[0].i,1)}
});
test('failed weather refresh clears previously displayed detail',()=>{
  const c=app();seed(c);c.cur=0;c.renderDetail();c.wCache[0]=null;c.renderDetail();assert.match(c.elements.dH.innerHTML,/unavailable/);assert.equal(c.elements.fB.innerHTML,'');assert.match(c.buildCardHTML(c.SPOTS[0],0,0),/unavailable/);
});
test('fetch failures, HTTP errors, malformed JSON and API errors clear caches; recovery works',async()=>{
  const c=app();seed(c);
  for(const failure of ['network','http','json','schema']){
    c.fetch=async url=>{
      if(!url.includes('marine-api'))return {ok:true,json:async()=>apiData(c,c.wCache[0])};
      if(failure==='network')throw Error('offline');
      return {ok:failure!=='http',status:503,json:async()=>{if(failure==='json')throw Error('invalid JSON');return {error:true}}};
    };
    await c.fetchAll();assert.equal(c.mCache[0],null);assert.equal(c.getForecast(0,0)[2].rating,'CAUTION');
  }
  seed(c);const weather=apiData(c,c.wCache[0]),marine=apiData(c,c.mCache[0]);c.mCache[0]=null;
  c.fetch=async url=>({ok:true,json:async()=>url.includes('marine-api')?marine:weather});
  await c.fetchAll();assert.equal(c.getForecast(0,0)[2].rating,'GOOD');
});
test('normal forecasts retain all original beginner/intermediate thresholds and ratings',()=>{
  const c=app();const neutral={strength:0};
  for(const skill of ['beginner','intermediate'])for(const exposed of [false,true])for(const lake of [false,true]){
    const expected=skill==='intermediate'?(exposed?[14,9,20,15]:[16,11,22,16]):(exposed?[10,6,15,11]:[12,8,17,12]);
    assert.deepEqual(Object.values(c.skillThresholds(exposed,skill)),expected);
    for(const wind of [0,6,8,9,10,11,12,14,16,17])for(const gust of [0,11,12,15,16,17,20,22,23])for(const wave of [0,0.3,0.4,0.5,0.7,0.9,1.2,1.3]){
      const args=[wind,gust,wave,8,0,0,0,10000,exposed,lake,0,20,20,neutral,skill];
      const original=c.rateAvailableSlot(...args),patched=c.rateSlot(...args);
      assert.equal(patched.rating,original.rating);assert.equal(patched.confidence,original.confidence);
    }
  }
});

test('Auckland calendar dates ignore the browser timezone and roll over at local midnight',()=>{
  const c=app('2026-11-28T11:30:00Z');
  assert.equal(c.forecastDate(0),'2026-11-29');assert.equal(c.forecastDate(1),'2026-11-30');
  assert.equal(c.dayLabels()[0].d,'29 Nov');
  assert.equal(c.forecastDate(1,Date.parse('2026-12-31T01:00:00Z')),'2027-01-01');
});
for(const [instant,hours] of [['2026-09-26T16:00:00Z',23],['2026-04-04T17:00:00Z',25]]){
  test(`DST day has ${hours} hours; forecasts and rainfall align by timestamp`,()=>{
    const c=app(instant);seed(c);const date=c.forecastDate(0);
    const indices=c.wCache[0].hourly.time.flatMap((t,i)=>t.startsWith(date)?[i]:[]);
    assert.equal(indices.length,hours);
    c.wCache[0].hourly.precipitation.fill(1);
    const rain=c.calcDayRain(c.wCache[0].hourly,date);assert.equal(rain.total,hours);assert.equal(rain.complete,true);
    const noon=c.wCache[0].hourly.time.indexOf(date+'T12:00');c.wCache[0].hourly.wind_speed_10m[noon]=19;
    assert.equal(c.getForecast(0,0)[2].ws,19);
  });
}
test('weather and marine feeds with different starts and missing hours never shift measurements',()=>{
  const c=app();seed(c);const hr=c.mCache[0].hourly,key=c.forecastDate(0)+'T12:00';
  for(const field of Object.keys(hr))hr[field]=hr[field].slice(29);
  assert.equal(c.getForecast(0,0)[0].sh,0.2);
  const index=hr.time.indexOf(key);for(const field of Object.keys(hr))hr[field].splice(index,1);
  const f=c.getForecast(0,0);assert.equal(f[2].sh,null);assert.equal(f[2].rating,'CAUTION');assert.equal(f[3].sh,0.2);
});
test('cached yesterday data cannot be relabelled as today after midnight',()=>{
  const c=app();seed(c);const expected=c.getForecast(0,1)[0].timestamp;
  c.clock.now=Date.parse('2026-11-28T11:30:00Z');c.wMeta[0].fetchedAt=c.clock.now;c.mMeta[0].fetchedAt=c.clock.now;
  assert.equal(c.getForecast(0,0)[0].timestamp,expected);
  assert.notEqual(c.getForecast(0,4)[0].rating,'GOOD');
});
test('stale or unverified data blocks GOOD and top picks; displayed time does not tick forward',()=>{
  const c=app();seed(c);c.uTime();const before=c.elements.weatherStatus.textContent;
  c.clock.now+=10*60000;c.uTime();assert.equal(c.elements.weatherStatus.textContent,before);
  c.clock.now+=20*60000;
  assert.equal(c.getForecast(0,0)[2].dataStatus,'Stale');assert.equal(c.getForecast(0,0)[2].rating,'CAUTION');
  c.renderHome();assert.doesNotMatch(c.elements.tpW.innerHTML,/TOP PICK/);assert.match(c.elements.weatherStatus.textContent,/stale/);
  seed(c);delete c.mMeta[0];assert.notEqual(c.getForecast(0,0)[2].rating,'GOOD');
});
test('missing visibility, rainfall and temperature are not zero or clear weather',()=>{
  for(const field of ['visibility','precipitation','temperature_2m','precipitation_probability']){
    const c=app();seed(c);delete c.wCache[0].hourly[field];assert.equal(c.getForecast(0,0)[2].rating,'CAUTION');
  }
  const c=app();seed(c);c.wCache[0].hourly.precipitation.fill(2);c.wCache[0].hourly.precipitation[30]=null;
  assert.equal(c.getForecast(0,0)[2].rating,'AVOID','known high runoff survives incomplete rainfall');
});
function synthetic(c,h,rating='GOOD',dataComplete=true){return {h,time:c.hourLabel(h),timestamp:c.forecastKey(c.forecastDate(0),h),rating,dataComplete,confidence:'High',factors:[]}}
test('paddle windows cannot bridge CAUTION, AVOID, missing or unsampled hours',()=>{
  const c=app();
  for(const gap of ['CAUTION','AVOID','missing']){
    const slots=[synthetic(c,6),synthetic(c,7,gap==='missing'?'GOOD':gap,gap!=='missing'),synthetic(c,8),synthetic(c,9)];
    assert.equal(c.buildDaySummary(slots).bestWindow,'8am–9am');
  }
  assert.equal(c.buildDaySummary([synthetic(c,6),synthetic(c,9),synthetic(c,12)]).windowLength,1);
});
test('hourly hazards between the displayed three-hour snapshots split the recommended window',()=>{
  const c=app();seed(c);const i=c.wCache[0].hourly.time.indexOf(c.forecastDate(0)+'T10:00');c.wCache[0].hourly.wind_gusts_10m[i]=30;
  const summary=c.dayAssessment(0,0);assert.equal(summary.bestWindow,'11am–6pm');
  assert.equal(c.getForecast(0,0)[1].rating,'GOOD');assert.equal(c.getForecast(0,0)[2].rating,'GOOD');
});
test('elapsed forecasts cannot create a recommended window or top pick',()=>{
  const c=app('2026-11-28T03:30:00Z');seed(c); // 4:30pm Auckland
  const summary=c.dayAssessment(0,0);assert.equal(summary.bestWindow,'5pm–6pm');
  assert.equal(c.defaultSlot(c.getForecast(0,0)),4);
  c.clock.now=Date.parse('2026-11-28T05:30:00Z');c.wMeta[0].fetchedAt=c.clock.now;c.mMeta[0].fetchedAt=c.clock.now;
  assert.equal(c.dayAssessment(0,0).hasRemaining,false);c.renderHome();assert.doesNotMatch(c.elements.tpW.innerHTML,/TOP PICK/);
  assert.match(c.buildCardHTML(c.SPOTS[0],0,0),/Past forecast/);
});
test('changing display sort order does not change the safety-based top pick',()=>{
  const c=app();seed(c);c.SPOTS.push({...c.SPOTS[0],id:'windier',n:'Windier beach'});
  c.wCache[1]=structuredClone(c.wCache[0]);c.mCache[1]=structuredClone(c.mCache[0]);c.wMeta[1]={...c.wMeta[0]};c.mMeta[1]={...c.mMeta[0]};
  c.wCache[1].hourly.wind_speed_10m.fill(10); // sorts first on waves, but marginal wind
  c.mCache[1].hourly.wave_height.fill(0);
  for(const sort of ['wind','swell','calm','best']){c.srt=sort;c.renderHome();assert.match(c.elements.tpW.innerHTML,/Test beach/);assert.doesNotMatch(c.elements.tpW.innerHTML,/Windier beach/)}
});
test('weather and marine freshness update separately; retry shares one in-flight refresh',async()=>{
  const c=app();seed(c);const weather=apiData(c,c.wCache[0]);let calls=0,release;
  const gate=new Promise(resolve=>release=resolve);
  c.fetch=async url=>{calls++;await gate;if(url.includes('marine-api'))throw Error('offline');return {ok:true,json:async()=>weather}};
  const before=c.mMeta[0].fetchedAt;c.clock.now+=60000;
  const a=c.fetchAll(),b=c.fetchAll();assert.equal(a,b);assert.equal(c.elements.retryForecast.disabled,true);release();await a;
  assert.equal(calls,2);assert.equal(c.wMeta[0].fetchedAt,c.clock.now);assert.equal(c.mMeta[0].fetchedAt,before);assert.equal(c.mCache[0],null);
  assert.equal(c.elements.retryForecast.disabled,false);assert.match(c.elements.marineStatus.textContent,/0\/1 locations available/);
});
test('network and JSON body timeouts settle and allow subsequent retry',async()=>{
  for(const body of [false,true]){
    const c=app();seed(c);c.FETCH_TIMEOUT_MS=10;let signal;
    c.fetch=async(url,options)=>{signal=options.signal;return body?{ok:true,json:()=>new Promise(()=>{})}:new Promise(()=>{})};
    await c.fetchAll();assert.equal(signal.aborted,true);assert.equal(c.wCache[0],null);assert.equal(c.refreshPromise,null);
    seed(c);const weather=apiData(c,c.wCache[0]),marine=apiData(c,c.mCache[0]);c.fetch=async url=>({ok:true,json:async()=>url.includes('marine-api')?marine:weather});
    await c.refreshForecasts();assert.equal(c.getForecast(0,0)[2].rating,'GOOD');
  }
});
test('invalid and ambiguous timestamps do not support GOOD ratings',async()=>{
  const c=app();seed(c);const hr=c.wCache[0].hourly,index=hr.time.indexOf(c.forecastDate(0)+'T12:00');hr.time.push(hr.time[index]);
  assert.notEqual(c.getForecast(0,0)[2].rating,'GOOD');
  for(const data of [null,{error:true},{hourly:{time:[]}},{hourly:{time:['bad date']}},{hourly:{time:['2026-99-99T12:00']}}]){
    c.fetch=async()=>({ok:true,json:async()=>data});await assert.rejects(c.fetchForecast('test'));
  }
});
for(const instant of ['2026-09-25T16:00:00Z','2026-04-03T17:00:00Z']){
  test('Unix API instants stay aligned across an upcoming DST transition: '+instant,async()=>{
    const c=app(instant);seed(c);const weather=apiData(c,c.wCache[0]),marine=apiData(c,c.mCache[0]);
    const expected=c.getForecast(0,2)[2].timestamp;
    c.fetch=async url=>({ok:true,json:async()=>url.includes('marine-api')?marine:weather});
    await c.fetchAll();assert.equal(c.getForecast(0,2)[2].timestamp,expected);assert.equal(c.getForecast(0,2)[2].rating,'GOOD');
    assert.match(c.wURL(0,0),/timeformat=unixtime/);assert.match(c.mURL(0,0),/timeformat=unixtime/);
  });
}


test('full page startup renders forecast statuses, cards and a top pick without runtime errors',async()=>{
  const fixture=app();seed(fixture);const weather=apiData(fixture,fixture.wCache[0]),marine=apiData(fixture,fixture.mCache[0]);
  let mode='normal',calls=0;
  const fetch=async url=>{calls++;if(mode==='offline')throw Error('offline');return{ok:true,json:async()=>url.includes('marine-api')?marine:weather}};
  const c=app('2026-11-27T16:00:00Z',true,fetch);
  await c.refreshPromise;await Promise.resolve();
  assert.equal(c.ready,true);assert.match(c.elements.sGrid.innerHTML,/Data: Complete/);assert.match(c.elements.tpW.innerHTML,/TOP PICK/);
  assert.match(c.elements.weatherStatus.textContent,/5:00/);
  assert.ok(c.intervals.some(t=>t.ms===900000));assert.ok(c.intervals.some(t=>t.ms===60000));assert.equal(typeof c.events.visibilitychange,'function');
  assert.ok(calls>2);mode='offline';await c.refreshForecasts();
  assert.match(c.elements.sGrid.innerHTML,/Forecast unavailable/);assert.doesNotMatch(c.elements.tpW.innerHTML,/TOP PICK/);
});
