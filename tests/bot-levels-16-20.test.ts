import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 16..20)', LEVELS.slice(15, 20), {
  determinism: [LEVELS[19]!],
});
