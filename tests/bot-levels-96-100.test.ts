import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 96..100)', LEVELS.slice(95, 100), {
  determinism: [LEVELS[99]!],
});
