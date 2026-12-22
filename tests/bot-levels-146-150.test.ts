import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 146..150)', LEVELS.slice(145, 150), {
  determinism: [LEVELS[149]!],
});
