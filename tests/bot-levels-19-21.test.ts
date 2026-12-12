import { getLevel, LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 19..21)', LEVELS.slice(18, 21), {
  determinism: [getLevel(20)!],
});
