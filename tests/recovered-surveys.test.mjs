import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {dailyTrack,scoreGuess,trackPaths,trackPolygons} from '../scoring.mjs';
const read=async p=>JSON.parse(await readFile(new URL('../'+p,import.meta.url)));
const audit=await read('survey-audit-2026-11-29-round2.json'), tracks=await read('dat-tracks.json'), events=await read('tornadoes.json');
async function source(entry){let b=await readFile(new URL('../'+audit.sourceDirectory+'/'+entry.sourceStoredAs,import.meta.url));return entry.sourceStoredAs.endsWith('.gz')?gunzipSync(b):b;}
const projected=([x,y])=>[x/6378137*180/Math.PI,(2*Math.atan(Math.exp(y/6378137))-Math.PI/2)*180/Math.PI];
test('Five recovered survey sources are intact, additive and inactive for today’s Daily',async()=>{
 assert.equal(audit.added,5);assert.equal(Object.keys(tracks).length,84);assert.equal(audit.remaining.length,30);
 for(const entry of audit.addedTracks){
  const bytes=await source(entry);assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sourceSha256);
  const t=tracks[entry.id],event=events.find(e=>e.id===entry.id);assert.equal(event.rating,entry.rating);assert.equal(dailyTrack(t,'2026-11-29'),undefined);assert.equal(dailyTrack(t,'2026-11-30'),t);
  assert.equal(trackPaths(t).reduce((n,p)=>n+p.length,0),entry.vertices);
  for(const f of t.features){assert.equal(f.rating,event.rating);assert.equal(f.eventDate,event.date);assert.equal(f.sourceSha256,entry.sourceSha256);}
  for(const path of trackPaths(t))for(const [lng,lat] of path){assert.ok(lng>=-130&&lng<=-60&&lat>=20&&lat<=55);assert.ok(scoreGuess({...event,track:t},{lng,lat},null).miles<1e-5);}
 }
});
test('DAT footprints preserve original rings and distinguish contour intensity from event peak rating',async()=>{
 for(const [name,oid,contour] of [['Pilger, Nebraska',195826,'EF0'],['Katie–Wynnewood, Oklahoma',391992,'EF4']]){
  const entry=audit.addedTracks.find(e=>e.name===name),raw=JSON.parse((await source(entry)).toString()),f=raw.data.features[0],t=tracks[entry.id];
  assert.equal(f.attributes.objectid,oid);assert.equal(f.attributes.efscale,contour);assert.equal(f.attributes.qc,'Y');assert.equal(t.features[0].sourceFeatureId,f.attributes.globalid);assert.equal(t.features[0].sourceSurveyRating,contour);assert.equal(t.features[0].rating,'EF4');
  assert.deepEqual(trackPolygons(t),[f.geometry.rings]);assert.deepEqual(trackPaths(t),f.geometry.rings);
  if(oid===195826){assert.equal(f.attributes.event_id,'Tor2');assert.notEqual(f.attributes.event_id,'Tor3');}
 }
});
test('Jarrell uses original embedded survey segments, with no neighbor tracks or synthetic joins',async()=>{
 const e=audit.addedTracks.find(e=>e.name==='Jarrell, Texas'),raw=JSON.parse((await source(e)).toString());assert.equal(raw.meta.owner,'NWS.FWD_noaa');
 const layer=raw.data.operationalLayers.flatMap(l=>l.featureCollection?.layers||[]).find(l=>l.layerDefinition.name==='nws_dat_damage_paths');
 const fs=layer.featureSet.features.filter(f=>f.attributes.event_id==='Jarrell');assert.deepEqual(fs.map(f=>f.attributes.FID),[0,1,2,3]);
 const actual=trackPaths(tracks[e.id]);const expected=fs.flatMap(f=>f.geometry.paths.map(p=>p.map(projected)));assert.equal(actual.length,4);
 actual.forEach((p,i)=>p.forEach((v,j)=>v.forEach((x,k)=>assert.ok(Math.abs(x-expected[i][j][k])<1e-10))));
 assert.deepEqual(actual.map(p=>p.length),[2,4,2,6]);assert.equal(events.find(x=>x.id===e.id).rating,'F5');
});
test('Roanoke selects its full surveyed line rather than the F4-only section or plant leader',async()=>{
 const e=audit.addedTracks.find(e=>e.name==='Roanoke, Illinois'),raw=JSON.parse((await source(e)).toString());assert.equal(raw.meta.owner,'nws.lincoln_noaa');
 const full=raw.data.operationalLayers.find(l=>l.title==='F0').featureCollection.layers.flatMap(l=>l.featureSet?.features||[]).find(f=>f.geometry?.paths).geometry.paths[0].map(projected);
 const actual=trackPaths(tracks[e.id]);assert.equal(actual.length,1);assert.equal(actual[0].length,31);actual[0].forEach((v,i)=>v.forEach((x,k)=>assert.ok(Math.abs(x-full[i][k])<1e-10)));
 assert.equal(events.find(x=>x.id===e.id).rating,'F4');
});
test('All 79 previously published survey geometries remain unchanged',()=>{
 assert.equal(audit.previousTrackIds.length,79);
 const digest=createHash('sha256').update(JSON.stringify(Object.fromEntries(audit.previousTrackIds.map(id=>[id,tracks[id]])))).digest('hex');assert.equal(digest,audit.previousGeometrySha256);
});
