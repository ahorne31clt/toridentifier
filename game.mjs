import {setupDailyReplay} from './daily-replay.mjs?v=1.8.9';
import {setupDailyPlayer,playerCrown} from './daily-player.mjs?v=1.8.8';
import {setupAccounts} from './accounts.mjs?v=1.8.7';
import {setupRunSummary} from './run-summary.mjs?v=1.9';
import {readChallenge, celebrateGrade} from './challenge.mjs?v=1.9';
import {rankPracticeMisses} from './practice.mjs?v=1.9';
import {setupRatingGame, ratingPoints, ratingLeaderboard} from './rating-game.mjs?v=1.9';
import {gameModes, modeCatalog} from './modes.mjs';
import {playerRank, playerRankBands, gradeBands, roundsPerRun, scoreGuess, trackPaths, trackPolygons, validDate, dailyTrack} from './scoring.mjs?v=1.8.9';
import {setupCitySearch} from './city-search.mjs';
import {setupDailyShare} from './share-card.mjs?v=1.8.8';

const el = id => document.getElementById(id);
const archiveKey = 'tornado-identifier-guest-scores-v1';
const soundKey = 'tornado-guesser-score-sounds';
const seenPhotosKey = 'tornado-guesser-seen-photos';
const arcadeKey = 'tornado-guesser-local-arcade';
const dailyKey = 'tornado-guesser-daily';
const modeTitles = {...gameModes, daily: 'Daily Challenge'};
const startLabels = {all: 'Play game', iconic: 'Play iconic', recent: 'Play past year', daily: 'Play daily', rating: 'Guess the EF Rating'};
const arcadeUrl = 'https://tornado-guesser-leaderboard.ahorne31.workers.dev/leaderboard';
const arcadeHosts = new Set(['tornadoguesser.app', 'www.tornadoguesser.app', 'ahorne31clt.github.io']);
const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 1});
const dateFormat = new Intl.DateTimeFormat('en-US', {dateStyle: 'long', timeZone: 'UTC'});
const milesText = miles => miles > 0 && miles < 0.1 ? '<0.1 mi' : number.format(miles) + ' mi';
const makeId = () => [...crypto.getRandomValues(new Uint8Array(16))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const defaultView = [[38, -96], 4];
const scoreNotes = {
  A: [523.25, 659.25, 783.99],
  B: [440, 587.33],
  C: [392, 440],
  D: [392, 329.63],
  F: [261.63, 196],
};
let map, layers, deck = [], catalog = [], active, point, marker;
let currentMode = 'all';
let specialRun;
const incomingChallenge = readChallenge(location.hash);
const specialTitle = () => specialRun.kind === 'practice' ? 'Retry Your Misses' : 'Friend Challenge';
let resetCitySearch;
const playableCatalog = () => specialRun?.events || (currentMode === 'daily' ?
  daily.ids.map(id => catalog.find(event => event.id === id)) : modeCatalog(catalog, currentMode));
let localRanked = false;
const onlineArcade = () => isStatic && (arcadeHosts.has(location.hostname) || localRanked);
const localReview = () => isStatic && ['127.0.0.1', 'localhost'].includes(location.hostname);
const dailyEnabled = () => onlineArcade() || localReview();
let daily;
let dailySaved = false;
let dailyShareResult;
let isSavingScore = false;
let isChoosingMode = false;
let archiveRequest, audioContext;
let soundEnabled = true;
let isStatic = false, isRevealed = false, isSubmitting = false, isPhotoReady = false;
let roundId, runId, lastId, deckPosition = 0;
let leaderboardRequest = 0;
let signedIn = {username: null, history: [], total: 0};
let guest = {history: [], total: 0};
let seenPhotos = new Set();
let arcadeRounds = [];
let arcadeAverage = null;

try {
  const saved = JSON.parse(localStorage.getItem(archiveKey));
  if (Array.isArray(saved?.history) && Number.isInteger(saved.total)) guest = saved;
  soundEnabled = localStorage.getItem(soundKey) !== 'off';
  const seen = JSON.parse(localStorage.getItem(seenPhotosKey));
  if (Array.isArray(seen)) seenPhotos = new Set(seen.filter(id => typeof id === 'string'));

} catch {
  // Guest play can continue if browser storage is unavailable.
}

async function api(path, input) {
  const response = await fetch('./api/' + path, input === undefined ? {} : {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    if (response.ok || response.status === 404) return null;
    throw new Error('The game server is unavailable. Try again.');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'The request failed.');
  return data;
}

function showMessage(id, message = '') {
  el(id).textContent = message;
  el(id).hidden = !message;
}

function renderSoundToggle() {
  const toggle = el('sound-toggle');
  toggle.textContent = soundEnabled ? 'Sound on' : 'Sound off';
  toggle.setAttribute('aria-pressed', String(soundEnabled));
}

function prepareScoreSound() {
  if (!soundEnabled || !window.AudioContext) return;
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  } catch {
    // Audio is optional and may be unavailable.
  }
}

function playScoreSound(grade) {
  if (!soundEnabled || audioContext?.state !== 'running') return;
  const start = audioContext.currentTime + 0.015;
  const notes = scoreNotes[grade] || scoreNotes.D;
  notes.forEach((pitch, index) => {
    const at = start + index * 0.13;
    const tone = audioContext.createOscillator();
    const volume = audioContext.createGain();
    tone.type = 'triangle';
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.075, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.19);
    tone.connect(volume).connect(audioContext.destination);
    tone.start(at);
    tone.stop(at + 0.2);
  });
}

function hintCount(event) {
  return event.hintCount ?? event.hints?.length ?? 0;
}

async function revealHint() {
  const list = el('revealed-hints');
  const button = el('hint-button');
  const index = list.children.length;
  if (!active || isRevealed || index >= hintCount(active)) return;
  const request = roundId;
  button.disabled = true;
  showMessage('hint-status');
  try {
    let hint = active.hints?.[index];
    if (!isStatic) {
      const query = new URLSearchParams({event: active.id, index});
      hint = (await api('hint?' + query))?.hint;
    }
    if (request !== roundId || isRevealed) return;
    if (!hint) throw new Error('This hint is unavailable.');
    const item = document.createElement('li');
    item.textContent = hint;
    list.hidden = false;
    list.append(item);
    button.textContent = list.children.length < hintCount(active) ? 'Reveal another hint' : 'All hints revealed';
  } catch (error) {
    if (request === roundId && !isRevealed) showMessage('hint-status', error.message);
  } finally {
    if (request === roundId) button.disabled = isRevealed || list.children.length >= hintCount(active);
  }
}

function buildMap() {
  const leaflet = window.L;
  if (!leaflet) throw new Error('The map could not load. Check your connection and reload.');
  map = leaflet.map('map', {
    minZoom: 2,
    fadeAnimation: false,
    maxBounds: [[-85, -180], [85, 180]],
    maxBoundsViscosity: 1,
    scrollWheelZoom: true,
  }).setView(...defaultView);
  leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, noWrap: true,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  layers = leaflet.layerGroup().addTo(map);
  map.on('click', event => setTarget(event.latlng));
  el('center-target').addEventListener('click', () => setTarget(map.getCenter()));
  resetCitySearch = setupCitySearch(map);
}

function addMarker(position, actual = false, label = actual ? 'Recorded location' : 'Your guess') {
  return window.L.marker(position, {
    icon: window.L.divIcon({className: actual ? 'target actual' : 'target', iconSize: [21, 21]}),
    keyboard: false,
    interactive: isRevealed,
    zIndexOffset: actual ? 10 : 0,
  }).addTo(layers).bindTooltip(label);
}

function setTarget(position) {
  if (!active || isRevealed || isSubmitting) return;
  const selected = position.wrap();
  point = {lat: selected.lat, lng: selected.lng};
  if (marker) marker.setLatLng(selected);
  else marker = addMarker(selected);
  el('map-state').textContent = 'Target set · click to move';
  el('submit-guess').disabled = !isPhotoReady;
}

function updateDateMode() {
  el('date-field').hidden = isRevealed || !el('date-mode').checked;
}

function shuffle(entries) {
  const shuffled = [...entries];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  if (shuffled.length > 1 && shuffled[0].id === lastId) {
    [shuffled[0], shuffled[1]] = [shuffled[1], shuffled[0]];
  }
  return shuffled;
}

function selectRun() {
  const pool = playableCatalog();
  const length = roundsPerRun(pool.length);
  const unseen = shuffle(pool.filter(event => !seenPhotos.has(event.id))).slice(0, length);
  if (unseen.length === length) return unseen;
  const previouslySeen = shuffle(pool.filter(event => seenPhotos.has(event.id)));
  return unseen.concat(previouslySeen.slice(0, length - unseen.length));
}

function markPhotoSeen(id) {
  if (seenPhotos.size === catalog.length) seenPhotos.clear();
  seenPhotos.add(id);
  try {
    localStorage.setItem(seenPhotosKey, JSON.stringify([...seenPhotos]));
  } catch {
    // Keep repeat prevention for the current session when storage is unavailable.
  }
}

function loadRound(restoreDaily = false) {
  runSummary.close();
  resetCitySearch();
  if (!deck.length) {
    const pool = playableCatalog();
    const progress = currentMode === 'daily' && restoreDaily ? readDailyProgress() : null;
    if (specialRun?.kind === 'practice') {
      deck = [...pool];
      if (deck.length > 1 && deck[0].id === active?.id) deck.push(deck.shift());
    } else if (currentMode === 'daily') {
      arcadeRounds = progress?.rounds || [];
      dailySaved = Boolean(progress?.saved);
      dailyShareResult = progress?.share;
      deckPosition = Math.min(arcadeRounds.length, pool.length - 1);
      deck = pool.slice(deckPosition);
      runId = progress?.runId || makeId();
    } else {
      deck = specialRun ? [...pool] : selectRun();
      deckPosition = 0;
      runId = makeId();
      arcadeRounds = [];
    }
  }
  arcadeAverage = null;
  el('arcade-score-form').hidden = true;
  el('daily-share-open').hidden = true;
  el('arcade-gamertag').disabled = false;
  el('arcade-score-form').querySelector('button').disabled = false;
  showMessage('arcade-message');
  active = deck.shift();
  if(currentMode==='daily')active={...active,track:dailyTrack(active.track,daily.day)};
  lastId = active.id;
  roundId = makeId();
  deckPosition++;
  point = marker = null;
  isRevealed = isPhotoReady = false;
  layers.clearLayers();
  map.setView(...defaultView, {animate: false});
  el('map').parentElement.classList.remove('revealed');
  el('map-state').textContent = 'Click map to place target';
  el('round-count').textContent = 'Photo ' + deckPosition +
    (specialRun?.kind === 'practice' ? ' · Endless practice' : ' of ' + roundsPerRun(playableCatalog().length));
  el('next-round').textContent = 'Next photo';
  el('submit-guess').hidden = false;
  el('submit-guess').disabled = true;
  el('center-target').hidden = false;
  el('center-target').disabled = true;
  el('zoom-track').hidden = true;
  el('next-round').hidden = true;
  el('guess-date').value = '';
  for (const id of ['answer', 'result']) el(id).hidden = true;
  el('photo-prompt').hidden = false;
  el('full-photo-button').disabled = true;
  el('revealed-hints').replaceChildren();
  el('revealed-hints').hidden = true;
  el('hint-button').hidden = hintCount(active) === 0;
  el('hint-button').disabled = true;
  el('hint-button').textContent = 'Reveal a hint';
  showMessage('hint-status');
  updateDateMode();
  showMessage('game-status');
  showMessage('photo-status', 'Loading photo…');
  const image = el('round-image');
  image.hidden = true;
  image.onload = () => {
    isPhotoReady = true;
    image.hidden = false;
    el('full-photo-button').disabled = false;
    el('hint-button').disabled = false;
    el('center-target').disabled = false;
    el('submit-guess').disabled = !point;
    showMessage('photo-status');
    if (currentMode === 'daily' && arcadeRounds.length === daily.ids.length) {
      const last = arcadeRounds.at(-1);
      renderResult({event: active, point: last.point, record: scoreGuess(active, last.point, last.date)});
      showArcadeResult();
    }
  };
  image.onerror = () => {
    showMessage('photo-status', currentMode === 'daily' ?
      'This photo could not load. Reload to resume the daily run.' : 'This photo could not load.');
    el('submit-guess').hidden = true;
    el('next-round').hidden = currentMode === 'daily';
  };
  image.src = './' + active.image;
}

function renderResult({event, record, point: guess}) {
  isRevealed = true;
  layers.clearLayers();
  const reference = record.reference || event;
  const actual = [reference.lat, reference.lng];
  const target = [guess.lat, guess.lng];
  const paths = trackPaths(event.track).map(path => path.map(([lng, lat]) => [lat, lng]));
  const polygons = trackPolygons(event.track).map(polygon => polygon.map(ring => ring.map(([lng,lat])=>[lat,lng])));
  const hasTrack = Boolean(record.reference && paths.length);
  const inside = hasTrack && polygons.length > 0 && record.miles === 0;
  const scoreLabel = inside ? 'Inside surveyed damage area' :
    hasTrack ? (polygons.length ? 'Nearest point on damage boundary' : 'Nearest point on surveyed track') :
    'Recorded event location';
  const bounds = window.L.latLngBounds([target, actual]);
  if (hasTrack) {
    const track = (polygons.length ? window.L.polygon(polygons, {fillOpacity:0.15, color:'#e5ba79',weight:3,interactive:false}).addTo(layers) : window.L.polyline(paths, {
      color: '#e5ba79', weight: 5, opacity: 0.95, interactive: false, className: 'survey-track',
    }).addTo(layers));
    bounds.extend(track.getBounds());
    el('zoom-track').hidden = false;
    el('zoom-track').onclick = () => map.fitBounds(track.getBounds(), {padding: [30, 30], maxZoom: 13});
  }
  el('center-target').hidden = true;
  if (!inside && record.miles > 0) {
    const connector = window.L.polyline([target, actual], {
      color: '#f38b86', weight: 3, dashArray: '5 6', interactive: false,
    }).addTo(layers);
    connector.bindTooltip(milesText(record.miles), {
      permanent: true, direction: 'center', className: 'score-distance-tag',
    });
  }
  if (!inside) addMarker(actual, true, scoreLabel);
  addMarker(target, false, inside ? scoreLabel : 'Your guess');
  map.fitBounds(bounds, {padding: [35, 50], maxZoom: 11, animate: false});
  el('map').parentElement.classList.add('revealed');
  el('map-state').textContent = hasTrack ? (polygons.length ? 'Red guess · Gold survey area' : 'Red guess · Gold track') : 'Red guess · Gold event';
  el('event-name').textContent = event.name;
  el('event-date').textContent = dateFormat.format(new Date(event.date));
  showMessage('event-rating', event.rating);
  el('event-source').href = event.source;
  el('track-source').hidden = !hasTrack;
  if (hasTrack) {
    el('track-source').href = event.track.sourceUrl || 'https://apps.dat.noaa.gov/StormDamage/DamageViewer/';
    el('track-source').textContent = event.track.sourceLabel || 'NWS DAT track';
  }
  el('photo-credit').hidden = !event.photoCredit;
  el('photo-source').textContent = event.photoCredit || '';
  el('photo-source').href = event.photoSource || '';
  el('photo-license').hidden = !event.photoLicense;
  el('photo-license').textContent = event.photoLicense || '';
  el('photo-license').href = event.photoLicenseUrl || '';
  showMessage('photo-edit', event.photoEdit);
  el('grade').textContent = record.grade;
  el('grade').dataset.grade = record.grade;
  el('distance-label').textContent = hasTrack ? (polygons.length ? 'Distance to damage area' : 'Distance to track') : 'Distance to event';
  el('reveal-detail').textContent = scoreLabel;
  el('distance').textContent = milesText(record.miles);
  const days = record.dateError;
  showMessage('date-result', days === null ? '' : days === 0 ? 'You got the date exactly right.' :
    'Your date guess was ' + number.format(days) + (days === 1 ? ' day off.' : ' days off.'));
  for (const id of ['answer', 'result', 'next-round']) el(id).hidden = false;
  for (const id of ['photo-prompt', 'submit-guess']) el(id).hidden = true;
  updateDateMode();
  el('next-round').focus({preventScroll: true});
}

async function submit(event) {
  event.preventDefault();
  if (!point || !active || isRevealed || isSubmitting) return;
  const date = (el('date-mode').checked && el('guess-date').value) || null;
  if (date && !validDate(date)) {
    showMessage('game-status', 'Enter a valid calendar date.');
    return;
  }
  isSubmitting = true;
  prepareScoreSound();
  for (const id of ['submit-guess', 'center-target', 'account-button']) el(id).disabled = true;
  showMessage('game-status');
  try {
    let result;
    if (isStatic) {
      const record = {id: active.id, name: active.name, ...scoreGuess(active, point, date), playedAt: new Date().toISOString()};
      result = {event: active, point, record, profile: null};
    } else {
      result = await api('guess', {id: active.id, point, date, roundId, runId, mode: currentMode});
      if (!result) throw new Error('The game server is unavailable. Try again.');
    }
    if (result.profile) signedIn = result.profile;
    else if (!specialRun) {
      if(!accounts.available)signedIn = {username: null, history: [], total: 0};
      guest = {history: [result.record, ...guest.history].slice(0, 50), total: guest.total + 1};
      try {
        localStorage.setItem(archiveKey, JSON.stringify(guest));
      } catch {
        showMessage('game-status', 'Your browser could not save the guest score.');
      }
    }
    if (!specialRun) markPhotoSeen(result.event.id);
    renderResult(result);
    if (result.record.grade === 'A') celebrateGrade(el('result'));
    if (specialRun?.kind !== 'practice') recordArcadeRound(result);
    playScoreSound(result.record.grade);
    renderProfile();
  } catch (error) {
    showMessage('game-status', error.message);
  } finally {
    isSubmitting = false;
    el('account-button').disabled = false;
    el('submit-guess').disabled = isRevealed;
    el('center-target').disabled = isRevealed;
  }
}

function recordArcadeRound({event, point: guess, record}) {
  arcadeRounds.push({id: event.id, point: guess, miles: record.miles, date: record.dateGuess, grade: record.grade, dateError: record.dateError, event: {name: event.name, date: event.date, rating: event.rating, image: event.image}});
  if (currentMode === 'daily') writeDailyProgress();
  showArcadeResult();
}

function readDailyProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(dailyKey));
    if (saved?.day === daily.day && /^[a-f0-9]{32}$/.test(saved.runId) && Array.isArray(saved.rounds) &&
        saved.rounds.length <= daily.ids.length && saved.rounds.every((round, i) =>
          round.id === daily.ids[i] && Number.isFinite(round.miles) &&
          Number.isFinite(round.point?.lat) && Number.isFinite(round.point?.lng))) return saved;
  } catch {
    // A session can continue when browser storage is unavailable.
  }
  return null;
}

function writeDailyProgress() {
  try {
    localStorage.setItem(dailyKey, JSON.stringify({day: daily.day, runId, rounds: arcadeRounds, saved: dailySaved, share: dailyShareResult}));
  } catch {
    // A session can continue when browser storage is unavailable.
  }
}

function showArcadeResult() {
  if (arcadeRounds.length !== roundsPerRun(playableCatalog().length)) return;
  if (specialRun) {
    el('next-round').textContent = 'View run rundown';
    return;
  }
  if (onlineArcade() && arcadeRounds.length < 5) return;
  const mean = arcadeRounds.reduce((sum, round) => sum + round.miles, 0) / arcadeRounds.length;
  arcadeAverage = Math.round(mean * 10) / 10;
  el('arcade-run-score').textContent = 'Run average · ' + milesText(arcadeAverage) + ' · Player rank ' + playerRank(arcadeAverage);
  el('arcade-score-form').hidden = !isStatic;
  if (currentMode === 'daily') {
    el('next-round').textContent = 'View run rundown';
    if (dailySaved) {
      el('arcade-gamertag').disabled = true;
      el('arcade-score-form').querySelector('button').disabled = true;
      arcadeAverage = null;
      showMessage('arcade-message', 'Your daily score has been saved.');
      el('daily-share-open').hidden = !getDailyShareResult();
    }
  }
  el('next-round').textContent = 'View run rundown';
}

function getDailyShareResult() {
  if (currentMode !== 'daily' || !dailySaved || arcadeRounds.length !== 5) return null;
  const {username, averageMiles} = dailyShareResult || {};
  if (typeof username !== 'string' || !Number.isFinite(averageMiles) || averageMiles < 0) return null;
  const grades = arcadeRounds.map(round => gradeBands.find(([, limit]) => round.miles <= limit)[0]);
  return dailyShareDetails({username, day: daily.day, averageMiles, grades});
}

function dailyShareDetails({username, day, averageMiles, grades}) {
  return {
    username, day, grades,
    date: dateFormat.format(new Date(day + 'T00:00:00Z')),
    distance: milesText(averageMiles),
    rank: playerRank(averageMiles),
  };
}

function arcadeApi(mode, input, dailyLineup = false) {
  const url = new URL(dailyLineup ? './daily' : arcadeUrl, arcadeUrl);
  if (!dailyLineup) url.searchParams.set('mode', mode);
  return workerRequest(url, input);
}

async function workerRequest(url,input,token=accounts.token) {
  for(let attempt=0;;attempt++){
    try{return await workerRequestOnce(url,input,token);}catch(error){
      if(input!==undefined||attempt>=2|| (error.status&&error.status<500&&error.status!==429))throw error;
      await new Promise(resolve=>setTimeout(resolve,1000*2**attempt));
    }
  }
}
async function workerRequestOnce(url, input, token = accounts.token) {
  const options = {signal: AbortSignal.timeout(15000), headers: token ? {Authorization:'Bearer '+token} : {}};
  if (input) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(input);
  }
  const requestUrl = new URL(url, location.href);
  const target = localReview() && requestUrl.hostname === 'tornado-guesser-leaderboard.ahorne31.workers.dev' ?
    '/__review' + requestUrl.pathname + requestUrl.search : url;
  const response = await fetch(target, options);
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The online leaderboard is unavailable. Try again.');
  }
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message || 'The online leaderboard is unavailable. Try again.'),{status:response.status});
  return data;
}

async function saveArcadeScore(event) {
  event.preventDefault();
  if (arcadeAverage === null) return;
  const field = el('arcade-gamertag');
  const username = signedIn.username || field.value.trim();
  if (!/^[\p{L}\p{N} _-]{2,20}$/u.test(username)) {
    showMessage('arcade-message', 'Use 2–20 letters, numbers, spaces, hyphens or underscores.');
    return;
  }
  if (onlineArcade()) {
    const submitButton = event.currentTarget.querySelector('button');
    const nextButton = el('next-round');
    isSavingScore = true;
    field.disabled = submitButton.disabled = nextButton.disabled = true;
    showMessage('arcade-message', 'Saving score…');
    try {
      const guesses = arcadeRounds.map(({id, point}) => ({id, point}));
      const {username: savedName, averageMiles, bestMiles} = await arcadeApi(currentMode, {username, runId, guesses,
        ...(currentMode === 'daily' && {day: daily.day})});
      arcadeAverage = null;
      if(accounts.available&&signedIn.username)accounts.refresh().catch(()=>{});
      if (currentMode === 'daily') {
        dailySaved = true;
        if (averageMiles === bestMiles) dailyShareResult = {username: savedName || username, averageMiles};
        writeDailyProgress();
        refreshDailyBoard();
        el('daily-share-open').hidden = !getDailyShareResult();
        if (!el('play-screen').hidden || !el('run-summary-screen').hidden) openDailyShare();
      }
      showMessage('arcade-message', currentMode === 'daily' && averageMiles !== bestMiles ?
        'The first score for this gamertag still stands.' : averageMiles > bestMiles ?
          'Your previous best still stands.' : 'Saved to the ' + modeTitles[currentMode] + ' leaderboard.');
    } catch (error) {
      field.disabled = submitButton.disabled = false;
      showMessage('arcade-message', error instanceof TypeError || error.name === 'TimeoutError' ?
        'The online leaderboard is unavailable. Try saving again.' : error.message);
    } finally {
      isSavingScore = false;
      nextButton.disabled = false;
    }
    return;
  }
  const key = username.toLowerCase();
  let arcadeScores = localBoard(currentMode);
  const best = arcadeScores.find(score => score.username.toLowerCase() === key);
  if (!best || arcadeAverage < best.averageMiles) {
    arcadeScores = arcadeScores.filter(score => score.username.toLowerCase() !== key)
      .concat({username, averageMiles: arcadeAverage})
      .sort((a, b) => a.averageMiles - b.averageMiles || a.username.localeCompare(b.username))
      .slice(0, 25);
  }
  let status = best && arcadeAverage >= best.averageMiles ? 'Your previous best still stands.' :
    arcadeScores.some(score => score.username.toLowerCase() === key) ? 'Saved to the arcade leaderboard.' :
      'This score finished outside the top 25.';
  try {
    localStorage.setItem(arcadeKey + ':' + currentMode, JSON.stringify(arcadeScores));
  } catch {
    status = 'Scores are available for this session. Browser storage is unavailable.';
  }
  if(accounts.available&&signedIn.username)accounts.refresh().catch(()=>{});
  el('arcade-gamertag').disabled = true;
  event.currentTarget.querySelector('button').disabled = true;
  arcadeAverage = null;
  showMessage('arcade-message', status);
}

const accounts = setupAccounts({
 onStats: username => dailyPlayer.open(username),
 request: (path,input,token) => workerRequest(new URL('./account/'+path,arcadeUrl),input,token),
 onProfile(profile) { signedIn=profile; renderProfile(); dailyReplay.profileChanged(); dailyReplay.invalidate(); if (el('leaderboard-dialog').open || window.nativePage === 'Leaderboard') loadLeaderboard(); if (dailyEnabled()) refreshDailyBoard(); }
});
const dailyReplay = setupDailyReplay({
  getUsername: () => signedIn.username,
  request: params => {const url = new URL('./daily-replay', arcadeUrl); url.search = new URLSearchParams(params); return workerRequest(url);}
});
const dailyPlayer = setupDailyPlayer({
  roundGradeBadges,
  request: (username,before) => {const url=new URL('./daily-player',arcadeUrl);url.searchParams.set('gamertag',username);if(before)url.searchParams.set('before',before);return workerRequest(url,undefined,null);}
});
function renderProfile() {
  if (el('practice-board').open) renderPracticeBoard();
  if(accounts.available){
    accounts.render(signedIn);
    if(!signedIn.username&&guest.history.length){
      const details=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent='Guest history on this browser · '+guest.total+' rounds';details.append(summary);
      for(const score of guest.history){const item=document.createElement('p');item.textContent=score.name+' · '+score.grade+' · '+milesText(score.miles);details.append(item);}
      el('history').append(details);
    }
    for(const id of ['arcade-gamertag','rating-gamertag']){el(id).value=signedIn.username||'';el(id).readOnly=Boolean(signedIn.username);}
    return;
  }
  el('account-recover-toggle').hidden=true;
  const {username} = signedIn;
  const {history, total} = username ? signedIn : guest;
  el('account-button').textContent = username ? 'Account' : isStatic ? 'My scores' : 'Sign in';
  el('round-summary').textContent = total + (total === 1 ? ' round played' : ' rounds played');
  el('account-state').textContent = username ? 'Signed in as ' + username + '.' :
    isStatic ? 'Online sign-in coming soon. Guest scores are saved on this browser.' :
      'Guest scores stay on this browser. Sign in to save new rounds to your account.';
  el('account-form').hidden = Boolean(username) || isStatic;
  el('sign-out').hidden = !username;
  const container = el('history');
  container.replaceChildren();
  if (!history.length) {
    container.textContent = 'Your completed rounds will appear here.';
    return;
  }

  const best = history.reduce((closest, score) => Math.min(closest, score.miles), Infinity);
  const title = document.createElement('h3');
  title.textContent = 'Recent rounds · Best ' + milesText(best);
  const table = document.createElement('table');
  const labels = table.createTHead().insertRow();
  for (const label of ['Event', 'Grade', 'Distance']) {
    const header = document.createElement('th');
    header.scope = 'col';
    header.textContent = label;
    labels.append(header);
  }
  const body = table.createTBody();
  for (const score of history) {
    const row = body.insertRow();
    row.insertCell().textContent = score.name;
    const grade = row.insertCell();
    grade.textContent = score.grade;
    grade.dataset.grade = score.grade;
    row.insertCell().textContent = milesText(score.miles);
  }
  container.append(title, table);
}

function roundGradeBadges(grades) {
  const list = document.createElement('div');
  list.className = 'round-grade-badges';
  if (!Array.isArray(grades) || grades.length !== 5 || !grades.every(grade => /^[ABCDF]$/.test(grade))) {
    list.classList.add('grades-unavailable');
    list.textContent = 'Round grades unavailable';
    return list;
  }
  list.setAttribute('aria-label', 'Daily round grades');
  grades.forEach((grade,index) => {
    const badge = document.createElement('span');
    badge.className = 'round-grade-badge';
    badge.dataset.grade = grade;
    badge.textContent = grade;
    badge.title = 'Round ' + (index + 1) + ': ' + grade;
    badge.setAttribute('aria-label', 'Round ' + (index + 1) + ', grade ' + grade);
    list.append(badge);
  });
  return list;
}

function renderLeaderboardRows(entries, day) {
  const table = el('leaderboard-table');
  const body = table.tBodies[0];
  const replayTargets = [];
  const dailyMode=el('leaderboard-game-mode').value==='daily';
  for (const [index,entry] of entries.entries()) {
    const row = body.insertRow();
    if (entry.username === signedIn.username) row.classList.add('current-player');
    const place=entry.place||index+1;
    row.insertCell().textContent = place;
    const player = row.insertCell();
    player.title=entry.username;
    const name = dailyMode ? dailyPlayer.button(entry.username,{leader:place===1}) : document.createElement('span');
    if(!dailyMode)name.textContent = entry.username;
    player.append(name);
    if(!dailyMode&&place===1)player.append(playerCrown('First place in this leaderboard'));
    replayTargets.push({entry, target:player});
    const badge = document.createElement('span');
    badge.className = 'player-rank';
    badge.textContent = playerRank(entry.averageMiles);
    badge.dataset.rank = badge.textContent;
    row.insertCell().append(badge);
    if(dailyMode)row.insertCell().append(roundGradeBadges(entry.grades));
    row.insertCell().textContent = milesText(entry.averageMiles);
    row.setAttribute('role','row');for(const cell of row.cells)cell.setAttribute('role','cell');
  }
  table.hidden = !entries.length;
  renderLeaderboardSummary(entries,dailyMode?'daily':'distance');
  if (day && el('leaderboard-game-mode').value === 'daily') dailyReplay.decorate(table.parentElement, replayTargets, day, {note:true});
}

function renderLeaderboardSummary(entries,mode){
  const values=entries.map(e=>mode==='rating'?e.points:e.averageMiles).filter(Number.isFinite);
  el('leaderboard-summary').hidden=!values.length;
  el('leaderboard-shown').textContent=String(values.length);
  el('leaderboard-average-label').textContent='Average of shown players';
  el('leaderboard-average').textContent=values.length?(mode==='rating'?(values.reduce((a,b)=>a+b,0)/values.length).toFixed(1)+' / 25':milesText(values.reduce((a,b)=>a+b,0)/values.length)):'—';
}

function localBoard(mode) {
  try {
    const key = arcadeKey + ':' + mode;
    const scores = JSON.parse(localStorage.getItem(key));
    return Array.isArray(scores) ? scores.filter(score => typeof score?.username === 'string' &&
      Number.isFinite(score.averageMiles) && score.averageMiles >= 0).slice(0, 25) : [];
  } catch {
    return [];
  }
}

async function loadLeaderboard() {
  const request = ++leaderboardRequest;
  dailyReplay.invalidate();
  document.querySelectorAll('.replay-access-note').forEach(node => node.remove());
  const table = el('leaderboard-table');
  const body = table.tBodies[0];
  const mode = el('leaderboard-game-mode').value;
  setLeaderboardHeaders(mode === 'rating' ? ['#', 'Player', 'Exact', 'Points'] : mode==='daily'?['#','Player','Today’s EF','Rounds 1–5','Avg. mi']:['#', 'Player', 'Player EF', 'Avg. mi']);
  el('leaderboard-title').textContent = mode==='daily'?'Today’s chase board':mode==='rating'?'EF Rating chase board':modeTitles[mode]||'Chase board';
  table.setAttribute('aria-label',el('leaderboard-title').textContent+' rankings');
  table.hidden = true;
  el('leaderboard-summary').hidden=true;
  el('leaderboard-rules').hidden = true;
  body.replaceChildren();
  el('rank-guide').hidden = false;
  el('leaderboard-dialog').dataset.mode = mode;
  if (mode === 'rating') {
    el('leaderboard-dialog').dataset.mode = 'rating';
    el('rank-guide').hidden = true;
    showMessage('leaderboard-status','Loading rankings…');
    showMessage('leaderboard-rules', onlineArcade() ? 'Five photos · Exact match: 5 points · One level away: 3 points · Two levels away: 1 point. Highest points wins; exact matches break ties.' : 'EF Rating points leaderboard on this browser. Highest points wins; exact matches break ties.');
    try {
      const entries = onlineArcade() ? (await arcadeApi('rating')).entries : ratingLeaderboard();
      if (request !== leaderboardRequest) return;
      showMessage('leaderboard-status',entries.length ? '' : 'No EF Rating scores saved yet.');
      entries.forEach((entry,index) => {const row=body.insertRow(),place=entry.place||index+1;row.insertCell().textContent=place;const name=row.insertCell(),label=document.createElement('span');label.textContent=entry.username;name.append(label);if(place===1)name.append(playerCrown('First place in this leaderboard'));row.insertCell().textContent=entry.exact+' / 5';row.insertCell().textContent=entry.points+' / 25';row.setAttribute('role','row');for(const c of row.cells)c.setAttribute('role','cell');});
      renderLeaderboardSummary(entries,'rating');
      table.hidden=!entries.length;
    }catch(error){if(request===leaderboardRequest)showMessage('leaderboard-status',error.message);}
    return;
  }
  if (onlineArcade() || (localReview() && mode === 'daily')) {
    showMessage('leaderboard-rules', 'Finish five photos and enter a gamertag. The lowest average distance wins.');
    showMessage('leaderboard-status', 'Loading rankings…');
    try {
      const {entries, day} = await arcadeApi(mode);
      if (request !== leaderboardRequest) return;
      if (day) showMessage('leaderboard-rules', dateFormat.format(new Date(day + 'T00:00:00Z')) +
        ' · First score per gamertag · Lowest average distance wins');
      showMessage('leaderboard-status', entries.length ? '' : 'No arcade scores yet.');
      renderLeaderboardRows(entries, day);
    } catch {
      if (request === leaderboardRequest) {
        showMessage('leaderboard-status', 'The online leaderboard is unavailable. Reopen it to try again.');
      }
    }
    return;
  }
  if (isStatic) {
    const arcadeScores = localBoard(mode);
    showMessage('leaderboard-rules', 'Finish a run and enter a gamertag to save your best average distance on this browser.');
    showMessage('leaderboard-status', arcadeScores.length ? '' : 'No arcade scores yet.');
    renderLeaderboardRows(arcadeScores.map((entry, index) => ({...entry, place: index + 1})));
    return;
  }
  showMessage('leaderboard-status', 'Loading rankings…');
  try {
    const {rounds, entries} = await api('leaderboard?mode=' + mode);
    if (request !== leaderboardRequest) return;
    showMessage('leaderboard-rules', 'Play all ' + rounds + ' photos while signed in to qualify. The lowest average distance wins. ' +
      'Where available, surveyed tracks are used to measure distance.');
    showMessage('leaderboard-status', entries.length ? '' : 'No ranked runs yet.');
    renderLeaderboardRows(entries);
  } catch {
    if (request === leaderboardRequest) {
      showMessage('leaderboard-status', 'The leaderboard could not load. Reopen it to try again.');
    }
  }
}

async function updateAccount(path, input) {
  const buttons = el('account-dialog').querySelectorAll('#account-form button, #sign-out');
  for (const button of buttons) button.disabled = true;
  showMessage('account-message');
  try {
    const profile = await api(path, input);
    if (!profile) throw new Error('The game server is unavailable. Try again.');
    signedIn = profile;
    el('account-form').reset();
    renderProfile();
  } catch (error) {
    showMessage('account-message', error.message);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

el('account-form').addEventListener('submit', event => {
  if(accounts.available)return;
  event.preventDefault();
  const input = Object.fromEntries(new FormData(event.currentTarget));
  updateAccount(event.submitter?.value || 'login', input);
});
el('sign-out').addEventListener('click', () => { if(!accounts.available)updateAccount('logout', {}); });
el('leaderboard-button').addEventListener('click', () => {
  el('leaderboard-game-mode').value = specialRun ? 'all' : currentMode;
  el('leaderboard-dialog').showModal();
  loadLeaderboard();
});
el('leaderboard-game-mode').addEventListener('change', loadLeaderboard);
el('account-button').addEventListener('click', () => {
  showMessage('account-message');
  renderProfile();
  el('account-dialog').showModal();
  if(accounts.available)accounts.refresh().catch(error=>showMessage('account-message',error.message));
});
el('grade-guide').textContent = gradeBands.map(([grade, limit], index) =>
  grade + (Number.isFinite(limit) ? ' ≤ ' + limit + ' mi' : ' > ' + gradeBands[index - 1][1] + ' mi')).join(' · ');
el('date-mode').addEventListener('change', updateDateMode);
el('hint-button').addEventListener('click', revealHint);
el('full-photo-button').addEventListener('click', () => {
  el('full-photo-image').src = el('round-image').currentSrc;
  el('photo-dialog').showModal();
});
el('sound-toggle').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  renderSoundToggle();
  try {
    localStorage.setItem(soundKey, soundEnabled ? 'on' : 'off');
  } catch {
    // The current session still uses the selected setting.
  }
});
el('guess-form').addEventListener('submit', submit);
el('arcade-score-form').addEventListener('submit', saveArcadeScore);
const openDailyShare = setupDailyShare(getDailyShareResult);
const dailyLookup = el('daily-lookup-dialog');
let lookedUpDailyScore;
let lookupRequest = 0;

el('find-daily').addEventListener('click', () => dailyLookup.showModal());
dailyLookup.addEventListener('close', () => {
  lookupRequest++;
  el('daily-lookup-form').querySelector('button').disabled = false;
});
el('daily-lookup-form').addEventListener('submit', async event => {
  event.preventDefault();
  const request = ++lookupRequest;
  const button = event.currentTarget.querySelector('button');
  const gamertag = el('daily-lookup-tag').value.trim();
  const day = el('daily-lookup-date').value;
  el('daily-lookup-result').hidden = true;
  if (!/^[\p{L}\p{N} _-]{2,20}$/u.test(gamertag) || (day && !validDate(day))) {
    showMessage('daily-lookup-status', 'Enter a valid gamertag and challenge date.');
    return;
  }
  button.disabled = true;
  showMessage('daily-lookup-status', 'Finding score…');
  const url = new URL('./daily-score', arcadeUrl);
  url.searchParams.set('gamertag', gamertag);
  if (day) url.searchParams.set('day', day);
  try {
    const score = await workerRequest(url);
    if (request !== lookupRequest) return;
    lookedUpDailyScore = dailyShareDetails(score);
    const {username, date, distance, rank} = lookedUpDailyScore;
    el('daily-lookup-name').textContent = username;
    el('daily-lookup-score').textContent = date + ' · Place #' + number.format(score.place) + ' · ' + distance + ' · ' + rank;
    el('daily-lookup-result').hidden = false;
    showMessage('daily-lookup-status');
  } catch (error) {
    if (request !== lookupRequest) return;
    showMessage('daily-lookup-status', error instanceof TypeError || error.name === 'TimeoutError' ?
      'The score search is unavailable. Try again.' : error.message);
  } finally {
    if (request === lookupRequest) button.disabled = false;
  }
});
el('daily-lookup-share').addEventListener('click', () => {
  dailyLookup.close();
  openDailyShare(lookedUpDailyScore);
});

el('next-round').addEventListener('click', () => {
  if (specialRun?.kind !== 'practice' && arcadeRounds.length === roundsPerRun(playableCatalog().length)) {
    showCurrentRunSummary();
    return;
  }
  loadRound();
  el('photo-heading').focus();
});

async function loadArchive() {
  el('account-button').disabled = true;
  try {
    catalog = await api('catalog');
    if (!catalog) {
      isStatic = true;
      const [response, trackResponse] = await Promise.all([
        fetch('./tornadoes.json?v=1.9.1'), fetch('./dat-tracks.json?v=1.9.1'),
      ]);
      if (!response.ok) throw new Error('The archive could not load. Reload to try again.');
      if (!trackResponse.ok) throw new Error('The survey tracks could not load. Reload to try again.');
      const tracks = await trackResponse.json();
      catalog = (await response.json()).filter(event => event.clueType === 'funnel')
        .map(event => tracks[event.id] ? {...event, track: tracks[event.id]} : event);
    } else {
      signedIn = await api('profile') || signedIn;
    }
    if (localReview()) {
      try { localRanked = Boolean((await (await fetch('/__review/config')).json()).ranked); } catch { localRanked = false; }
    }
    if(onlineArcade()){accounts.activate();accounts.refresh().catch(error=>showMessage('account-message',error.message));}
    if (!Array.isArray(catalog) || !catalog.length) throw new Error('The archive has no playable photos.');
    el('daily-card').hidden = !dailyEnabled();
    el('practice-card').hidden = !isStatic;
    el('daily-feature-row').hidden = !dailyEnabled();
    el('leaderboard-game-mode').querySelector('[value="daily"]').hidden = !dailyEnabled();
    if (dailyEnabled()) refreshDailyBoard();
    const ids = new Set(catalog.map(event => event.id));
    if (incomingChallenge) {
      const ready = isStatic && !incomingChallenge.invalid &&
        incomingChallenge.ids.every(id => ids.has(id));
      el('friend-challenge').hidden = false;
      el('friend-challenge-start').hidden = !ready;
      el('friend-challenge-info').textContent = ready ?
        modeTitles[incomingChallenge.mode] + ' · Five photos · Unranked' :
        'This challenge is unavailable. You can still choose a game below.';
    }
    seenPhotos = new Set([...seenPhotos].filter(id => ids.has(id)));
    lastId = [...seenPhotos].at(-1);
    for (const mode of Object.keys(gameModes)) {
      const count = modeCatalog(catalog, mode).length;
      showMessage(mode === 'all' ? 'archive-size' : mode + '-size',
        number.format(count) + ' events · ' + roundsPerRun(count) + ' photos per run');
      document.querySelector('[data-play-mode="' + mode + '"]').disabled = !count;
    }
  } finally {
    renderProfile();
    el('account-button').disabled = false;
    el('leaderboard-button').disabled = false;
  }
}

function prepareArchive() {
  archiveRequest ??= loadArchive().then(() => true, error => {
    archiveRequest = null;
    showMessage('home-status', error.message);
    return false;
  });
  return archiveRequest;
}

function showPlayScreen(playing) {
  runSummary.close();
  el('rating-screen').hidden = true;
  el('home-screen').hidden = playing;
  for (const id of ['play-screen', 'grade-details', 'round-summary']) el(id).hidden = !playing;
  el('modes-button').textContent = specialRun?.kind === 'practice' ? 'End practice' : 'Game modes';
}

function personalPracticeMisses() {
  const rounds = signedIn.username ? signedIn.history.flatMap(run => run.rounds || []) : guest.history;
  return rankPracticeMisses(catalog, rounds);
}

function renderPracticeBoard() {
  const misses = personalPracticeMisses();
  const table = el('practice-board-table');
  const body = table.tBodies[0];
  table.hidden = !misses.length;
  body.replaceChildren();
  showMessage('practice-board-status', misses.length
    ? 'Most misses first. A miss is any location guess graded below A.'
    : 'Your missed tornadoes will appear here after you get a location grade below A.');
  for (const [index, miss] of misses.entries()) {
    const row = body.insertRow();
    row.insertCell().textContent = index + 1;
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = miss.event.name;
    row.append(name);
    row.insertCell().textContent = miss.count;
    const badge = document.createElement('span');
    badge.className = 'run-summary-grade';
    badge.dataset.grade = miss.worstGrade;
    badge.textContent = miss.worstGrade;
    row.insertCell().append(badge);
    row.insertCell().textContent = miss.farthestMiles === null ? '—' : milesText(miss.farthestMiles);
  }
}

el('practice-board-open').addEventListener('click', () => {
  renderPracticeBoard();
  el('practice-board').showModal();
});

async function startSpecialRun(kind, mode, ids = []) {
  if (isSubmitting || isSavingScore || isChoosingMode || ratingGame.isBusy()) return;
  isChoosingMode = true;
  try {
    if (!await prepareArchive() || !isStatic) return;
    const byId = new Map(catalog.map(event => [event.id, event]));
    const practice = kind === 'practice';
    if (practice && accounts.available && accounts.token) await accounts.refresh();
    const events = practice
      ? personalPracticeMisses().map(({event}) => event)
      : ids.map(id => byId.get(id));
    if (!events.length) throw new Error('Finish some location rounds with grades below A to unlock practice.');
    if (events.some(event => !event || (mode === 'rating' && !/^(?:EF|F)[0-5U]$/.test(event.rating)))) {
      throw new Error('The photos for this run are unavailable.');
    }
    currentMode = mode === 'daily' ? 'all' : mode;
    specialRun = {kind, events};
    active = null;
    deck = [];
    if (practice) {
      deckPosition = 0;
      arcadeRounds = [];
    }
    arcadeAverage = null;
    document.body.dataset.gameMode = 'challenge';
    if (currentMode === 'rating') {
      await ratingGame.start(events);
    } else {
      showPlayScreen(true);
      el('active-mode-title').textContent = specialTitle();
      if (map) map.invalidateSize({pan: false});
      else buildMap();
      loadRound();
      el('title').focus();
    }
    window.scrollTo({top: 0, behavior: 'instant'});
  } catch (error) {
    showHome();
    showMessage('home-status', error.message);
  } finally {
    isChoosingMode = false;
  }
}

el('friend-challenge-start').addEventListener('click', () => {
  if (incomingChallenge && !incomingChallenge.invalid) {
    startSpecialRun('challenge', incomingChallenge.mode, incomingChallenge.ids);
  }
});
el('practice-start').addEventListener('click', () => startSpecialRun('practice', 'all'));

for (const button of document.querySelectorAll('[data-play-mode]')) {
  button.addEventListener('click', async () => {
    if (isSubmitting || isSavingScore || isChoosingMode || ratingGame.isBusy()) return;
    isChoosingMode = true;
    button.disabled = true;
    showMessage('home-status', 'Loading the photo archive…');
    try {
      if (!await prepareArchive()) return;
      const mode = button.dataset.playMode;
      const wasSpecial = Boolean(specialRun);
      specialRun = null;
      if (mode === 'rating') {
        const resume = !wasSpecial && currentMode === 'rating' && ratingGame.hasRun();
        for (const choice of document.querySelectorAll('[data-play-mode]')) choice.textContent = startLabels[choice.dataset.playMode];
        currentMode = 'rating';
        if (resume) ratingGame.resume();
        else await ratingGame.start();
        showMessage('home-status');
        return;
      }
      const previousDay = daily?.day;
      if (mode === 'daily') {
        const lineup = await arcadeApi(mode, undefined, true);
        if (!Array.isArray(lineup.ids) || lineup.ids.length !== 5 ||
            lineup.ids.some(id => !catalog.some(event => event.id === id))) {
          throw new Error('Today’s photos could not load. Refresh and try again.');
        }
        daily = lineup;
        showMessage('daily-size', dateFormat.format(new Date(daily.day + 'T00:00:00Z')));
      } else if (!modeCatalog(catalog, mode).length) {
        throw new Error('No photos are available in this mode yet.');
      }
      const startNew = wasSpecial || !active || currentMode !== mode || (mode === 'daily' && daily.day !== previousDay);
      currentMode = mode;
      document.body.dataset.gameMode = mode;
      el('active-mode-title').textContent = modeTitles[mode];
      showPlayScreen(true);
      if (map) map.invalidateSize({pan: false});
      else buildMap();
      if (startNew) {
        deck = [];
        loadRound(mode === 'daily');
      }
      for (const choice of document.querySelectorAll('[data-play-mode]')) {
        choice.textContent = choice.dataset.playMode === mode ? 'Resume game' : startLabels[choice.dataset.playMode];
      }
      showMessage('home-status');
      if (arcadeRounds.length === roundsPerRun(playableCatalog().length)) showCurrentRunSummary();
      else el('title').focus();
    } catch (error) {
      showPlayScreen(false);
      showMessage('home-status', error.message);
    } finally {
      button.disabled = false;
      isChoosingMode = false;
      if (!el('home-screen').hidden) button.focus();
    }
  });
}

function showHome() {
  if(isSavingScore||isSubmitting||ratingGame.isBusy())return;
  showPlayScreen(false);
  el('home-title').focus();
}

el('modes-button').addEventListener('click', showHome);
el('home-link').addEventListener('click', event => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  showHome();
});


function setLeaderboardHeaders(labels) {
  const row = el('leaderboard-table').tHead.rows[0];
  row.replaceChildren();
  for (const text of labels) {
    const th = document.createElement('th'); th.scope = 'col'; th.setAttribute('role','columnheader'); th.textContent = text; row.append(th);
  }
}

let dailyBoardBusy=false,dailyBoardTimer;
async function refreshDailyBoard() {
  if(dailyBoardBusy)return;
  dailyBoardBusy=true;clearTimeout(dailyBoardTimer);
  if(!el('daily-board-list').children.length)showMessage('daily-board-status', 'Loading today’s rankings…');
  try {
    const result = await arcadeApi('daily');
    el('daily-board-list').replaceChildren();
    el('daily-board-average').textContent='—';
    const entries = Array.isArray(result.entries) ? result.entries.filter(e => typeof e.username === 'string' && Number.isFinite(e.averageMiles) && e.averageMiles >= 0) : [];
    if (result.day) showMessage('daily-size', dateFormat.format(new Date(result.day + 'T00:00:00Z')));
    const replayTargets = [];
    for (const [index, entry] of entries.slice(0, 25).entries()) {
      const li = document.createElement('li');
      const place = document.createElement('span');
      place.textContent = String(entry.place || index + 1);
      const player = document.createElement('div');
      player.className = 'daily-board-name';
      const name = dailyPlayer.button(entry.username,{leader:(entry.place||index+1)===1});
      const rank = document.createElement('span');
      rank.className = 'player-rank';
      rank.textContent = playerRank(entry.averageMiles);
      rank.dataset.rank = rank.textContent;
      rank.setAttribute('aria-label', 'Daily player rank ' + rank.textContent);
      name.title = entry.username;
      player.append(name);
      replayTargets.push({entry, target:player});
      const distance = document.createElement('strong');
      distance.textContent = milesText(entry.averageMiles);
      li.append(place, player, rank, roundGradeBadges(entry.grades), distance);
      el('daily-board-list').append(li);
    }
    dailyReplay.decorate(el('daily-board-list'), replayTargets, result.day);
    el('daily-board-average-label').textContent = entries.length ? 'Average of ' + entries.length + ' ranked ' + (entries.length === 1 ? 'player' : 'players') : 'Ranked player average';
    if (entries.length) el('daily-board-average').textContent = milesText(entries.reduce((sum, e) => sum + e.averageMiles, 0) / entries.length);
    showMessage('daily-board-status', entries.length ? '' : 'No scores yet today. Be the first to finish.');
  } catch {
    showMessage('daily-board-status', 'Rankings temporarily unavailable. Reconnecting automatically…');
  } finally {dailyBoardBusy=false;dailyBoardTimer=setTimeout(()=>{if(!document.hidden)refreshDailyBoard();},30000);}
}

function showCurrentRunSummary() {
  const rounds = arcadeRounds.map(round => {
    const event = round.event || catalog.find(e => e.id === round.id) || {};
    return {id: round.id, name: event.name || 'Tornado event', eventDate: event.date || '2000-01-01', rating: event.rating || '', image: event.image || '',
      miles: round.miles, grade: round.grade || gradeBands.find(([, max]) => round.miles <= max)[0], dateError: round.dateError};
  });
  runSummary.show({mode: currentMode, title: specialRun ? specialTitle() : modeTitles[currentMode], rounds, special: specialRun?.kind, rematches: isStatic, username:signedIn.username || el('arcade-gamertag').value.trim(),
    controls: isStatic && !specialRun ? [el('arcade-score-form'), el('daily-share-open')] : [],
    note: specialRun ? 'Unranked run.' : accounts.available&&signedIn.username ? 'Your completed run saves to your account and leaderboard automatically.' : !isStatic ? (signedIn.username ? 'Your completed rounds were saved to your account.' : 'Your guest rounds are saved on this browser.') : ''});
  if(!specialRun&&accounts.available&&signedIn.username&&arcadeAverage!==null&&!isSavingScore)el('arcade-score-form').requestSubmit();
}

const runSummary = setupRunSummary({
  onHome: showHome,
  getShareUsername: mode => signedIn.username || el(mode === 'rating' ? 'rating-gamertag' : 'arcade-gamertag').value.trim(),
  onShareDaily: () => {const result=getDailyShareResult();if(!result)return false;openDailyShare(result);return true;},
  canLeave: () => !isSavingScore && !ratingGame.isBusy(),
  onAgain(mode) {
    if (mode === 'rating') { ratingGame.start().catch(error => {showHome();showMessage('home-status', error.message);}); return; }
    active = null; deck = [];
    document.querySelector('[data-play-mode="' + mode + '"]').click();
  },
});
let ratingCatalogRequest, onlineRatingRun;
const ratingGame = setupRatingGame({
  async getCatalog() {
    if (onlineArcade()) {
      const result=await workerRequest(new URL('./rating/run',arcadeUrl),{});
      onlineRatingRun=result.runId;return result.photos;
    }
    if (isStatic) return catalog.filter(event => /^(?:EF|F)[0-5U]$/.test(event.rating || ''));
    ratingCatalogRequest ??= api('rating/catalog').catch(error => { ratingCatalogRequest = null; throw error; });
    return await ratingCatalogRequest;
  },
  async guess(event, chosen) {
    if (specialRun) return {event, points: ratingPoints(event.rating, chosen)};
    if (onlineArcade()) return await workerRequest(new URL('./rating/guess',arcadeUrl),{runId:onlineRatingRun,id:event.id,guess:chosen});
    if (isStatic) return {event, points: ratingPoints(event.rating, chosen)};
    return await api('rating/guess', {id: event.id, guess: chosen});
  },
  async saveScore(username) {
    const result=onlineArcade() ? await arcadeApi('rating',{username:signedIn.username||username,runId:onlineRatingRun}) : null;
    if(accounts.available&&signedIn.username)await accounts.refresh().catch(()=>{});
    return result;
  },
  onHome: showHome,
  onShow() {
    if(signedIn.username){el('rating-gamertag').value=signedIn.username;el('rating-gamertag').readOnly=true;}
    showPlayScreen(false);
    el('home-screen').hidden = true; el('rating-screen').hidden = false;
    document.body.dataset.gameMode = specialRun ? 'challenge' : 'rating';
    el('rating-mode-heading').textContent = specialRun ? specialTitle() + ' · EF Rating' : modeTitles.rating;
  },
  onComplete(rounds, controls) {
    runSummary.show({mode: 'rating', title: specialRun ? specialTitle() : modeTitles.rating, rounds, controls: specialRun ? [] : controls, special: specialRun?.kind, rematches: isStatic, username:signedIn.username || el('rating-gamertag').value.trim(),
      note: specialRun ? 'Unranked run.' : signedIn.username&&accounts.available ? 'Your completed run saves to your account and leaderboard automatically.' : onlineArcade() ? 'Save this run to the shared EF Rating points leaderboard.' : 'EF Rating uses a separate points leaderboard on this browser.'});
    if(!specialRun&&accounts.available&&signedIn.username&&!el('rating-save-form').querySelector('button').disabled)el('rating-save-form').requestSubmit();
  },
});
el('daily-board-open').addEventListener('click', () => {
  el('leaderboard-game-mode').value = 'daily'; el('leaderboard-dialog').showModal(); loadLeaderboard();
});

renderSoundToggle();
prepareArchive();
setInterval(()=>{if(!document.hidden&&!archiveRequest)prepareArchive();},15000);
setInterval(()=>{if(!document.hidden&&accounts.available&&accounts.token&&!signedIn.username)accounts.refresh().catch(()=>{});},30000);
addEventListener('online',()=>{prepareArchive();if(dailyEnabled())refreshDailyBoard();if(accounts.available)accounts.refresh().catch(()=>{});});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){prepareArchive();if(dailyEnabled())refreshDailyBoard();}});

const rankLegend = el('player-rank-bands');
for (const [index, [rank, limit]] of playerRankBands.entries()) {
  const item = document.createElement('li');
  const lower = playerRankBands[index - 1]?.[1];
  item.textContent = rank + ': ' + (index === 0 ? '0–' + limit :
    Number.isFinite(limit) ? 'over ' + lower + '–' + limit : 'over ' + lower) + ' mi';
  rankLegend.append(item);
}
