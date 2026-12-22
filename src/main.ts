import './style.css';
import { parseInventory } from './core/items';
import type { LevelMechanics } from './core/types';
import { App, type AppOptions } from './ui/app';
import { resetOldStorage } from './ui/storage-version';

resetOldStorage(localStorage);
const root = document.getElementById('app');
if (!root) throw new Error('#app missing');

// URL parameters for tests and proof screenshots: ?level=3&autoplay=1|discard&speed=4&rocketdemo=1&perf=1
const params = new URLSearchParams(location.search);
const opts: AppOptions = {};
const level = Number(params.get('level'));
if (level > 0) opts.level = level;
const autoplay = params.get('autoplay');
if (autoplay) opts.autoplay = { allowDiscard: autoplay === 'discard' };
const speed = Number(params.get('speed'));
if (speed > 0) opts.speed = Math.min(speed, 16);

if (params.get('rocketdemo') === '1') opts.rocketDemo = true;
if (params.get('bonusdemo') === '1') opts.bonusDemo = true;
if (params.get('perf') === '1') opts.perf = true;
if (params.get('telemetry') === '1') opts.telemetry = true;
if (params.get('tutorial') === '1') opts.tutorial = true;
const special = params.get('special');
if (special) opts.special = special;
// Proof helper: start inventory for every level, e.g. ?items=rocket:3.
const items = params.get('items');
if (items) opts.items = parseInventory(items);
// Proof helper: mechanics for every level, e.g. ?slots=3.
const mechanics: LevelMechanics = {};
const slots = Number(params.get('slots'));
if (slots === 3 || slots === 4) mechanics.slots = slots;
// Proof helper: clams (Muschel) on every level, e.g. ?level=20&clams=1.
if (params.get('clams') === '1') mechanics.clams = true;
// Proof helper: force fields (Kraftfeld) on every level, e.g. ?level=20&shields=1.
if (params.get('shields') === '1') mechanics.shields = true;
if (Object.keys(mechanics).length > 0) opts.mechanics = mechanics;

new App(root, opts);
