// The world of the first screen: the client's own snake, snow and sounds (site/alive), under what is written there.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const world = document.getElementById('world'), pen = world.getContext('2d'), score = document.getElementById('score');
const T = JSON.parse(document.getElementById('words').textContent);
const hero = document.querySelector('.hero');
let alive, cell = 8, shown = 0, time = 9000, isAsleep = false, isSeen = true, audio, volume;

async function wake() {
  const answer = await fetch(new URL('alive.wasm', import.meta.url));
  alive = (await WebAssembly.instantiate(await answer.arrayBuffer(), {})).instance.exports;
  const now = new Date();
  alive.begin(now.getTime() & 0x7fffffff, now.getMonth() + 1, now.getDate());
  settle();
  // Some snow has fallen before anybody came.
  for (let i = 1; i <= (still ? 220 : 140); i++) alive.step(i * 60);
  paint();
  if (!still) requestAnimationFrame(frame);
  fromLink();
}

function settle() {
  const w = document.documentElement.clientWidth, h = Math.round(hero.getBoundingClientRect().bottom + scrollY);
  cell = w < 720 ? 5 : 8;
  alive.settle(w, h, cell);
  world.width = alive.columns(); world.height = alive.rows();
  world.style.width = world.width * cell + 'px'; world.style.height = world.height * cell + 'px';
  tell();
}

// The name, which snow lies on, and the words, which the snake goes around.
function tell() {
  alive.clear();
  const place = document.getElementById('name').getBoundingClientRect(), top = place.top + scrollY;
  const unit = Math.max(1, Math.floor(Math.min(place.width / 59, place.height * .62 / 8) / cell));
  alive.write_name(place.left + (place.width - 59 * unit * cell) / 2, top + (place.height - 8 * unit * cell) * .55, unit);
  for (const one of document.querySelectorAll('[data-ledge]')) {
    const at = one.getBoundingClientRect();
    alive.ledge(at.left, at.top + scrollY, at.width, at.height, 1);
  }
}

function paint() {
  const at = alive.draw(), size = world.width * world.height * 4;
  if (size) pen.putImageData(new ImageData(new Uint8ClampedArray(alive.memory.buffer, at, size), world.width, world.height), 0, 0);
}

function frame(now) {
  requestAnimationFrame(frame);
  // Large pixels go step by step, as in the client. Asleep or out of sight it costs nothing, and makes no sound.
  if (now - shown < 40 || document.hidden || !isSeen) return;
  time += Math.min(now - shown, 90);
  shown = now;
  const news = alive.step(time);
  if (news & 1) play(0);
  if (news & 2) play(1);
  if (news & 4 && isAsleep) return;
  isAsleep = (news & 4) > 0;
  paint();
}

// Sounds, once somebody clicked: a page that makes a noise by itself is a bad guest.
function listen() {
  if (audio) return;
  audio = new AudioContext({ sampleRate: 48000 });
  volume = audio.createGain(); volume.connect(audio.destination);
}
function ring(count, loud = 1) {
  if (!audio || !count) return 0;
  const from = new Int16Array(alive.memory.buffer, alive.samples(), count), buffer = audio.createBuffer(2, count / 2, 48000);
  for (let side = 0; side < 2; side++) { const to = buffer.getChannelData(side); for (let i = 0; i < to.length; i++) to[i] = from[i * 2 + side] / 32768; }
  const source = audio.createBufferSource(); source.buffer = buffer; volume.gain.value = loud; source.connect(volume); source.start();
  return count / 2 / 48000;
}
const play = kind => ring(alive.sound_of(kind, new Date().getHours(), Math.random() * 1e6), .8);

addEventListener('pointermove', event => {
  if (!alive || event.pointerType !== 'mouse') return;
  const isHere = event.pageY < world.height * cell;
  alive.pointer(event.pageX, event.pageY, isHere ? 1 : 0);
  if (isHere) isAsleep = false;
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => alive?.pointer(0, 0, 0));
addEventListener('scroll', () => alive?.pointer(0, 0, 0), { passive: true });
addEventListener('click', event => {
  if (!alive || event.pageY > world.height * cell || event.target.closest('a, button, input, summary, section, header')) return;
  listen(); alive.feed(event.pageX, event.pageY); isAsleep = false;
});
addEventListener('resize', () => { if (alive) { settle(); if (still) paint(); } });
new IntersectionObserver(all => isSeen = all[0].isIntersecting).observe(world);
document.querySelectorAll('[data-startle]').forEach(one => one.addEventListener('pointerenter', () => alive?.startle()));

// How one sounds. The client goes by the number alone: of a person as it is, of a group and a channel as their IDs are
// written, -123 and -100123. Of a name a number is made, the same each time, which is nobody's in the client.
function person(text) {
  const plain = text.replace(/[\s ]/g, ''), found = plain.match(/^(-100|-)?(\d{5,15})$/);
  if (found) return { isReal: true, id: BigInt(found[2]) | BigInt({ '-100': 2, '-': 1 }[found[1]] ?? 0) << 60n };
  let sum = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text.trim().replace(/^@/, '').toLowerCase())) sum = BigInt.asUintN(64, (sum ^ BigInt(byte)) * 0x100000001b3n);
  return { isReal: false, id: sum % 9000000000n + 1000000n };
}
let light;
function perform(text, isHeard) {
  const { id, isReal } = person(text), count = alive.tune_of(id), notes = [...new Int32Array(alive.memory.buffer, alive.notes(), alive.note_count() * 2)];
  const player = T.players[alive.player_of(id)];
  document.getElementById('player').textContent = T.sounds.replace('{who}', text.trim()).replace('{player}', player) + ' ' + (isReal ? T.real : T.unreal);
  document.getElementById('share').hidden = false;
  const seconds = isHeard ? ring(count, 1) : 0, pairs = notes.reduce((all, one, i) => (i % 2 ? all[all.length - 1].push(one) : all.push([one]), all), []);
  const began = performance.now(), end = pairs[pairs.length - 1][1] + 70;
  cancelAnimationFrame(light);
  const draw = now => {
    const at = isHeard ? (now - began) / 10 : -1;
    drawNotes(pairs, at, end);
    if (at >= 0 && at < Math.max(end, seconds * 100)) light = requestAnimationFrame(draw);
  };
  draw(began);
}
function drawNotes(notes, at, end) {
  const w = score.width = Math.round(score.clientWidth / 8), h = score.height = 22, p = score.getContext('2d');
  // The day is quiet dots, and each note a block that dies away to the right, brighter while it sounds.
  p.fillStyle = '#2c2a27'; for (let x = 2; x < w; x += 4) for (let y = 3; y < h; y += 4) p.fillRect(x, y, 1, 1);
  for (const [i, [step, when]] of notes.entries()) {
    const x = Math.round(4 + (w - 12) * when / end), y = h - 5 - step * 2, until = Math.round(4 + (w - 12) * Math.min(end, (notes[i + 1]?.[1] ?? end - 8)) / end);
    const since = at < 0 ? 99 : at - when, is = since >= 0;
    p.fillStyle = is && since < 22 ? '#d97757' : is ? '#f5f4ee' : '#6b675f';
    p.fillRect(x, y - 1, 3, 3);
    for (let k = x + 4, n = 0; k < until - 1; k += 2, n++) { p.globalAlpha = Math.max(0, .55 - n * .09); p.fillRect(k, y, 1, 1); } p.globalAlpha = 1;
    if (is && since < 30 && !still) { const r = 2 + since / 5; p.fillStyle = '#d97757'; p.globalAlpha = 1 - since / 30; for (const [dx, dy] of [[-r, -r], [r, -r], [-r, r], [r, r], [0, -r * 1.3], [0, r * 1.3]]) p.fillRect(Math.round(x + 1 + dx), Math.round(y + dy), 1, 1); p.globalAlpha = 1; }
  }
}
document.getElementById('tune').addEventListener('submit', event => {
  event.preventDefault();
  const text = document.getElementById('who').value;
  if (!text.trim() || !alive) return;
  listen(); audio.resume(); perform(text, true); alive.startle(); isAsleep = false;
  history.replaceState(null, '', '#' + T.anchor + '=' + encodeURIComponent(text.trim()));
});
document.getElementById('share').addEventListener('click', async event => {
  const url = location.href, button = event.currentTarget;
  try { if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ url, text: T.share }); await navigator.clipboard.writeText(url); button.textContent = T.copied; setTimeout(() => button.textContent = T.copy, 1800); } catch { }
});
// Somebody's sound by a link: it is shown at once, and heard after a press.
function fromLink() {
  const found = decodeURIComponent(location.hash).match(/^#[^=]+=(.{1,64})$/);
  if (!found) return perform(T.sample, false);
  document.getElementById('who').value = found[1];
  perform(found[1], false);
  document.getElementById('tune').scrollIntoView({ block: 'center' });
}
// Films play only while they are seen.
const seen = new IntersectionObserver(all => all.forEach(one => one.isIntersecting && !still ? one.target.play().catch(() => { }) : one.target.pause()), { threshold: .25 });
document.querySelectorAll('video').forEach(one => seen.observe(one));
wake().catch(error => console.warn('the snake stays at home:', error));
