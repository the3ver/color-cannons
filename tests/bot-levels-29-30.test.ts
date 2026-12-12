import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 29..30)', LEVELS.slice(28, 30), {
  determinism: [LEVELS[29]!],
});
