import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 48..50)', LEVELS.slice(47, 50), {
  determinism: [LEVELS[49]!],
});
