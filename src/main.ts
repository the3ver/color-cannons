import { LEVELS } from './levels';

const app = document.getElementById('app');
if (!app) throw new Error('#app missing');
app.textContent = `Color Cannons: ${LEVELS.length} Level`;
