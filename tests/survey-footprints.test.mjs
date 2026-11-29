import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {dailyTrack,nearestSurveyPoint,scoreGuess,trackPaths,trackPolygons} from '../scoring.mjs';
const audit=JSON.parse(await readFile(new URL('../survey-audit-2026-11-29.json',import.meta.url)));
const tracks=JSON.parse(await readFile(new URL('../dat-tracks.json',import.meta.url)));
const events=JSON.parse(await readFile(new URL('../tornadoes.json',import.meta.url)));
test('13 new detailed surveys preserve source hashes, source identity and next-day Daily activation',async()=>{
 assert.equal(audit.added,13);assert.equal(audit.coverage,79);
 for(const entry of audit.addedTracks){
  let bytes=await readFile(new URL('../survey-sources/2026-11-29/'+(entry.sourceStoredAs||entry.sourceFile),import.meta.url));if(entry.sourceStoredAs?.endsWith('.gz'))bytes=gunzipSync(bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sourceSha256);
  const track=tracks[entry.id];assert.equal(track.dailyEffectiveFrom,'2026-11-30');assert.equal(dailyTrack(track,'2026-11-29'),undefined);assert.equal(dailyTrack(track,'2026-11-30'),track);
  assert.equal(events.find(e=>e.id===entry.id).rating,entry.rating);assert.equal(track.sourceType,'nws-archive');
  assert.equal(track.features.reduce((n,f)=>n+f.paths.reduce((m,p)=>m+p.length,0),0),entry.vertices);
  for(const f of track.features){assert.equal(f.globalId,undefined);assert.equal(f.eventDate,entry.date);assert.equal(f.rating,entry.rating);for(const p of f.paths)for(const [lng,lat] of p){assert.ok(lng>=-130&&lng<=-60&&lat>=20&&lat<=55);assert.ok(scoreGuess({...events.find(e=>e.id===entry.id),track},{lng,lat},null).miles<1e-5);}}
  if(entry.kind==='footprint'){assert.ok(trackPolygons(track).length);assert.deepEqual(trackPaths(track),trackPolygons(track).flat());}
  else assert.ok(entry.vertices>2,'exclude endpoint-only approximations');
 }
});
test('Survey footprints score inside at zero, respect holes and disconnected areas, and retain outside boundary distances',()=>{
 const square=[[-100,35],[-99,35],[-99,36],[-100,36],[-100,35]],hole=[[-99.8,35.2],[-99.6,35.2],[-99.6,35.4],[-99.8,35.4],[-99.8,35.2]],other=[[-98,35],[-97,35],[-97,36],[-98,36],[-98,35]];
 const t={features:[{paths:[square,hole,other],polygons:[[square,hole],[other]]}]};
 assert.equal(nearestSurveyPoint({lng:-99.2,lat:35.5},t).miles,0);
 assert.deepEqual(nearestSurveyPoint({lng:-99.2,lat:35.5},t).reference,{lng:-99.2,lat:35.5});
 assert.ok(nearestSurveyPoint({lng:-99.7,lat:35.3},t).miles>1,'hole is not surveyed damage');
 assert.ok(nearestSurveyPoint({lng:-98.5,lat:35.5},t).miles>20,'never bridge disjoint damage areas');
 assert.ok(nearestSurveyPoint({lng:-99,lat:35.5},t).miles<1e-8);
 assert.equal(nearestSurveyPoint({lng:-97.5,lat:35.5},t).miles,0);
});
test('Dunlap survey uses the Midway/Wakarusa tornado, not the later Sunnyside tornado',async()=>{
 const entry=audit.addedTracks.find(e=>e.name==='Dunlap–Midway, Indiana');assert.match(entry.selector,/FID=13$/);
 let source=await readFile(new URL('../survey-sources/2026-11-29/'+(entry.sourceStoredAs||entry.sourceFile),import.meta.url));if(entry.sourceStoredAs?.endsWith('.gz'))source=gunzipSync(source);
 const f=JSON.parse(source).layers[0].data.features.find(f=>f.attributes.FID===13);
 assert.equal(f.attributes.Tornado,'Wakarusa, IN - Middlebury, IN');assert.deepEqual(tracks[entry.id].features[0].paths,f.geometry.paths);
});
